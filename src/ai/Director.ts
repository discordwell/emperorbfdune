import { isForSale } from '../config/UnitDefs';
import { simRng } from '../utils/DeterministicRNG';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Matter } from './Army';
import type { Kind } from './Book';
import { LEFT_ALONE, MINUTE } from './Skill';
import { VENTURES } from './ventures';
import { isFit, type Staff, type Venture, type VentureKind } from './ventures/Venture';

const T = TILE_SIZE;
/** So near to an enemy he is seen, and so far from every building of his own he is out. */
const MEETS = 13 * T, OUT = 28 * T;
/** So long he waits for those who are still being trained, and after that for nobody */
const GATHERS = 0.8, GIVES_UP = 1.6;
/** What he has just done he likes only so much, and after so many minutes as much as ever. */
const STALE = 0.15, FRESH_AFTER = 6;
/** One more for each so much that he has seen of the enemy's army lately, up to so many times as many. */
const ANSWERS = 9000, MOST_TIMES = 2;
/** Dearer units are bought for a venture only by whoever has so many times their price. */
const RICH = 2.5, CHEAP = 900;

/** Whoever slips out of his base does not wait as long for the next time. */
const HASTE = 0.3;
/** So large a part of a crew that does nothing else has to be there. */
const MOST_OF = 0.6;
/** So much stays in the bank when a crew is hired. */
const SPARE = 300;

/** What he is preparing: `promised` are those who wait for it and defend the base meanwhile, `crew` the names when it has to be just these */
interface Plan { kind: string; since: number; count: number; crew: string[] | null; promised: number[] }

/** On the way out and away nobody has to look after them, but on the last stretch: the fast ones had driven past their target before he looked again. */
const isPressing = ({ stage, way, leg }: Venture): boolean => stage === 'go' ? leg >= way.length - 2 : stage !== 'home' && stage !== 'away';

/**
 * Sees to it that something happens all the time: when none of his has met the enemy for a while, he undertakes something with a few men, now this, now
 * that, as his house likes it. They are bought for it, beside the army, out of what would only lie in his bank.
 */
export class Director {
  private running: Venture[] = [];
  private plan: Plan | null = null;
  /** When one of his last met the enemy away from his own base, and when the last venture began */
  private stirred = 0;
  private begun = 0;
  /** When he last did what */
  private done = new Map<string, number>();

  /** `likes`: how much his house likes each venture */
  constructor(private staff: Staff, private likes: Record<string, number>) {}

  think(step: number): void {
    this.prepare(step);
    for (const venture of [...this.running]) this.lead(venture, step);
  }

  /** The same, one thing at a time */
  matters(step: number): Matter[] {
    this.sortOut();
    return [
      { key: 'ventures', pressing: false, see: () => this.prepare(step) },
      ...this.running.map(venture => ({ key: venture, pressing: isPressing(venture), see: () => this.lead(venture, step) })),
    ];
  }

  /** Worth of those who are out on ventures or wait for one: they are beside the army and do not count against its limit. */
  get worth(): number { return this.staff.roster.worth(this.units); }
  get count(): number { return this.units.length; }
  private get units(): number[] { const fighters = new Set(this.staff.roster.fighters); return [...this.running.flatMap(venture => venture.units), ...this.staff.army.promised].filter(eid => fighters.has(eid)); }

  /** His ventures whose crews do nothing else */
  private get standing(): VentureKind[] { return Object.keys(this.likes).map(name => VENTURES.get(name)!).filter(kind => kind.every !== undefined); }

  /** The step from which on he thinks of it */
  private beginsAt({ from, razes }: VentureKind): number {
    const { ventures } = this.staff.skill;
    return Math.max(from * ventures.from, razes ? ventures.razes : 0) * MINUTE;
  }

  /** Who is still missing in a crew that does nothing else: he is bought before others, and saved for. */
  lacks(step: number): string | undefined {
    const { staff } = this, { skill, roster } = staff;
    return this.standing.filter(kind => step > this.beginsAt(kind) - MINUTE).flatMap(kind => this.missing(kind.crew!(staff, skill.ventures.size), roster.helpers))
      .find(name => staff.ctx.productionSystem.canBuild(staff.player, name, false));
  }

  /** Whom the next venture still lacks, for Economy: the best for it that can be had now, one for each place */
  wishes(money: number): string[] {
    if (!this.plan) return [];
    if (this.plan.crew) return [...new Set(this.missing(this.plan.crew, this.plan.promised))];
    const kind = VENTURES.get(this.plan.kind)!, missing = this.plan.count - this.plan.promised.length, best = this.bestFor(kind, money);
    return best ? Array.from({ length: Math.min(2, missing) }, () => best.name) : [];
  }

  private bestFor(venture: VentureKind, money: number): Kind | null {
    const { ctx, player, house, subhouse, book } = this.staff;
    let best: Kind | null = null, bestScore = 0;
    for (const def of ctx.gameRules.units.values()) {
      if (!isForSale(def) || !(def.name.startsWith(house) || (subhouse && def.name.startsWith(subhouse))) || (def.cost > CHEAP && money < def.cost * RICH)) continue;
      const kind = book.named(def.name), score = venture.suits!(kind, this.staff) * simRng.float(0.7, 1.3);
      if (score > bestScore && ctx.productionSystem.canBuild(player, def.name, false)) { best = kind; bestScore = score; }
    }
    return best;
  }

  /** Who of such a crew is not among these, in its order */
  private missing(crew: string[], present: number[]): string[] {
    const here = present.map(eid => this.staff.book.of(eid).name);
    return crew.filter(name => { const at = here.indexOf(name); if (at >= 0) here.splice(at, 1); return at < 0; });
  }

  /** Could this crew be together soon: everybody is here already, or can be had for what lies in the bank? */
  private canHire(crew: string[]): boolean {
    const { ctx, player, book } = this.staff, missing = this.missing(crew, this.spare());
    return crew.length > 0 && missing.every(name => ctx.productionSystem.canBuild(player, name, false))
      && missing.reduce((sum, name) => sum + book.named(name).cost, this.slipsOut ? 0 : SPARE) <= ctx.harvestSystem.getSolaris(player);
  }

  /** Is there somebody for this whom he can have trained? Whoever slips out of an overrun base has no time to save up for him. */
  private canTrain(kind: VentureKind): boolean {
    const { ctx, player } = this.staff, best = this.bestFor(kind, Infinity);
    return best !== null && (!this.slipsOut || best.cost <= ctx.harvestSystem.getSolaris(player));
  }

  // --- What comes next ---

  private prepare(step: number): void {
    this.sortOut();
    const { skill, army, ctx, player } = this.staff;
    if (this.isMeeting()) this.stirred = step;
    if (army.mood === 'defensive') { this.drop(); return; }
    for (const kind of this.standing) this.sendStanding(kind, step);
    // Who slips away when the enemy comes does not think of what he had planned before
    if (this.plan && this.slipsOut && !VENTURES.get(this.plan.kind)!.slips) this.drop();
    if (this.plan) { this.gather(step); return; }
    const rich = skill.answers > 0 ? Math.min(2, Math.floor(ctx.harvestSystem.getSolaris(player) / LEFT_ALONE)) : 0, pause = skill.ventures.quiet * (this.slipsOut ? HASTE : 1) / (1 + rich);
    if (skill.ventures.most + rich <= this.running.filter(venture => VENTURES.get(venture.kind)!.every === undefined).length || step - Math.max(this.stirred, this.begun) < pause * MINUTE) return;
    const kind = this.choose(step);
    if (!kind) return;
    const seen = [...this.staff.sight.enemies.values()].reduce((sum, e) => sum + (e.kind.unit && e.kind.armed ? e.kind.cost : 0), 0);
    const [least, most] = kind.size, times = Math.min(MOST_TIMES, 1 + seen / ANSWERS) * skill.ventures.size, crew = kind.crew?.(this.staff, times) ?? null;
    this.plan = { kind: kind.name, since: step, count: crew?.length ?? Math.max(1, Math.round((least + (most - least) * simRng.random()) * times)), crew, promised: [] };
    this.gather(step);
  }

  /** Whoever goes with no wave goes as soon as most of them are there, whatever else happens. */
  private sendStanding(kind: VentureKind, step: number): void {
    const { staff } = this, { skill, army, book } = staff, crew = kind.crew!(staff, skill.ventures.size);
    if (step < this.beginsAt(kind) || step - (this.done.get(kind.name) ?? -Infinity) < kind.every! * skill.ventures.quiet * MINUTE || this.running.some(venture => venture.kind === kind.name)) return;
    const ready = army.freeHelpers().filter(eid => crew.includes(book.of(eid).name) && isFit(eid) && !staff.ctx.rearmingAircraft.has(eid)).slice(0, crew.length);
    // While the enemy stands in his base nobody waits for another one: his own is empty
    if (ready.length >= (army.inDanger ? 1 : crew.length * MOST_OF) && kind.wants(staff, step) > 0) this.send(kind, ready, step);
  }

  /** One of his stands before the enemy somewhere else than in his own base. */
  private isMeeting(): boolean {
    const { roster, sight, army } = this.staff;
    return [...this.running.map(venture => venture.units), ...army.parties()].some(units => {
      if (units.length === 0) return false;
      const at = roster.middle(units);
      return roster.buildings.every(b => Math.hypot(b.x - at.x, b.z - at.z) > OUT) && sight.around(at.x, at.z, MEETS, 50).some(e => sight.isVisible(e));
    });
  }

  private choose(step: number): VentureKind | null {
    const { staff } = this, marks: { kind: VentureKind; score: number }[] = [];
    for (const [name, likes] of Object.entries(this.likes)) {
      const kind = VENTURES.get(name)!;
      if (step < this.beginsAt(kind) || this.running.some(venture => venture.kind === name) || (this.slipsOut ? !kind.slips : kind.slips === 'only') || kind.every !== undefined) continue;
      const since = (step - (this.done.get(name) ?? -Infinity)) / MINUTE, fresh = Math.min(1, STALE + since / FRESH_AFTER);
      const score = likes * fresh * kind.wants(staff, step);
      if (score > 0 && (kind.crew ? this.canHire(kind.crew(staff, staff.skill.ventures.size)) : this.fit(kind).length > 0 || this.canTrain(kind))) marks.push({ kind, score });
    }
    let roll = simRng.random() * marks.reduce((sum, { score }) => sum + score, 0);
    return (marks.find(({ score }) => (roll -= score) < 0) ?? marks[0])?.kind ?? null;
  }

  /** The enemy stands in his base, and his house has something for that. */
  private get slipsOut(): boolean { return this.staff.army.inDanger && Object.keys(this.likes).some(name => VENTURES.get(name)!.slips); }

  /** Everybody without a task who is not badly hit, also those without a weapon */
  private spare(): number[] { return [...this.staff.army.free(), ...this.staff.army.freeHelpers()].filter(isFit); }

  /** Those without a task who suit, the best first */
  private fit(venture: VentureKind): number[] {
    const { staff } = this, suits = (eid: number) => venture.suits!(staff.book.of(eid), staff);
    return staff.army.free().filter(eid => suits(eid) > 0 && isFit(eid)).sort((a, b) => suits(b) - suits(a) || a - b);
  }

  // --- From the plan to the venture ---

  private gather(step: number): void {
    const { plan, staff } = this, kind = VENTURES.get(plan!.kind)!, waited = (step - plan!.since) / MINUTE;
    const { promised, count, crew } = plan!, [least] = kind.size, promise = (eid: number) => { promised.push(eid); staff.army.promised.add(eid); };
    if (crew) {
      const spare = this.spare();
      for (const name of this.missing(crew, promised)) {
        const at = spare.findIndex(eid => staff.book.of(eid).name === name);
        if (at >= 0) promise(spare.splice(at, 1)[0]);
      }
    } else for (const eid of this.fit(kind)) if (promised.length < count) promise(eid);
    if (staff.army.inDanger && !kind.slips) { if (waited > GIVES_UP * 2) this.drop(); return; } // they are needed here
    const isReady = promised.length >= least && (!crew || this.missing(crew.slice(0, 1), promised).length === 0);
    if (promised.length < count && !(isReady && (this.slipsOut || waited >= GATHERS))) { if (waited > GIVES_UP) this.drop(); return; }
    this.drop();
    this.send(kind, promised, step);
  }

  private send(kind: VentureKind, units: number[], step: number): void {
    const { staff } = this, aim = kind.aim(staff, units, step);
    this.done.set(kind.name, step);
    if (!aim) return;
    for (const eid of units) staff.army.promised.delete(eid);
    staff.army.lend(units);
    const way = aim.way ?? staff.ways.to(aim);
    this.begun = step;
    this.running.push({
      kind: kind.name, units, stage: 'go', stageSince: step, goal: { x: aim.x, z: aim.z }, target: aim.target ?? -1, startWorth: staff.roster.worth(units),
      memo: {}, way, leg: Math.min(1, Math.max(0, way.length - 1)), ordered: -1, since: step,
    });
    staff.note({ kind: 'venture', act: kind.name, text: `sends ${staff.army.describe(units)} ${kind.text} ${aim.name} at ${Math.round(aim.x / T)},${Math.round(aim.z / T)}`, units: units.length });
  }

  private drop(): void {
    for (const eid of this.plan?.promised ?? []) this.staff.army.promised.delete(eid);
    this.plan = null;
  }

  private sortOut(): void {
    const { roster, army } = this.staff, lives = (eid: number) => roster.owns(eid);
    for (const venture of this.running) for (const party of [venture, ...venture.parties ?? []]) party.units = party.units.filter(lives);
    this.running = this.running.filter(venture => venture.units.length > 0);
    for (const eid of army.promised) if (!lives(eid)) army.promised.delete(eid);
    if (this.plan) this.plan.promised = this.plan.promised.filter(lives);
  }

  private lead(venture: Venture, step: number): void {
    for (const party of [venture, ...venture.parties ?? []]) party.units = party.units.filter(eid => this.staff.roster.owns(eid));
    if (venture.units.length > 0 && VENTURES.get(venture.kind)!.lead(this.staff, venture, step)) return;
    this.running = this.running.filter(other => other !== venture);
    this.staff.army.giveBack(venture.units);
  }
}
