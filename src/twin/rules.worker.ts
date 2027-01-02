/**
 * The rules of a battle, away from the page: 25 steps a second by a clock of their own, and after each a packet for the
 * twin. However long a step takes, the page goes on. Built by esbuild.config.js with recorders.ts in the place of picture,
 * sound and controls.
 */
import { loadGameTexts } from '../campaign/GameTexts';
import { expectMap } from '../config/MapLoader';
import * as ecs from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { TICK_MS } from '../core/Game';
import { readGameData, type GameData } from '../core/GameData';
import type { GameContext } from '../core/GameContext';
import { sitAt } from '../core/Me';
import type { GivenOrder } from '../core/Orders';
import { startSession } from '../core/Session';
import { captureRules, packRules, replaceBattle, wholeBattle, type KeptBattle, type RulesImage } from '../core/save/SaveFile';
import { SaveMismatch } from '../core/save/StateImage';
import { readEngine } from '../engine/Engine';
import { tellFilesVersion } from '../import/ownCopy';
import { openLater } from '../utils/Later';
import { lookAt } from './compare';
import type { Call, Check, Deed, FromRules, ToRules } from './letters';
import { Packer, beginningOf } from './packet';
import { AudioManager, hearPage, passOn } from './recorders';

/** So many packets at most are on their way or wait for a picture: then the page does not look, and the battle waits for it. */
const MOST_AWAY = 7;
/** ms that it makes up for when it is late. The rest is let go, and the battle goes on a little later. */
const LET_GO = 60;
/** Steps between two looks at everything, for a page that goes away */
const KEEP_EVERY = 500;
/** So many steps that waits for a gap long enough */
const PATIENCE = 100;

const DEEDS: Record<Deed, (ctx: GameContext) => void> = {
  giveUp: ctx => ctx.victorySystem.giveUp(),
  win: ctx => ctx.mission?.end.win(ctx),
  lose: ctx => ctx.mission?.end.lose(ctx),
};

const tell = (letter: FromRules, move: Transferable[] = []): void => self.postMessage(letter, { transfer: move });

class Battle {
  private readonly packer: Packer;
  private readonly free: ArrayBuffer[] = [];
  private away = 0;
  private isGoing = false;
  private isPaused = false;
  private isStarved = false;
  private every = TICK_MS;
  /** When the next step is to be done; during a pause how long it was until then */
  private due = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * From the timer to the step. A browser makes a timer that was set by a timer wait for 4 ms at least. And without the timer
   * the letters of the page, orders too, would wait behind the steps of a battle that cannot keep up.
   */
  private readonly hop = new MessageChannel();
  private keptAt = 0;
  /** Everything as it was after a step, waiting to be packed */
  private readonly written: { step: number; orders: number; image: RulesImage; isAsked: boolean }[] = [];
  /** ms that it took last to write everything down, and to make a file of it: both wait for a gap between two steps */
  private writing = 0;
  private packing = 0;
  private sending: Promise<void> = Promise.resolve();
  /** Orders that a loaded battle brought along: the page does not know them */
  private earlier: number;
  /** Of the turn that is taken now, where the page says which */
  private ordered: GivenOrder[] = [];
  private checksTold = 0;

  constructor(private readonly ctx: GameContext, private readonly slow: number, calls: Call[], private readonly isLed: boolean) {
    // A loaded battle has the speed that it had
    this.every = TICK_MS / ctx.game.getSpeed();
    this.packer = new Packer(ctx);
    this.earlier = ctx.orders.record.length;
    this.checksTold = ctx.checks.length;
    if (isLed) ctx.orders.connect({ send() {}, underway: [], due: () => this.ordered });
    passOn((...call) => this.packer.call(call), () => ctx.game.getTickCount());
    this.hop.port1.onmessage = () => this.turn();
    const packet = this.pack();
    tell({ kind: 'ready', ...beginningOf(ctx), packet, calls }, [packet.memory]);
    this.writeDown(false);
  }

  hear(letter: ToRules): void {
    const { ctx, packer } = this;
    switch (letter.kind) {
      case 'go':
        packer.asked = new Set(letter.asked);
        this.isGoing = true;
        // The first step at once, for the page may be waiting for it. Where several people fight the page says when
        this.due = this.now() + (this.isLed ? this.every : 0);
        break;
      case 'ask': packer.asked = new Set(letter.asked); return;
      case 'order':
        ctx.orders.give(letter.order, letter.player);
        this.beginAsked();
        return;
      case 'soon': this.turn(); break;
      case 'deed':
        DEEDS[letter.deed](ctx);
        // It is no order: who plays the battle on from before it would not know of it
        this.writeDown(false);
        return;
      case 'see': hearPage(letter.page); return;
      case 'pause':
        if (letter.isPaused === this.isPaused) return;
        this.isPaused = letter.isPaused;
        while (this.isPaused && this.written.length > 0) this.packUp();
        this.due += this.isPaused ? -performance.now() : performance.now();
        this.beginAsked();
        break;
      case 'speed':
        this.every = TICK_MS / letter.multiplier;
        ctx.game.setSpeed(letter.multiplier);
        break;
      case 'empty':
        this.free.push(letter.memory);
        this.away--;
        if (this.isStarved) { this.isStarved = false; this.due = Math.max(this.due, this.now()); }
        break;
      case 'take': this.writeDown(true); return;
      case 'turn': this.takeTurn(letter); return;
      case 'replace': void this.replace(letter.saved).catch((error: unknown) => tell({ kind: 'notReplaced', reason: String(error) })); return;
      case 'run': void this.run(letter); return;
      default: return;
    }
    this.plan();
  }

  /** `due` counts from here. */
  private now(): number { return this.isPaused ? 0 : performance.now(); }

  /** When the next step may begin. Somebody who has ordered something waits for it: then it comes before its time, but never more than one. */
  private get begins(): number { return this.due - (this.ctx.orders.pending.length > 0 ? this.every : 0); }

  private plan(): void {
    clearTimeout(this.timer);
    if (!this.isGoing || this.isPaused || this.isLed) return;
    this.isStarved = this.away >= MOST_AWAY;
    if (this.isStarved) return;
    this.timer = setTimeout(() => this.hop.port2.postMessage(0), Math.max(0, this.begins - performance.now()));
  }

  /** In a pause what the player orders is done at once, so that he sees it. */
  private beginAsked(): void {
    if (this.isGoing && this.isPaused && this.ctx.game.beginAsked()) this.sendStep();
  }

  private sendStep(): void {
    const packet = this.pack(), { checks } = this.ctx, check: Check | null = checks.length > this.checksTold ? checks[checks.length - 1] : null;
    this.checksTold = checks.length;
    tell({ kind: 'step', packet, check }, [packet.memory]);
  }

  private turn(): void {
    if (!this.isGoing || this.isPaused || this.away >= MOST_AWAY || performance.now() < this.begins - 1) return;
    this.step();
    this.due = Math.max(this.due, performance.now() - LET_GO);
    this.keep();
    this.plan();
  }

  /** The page has the clock, for all who fight this battle. */
  private takeTurn({ turn, orders, late, every }: Extract<ToRules, { kind: 'turn' }>): void {
    const next = this.ctx.game.getTickCount() + 1;
    if (turn !== next) console.error(`Turn ${turn} in the place of ${next}`);
    this.ordered = orders;
    this.every = every;
    this.due = late === null ? NaN : performance.now() - late;
    this.step();
    this.keep();
  }

  private step(): void {
    const began = performance.now();
    try {
      (this.ctx.game as unknown as { step(): void }).step();
    } catch (error) { console.error('A step of the rules failed:', error); }
    while (performance.now() - began < this.slow);
    this.sendStep();
    this.due += this.every;
  }

  /** Writes everything down now and then, where there is time before the next step. */
  private keep(): void {
    const tick = this.ctx.game.getTickCount(), gap = this.due - performance.now(), age = tick - this.keptAt;
    const [first] = this.written;
    if (first) { if (gap > this.packing || tick - first.step > (first.isAsked ? PATIENCE / 10 : PATIENCE)) this.packUp(); }
    else if (age > KEEP_EVERY && (gap > this.writing || age > KEEP_EVERY + PATIENCE)) this.writeDown(false);
  }

  private async replace(saved: KeptBattle): Promise<void> {
    const { ctx, packer } = this, state = await wholeBattle(saved);
    // Whoever waits for the state of before gets it, and before the page hears that it counts no more
    for (let i = this.written.length; i > 0; i--) if (this.written[0].isAsked) this.packUp(); else this.written.shift();
    await this.sending;
    replaceBattle(ctx, state);
    packer.beginAgain();
    this.earlier = ctx.orders.record.length;
    this.checksTold = ctx.checks.length;
    const packet = this.pack();
    tell({ kind: 'replaced', ...beginningOf(ctx), packet, checks: ctx.checks }, [packet.memory]);
    this.writeDown(false);
  }

  private pack() {
    this.away++;
    const { game } = this.ctx;
    return this.packer.pack({ step: game.done, hasBegun: game.done < game.getTickCount(), due: this.due, every: this.every }, this.free.pop());
  }

  private writeDown(isAsked: boolean): void {
    const began = performance.now(), { record, pending } = this.ctx.orders, step = this.keptAt = this.ctx.game.done;
    this.written.push({ step, orders: record.length + pending.length - this.earlier, image: captureRules(this.ctx), isAsked });
    this.writing = performance.now() - began;
    // Somebody may ask for the state while all wait for him: then no step comes after which there would be time
    if (!this.isGoing || this.isPaused || this.isLed && isAsked) while (this.written.length > 0) this.packUp();
  }

  private packUp(): void {
    const { step, orders, image, isAsked } = this.written.shift()!, began = performance.now(), packed = packRules(image);
    this.packing = performance.now() - began;
    this.sending = this.sending.then(async () => { const rules = await packed; tell({ kind: 'taken', step, orders, rules, isAsked }, [rules.buffer]); })
      .catch(error => console.error('The battle cannot be written down:', error));
  }

  private async run({ number, source, args }: Extract<ToRules, { kind: 'run' }>): Promise<void> {
    try {
      const work = new Function(`return (${source})`)() as (rules: object, ...args: unknown[]) => unknown;
      tell({ kind: 'answer', number, value: await work({ ctx: this.ctx, ecs, game: this.ctx.game, events: EventBus, look: () => lookAt(this.ctx) }, ...args) });
    } catch (error) { tell({ kind: 'answer', number, error: String(error) }); }
  }
}

let data: GameData | null = null, battle: Battle | null = null;

void readEngine();

async function begin({ setup, saved, slow, seat, isLed }: Extract<ToRules, { kind: 'begin' }>): Promise<void> {
  sitAt(seat);
  if (setup.battle) await loadGameTexts();
  const calls: Call[] = [];
  passOn((...call) => { calls.push(call); }, () => 0);
  const ctx = await startSession(
    { ...data!, audioManager: new AudioManager(), renderer: null!, engine: 'rust' }, { ...setup, savedGame: saved && await wholeBattle(saved) }, () => {},
  );
  // The page has all this from the save
  battle = new Battle(ctx, slow, saved ? [] : calls, isLed);
  openLater();
}

self.onmessage = ({ data: letter }: MessageEvent<ToRules>): void => {
  if (letter.kind === 'data') {
    tellFilesVersion(letter.files);
    data = readGameData(letter.rules, letter.art);
  }
  else if (letter.kind === 'expect') {
    tellFilesVersion(letter.files);
    expectMap(letter.mapId);
  }
  else if (letter.kind === 'begin') begin(letter).catch((error: unknown) => { console.error(error); tell({ kind: 'failed', reason: String(error), isOld: error instanceof SaveMismatch }); });
  else battle?.hear(letter);
};
