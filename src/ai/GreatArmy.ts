import { EventBus } from '../core/EventBus';
import { Health } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';
import { Army, NONE, place, valueOf, type Squad } from './Army';
import { Force } from './Book';
import type { Point } from './Ground';
import type { Sighting } from './Sight';
import { MINUTE } from './Skill';

const T = TILE_SIZE;
/** Units that go together as one group: as many as an order can find places for in a moment */
const LEGION = 120;
/** A smaller one does not set out */
const LEAST = 25;
/** This part of all stays at home while the army still grows, and when it cannot grow any more or when one of the enemies is as good as beaten */
const GUARD = 0.6, LAST_GUARD = 0.2;
/** Odds against all that is known of an enemy at which he is as good as beaten */
const BEATEN = 2;
/** Odds at which enough of them go against intruders: the others keep their places */
const ENOUGH = 3;
/** Buildings nearer together than this are one target */
const ONE_TARGET = 14 * T;
/** Camps before the base, so far out on the ways that the enemies will come, in points of a way, but between neighbours not half as far; and steps until it looks for better ones */
const MOST_CAMPS = 6, OUT = 2, NEIGHBOUR = 12, CAMPS_LAST = 3 * MINUTE;
/** In a camp somebody new stands so far from the middle for the root of those who are there already */
const ROOM = 2.6;
/** Who fights goes to the middle of a square of this side: those who go to one place find their way together */
const SQUARE = 8 * T;

type Part = 'guardYards' | 'defend' | 'strikeBack' | 'scout' | 'raid' | 'attack' | 'assemble';
interface Goal extends Point { eid: number; name: string }
interface Target extends Goal { value: number; cost: number; defence: Force }
/** Who shall set out in the next step, and where to */
interface March { going: number[]; goal: Goal }

/** Leads the army of a large battle: in legions with goals of their own, and with one thought spread over many steps. */
export class GreatArmy extends Army {
  /** What is left of this thought: one part in each step */
  private agenda: (Part | Squad | March)[] = [];
  /**
   * The spice between two camps belongs to nobody: hundreds who went out for their harvesters were at war with the neighbour's
   * camp in the fifth minute. A few still go to where a harvester is hit.
   */
  protected override guarded = { base: 14 * T, harvesters: 0 };
  private camps: Point[] = [];
  private campsStep = -Infinity;

  override think(step: number): void {
    if (this.agenda.length > 0) return;
    this.keepUp(step);
    this.agenda = ['guardYards', 'defend', 'strikeBack', 'scout', 'raid', 'attack', ...this.squads, 'assemble'];
  }

  override goOn(step: number): void {
    const part = this.agenda.shift();
    if (part === undefined) return;
    if (typeof part !== 'string') {
      if ('going' in part) { this.sendLegions(part.going.filter(eid => this.roster.owns(eid) && !this.busy.has(eid)), part.goal, step); return; }
      part.units = part.units.filter(eid => this.roster.owns(eid));
      if (part.units.length > 0 && this.squads.includes(part)) this.lead(part, step);
    } else if (part === 'assemble' || part === 'scout') this[part]();
    else this[part](step);
  }

  override reserve(): number[] { return super.reserve().filter(eid => this.roster.owns(eid)); }

  // --- Attacks ---

  /** Before its own first attack it only defends itself: a few who struck back at whoever had come too near began wars in the second minute. */
  protected override strikeBack(step: number): void { if (step >= this.skill.raidsFrom * MINUTE) super.strikeBack(step); }

  protected override attack(step: number): void {
    const { skill, roster } = this, minute = step / MINUTE;
    if (minute < skill.firstAttack || step - this.lastWave < skill.quiet * MINUTE || this.inDanger) return;
    const ready = this.reserve().filter(eid => !this.defenders.has(eid) && Health.current[eid] > Health.max[eid] * 0.5);
    const out = this.squads.reduce((sum, squad) => sum + (squad.sort === 'attack' ? squad.units.length : 0), 0), full = this.isFull() || this.canFinish(ready, step);
    const most = Math.min(skill.mostUnits, skill.waveUnits + (minute - skill.firstAttack) * skill.moreUnits, roster.fighters.length * (1 - (full ? LAST_GUARD : GUARD)));
    const count = Math.min(ready.length, Math.floor(most) - out);
    if (count < LEAST) return;
    this.lastWave = step;
    const targets = this.targets(), fronts = Math.max(1, Math.min(skill.fronts, Math.round(count / (2 * LEGION))));
    const marches: March[] = [];
    let left = ready;
    for (let front = 0; front < fronts; front++) {
      const share = Math.floor(count / fronts), target = this.bestTarget(targets, left.slice(0, share), full);
      if (!target) break;
      targets.splice(targets.indexOf(target), 1);
      const going = this.closest(left, target, share), gone = new Set(going);
      left = left.filter(eid => !gone.has(eid));
      marches.push({ going, goal: { x: target.x, z: target.z, eid: target.eid, name: target.name } });
    }
    this.agenda.unshift(...marches);
  }

  /** Late in the battle: is one of the enemies, by all that was seen of him lately, no match for those who stand ready? */
  protected override canFinish(units: number[], step: number): boolean {
    if (step < this.skill.finishFrom * MINUTE) return false;
    const sides = new Map<number, Force>();
    for (const known of this.sight.enemies.values()) {
      if (known.kind.unit && this.sight.sinceSeen(known) > 3 * MINUTE) continue;
      if (!sides.has(known.owner)) sides.set(known.owner, new Force());
      sides.get(known.owner)!.add(known);
    }
    const ours = new Force(this.roster.combatants(units));
    return [...sides.values()].some(theirs => this.book.oddsOf(ours, theirs) > BEATEN);
  }

  /** From several sides at once, the slow ones straight at it */
  private sendLegions(units: number[], target: Goal, step: number): void {
    if (units.length === 0) return;
    const places = this.sidesOf(target);
    if (places.length === 0) return;
    this.wave++;
    EventBus.emit('computer:attack', { side: this.player, men: units, at: target, isGreat: false });
    const bySpeed = [...units].sort((a, b) => this.book.of(a).speed - this.book.of(b).speed || a - b), legions = Math.ceil(units.length / LEGION);
    for (let i = 0; i < legions; i++) {
      const legion = bySpeed.slice(Math.floor(i * units.length / legions), Math.floor((i + 1) * units.length / legions)), from = places[i % places.length];
      this.send('attack', legion, this.ways.to(from), target, target.eid, from.front, step);
      this.note({ kind: 'attack', text: `sends ${this.describe(legion)} from the ${from.front} at ${target.name} at ${place(target)}`, units: legion.length, front: from.front });
    }
  }

  /** One for each group of enemy buildings that it knows, the dearest of them, with what guards it; or the place where the enemy may be. */
  private targets(): Target[] {
    const targets: Target[] = [], armed: Sighting[] = [];
    for (const known of [...this.sight.buildings()].sort((a, b) => valueOf(b) - valueOf(a) || a.eid - b.eid)) {
      if (targets.some(target => Math.hypot(target.x - known.x, target.z - known.z) < ONE_TARGET)) continue;
      const cost = this.ways.costTo(known);
      if (cost < Infinity) targets.push({ x: known.x, z: known.z, eid: known.eid, name: known.kind.name, value: valueOf(known), cost, defence: new Force() });
    }
    for (const known of this.sight.enemies.values()) if (known.kind.armed && (known.kind.building || this.sight.sinceSeen(known) < 2 * MINUTE)) armed.push(known);
    for (const target of targets) for (const known of armed) if (Math.hypot(known.x - target.x, known.z - target.z) < 18 * T) target.defence.add(known);
    if (targets.length > 0) return targets;
    const guess = this.enemyPlace();
    return [{ ...guess, eid: NONE, name: 'the place where it expects the enemy', value: 1, cost: this.ways.costTo(guess), defence: new Force() }];
  }

  /** Dear, near and badly guarded, and where not too many are on their way already. Without good odds nobody goes, unless more will not come. */
  private bestTarget(targets: Target[], units: number[], full: boolean): Target | null {
    const ours = new Force(this.roster.combatants(units));
    let best: Target | null = null, bestScore = 0;
    for (const target of targets) {
      const odds = this.book.oddsOf(ours, target.defence), there = this.squads.filter(squad => Math.hypot(squad.goal.x - target.x, squad.goal.z - target.z) < 20 * T).length;
      if (odds < this.skill.dare && !full) continue;
      const score = target.value * Math.min(3, 0.3 + odds) / (60 + target.cost) / (1 + there);
      if (score > bestScore) { best = target; bestScore = score; }
    }
    return best;
  }

  // --- At home ---

  protected override isDanger(worth: number): boolean { return worth > Math.max(600, this.roster.worth(this.roster.fighters) * 0.05); }

  protected override isEnough(ours: Force, theirs: Force): boolean { return this.book.oddsOf(ours, theirs) > ENOUGH; }

  /** Whoever waits stands in one of several camps, on the ways by which the enemies can come. Camps at other bases, near the next enemy, began wars too early. */
  protected override assemble(): void {
    const step = this.ctx.game.getTickCount();
    if (step - this.campsStep > CAMPS_LAST || this.camps.length === 0) { this.camps = this.findCamps(); this.campsStep = step; }
    const { camps, hands } = this, there = camps.map(() => 0), coming: number[][] = camps.map(() => []);
    for (const eid of this.reserve()) {
      if (this.defenders.has(eid)) continue;
      const i = eid % camps.length, far = hands.distance(eid, camps[i].x, camps[i].z);
      if (far < this.sizeOf(this.roster.fighters.length / camps.length)) there[i]++;
      else if (hands.isIdle(eid)) coming[i].push(eid);
    }
    camps.forEach((camp, i) => {
      if (coming[i].length === 0) return;
      const turn = coming[i][0] * 2.4, far = Math.sqrt(there[i]) * ROOM;
      hands.attackMove(coming[i], camp.x + Math.cos(turn) * far, camp.z + Math.sin(turn) * far);
    });
    this.restOfHurt();
  }

  /** So far from the middle of a camp of so many one still belongs to it */
  private sizeOf(count: number): number { return 14 * T + Math.sqrt(count) * ROOM; }

  private findCamps(): Point[] {
    const camps: Point[] = [], add = (at: Point | undefined): void => {
      if (at && camps.length < MOST_CAMPS && camps.every(camp => Math.hypot(camp.x - at.x, camp.z - at.z) > 24 * T)) camps.push({ x: at.x, z: at.z });
    };
    add(this.front);
    for (const other of this.startPlaces()) { const way = this.ways.to(other); add(way[Math.min(way.length < NEIGHBOUR ? 1 : OUT, way.length - 1)]); }
    return camps;
  }

  protected override hold(units: number[], { x, z }: Point): void {
    const near = this.sizeOf(units.length);
    this.hands.attackMove(units.filter(eid => this.hands.distance(eid, x, z) > near && !this.hands.isGoingTo(eid, x, z, near)), x, z);
  }

  // --- Fighting ---

  /** Who has nothing to shoot at goes on towards the enemy; whom to shoot at everybody knows himself. */
  override fight(units: number[], enemies: Sighting[], first: Point): void {
    if (units.length === 0) return;
    const middle = this.roster.middle(units);
    let at = first, far = Infinity;
    for (const enemy of enemies) { const dist = Math.hypot(enemy.x - middle.x, enemy.z - middle.z); if (dist < far) { at = enemy; far = dist; } }
    super.fight(units, enemies, { x: (Math.floor(at.x / SQUARE) + 0.5) * SQUARE, z: (Math.floor(at.z / SQUARE) + 0.5) * SQUARE });
  }
}
