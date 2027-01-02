/**
 * The page's side of a battle whose rules run in a worker. It has the same context with the same systems, but nobody
 * steps them: each packet fills them with what the worker's have after a step (packet.ts), and the picture goes on
 * reading them as if the rules ran here.
 */
import { isLesson } from '../campaign/Lesson';
import { handNow } from '../campaign/LessonLines';
import { TokInterpreter } from '../campaign/scripting/tok/TokInterpreter';
import { setUpSides } from '../core/CampaignSpawn';
import { EventBus, type EventName } from '../core/EventBus';
import { TICK_MS, type Feed } from '../core/Game';
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { loadGround, type BattleSetup, type Progress, type SessionResources } from '../core/Session';
import { beginWorld } from '../core/Start';
import { initializeSystems } from '../core/SystemInit';
import { captureState, type Reader } from '../core/save/GameState';
import { aboutBattle, putChecks, restorePage, type HalfBattle, type KeptBattle } from '../core/save/SaveFile';
import { emptyWorld } from '../core/ECS';
import { restoreWorld } from '../core/save/WorldState';
import { showBattle } from '../rendering/showBattle';
import { showSaved } from '../rendering/showSaved';
import { tellBattle } from '../ui/tellBattle';
import { pause } from '../utils/Later';
import { TILE_SIZE } from '../utils/MathUtils';
import { PictureClock } from './clock';
import { differ, lookAt, type Look } from './compare';
import type { Deed, View } from './letters';
import { Unpacker, answer, whenOf, type Beginning, type Packet } from './packet';
import { BY_ENTITY } from './columns';
import type { Ready, Replaced, RulesWorker, Taken } from './RulesWorker';
import { makeTwin, type Twin } from './twin';

/** ms: when so long was worked on steps in one piece, one that comes before its time waits for the next piece. */
const ROOM = 8;

/** Fills the twin in time for each picture, and keeps what a save needs. */
class TwinFeed implements Feed, Twin {
  private readonly clock = new PictureClock();
  private readonly unpacker: Unpacker;
  /** Steps that have come and whose time has not */
  private readonly waiting: Packet[] = [];
  private step: number;
  private pausedAt = 0;
  private asked = 0;
  private isOrdering = false;
  /** What the rules were told of the page last */
  private seen = '';
  private kept: Taken | null = null;
  private takers: ((taken: Taken) => void)[] = [];
  /** Steps that the rules have been told to take, where the page says when */
  given: number;
  /** The last step that has come from there */
  over: number;
  /** Another state is on its way into the place of this one: what comes until then counts for nothing. */
  private whenReplaced: ((now: Replaced | Error) => void) | null = null;
  /** What to do after a step, for tests */
  private after = new Map<number, () => void>();

  /** `isLed`: several people fight this battle, and the turns of net/Battle.ts come by `hand`. */
  constructor(private readonly ctx: GameContext, private readonly rules: RulesWorker, ready: Ready, isLed: boolean) {
    const { game, orders, victorySystem } = ctx;
    this.unpacker = new Unpacker(ctx);
    fillTwin(ctx, ready, this.unpacker);
    this.step = this.given = this.over = game.done;
    this.giveBack(ready.packet);

    rules.listen({
      step: (next, check) => {
        if (this.whenReplaced) { this.drop(next); return; }
        const when = whenOf(next), now = performance.now();
        // What has to be made up for is shown as it comes
        if (Number.isNaN(when.due)) this.clock.begin(when.step, now); else if (!when.hasBegun) this.clock.hear(when, now);
        this.waiting.push(next);
        game.hasTime();
        this.over = when.step;
        if (!check) return;
        ctx.checks.push(check);
        ctx.hashTracker.record(...check);
      },
      replaced: now => {
        this.whenReplaced?.(now);
        this.whenReplaced = null;
      },
      taken: taken => {
        this.kept = taken;
        if (taken.isAsked) this.takers.shift()?.(taken);
      },
    });
    // They wait here until the rules tell of them
    if (!isLed) orders.give = (order, player = PLAYER) => {
      orders['waiting'].push({ order: structuredClone(order), player });
      rules.tell({ kind: 'order', order, player });
      // One click may give several orders, and they belong into the same step
      if (!this.isOrdering) queueMicrotask(() => { this.isOrdering = false; rules.tell({ kind: 'soon' }); });
      this.isOrdering = true;
    };
    const does = (deed: Deed) => (): void => rules.tell({ kind: 'deed', deed });
    victorySystem.giveUp = does('giveUp');
    if (ctx.mission) {
      const { end } = ctx.mission;
      end.win = does('win');
      end.lose = does('lose');
    }
    game.setFeed(this);
    EventBus.on('game:started', () => {
      this.clock.begin(this.step, performance.now());
      this.setSpeed(game.getSpeed());
      if (game.isPaused()) this.pause(true);
      if (ctx.mission) this.tellView();
      rules.tell({ kind: 'go', asked: this.names() });
      // The ways are worked out here when somebody asks for them. The whole map takes a while: not at the first click, but between the first pictures
      void ctx.movement.nav.refreshInPieces(pause);
    });
  }

  advance(now: number): number {
    if (EventBus.asked.size !== this.asked) this.rules.tell({ kind: 'ask', asked: this.names() });
    const at = this.clock.next(now), last = Math.min(this.clock.latest, Math.floor(at) + 1);
    this.take(last);
    if (this.ctx.mission) this.tellView();
    return this.shareOf(at);
  }

  between(): void {
    const before = this.step;
    this.take(Math.floor(this.clock.soon) + 1);
    // Until the next picture the mouse finds everybody where the last one has him
    if (this.step !== before) this.ctx.scene.stage.at(this.shareOf(this.clock.shown));
  }

  /** How much of the last step has passed at a moment of the battle. Below 0 when it was taken over before its time. */
  private shareOf(at: number): number { return Math.min(1, at - this.step + 1); }

  /** Takes over the steps up to this one. What the player has ordered he sees at once, also when its step comes before its time: in a large battle not both steps in one piece. */
  private take(last: number): void {
    const until = Math.max(last, ...this.waiting.map(whenOf).filter(({ isAsked }) => isAsked).map(({ step }) => step)), began = performance.now();
    for (let next = this.waiting[0]; next && (this.step < until || whenOf(next).hasBegun); next = this.waiting[0]) {
      const isEarly = this.step >= last;
      if (isEarly && performance.now() - began > ROOM) { this.ctx.game.hasTime(); break; }
      this.follow(this.waiting.shift()!, isEarly);
    }
  }

  private follow(packet: Packet, isEarly: boolean): void {
    const { game, orders } = this.ctx, known = orders.record.length, { step, hasBegun } = whenOf(packet);
    this.step = step;
    game.follow(step, hasBegun, () => this.unpacker.apply(packet), isEarly);
    orders['waiting'].splice(0, orders.record.length - known);
    this.giveBack(packet);
    this.after.get(game.getTickCount())?.();
  }

  /** What a mission wants to know of the page, when it has changed or the rules have a hand in it */
  private tellView(): void {
    const { scene, pipRenderer, fogOfWar, selectionManager, commandManager, buildingPlacement } = this.ctx;
    const viewOf = (rig: typeof scene | typeof pipRenderer): View => ({ ...rig.getCameraTarget(), zoom: rig.getZoom(), angle: rig.getCameraRotation() });
    const page = {
      large: viewOf(scene), small: viewOf(pipRenderer), hasFog: fogOfWar.isEnabled(), chosen: selectionManager.getSelectedEntities(),
      mode: commandManager.getMode()?.kind ?? null, building: buildingPlacement.describe()?.typeName ?? null, hand: handNow(),
    }, now = JSON.stringify(page);
    if (now === this.seen && !this.unpacker.wasCalled) return;
    this.seen = now;
    this.unpacker.wasCalled = false;
    this.rules.tell({ kind: 'see', page: { step: this.ctx.game.getTickCount(), ...page } });
  }

  private drop(packet: Packet): void {
    this.unpacker.skip(packet);
    this.giveBack(packet);
  }

  hand(late: number | null, every: number): void {
    const turn = ++this.given;
    this.rules.tell({ kind: 'turn', turn, orders: this.ctx.orders.due(turn), late, every });
  }

  async replace(saved: KeptBattle): Promise<void> {
    const { ctx, rules } = this, { game } = ctx, world = game.getWorld();
    for (const packet of this.waiting.splice(0)) this.drop(packet);
    this.given = this.over = saved.info.tick;
    const now = await new Promise<Replaced | Error>(give => { this.whenReplaced = give; rules.tell({ kind: 'replace', saved }); });
    if (now instanceof Error) throw now;
    emptyWorld(world);
    // Whoever gets one of these numbers next has nothing of who had it before
    for (const row of BY_ENTITY) row(ctx).fill(0);
    ctx.combatSystem.fighters.loadout.fill(-1);
    fillTwin(ctx, now, this.unpacker);
    ctx.movement.nav.refresh();
    this.step = this.given = this.over = game.done;
    this.giveBack(now.packet);
    this.clock.begin(this.step, performance.now());
    this.kept = null;
    ctx.orders.record.length = 0;
    putChecks(ctx, now.checks);
    restorePage(ctx, 'rules' in saved ? saved.page : saved.state, saved.reader);
  }

  private giveBack({ memory }: Packet): void { this.rules.tell({ kind: 'empty', memory }, [memory]); }

  private names(): string[] {
    this.asked = EventBus.asked.size;
    return [...EventBus.asked.keys()] as EventName[];
  }

  pause(isPaused: boolean): void {
    const now = performance.now();
    if (isPaused) this.pausedAt = now; else this.clock.hold(now - this.pausedAt, now);
    this.rules.tell({ kind: 'pause', isPaused });
  }

  setSpeed(multiplier: number): void { this.rules.tell({ kind: 'speed', multiplier }); }

  async inRules(work: (...args: never[]) => unknown, ...args: unknown[]): Promise<unknown> { return this.rules.run(work.toString(), args); }

  get rhythm(): Twin['rhythm'] { return this.clock.rhythm; }

  async compare(): Promise<string[]> {
    const { game } = this.ctx, there = await this.rules.run('({ look }) => look()', []) as Look;
    if (there.step > game.getTickCount()) await new Promise<void>(give => this.after.set(there.step, () => { this.after.delete(there.step); give(); }));
    return game.getTickCount() === there.step ? differ(lookAt(this.ctx), there) : [];
  }

  private half({ step, rules }: Taken, tick: number, name: string, picture?: string): HalfBattle {
    return { ...aboutBattle(this.ctx, Math.max(step, tick), name, picture), page: captureState(this.ctx, 'page'), rules };
  }

  captureForOther(reader: Reader): Promise<HalfBattle> {
    return new Promise(give => {
      this.takers.push(({ step, rules }) => give({ ...aboutBattle(this.ctx, step, ''), campaign: null, page: captureState(this.ctx, 'page', reader), rules, reader }));
      this.rules.tell({ kind: 'take' });
    });
  }

  captureAtOnce(picture?: string): HalfBattle | null {
    const { kept, step } = this, { record, pending } = this.ctx.orders;
    if (!kept) return null;
    const until = Math.max(step, kept.step), known = Math.max(0, kept.orders - record.length);
    return { ...this.half(kept, until, '', picture), later: { until, orders: [...record.slice(kept.orders), ...pending.slice(known).map(order => ({ ...order, tick: until + 1 }))] } };
  }

  capture(name: string, picture?: string): Promise<HalfBattle> {
    return new Promise(give => {
      this.takers.push(taken => give(this.half(taken, taken.step, name, picture)));
      this.rules.tell({ kind: 'take' });
    });
  }
}

/** The twin as it stands before anything has come: with its ground and nobody on it. Its systems are those in TypeScript, whoever steps the others: they have the same fields. */
export async function emptyTwin(
  { gameRules, artMap, typeRegistry, audioManager, renderer }: SessionResources, setup: BattleSetup, progress: Progress,
): Promise<GameContext> {
  progress(4, 'Setting up');
  const ctx = initializeSystems({ gameRules, artMap, typeRegistry, audioManager, sharedRenderer: renderer, setup, engine: null });
  if (setup.battle) setUpSides(ctx, setup.battle);
  beginWorld(ctx);

  progress(22, 'Ground');
  await loadGround(ctx, setup);
  const { movement, terrain } = ctx;
  movement.setMapBounds(terrain.getMapWidth() * TILE_SIZE, terrain.getMapHeight() * TILE_SIZE);
  movement.setTerrain(terrain);
  ctx.combatSystem.sight.fit(terrain.getMapWidth(), terrain.getMapHeight());
  ctx.harvestSystem.connect(ctx);
  // Of the script the page needs the names that it gives
  if (setup.battle?.script && !isLesson(setup.battle)) ctx.missionScriptRunner = new TokInterpreter();
  return ctx;
}

/** Everybody who is there at one moment. Nobody looks yet: the picture of it is made by who starts the battle. */
export function fillTwin(ctx: GameContext, { world, ground, spice, packet }: Beginning & { packet: Packet }, unpacker = new Unpacker(ctx)): Unpacker {
  const { game, terrain } = ctx;
  restoreWorld(game.getWorld(), { ...world, columns: {} });
  terrain['terrainData'].set(ground);
  terrain['spiceAmount'].set(spice);
  const { step, hasBegun } = whenOf(packet);
  game['tickCount'] = hasBegun ? step + 1 : step;
  game['hasBegun'] = hasBegun;
  unpacker.apply(packet, false);
  return unpacker;
}

/** Does what startSession (core/Session.ts) does, with the rules in their worker. `isLed`: several people fight this battle on machines of their own. */
export async function startTwin(
  resources: SessionResources, { savedGame, ...setup }: BattleSetup & { savedGame: KeptBattle | null }, rules: RulesWorker, isLed: boolean, progress: Progress,
): Promise<GameContext> {
  const beginning = rules.begin(setup, savedGame, isLed);
  // Until somebody waits for it: an error is told then
  beginning.catch(() => {});
  const ctx = await emptyTwin(resources, setup, progress);

  progress(50, 'Bases');
  showBattle(ctx);
  tellBattle(ctx);
  const ready = await beginning;
  if (savedGame && !isLed) ctx.game.setSpeed(TICK_MS / whenOf(ready.packet).every);
  makeTwin(ctx, new TwinFeed(ctx, rules, ready, isLed));
  if (savedGame) {
    // Written down where the rules ran on the page, everything is in one piece
    restorePage(ctx, 'rules' in savedGame ? savedGame.page : savedGame.state, savedGame.reader);
    showSaved(ctx, savedGame.info.seat, savedGame.reader !== undefined);
  }
  for (const call of ready.calls) answer(ctx, call);
  return ctx;
}
