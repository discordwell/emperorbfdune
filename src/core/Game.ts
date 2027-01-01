import { commitRemovals, createGameWorld, type World } from './ECS';
import { EventBus } from './EventBus';

const TICK_RATE = 25; // 25 simulation ticks per second (matches original game)
const TICK_INTERVAL = 1000 / TICK_RATE; // 40ms per tick
/** After a slow picture the rules catch up at most this long (ms); what is still missing then is let go. */
const CATCH_UP = 30;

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
   * `alpha`: how much of the next step has passed. `seconds` since the last picture, `gameSeconds` of the game's own time.
   * `busy`: how long, in seconds, the game itself took for the picture before.
   */
  render(alpha: number, seconds: number, gameSeconds: number, busy: number): void;
  dispose?(): void;
}

/** Says which steps are due where several people fight the same battle: nobody has the clock for himself (net/Battle.ts). */
export interface Conductor {
  /** After so many ms: takes the steps that are due, and says how much of the next one has passed, 0 to 1. */
  advance(elapsed: number, step: () => void): number;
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
  private onlooker: (world: World) => void = () => {};
  /** How long the last loop took, in seconds */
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

  private fpsElement: HTMLElement | null = null;
  private timerElement: HTMLElement | null = null;

  init(): void {
    this.world = createGameWorld();
    this.fpsElement = document.getElementById('fps-counter');
    this.timerElement = document.getElementById('game-timer');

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

  setOnlooker(onlooker: (world: World) => void): void {
    this.onlooker = onlooker;
  }

  addRenderSystem(system: RenderSystem): void {
    this.renderSystems.push(system);
  }

  conduct(conductor: Conductor): void { this.conductor = conductor; }

  /** The game goes on although the browser draws no pictures: the tab is in the background, and others wait for it. */
  beat(): void { if (this.running && this.conductor) this.advance(performance.now()); }

  /** Enable headless mode — uses setInterval instead of requestAnimationFrame.
   *  Call before start(). Allows game to tick in background tabs. */
  setHeadless(enabled: boolean): void {
    this.headless = enabled;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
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
  }

  setSpeed(multiplier: number): void {
    if (this.conductor) { this.conductor.setSpeed(multiplier); return; }
    this.speedMultiplier = Math.max(0.5, Math.min(3.0, multiplier));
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

  private loop = (now: number): void => {
    if (!this.running) return;
    if (!this.headless) requestAnimationFrame(this.loop);
    const began = performance.now();

    this.advance(now);
    const isPaused = this.isPaused(), seconds = Math.max(0, Math.min(now - this.drawnAt, 200)) / 1000;
    this.drawnAt = now;
    const gameSeconds = isPaused ? 0 : seconds * this.getSpeed();
    for (const rs of this.renderSystems) rs.render(this.accumulator / TICK_INTERVAL, seconds, gameSeconds, this.busy);
    this.busy = (performance.now() - began) / 1000;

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

  /** Takes the steps that are due now. */
  private advance(now: number): void {
    // The tab may have been in the background; and a picture has the time at which it began, which may be before the end of a pause
    const elapsed = Math.max(0, Math.min(now - this.lastTime, 200));
    // A beat between two pictures is later than the picture that follows it: no time may count twice
    this.lastTime = this.conductor ? Math.max(this.lastTime, now) : now;

    let steps = 0;
    if (this.conductor) {
      this.accumulator = TICK_INTERVAL * this.conductor.advance(elapsed, () => { this.step(); steps++; });
      if (steps > 0) EventBus.emit('game:tick', { tick: this.tickCount, steps });
    } else if (!this.paused) {
      this.accumulator += elapsed * this.speedMultiplier;
      const start = performance.now();
      while (this.accumulator >= TICK_INTERVAL && !this.paused) {
        this.step();
        steps++;
        this.accumulator -= TICK_INTERVAL;
        if (performance.now() - start > CATCH_UP) this.accumulator = Math.min(this.accumulator, TICK_INTERVAL * 0.99);
      }
      if (steps > 0) EventBus.emit('game:tick', { tick: this.tickCount, steps });
    } else if (this.rules.isAsked()) this.begin();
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
    this.begin();
    this.hasBegun = false;
    this.ticksThisSecond++;
    for (const sys of this.systems) sys.update(this.world, TICK_INTERVAL);
    this.rules.end(this.tickCount);
    commitRemovals(this.world);
    this.onlooker(this.world);
  }
}

export const TICK_MS = TICK_INTERVAL;
export { TICK_RATE };
