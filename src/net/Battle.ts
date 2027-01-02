/**
 * A battle that several people fight, each on his own machine. Every machine plays the same game; only orders go over the
 * line. Who leads gives each order its turn and goes on by his own clock: a slow line makes only its own end late, never
 * the others. Each second all compare a number for the whole state. Whoever differs or has lost too much takes the state
 * of the one who leads. When he is gone, somebody else leads (Circle.ts).
 */
import type { BattleResult } from '../campaign/Battle';
import { Health, Owner, Selectable, UnitType } from '../core/ECS';
import type { Conductor } from '../core/Game';
import { PLAYER } from '../core/Me';
import type { GameContext } from '../core/GameContext';
import { sidesOf, teamsOf } from '../config/sides';
import type { GivenOrder } from '../core/Orders';
import type { BattleSetup } from '../core/Session';
import type { Reader } from '../core/save/GameState';
import { openBattleFile, packBattle, type KeptBattle } from '../core/save/SaveFile';
import { showSaved } from '../rendering/showSaved';
import { EventBus } from '../core/EventBus';
import type { Order } from '../simulation/Commands';
import { replaceState, takeForOther } from '../twin/twin';
import type { Circle } from './Circle';
import { Clock } from './Clock';
import { keepOwnCopy, type OwnCopy } from './ownCopy';
import { Pace } from './Pace';
import type { PersonId, Way } from './RoomState';
import { plain } from './roomRules';
import { Turns, type Asked, type Entry } from './Turns';

/** What everybody needs to begin the same battle. */
export interface BattleStart {
  id: string;
  setup: BattleSetup;
  /** Who leads which side. In the campaign two people lead the same one. */
  seats: [PersonId, number][];
  names: [PersonId, string][];
}

/** Of the one who leads, many times a second. */
interface Lead {
  battle: string;
  /** The turns from..to are complete here, with these orders in them; `head` is the newest there is. */
  from: number; to: number; head: number; orders: Entry[];
  /** The last of your orders that has a turn */
  got: number;
  /** The newest number for the whole state, and its step */
  check: [step: number, hash: number] | null;
  /** The turn with which his lead began; null as long as he still listens to what the others know */
  since: number | null;
  halt: Halt;
}
/** Of everybody else */
interface Follow {
  battle: string;
  known: number; done: number;
  asks: Asked[];
  /** Loading the page, or waiting for a state */
  isReady: boolean;
  /** 0 to 1 */
  loaded: number;
}

/** Why the battle stands still, if it does: everybody is told by the one who leads. */
export interface Halt {
  /** Who has asked for a pause; 0: nobody */
  paused: PersonId;
  /** For whom the battle waits, for how many seconds more at most (0: he leads, and nobody can go on without him), and how far he has loaded, 0 to 1 */
  waits: [who: PersonId, seconds: number, loaded: number][];
  /** For whom a computer leads now */
  replaced: PersonId[];
  speed: number;
}

type Sure =
  | { battle: string; say: 'pause'; isPaused: boolean }
  | { battle: string; say: 'speed'; speed: number }
  /** Do not wait any longer. */
  | { battle: string; say: 'goOn' }
  /** I go for good: a computer leads for me. */
  | { battle: string; say: 'leave' }
  | { battle: string; say: 'state?'; why: 'differs' | 'behind' | 'new' }
  /** `since`: when the lead began in which it was taken */
  | { battle: string; say: 'state'; step: number; taken: [PersonId, number][]; bytes: number; since: number }
  /** To somebody who has just taken the lead: what I know beyond the last turns */
  | { battle: string; say: 'tail'; known: number; from: number; orders: Entry[] }
  | { battle: string; say: 'differed'; step: number }
  | { battle: string; say: 'told'; told: Told | Hand }
  /** The one whose campaign it is goes back to his map: this battle counts for nothing. */
  | { battle: string; say: 'callOff' };

/** What people tell each other beside the battle: it changes nothing in it. */
export type Told =
  | { kind: 'words'; text: string; toAllies: boolean }
  /** Look here. */
  | { kind: 'place'; x: number; z: number };

/** Whom I have in hand now, for those who lead the same side. */
export interface Hand { kind: 'chosen'; eids: number[] }

export type BattleNews =
  | { kind: 'differed'; who: PersonId } | { kind: 'leads'; who: PersonId } | { kind: 'left'; who: PersonId };

const STEP = 40;
/** ms of steps in a row after which the browser may draw a picture; more when far behind and when nobody looks */
const AT_ONCE = 24, FAR_AT_ONCE = 120, FAR = 250;
/**
 * Where the rules run in their worker: so many steps at most are on their way. Who leads makes no new turns while those of so many ms
 * are, or the battle would run away from the worker.
 */
const FAR_UNDERWAY = 30, UNDERWAY = 300;
/** ms between two messages of who follows, and of who leads while the battle stands still */
const FOLLOW_EVERY = 90, HALT_EVERY = 200;
/** ms without a word of him after which he gets less */
const QUIET = 700;
/** Letters of orders in one quick message */
const MOST_LETTERS = 6000;
/** Turns behind after which a state is quicker than playing them, and up to which somebody is with us */
const WITH_US = 75, LOST_US = 400;
/** Seconds that the others wait for somebody: each time, and in the whole battle */
const WAIT = 60, WAIT_IN_ALL = 180;
/** Who is there for so many seconds gives the others one more to wait for him. When all are used up, the battle goes on at once, and a computer takes over after so many. */
const EARNS = 6, SOON = 10;
/** Seconds with us before a computer hands a side back: on a bad line it would go to and fro */
const STEADY = 3;
/** ms in which the others tell a new leader what they know */
const ASKS_FOR = 1200, TAIL = 500;
const PIECE = 16_000;
/** Turns after the decision: so long one still sees what fell last */
const GOES_ON = 250;
/** ms: a state that was asked for comes, or is asked for again */
const STATE_COMES = 20_000;
/** ms without anybody who leads, after which who waits for a state leads with his own */
const NOBODY_ELSE = 5000;

/** What somebody has said last, whether he has a side or only watches */
interface Report { known: number; done: number; isReady: boolean; loaded: number; at: number; sentAt: number }
/** Somebody who leads a side */
interface Member { isWithUs: boolean; waitLeft: number; waited: number; /** Seconds without us, or with us again */ away: number; back: number; isWaived: boolean; isReplaced: boolean; hasLeft: boolean; hasCome: boolean }

export class Battle implements Conductor {
  readonly id: string;
  private ctx: GameContext | null = null;
  private readonly turns = new Turns();
  private readonly pace = new Pace();
  private clock: Clock | null = null;
  private readonly members = new Map<PersonId, Member>();
  private readonly reports = new Map<PersonId, Report>();
  // My own orders
  private number = 0;
  private asked: Asked[] = [];
  /** For who leads: orders that wait for the next turn */
  private waiting: Omit<Entry, 'turn'>[] = [];
  private readonly heardOf = new Map<PersonId, number>();
  private halt: Halt = { paused: 0, waits: [], replaced: [], speed: 1 };
  private passed = 0;
  private share = 0;
  /** Whose turns these are, as far as I have them, and the turn with which his lead began: mine, or that of whom I follow */
  private ledBy: PersonId = 0;
  private since = 0;
  /** Until then a new leader listens to what the others know. */
  private gathersUntil = 0;
  private tails = new Set<PersonId>();
  private head = 0;
  private checks: [number, number][] = [];
  private incoming: { from: PersonId; since: number; step: number; taken: [PersonId, number][]; bytes: number; pieces: Uint8Array[]; got: number } | null = null;
  private stateAskedAt = -Infinity;
  /** Why the state of who leads has to take the place of mine; null: it has not */
  private needs: 'differs' | 'behind' | 'new' | null = null;
  /** What I still needed when nobody was left who could give it: I ask for it again as soon as somebody leads. Until then what I have counts for me. */
  private missed: typeof this.needs = null;
  private firstState: ((saved: KeptBattle) => void) | null = null;
  /** A state is being put into the place of the running one. */
  private isPutting = false;
  private putting: Promise<void> = Promise.resolve();
  private followedAt = 0;
  private ledAt = 0;
  private tendedAt = performance.now();
  private loadedShare = 0;
  /** Decided: nobody waits for anybody any more, and soon nothing moves. */
  isOver = false;
  /** The step of the decision */
  decidedAt: number | null = null;
  private own: ReturnType<typeof keepOwnCopy> | null = null;
  /** The battle is decided; in the campaign with what its map has to know. */
  onOver: ((result: BattleResult | null) => void) | null = null;
  onCalledOff: (() => void) | null = null;
  private readonly timer: ReturnType<typeof setInterval>;
  /** Somebody went, came back, leads now, or had a battle that differed. */
  onNews: ((news: BattleNews) => void) | null = null;
  onTold: ((who: PersonId, told: Told) => void) | null = null;
  onHand: ((who: PersonId, hand: Hand) => void) | null = null;
  /** In a campaign: somebody has come for the first time while the battle runs, and leads our side too. */
  readonly onSeated: ((who: PersonId) => void)[] = [];
  /** An order of somebody else is carried out. */
  onOrder: ((who: PersonId, order: Order) => void) | null = null;
  /** For tests over a bad line */
  readonly counts = { differed: 0, states: 0, dry: 0 };

  constructor(readonly start: BattleStart, private readonly circle: Circle, isNew: boolean) {
    this.id = start.id;
    circle.canLead = false;
    for (const [person] of start.seats) this.members.set(person, newMember());
    this.hasState = isNew;
    this.timer = setInterval(() => this.tend(), 100);
  }

  /** I have the battle from its beginning, or a state of it. */
  private hasState: boolean;

  /** In a campaign: who comes later leads the same side as the others, and nobody waits for him. */
  seatAll(names: [PersonId, string][]): void {
    this.start.names = names;
    for (const [person] of names) if (!this.members.has(person)) {
      this.start.seats.push([person, 0]);
      this.members.set(person, { ...newMember(), isWaived: true });
      for (const tell of this.onSeated) tell(person);
    }
  }

  get seats(): [PersonId, number][] { return this.start.seats; }
  /** Which side I lead; null for somebody who only watches */
  get mySide(): number | null { return this.start.seats.find(([person]) => person === this.circle.me)?.[1] ?? null; }
  nameOf(person: PersonId): string { return plain(this.start.names.find(([id]) => id === person)?.[1] ?? this.namer?.(person) ?? '') || `Player ${person}`; }
  /** Somebody else leads the same side: no computer has to, when one of them is gone. */
  isShared(person: PersonId): boolean { const side = this.start.seats.find(([id]) => id === person)?.[1]; return this.start.seats.filter(([, other]) => other === side).length > 1; }
  /** For who came when the battle had begun */
  namer: ((person: PersonId) => string) | null = null;
  /** For the line that says why nothing moves */
  get standing(): Halt { return this.halt; }
  get me(): PersonId { return this.circle.me; }
  get leads(): boolean { return this.circle.leads; }
  get leader(): PersonId { return this.circle.leader; }

  /** How far somebody has loaded, 0 to 1 */
  loadedOf(person: PersonId): number { return person === this.me ? this.loadedShare : this.reports.get(person)?.loaded ?? 0; }
  /** Here I am, so far along. */
  loading(share: number): void { this.loadedShare = share; }
  /** My own line is gone: nobody is to be heard. */
  get isCutOff(): boolean { return this.circle.isCutOff; }
  isHere(person: PersonId): boolean { return this.circle.isHere(person); }
  wayTo(person: PersonId): Way | null { return this.circle.wayTo(person); }
  roundTrip(person: PersonId): number { return this.circle.lines.get(person)?.roundTrip ?? 0; }

  /** ms that my orders take until they have their turn */
  get delay(): number { return this.leads ? 0 : this.roundTrip(this.leader); }
  /** Turns that I am behind */
  get behind(): number { return this.leads || !this.ctx ? 0 : Math.max(0, this.head - this.ctx.game.getTickCount()); }

  // --- Beginning ----------------------------------------------------------------

  /** For who comes into a battle that is running: the state of it. */
  askForState(): Promise<KeptBattle> {
    return new Promise(resolve => { this.firstState = resolve; this.wantState('new'); });
  }

  /** The battle is set up here, and its clock may start as soon as all others are there. */
  take(ctx: GameContext): void {
    this.ctx = ctx;
    ctx.together = this;
    this.loadedShare = 1;
    this.circle.canLead = true;
    const battle = this;
    ctx.orders.connect({ send: order => this.send(order), due: turn => this.due(turn), get underway() { return battle.underway; } });
    ctx.game.conduct(this);
    // So the battle goes on in a tab that nobody looks at, and evenly where pictures are slow
    this.clock = new Clock(STEP / 2, () => ctx.game.beat());
    this.own = keepOwnCopy(ctx, {
      id: this.id, others: () => this.start.seats.filter(([person]) => person !== this.me).map(([person]) => this.nameOf(person)),
      gone: () => [...this.members].filter(([, { hasLeft, isReplaced }]) => hasLeft || isReplaced).map(([person]) => person),
    });
    EventBus.on('game:decided', () => this.end());
    EventBus.on('campaign:battle-over', result => this.end(result));
  }

  private due(turn: number): GivenOrder[] {
    return this.turns.due(turn).map(({ person, player, order }) => {
      if (person > 0 && person !== this.me) this.onOrder?.(person, order);
      return { player, order, isOfOther: person !== this.me };
    });
  }

  // --- Orders -------------------------------------------------------------------

  private send(order: Order): void {
    const side = this.mySide;
    if (side === null || this.isOver) return;
    const number = ++this.number;
    if (this.leads && this.gathersUntil === 0) this.waiting.push({ person: this.me, number, side, order });
    else this.asked.push({ number, order });
    if (!this.leads) this.follow();
  }

  /** My orders that no step here has carried out yet */
  private get underway(): Order[] {
    const done = this.ctx?.game.getTickCount() ?? 0;
    return [...this.turns.of(this.me, done), ...this.waiting.filter(({ person }) => person === this.me), ...this.asked.filter(({ number }) => number > this.turns.lastOf(this.me))].map(({ order }) => order);
  }

  /** My orders that he who leads now never heard of. One of them was missing, and he took none of mine for the rest of the battle. */
  private askOnceMore(orders: readonly { person: PersonId; number: number; order: Order }[]): void {
    const again = orders.filter(({ person, number }) => person === this.me && !this.asked.some(one => one.number === number));
    this.asked = [...this.asked, ...again.map(({ number, order }) => ({ number, order }))].sort((a, b) => a.number - b.number);
  }

  /** What whoever leads adds himself, for the side of somebody else */
  private decree(side: number, order: Order): void { this.waiting.push({ person: 0, number: 0, side, order }); }

  // --- The clock ----------------------------------------------------------------

  get isPaused(): boolean { return this.halt.paused !== 0 || this.halt.waits.length > 0; }
  get speed(): number { return this.halt.speed; }
  pause(isPaused: boolean): void {
    this.hasPaused = isPaused;
    this.ask({ battle: this.id, say: 'pause', isPaused });
  }
  /** Said so last; whoever leads may not have heard it yet. */
  private hasPaused = false;
  setSpeed(speed: number): void { this.ask({ battle: this.id, say: 'speed', speed }); }
  goOn(): void { this.ask({ battle: this.id, say: 'goOn' }); }

  /** To who leads, and if that is me: to myself. */
  private ask(what: Sure): void {
    if (this.leads) this.hearSure(this.me, what);
    else this.circle.sure(this.leader, what);
  }

  advance(elapsed: number, step: (late: number | null) => void): number {
    if (!this.ctx || !this.hasState) return 0;
    if (this.isPutting) return this.share;
    this.lookAtChecks();
    if (this.leads) this.advanceAsLeader(elapsed, step);
    else this.advanceAsFollower(elapsed, step);
    return this.share;
  }

  /** May another step be taken before the browser draws? */
  private mayGoOn(until: number, underway: number): boolean { const { game } = this.ctx!; return performance.now() < until && game.given - game.over < underway; }

  private advanceAsLeader(elapsed: number, step: (late: number | null) => void): void {
    const { game } = this.ctx!, { turns } = this;
    // Who is cut off goes no further: the others may have another one who leads
    if (this.gathersUntil > 0 || this.circle.isCutOff) return;
    // After taking the lead: first what the one before has said
    const end = performance.now() + AT_ONCE;
    while (game.given < turns.known && this.mayGoOn(end, FAR_UNDERWAY)) this.run(step, null);
    if (game.given < turns.known || this.isPaused || this.decidedAt !== null && turns.known >= this.decidedAt + GOES_ON) return;
    this.passed += elapsed * this.speed;
    const before = turns.known, underway = 2 + UNDERWAY * this.speed / STEP;
    while (this.passed >= STEP) {
      if (!this.mayGoOn(end, underway)) { this.passed = STEP * 0.99; break; }
      this.passed -= STEP;
      turns.add(this.waiting.splice(0));
      this.run(step, this.passed / this.speed);
    }
    this.share = this.passed / STEP;
    if (turns.known > before) this.lead();
  }

  private advanceAsFollower(elapsed: number, step: (late: number | null) => void): void {
    const { game } = this.ctx!, { turns, pace } = this;
    const inHand = turns.known - game.given, due = pace.steps(elapsed, inHand, this.speed), isHurried = due === Infinity;
    const end = performance.now() + (inHand > FAR || document.hidden ? FAR_AT_ONCE : AT_ONCE);
    for (let steps = Math.min(due, inHand); steps > 0 && this.mayGoOn(end, FAR_UNDERWAY); steps--) this.run(step, isHurried ? null : (steps - 1 + pace.share) * STEP / this.speed);
    this.share = pace.share;
  }

  private run(step: (late: number | null) => void, late: number | null): void {
    step(late);
    this.lookAtChecks();
  }

  private lookAtChecks(): void {
    const { over } = this.ctx!.game;
    while (this.checks.length && this.checks[0][0] <= over) this.compare(this.checks.shift()!);
  }

  /** Is my battle still the same as the one of who leads? */
  private compare([step, hash]: [number, number]): void {
    const mine = this.ctx!.hashTracker.getHash(step);
    if (mine === null || mine === hash || this.leads || this.needs) return;
    console.warn(`The battle differs in step ${step}: ${mine} here, ${hash} at ${this.nameOf(this.leader)}`);
    this.counts.differed++;
    this.wantState('differs');
  }

  // --- Leading ------------------------------------------------------------------

  /** Called by the room: somebody else leads now, or I do. */
  leaderChanged(): void {
    this.checks = [];
    this.incoming = null;
    this.stateAskedAt = -Infinity;
    if (this.circle.leader === 0) return;
    this.onNews?.({ kind: 'leads', who: this.leader });
    if (!this.leads) {
      // What I gave while I led and what had no turn yet goes to whoever leads now. The others ask him again for theirs
      this.askOnceMore(this.waiting);
      this.waiting = [];
      const tail = this.turns.after(Math.max(this.turns.first - 1, this.turns.known - TAIL));
      if (this.ctx && tail && !this.needs) this.circle.sure(this.leader, { battle: this.id, say: 'tail', known: this.turns.known, from: Math.max(this.turns.first, this.turns.known - TAIL + 1), orders: tail.entries } satisfies Sure);
      return;
    }
    if (!this.hasState) return;
    this.needs = null;
    // I had played on for the eye and waited for a state that nobody can give any more: now this is the battle, and the turns go on from here
    if (this.played > this.turns.known) this.turns.begin(this.played, this.turns.takenOfAll);
    this.gathersUntil = performance.now() + ASKS_FOR;
    this.tails.clear();
    for (const member of this.members.values()) member.isWithUs = member.hasCome;
  }

  /** The others have said what they know: from here on I make the turns. */
  private beginLeading(): void {
    this.gathersUntil = 0;
    this.missed = null;
    // Who was only silent for a while and leads again has made all turns since his first lead: one who led meanwhile, and had others, would not hear of it
    if (this.ledBy !== this.me) this.since = this.turns.known;
    this.ledBy = this.me;
    this.head = this.turns.known;
    this.passed = 0;
    const done = this.turns.lastOf(this.me), side = this.mySide;
    if (side !== null) for (const { number, order } of this.asked) if (number > done) this.waiting.push({ person: this.me, number, side, order });
    this.asked = [];
    this.heardOf.clear();
    // For whom a computer leads already nobody waits again, and for the others only as long as they had left
    for (const [id, member] of this.members) {
      member.isReplaced = this.halt.replaced.includes(id);
      member.isWaived = member.isReplaced || member.hasLeft;
    }
    for (const [id, seconds] of this.halt.waits) this.members.get(id)!.waitLeft = Math.min(this.members.get(id)!.waitLeft, seconds);
  }

  /** Somebody has opened the link again. */
  welcome(id: PersonId): void {
    const member = this.members.get(id);
    if (member) member.hasLeft = false;
    this.reports.delete(id);
  }

  private lead(): void {
    const { turns, circle, ctx } = this, now = performance.now();
    this.ledAt = now;
    this.head = turns.known;
    const check = ctx?.checks[ctx.checks.length - 1] ?? null;
    for (const id of circle.others) {
      const report = this.reports.get(id), isListening = report !== undefined && report.isReady && now - report.at < QUIET;
      // Who loads his page, waits for a state or is not to be heard gets no orders again and again that he cannot use
      if (!isListening && report && now - report.sentAt < HALT_EVERY) continue;
      if (report) report.sentAt = now;
      const known = isListening ? Math.min(report.known, turns.known) : turns.known, next = turns.after(known, MOST_LETTERS);
      circle.quick(id, {
        battle: this.id, from: known + 1, to: next?.to ?? 0, head: turns.known, orders: next?.entries ?? [], got: turns.lastOf(id), check, since: this.gathersUntil > 0 ? null : this.since, halt: this.halt,
      } satisfies Lead);
    }
  }

  private follow(): void {
    if (this.leads || this.leader === 0) return;
    this.followedAt = performance.now();
    this.circle.quick(this.leader, {
      battle: this.id, known: this.hasState ? this.turns.known : 0, done: this.ctx?.game.getTickCount() ?? 0, asks: this.asked.slice(0, 40), isReady: this.ctx !== null && this.hasState, loaded: this.loadedShare,
    } satisfies Follow);
  }

  // --- Hearing ------------------------------------------------------------------

  hearQuick(from: PersonId, content: unknown): void {
    if (typeof content !== 'object' || content === null || (content as { battle?: string }).battle !== this.id) return;
    if ('asks' in content) this.hearFollower(from, content as Follow);
    else if (from === this.leader && !this.leads) this.hearLeader(content as Lead);
  }

  private hearFollower(from: PersonId, { known, done, asks, isReady, loaded }: Follow): void {
    this.reports.set(from, { known, done, isReady, loaded, at: performance.now(), sentAt: this.reports.get(from)?.sentAt ?? 0 });
    if (!this.leads || this.gathersUntil > 0) return;
    const side = this.start.seats.find(([person]) => person === from)?.[1];
    if (side === undefined) return;
    let last = Math.max(this.turns.lastOf(from), this.heardOf.get(from) ?? 0);
    for (const { number, order } of asks) {
      // He sends all that has no turn yet, the oldest first: what is missing before it is lost for good, and nothing to wait for
      if (!(number > last) || typeof order?.type !== 'string') continue;
      last = number;
      this.waiting.push({ person: from, number, side, order });
    }
    this.heardOf.set(from, last);
  }

  private hearLeader({ from, to, head, orders, got, check, since, halt }: Lead): void {
    this.halt = halt;
    this.head = head;
    if (!this.hasState) return;
    if (this.missed) this.wantState(this.missed);
    // Of one person a later beginning is a new lead. Of another one each is: he may have begun before me
    if (since !== null && (this.ledBy !== this.leader || since > this.since)) {
      this.ledBy = this.leader;
      this.since = since;
      if (since < this.turns.known) {
        // The one before had said more than the one who leads now has heard
        this.askOnceMore(this.turns.of(this.me, since));
        this.turns.cut(since);
        // Nothing was wrong: what I have played since then never counted
        if (this.played > since) this.wantState('behind');
      }
    }
    if (to > 0) this.turns.learn(from, to, orders);
    this.asked = this.asked.filter(({ number }) => number > got);
    this.number = Math.max(this.number, got);
    // He knows nothing of what comes next for me
    if (to === 0 && from === this.turns.known + 1 && head > this.turns.known && !this.needs) this.wantState('behind');
    // While another state takes the place of mine, my numbers are still those of before. And as long as he has not said where his lead begins, I may have turns that he never heard of
    if (!check || since === null || !this.ctx || this.needs || this.isPutting) return;
    if (check[0] <= this.ctx.game.over) this.compare(check);
    else if (this.checks[this.checks.length - 1]?.[0] !== check[0]) this.checks.push(check);
  }

  hearSure(from: PersonId, content: unknown): void {
    if (content instanceof Uint8Array) { this.hearPiece(content); return; }
    if (typeof content !== 'object' || content === null || (content as Sure).battle !== this.id) return;
    const what = content as Sure, member = this.members.get(from);
    switch (what.say) {
      case 'pause': this.halt = { ...this.halt, paused: what.isPaused ? from : 0 }; return;
      case 'speed': if ([0.5, 1, 1.5, 2, 3].includes(what.speed)) this.halt = { ...this.halt, speed: what.speed }; return;
      case 'goOn': for (const [who] of this.halt.waits) this.members.get(who)!.isWaived = true; return;
      case 'leave': if (member) { member.hasLeft = member.isWaived = true; this.onNews?.({ kind: 'left', who: from }); } return;
      case 'state?': void this.giveState(from).catch(error => console.error('No state for the others:', error)); return;
      case 'state': if (!this.leads) this.incoming = { ...what, from, pieces: [], got: 0 }; return;
      case 'tail':
        // Later it is too late: my own turns have followed
        if (this.leads && this.gathersUntil > 0) this.turns.learn(what.from, what.known, what.orders);
        this.tails.add(from);
        return;
      case 'told':
        if (isHand(what.told)) this.onHand?.(from, what.told);
        else if (isTold(what.told)) this.onTold?.(from, what.told);
        return;
      case 'callOff': this.calledOff(); return;
      case 'differed': this.onNews?.({ kind: 'differed', who: from });
    }
  }

  // --- States -------------------------------------------------------------------

  /** What I have is not the battle of the others: until their state is here I go on only for the eye, and must not lead. */
  private wantState(why: 'differs' | 'behind' | 'new'): void {
    // Without any state nobody leads, whoever takes me for the leader just now
    if (this.leads && this.hasState) return;
    this.needs = why;
    this.missed = null;
    this.checks = [];
    this.circle.canLead = false;
    this.askAgain();
  }

  private askAgain(): void {
    const now = performance.now();
    if (!this.needs || this.leads || this.leader === 0 || this.incoming || now - this.stateAskedAt < STATE_COMES) return;
    this.stateAskedAt = now;
    this.circle.sure(this.leader, { battle: this.id, say: 'state?', why: this.needs } satisfies Sure);
  }

  private readerFor(person: PersonId): Reader {
    const side = this.start.seats.find(([id]) => id === person)?.[1];
    return side !== undefined && side === this.mySide ? 'same side' : 'other side';
  }

  private async giveState(to: PersonId): Promise<void> {
    if (!this.ctx || !this.hasState || !this.leads) return;
    const saved = await takeForOther(this.ctx, this.readerFor(to)), step = saved.info.tick, taken = this.turns.takenUpTo(step);
    const file = await packBattle(saved);
    this.counts.states++;
    this.circle.sure(to, { battle: this.id, say: 'state', step, taken, bytes: file.length, since: this.since } satisfies Sure);
    for (let at = 0; at < file.length; at += PIECE) this.circle.sure(to, file.subarray(at, at + PIECE));
  }

  private hearPiece(piece: Uint8Array): void {
    const { incoming } = this;
    if (!incoming) return;
    incoming.pieces.push(piece);
    incoming.got += piece.length;
    if (incoming.got < incoming.bytes) return;
    this.incoming = null;
    // One after the other: in the worker of the rules it takes a while, and another one may come meanwhile
    this.putting = this.putting.then(() => this.putState(incoming)).catch(error => { console.error('The state cannot be used:', error); this.stateAskedAt = -Infinity; });
  }

  private async putState({ from, since, step, taken, bytes, pieces }: NonNullable<Battle['incoming']>): Promise<void> {
    const file = new Uint8Array(bytes);
    let at = 0;
    for (const piece of pieces) { file.set(piece, at); at += piece.length; }
    const saved = await openBattleFile(file), why = this.needs ?? this.missed;
    // Meanwhile nobody else was there to lead, and my own battle has gone on; or I have got one already
    if (this.leads || !why) return;
    this.needs = this.missed = null;
    this.turns.begin(step, taken);
    this.ledBy = from;
    this.since = since;
    this.number = Math.max(this.number, this.turns.lastOf(this.me));
    this.asked = this.asked.filter(({ number }) => number > this.turns.lastOf(this.me));
    this.checks = [];
    this.stateAskedAt = -Infinity;
    this.hasState = true;
    if (this.firstState) {
      this.firstState(saved);
      this.firstState = null;
      return;
    }
    const { ctx } = this;
    if (!ctx) return;
    this.circle.canLead = true;
    const { selectionManager } = ctx, chosen = selectionManager.getSelectedEntities().map(eid => [eid, UnitType.id[eid]]);
    this.isPutting = true;
    try { await replaceState(ctx, saved); } finally { this.isPutting = false; }
    ctx.effectsManager.finds.clear();
    await ctx.unitRenderer.beginAgain(ctx.game.getWorld());
    // Whom somebody else had chosen is in the state as well
    Selectable.selected.fill(0);
    selectionManager.select(chosen.filter(([eid, type]) => UnitType.id[eid] === type && Owner.playerId[eid] === PLAYER && Health.current[eid] > 0).map(([eid]) => eid));
    showSaved(ctx, PLAYER);
    // Who was only late is with the others again, and nothing was wrong
    if (why !== 'differs') return;
    this.circle.tellAll({ battle: this.id, say: 'differed', step } satisfies Sure);
    this.onNews?.({ kind: 'differed', who: this.me });
  }

  // --- Who is there ---------------------------------------------------------------

  private tend(): void {
    const now = performance.now(), passed = Math.min(1, (now - this.tendedAt) / 1000);
    this.tendedAt = now;
    if (!this.leads) {
      if (now - this.followedAt > FOLLOW_EVERY) this.follow();
      // Who leads is gone as well: what I have is the best that is left
      if (this.needs && this.ctx && this.circle.leaderlessFor > NOBODY_ELSE) { this.missed = this.needs; this.needs = null; this.circle.canLead = true; }
      this.askAgain();
      return;
    }
    if (this.gathersUntil > 0 && (now > this.gathersUntil || this.circle.others.every(id => this.tails.has(id) || !this.members.get(id)?.hasCome))) this.beginLeading();
    if (this.gathersUntil === 0 && this.ctx && !this.circle.isCutOff) this.lookWhoIsThere(passed);
    if (!this.ctx) this.halt = { ...this.halt, waits: [[this.me, 0, this.loadedShare]] };
    if (now - this.ledAt > HALT_EVERY) this.lead();
  }

  private lookWhoIsThere(passed: number): void {
    const waits: Halt['waits'] = [], replaced: PersonId[] = [];
    for (const [id, member] of this.members) {
      if (id === this.me) { member.isWithUs = member.hasCome = true; if (member.isReplaced) this.giveBack(id, member); continue; }
      const report = this.reports.get(id), behind = this.turns.known - (report?.done ?? 0), was = member.isWithUs;
      member.isWithUs = !member.hasLeft && this.circle.isHere(id) && report?.isReady === true && behind < (was ? LOST_US : WITH_US);
      if (member.isWithUs) {
        member.hasCome = true;
        member.isWaived = false;
        member.away = 0;
        member.back += passed;
        member.waited = Math.max(0, member.waited - passed / EARNS);
        member.waitLeft = Math.min(WAIT, WAIT_IN_ALL - member.waited);
        if (!member.isReplaced) continue;
        if (member.back >= STEADY) { this.giveBack(id, member); continue; }
      } else {
        // Who is beaten has nothing left that anybody would have to lead
        if (this.ctx!.victorySystem.isBeaten(this.sideOf(id))) continue;
        member.back = 0;
        member.away += passed;
        // Once it has begun, nothing is lost without him where somebody else leads the same side
        const isMissed = this.turns.known === 0 || !this.isLedBySomebody(id);
        if (isMissed && !member.isWaived && !this.isOver && member.waitLeft > 0) {
          member.waitLeft -= passed;
          member.waited += passed;
          waits.push([id, Math.ceil(member.waitLeft), report?.loaded ?? 0]);
          continue;
        }
        if (!member.isReplaced && !member.isWaived && !member.hasLeft && member.away < SOON) continue;
        if (!member.isReplaced) {
          member.isReplaced = true;
          if (!this.isLedBySomebody(id)) this.decree(this.sideOf(id), { type: 'computerLeads' });
        }
      }
      if (!this.isLedBySomebody(id)) replaced.push(id);
    }
    this.halt = { ...this.halt, waits, replaced };
  }

  private giveBack(id: PersonId, member: Member): void {
    member.isReplaced = false;
    this.decree(this.sideOf(id), { type: 'personLeads' });
  }

  private sideOf(id: PersonId): number { return this.start.seats.find(([person]) => person === id)![1]; }

  /** Two people may lead one side. */
  private isLedBySomebody(id: PersonId): boolean {
    const side = this.sideOf(id);
    return this.start.seats.some(([person, other]) => other === side && person !== id && !this.members.get(person)!.isReplaced);
  }

  /** To everybody, or to those who fight on the side of the same team. Nobody has to answer, and who leads has nothing to do with it. */
  tell(told: Told | Hand): void {
    const team = (person: PersonId): number | undefined => { const side = this.start.seats.find(([id]) => id === person)?.[1]; return side === undefined ? undefined : teamsOf(sidesOf(this.start.setup.house))[side]; };
    const mayHear = (id: PersonId): boolean => isHand(told) ? this.start.seats.some(([person, side]) => person === id && side === this.mySide) : told.kind === 'words' && !told.toAllies || team(id) === team(this.me);
    for (const id of isHand(told) ? this.circle.others : this.circle.met) if (mayHear(id)) this.circle.sure(id, { battle: this.id, say: 'told', told } satisfies Sure);
  }

  // --- The end ------------------------------------------------------------------

  private end(result: BattleResult | null = null): void {
    if (this.isOver) return;
    this.isOver = true;
    this.decidedAt = this.ctx?.game.getTickCount() ?? 0;
    this.own?.end();
    this.onOver?.(result);
  }

  /** Everybody goes back to the map. */
  callOff(): void {
    this.circle.tellAll({ battle: this.id, say: 'callOff' } satisfies Sure);
    this.calledOff();
  }

  private calledOff(): void {
    this.end();
    this.onCalledOff?.();
  }

  /** Until all who are with us have seen as much as I have: who leads may not go before. So many ms at most. */
  async allHaveSeen(patience: number): Promise<void> {
    const step = this.ctx?.game.getTickCount() ?? 0, until = performance.now() + patience;
    const isWaiting = (): boolean => this.leads && this.circle.others.some(id => { const report = this.reports.get(id); return report?.isReady === true && report.done < step; });
    do await new Promise(done => setTimeout(done, 100)); while (isWaiting() && performance.now() < until);
  }

  /** Nobody has the battle any more, but this browser has kept it: I go on from there, and the others take it from me. */
  takeOwnCopy({ saved, gone }: OwnCopy): void {
    this.halt = { ...this.halt, replaced: gone };
    this.turns.begin(saved.info.tick, []);
    this.ledBy = this.me;
    this.since = this.head = saved.info.tick;
    this.hasState = true;
    this.needs = null;
    this.firstState?.(saved);
    this.firstState = null;
  }

  /** Steps that I have played, or told the rules to play */
  get played(): number { return this.ctx?.game.given ?? 0; }

  /** I came into a running battle, and nobody has sent me its state yet. */
  get waitsForState(): boolean { return this.firstState !== null; }

  /** I go, and the others need not wait for me. */
  async leave(): Promise<void> {
    // My pause goes with me
    if (this.halt.paused === this.me || this.halt.paused === 0 && this.hasPaused) this.pause(false);
    // I may want to come back when nobody is there any more
    if (!this.isOver) await this.own?.now();
    this.circle.tellAll({ battle: this.id, say: 'leave' } satisfies Sure);
    await new Promise(done => setTimeout(done, 150));
  }

  stop(): void {
    clearInterval(this.timer);
    this.clock?.stop();
  }
}

const newMember = (): Member => ({ isWithUs: false, waitLeft: WAIT, waited: 0, away: 0, back: 0, isWaived: false, isReplaced: false, hasLeft: false, hasCome: false });

const MOST_CHOSEN = 400;
function isHand(told: unknown): told is Hand {
  if (typeof told !== 'object' || told === null) return false;
  const { kind, eids } = told as Record<string, unknown>;
  return kind === 'chosen' && Array.isArray(eids) && eids.length <= MOST_CHOSEN && eids.every(Number.isInteger);
}

const LONGEST_WORDS = 200;
/** It comes from somebody else's browser. */
function isTold(told: unknown): told is Told {
  if (typeof told !== 'object' || told === null) return false;
  const { kind, text, x, z } = told as Record<string, unknown>;
  return kind === 'words' ? typeof text === 'string' && text.length <= LONGEST_WORDS : kind === 'place' && Number.isFinite(x) && Number.isFinite(z);
}
