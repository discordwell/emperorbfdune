import { commitRemovals, createGameWorld, type World } from './ECS';
import { EventBus } from './EventBus';
import { afterPicture } from '../utils/Later';

const TICK_RATE = 25; // 25 simulation ticks per second (matches original game)
const TICK_INTERVAL = 1000 / TICK_RATE; // 40ms per tick
/** After a slow picture the rules catch up at most this long (ms); what is still missing then is let go. */
const CATCH_UP = 30;
/** ms without a picture after which what the rules did is taken over all the same: its sounds and words are not to come late */
const SELDOM = 100;

export interface GameSystem {
  init?(world: World): void;
  update(world: World, dt: number): void;
}

/** What runs in every step before the systems and after them. */
export interface StepRules {
  /** Does somebody wait for the beginning of a step? */
  isAsked(): boolean;
  begin(tick: number): void;
  end(tick: number): void;
}

export interface RenderSystem {
  init?(): void;
  /**
   * `alpha`: how much of the next step has passed; below 0 while one that was taken over before its time is still to come. `seconds` since the last picture, `gameSeconds` of the game's own time.
   * `busy`: how long, in seconds, the game itself took for the picture before, with what it did after it.
   */
  render(alpha: number, seconds: number, gameSeconds: number, busy: number): void;
  /** A step is over, and there is time until the next picture: makes ready what does not change from picture to picture. */
  between?(): void;
  dispose?(): void;
}

/** Where the steps come from when the rules run elsewhere (src/twin). */
export interface Feed {
  /** Takes over what has come for the picture at this time, by `Game.follow`, and says how much of the next step has passed. In a pause it goes on until nothing more comes. */
  advance(now: number): number;
  /** A picture is handed over, and there is time until the next one: takes over what that will show. */
  between(): void;
  pause(isPaused: boolean): void;
  setSpeed(multiplier: number): void;
  /** Where several people fight: tells the rules to take the next step. It was due so many ms ago (null: long ago), and the next one will be after `every`. */
  hand(late: number | null, every: number): void;
  /** The last step that they were told to take, and the last one that has come from there */
  readonly given: number;
  readonly over: number;
}

/** Says which steps are due where several people fight the same battle: nobody has the clock for himself (net/Battle.ts). */
export interface Conductor {
  /** After so many ms: takes the steps that are due, and says how much of the next one has passed, 0 to 1. `step` is told how long ago it was due, in ms, or null when many have to be made up for. */
  advance(elapsed: number, step: (late: number | null) => void): number;
  /** The battle stands still for everybody. */
  readonly isPaused: boolean;
  /** One person's wish for all */
  pause(isPaused: boolean): void;
  readonly speed: number;
  setSpeed(factor: number): void;
}

export class Game {
  static readonly state = ['tickCount', 'speedMultiplier', 'hasBegun'];

  private world!: World;
  private systems: GameSystem[] = [];
  private rules: StepRules = { isAsked: () => false, begin() {}, end() {} };
  private renderSystems: RenderSystem[] = [];
  /** Looks at the world after each step, so that the picture can show everything on the way from one to the next. */
  private onlooker: (world: World, seen: number) => void = () => {};
  private feed: Feed | null = null;
  /** How much of the next step has passed: kept during a pause */
  private share = 0;
  /** How long the last loop took, and what was done since, in seconds */
  private busy = 0;

  private running = false;
  private paused = false;
  private tickCount = 0;
  /** In a pause: the next step has begun, its orders are carried out, and the rest of it waits until the game goes on. */
  private hasBegun = false;
  private accumulator = 0;
  private lastTime = 0;
  private drawnAt = 0;
  private speedMultiplier = 1.0;
  private conductor: Conductor | null = null;
  private headless = false; // Use setInterval instead of rAF (for background tabs)

  // FPS tracking
  private frameCount = 0;
  private fpsTime = 0;
  private currentFps = 0;
  private currentTps = 0;
  private ticksThisSecond = 0;
  /** Steps of which `game:tick` has not told yet */
  private untold = 0;

  private fpsElement: HTMLElement | null = null;
  private timerElement: HTMLElement | null = null;

  init(): void {
    this.world = createGameWorld();
    // Initialize all systems
    for (const sys of this.systems) {
      sys.init?.(this.world);
    }
    for (const rs of this.renderSystems) {
      rs.init?.();
    }
  }

  addSystem(system: GameSystem): void {
    this.systems.push(system);
  }

  setRules(rules: StepRules): void {
    this.rules = rules;
  }

  /** `seen`: how much of the way of the step before the last picture has shown. All of it, but where a step is taken over before its time. */
  setOnlooker(onlooker: (world: World, seen: number) => void): void {
    this.onlooker = onlooker;
  }

  /** What the picture makes of the world after each step, also before the first one */
  look(): void { this.onlooker(this.world, 1); }

  setFeed(feed: Feed): void { this.feed = feed; }

  addRenderSystem(system: RenderSystem): void {
    this.renderSystems.push(system);
  }

  conduct(conductor: Conductor): void { this.conductor = conductor; }

  /** The game goes on although the browser draws no pictures: the tab is in the background, and others wait for it. */
  beat(): void {
    const now = performance.now();
    if (!this.running || !this.conductor) return;
    this.advance(now, document.hidden || now - this.drawnAt > SELDOM);
    this.tellSteps();
  }

  /** Enable headless mode — uses setInterval instead of requestAnimationFrame.
   *  Call before start(). Allows game to tick in background tabs. */
  setHeadless(enabled: boolean): void {
    this.headless = enabled;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.fpsElement = document.getElementById('fps-counter');
    this.timerElement = document.getElementById('game-timer');
    this.lastTime = this.drawnAt = performance.now();
    this.fpsTime = this.lastTime;
    EventBus.emit('game:started', {});
    if (this.headless) {
      // Use setInterval for background-tab-safe ticking
      // Chrome throttles to ~1/sec for hidden tabs but simulation still advances
      setInterval(() => {
        if (!this.running) return;
        this.loop(performance.now());
      }, TICK_INTERVAL);
    } else {
      this.loop(this.lastTime);
    }
  }

  pause(): void {
    if (this.conductor) { this.conductor.pause(!this.conductor.isPaused); return; }
    this.paused = !this.paused;
    if (this.paused) {
      EventBus.emit('game:paused', {});
    } else {
      // Reset lastTime so elapsed doesn't include the entire pause duration,
      // which would cause a burst of simulation ticks on unpause
      this.lastTime = performance.now();
      this.accumulator = 0;
    }
    this.feed?.pause(this.paused);
  }

  setSpeed(multiplier: number): void {
    if (this.conductor) { this.conductor.setSpeed(multiplier); return; }
    this.speedMultiplier = Math.max(0.5, Math.min(3.0, multiplier));
    this.feed?.setSpeed(this.speedMultiplier);
  }

  getSpeed(): number {
    return this.conductor?.speed ?? this.speedMultiplier;
  }

  isPaused(): boolean {
    return this.conductor?.isPaused ?? this.paused;
  }

  getWorld(): World {
    return this.world;
  }

  getTickCount(): number {
    return this.tickCount;
  }

  /** The last step that is over: in a pause the next one may have begun. */
  get done(): number { return this.hasBegun ? this.tickCount - 1 : this.tickCount; }

  /** The last step that the rules were told to take: in their worker it may not be over yet. */
  get given(): number { return this.feed?.given ?? this.tickCount; }
  /** The last one that is over there. Its picture may come later. */
  get over(): number { return this.feed?.over ?? this.done; }

  private loop = (now: number): void => {
    if (!this.running) return;
    if (!this.headless) requestAnimationFrame(this.loop);
    const began = performance.now();

    this.advance(now);
    const isPaused = this.isPaused(), seconds = Math.max(0, Math.min(now - this.drawnAt, 200)) / 1000;
    this.drawnAt = now;
    const gameSeconds = isPaused ? 0 : seconds * this.getSpeed();
    for (const rs of this.renderSystems) rs.render(this.share, seconds, gameSeconds, this.busy);
    this.busy = (performance.now() - began) / 1000;
    this.hasTime();

    // FPS counter
    this.frameCount++;
    if (now - this.fpsTime >= 1000) {
      this.currentFps = this.frameCount;
      this.currentTps = this.ticksThisSecond;
      this.frameCount = 0;
      this.ticksThisSecond = 0;
      this.fpsTime = now;
      if (this.fpsElement) {
        const speedStr = this.speedMultiplier !== 1.0 ? ` | ${this.speedMultiplier}x` : '';
        this.fpsElement.textContent = `${this.currentFps} FPS | ${this.currentTps} TPS${speedStr}`;
      }
      if (this.timerElement) {
        const totalSeconds = Math.floor(this.tickCount / 25);
        const m = Math.floor(totalSeconds / 60);
        const s = totalSeconds % 60;
        this.timerElement.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      }
    }
  };

  /** Takes the steps that are due now. `isLook`: what has come of them is taken over for a picture. */
  private advance(now: number, isLook = true): void {
    // The tab may have been in the background; and a picture has the time at which it began, which may be before the end of a pause
    const elapsed = Math.max(0, Math.min(now - this.lastTime, 200)), before = this.ticksThisSecond;
    // A beat between two pictures is later than the picture that follows it: no time may count twice
    this.lastTime = this.conductor ? Math.max(this.lastTime, now) : now;
    if (this.feed) {
      const { feed } = this;
      this.conductor?.advance(elapsed, late => feed.hand(late, TICK_INTERVAL / this.getSpeed()));
      if (isLook) this.share = feed.advance(now);
    } else if (this.conductor) this.share = this.conductor.advance(elapsed, () => this.step());
    else if (this.paused) this.beginAsked();
    else this.share = this.run(elapsed);
    const steps = this.ticksThisSecond - before;
    // With the rules elsewhere side bar, radar and sounds have time until the picture is handed over
    if (!this.feed && steps > 0) EventBus.emit('game:tick', { tick: this.tickCount, steps });
  }

  /** A picture is handed over, or the rules have sent another step since. */
  hasTime(): void { if (this.feed && this.running) this.afterPicture(this.between); }

  private afterPicture(work: () => void): void {
    afterPicture(() => {
      const began = performance.now();
      work();
      // Who finds out how fine the picture may be has to know that it was not the graphics card
      this.busy += (performance.now() - began) / 1000;
    });
  }

  /** What a step brings is done after a picture and not before one, in three pieces: so no picture waits for it, and the next one finds it done. */
  private between = (): void => {
    this.tellSteps();
    this.feed?.between();
    if (this.untold === 0) return;
    this.afterPicture(this.tellSteps);
    this.afterPicture(this.makeReady);
  };

  private makeReady = (): void => { for (const rs of this.renderSystems) rs.between?.(); };

  private tellSteps = (): void => {
    const steps = this.untold;
    this.untold = 0;
    if (steps > 0) EventBus.emit('game:tick', { tick: this.tickCount, steps });
  };

  /** The steps that are due after so many ms. Returns how much of the next one has passed. */
  private run(elapsed: number): number {
    this.accumulator += elapsed * this.speedMultiplier;
    const start = performance.now();
    while (this.accumulator >= TICK_INTERVAL && !this.paused) {
      this.step();
      this.accumulator -= TICK_INTERVAL;
      if (performance.now() - start > CATCH_UP) this.accumulator = Math.min(this.accumulator, TICK_INTERVAL * 0.99);
    }
    return this.accumulator / TICK_INTERVAL;
  }

  /** The rules have done this step elsewhere: `take` fills in what has come of it. Or they have only begun the one after it, in a pause. `isEarly`: the pictures have not come to the end of the step before it. */
  follow(done: number, hasBegun: boolean, take: () => void, isEarly = false): void {
    this.tickCount = hasBegun ? done + 1 : done;
    this.hasBegun = hasBegun;
    if (!hasBegun) { this.ticksThisSecond++; this.untold++; }
    take();
    if (hasBegun) return;
    const seen = isEarly ? this.share : 1;
    this.onlooker(this.world, seen);
    this.share = seen - 1;
  }

  /** In a pause: carries out what has been ordered since the last look, and says whether there was anything. */
  beginAsked(): boolean {
    const isAsked = this.rules.isAsked();
    if (isAsked) this.begin();
    return isAsked;
  }

  /** One step by hand, with its picture: for tests and tools. */
  private tick(): void {
    this.step();
    EventBus.emit('game:tick', { tick: this.tickCount, steps: 1 });
  }

  /** The orders of a step. In a pause they are carried out as they come, all of them in the one step that waits: a replay goes the same way. */
  private begin(): void {
    if (!this.hasBegun) {
      this.hasBegun = true;
      this.tickCount++;
      // Removed entities leave the queries here and at the end, never at the moment somebody looks:
      // the order inside the queries must not depend on a save
      commitRemovals(this.world);
    }
    this.rules.begin(this.tickCount);
  }

  private step(): void {
    if (this.feed) throw new Error('The rules run in their worker: ask there (inRules), or begin the battle with ?engine=old');
    this.begin();
    this.hasBegun = false;
    this.ticksThisSecond++;
    for (const sys of this.systems) sys.update(this.world, TICK_INTERVAL);
    this.rules.end(this.tickCount);
    commitRemovals(this.world);
    this.onlooker(this.world, 1);
  }
}

export const TICK_MS = TICK_INTERVAL;
export { TICK_RATE };
