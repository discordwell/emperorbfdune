import type { GameContext } from '../core/GameContext';
import type { UnitDef } from '../config/UnitDefs';
import { Health, Position } from '../core/ECS';
import { board, canUse, canWorkOn, use } from '../simulation/abilities';
import { TILE_SIZE } from '../utils/MathUtils';
import { buildingsOfAllies, unitsOfAllies } from './Allies';
import type { Army } from './Army';
import type { Book } from './Book';
import type { Point, Ways } from './Ground';
import type { Hands } from './Hands';
import type { AINote } from './Notes';
import type { Manner } from './houses/Manner';
import type { Roster } from './Roster';
import type { Sight, Sighting } from './Sight';
import { MINUTE, type Skill } from './Skill';

const T = TILE_SIZE;
/** Reach of the palace weapons, and what a strike has to be worth. */
const MISSILE = 7 * T, SPELL = 4 * T, WORTH_A_SPELL = 1200;
/** So long a loaded missile waits for a wave. */
const HOLDS = 3 * MINUTE;
/** Without these no base lives on. */
const VITAL = /ConYard|Refinery$/;
/** Below this share of its health a Devastator does more as a bomb. */
const DOOMED = 0.36;
/** Its blast reaches so far; from so far away it still gets there; and what has to stand there. */
const REACTOR = 3 * T, CHARGE = 11 * T, WORTH_A_REACTOR = 800;

/** So far behind his yard they wait who go only on ventures. */
const NEST = 11 * T;
/** So many Leeches he keeps there. */
const BROOD = 2;

/** Men behind the lines: engineers who take a building, saboteurs and infiltrators who blow one up. */
interface Mission { target: number; way: Point[]; leg: number; since: number; }
/** A troop carrier that sets men down where nobody expects them. */
interface Drop { carrier: number; men: number[]; stage: 'boarding' | 'driving'; goal: Sighting; way: Point[]; leg: number; since: number; }

/** Uses what only this house and its ally have, through the same functions as a person's click. */
export class Specials {
  private missions = new Map<number, Mission>();
  private charging = new Set<number>();
  /** Vehicles of others that the gas of a Deviator has turned */
  private stolen = new Set<number>();
  private drop: Drop | null = null;
  private lastDrop = 0;
  /** When he fired the weapon of his palace last */
  private lastStrike = -Infinity;
  /** Since when the palace is loaded, and what it struck last */
  private loadedAt = 0;
  private struck = '';
  /** Who goes only on ventures. Whether men are set down behind the enemy by him: the Ordos have a venture for it. And whether he leads whom the gas has turned */
  private apart: string[];
  private dropsMen: boolean;
  private steals: boolean;

  constructor(
    private ctx: GameContext, private player: number, private house: string, private subhouse: string, private skill: Skill,
    private book: Book, private roster: Roster, private sight: Sight, private ways: Ways, private army: Army, private hands: Hands,
    private note: (note: AINote) => void, { apart = [], ventures }: Manner,
  ) {
    this.apart = apart;
    this.dropsMen = house !== 'HK' && !('gas' in ventures);
    this.steals = 'theft' in ventures;
  }

  think(step: number): void {
    this.firePalace(step);
    this.overload();
    if (!this.skill.tricks) return;
    this.sneak(step);
    if (this.steals) this.leadTheStolen();
    this.mendTheTanks();
    this.project();
    this.fold();
    if (this.dropsMen) this.dropMen(step);
  }

  /**
   * Those who go only on ventures wait behind the yard and not where the enemy comes. A Leech that hatched out there, or one too many, or all of them while he is in the base, gnaws at the next house of the
   * enemy until it is shot: left to itself it lays its young into whatever passes, and each of these again, and a beginner's army was gone.
   */
  tend(): void {
    if (this.apart.length === 0) return;
    const { army, ways, hands } = this, { home, front } = army, far = Math.max(1, Math.hypot(front.x - home.x, front.z - home.z));
    const back = { x: home.x - (front.x - home.x) / far * NEST, z: home.z - (front.z - home.z) / far * NEST }, at = ways.costTo(back) < Infinity ? back : home;
    const free = army.freeHelpers().filter(eid => this.apart.includes(this.book.of(eid).name) && !this.ctx.rearmingAircraft.has(eid)), houses = this.sight.buildings();
    const wild = houses.length === 0 ? [] : free.filter(eid => this.book.of(eid).name === 'TLLeech').sort((a, b) => hands.distance(a, home.x, home.z) - hands.distance(b, home.x, home.z))
      .filter((eid, i) => i >= BROOD || army.inDanger || hands.distance(eid, home.x, home.z) > 30 * T);
    for (const eid of wild) hands.attack([eid], houses.reduce((a, b) => hands.distance(eid, b.x, b.z) < hands.distance(eid, a.x, a.z) ? b : a).eid);
    hands.move(free.filter(eid => !wild.includes(eid) && hands.isIdle(eid) && hands.distance(eid, at.x, at.z) > 9 * T), at.x, at.z);
  }

  /** What it would like to have besides the army, the next thing first; for Economy. */
  wishes(step: number): string[] {
    const { house, subhouse, roster, skill } = this, list: string[] = [];
    if (!skill.tricks || step < 6 * MINUTE || roster.worth(roster.fighters) < 3000) return list;
    const want = (name: string, count: number) => { if (roster.has(name) < count) list.push(name); };
    if (this.sight.buildings().length > 0) {
      want(`${house}Engineer`, 2);
      if (house === 'OR') want('ORSaboteur', 2);
      if (subhouse === 'IX') want('IXInfiltrator', 1);
    }
    if (house === 'AT') want('ATRepairUnit', 1);
    if (this.dropsMen) want(`${house}APC`, 1);
    if (subhouse === 'IX') want('IXProjector', 1);
    // They turn enemies instead of killing them, so their worth is not in the book
    if (house === 'OR') want('ORDeviator', 2);
    if (subhouse === 'TL' && !this.apart.includes('TLLeech')) { want('TLLeech', 2); want('TLContaminator', 2); }
    return list;
  }

  private unitsWith(eids: number[], has: (def: UnitDef) => boolean): number[] {
    return eids.filter(eid => has(this.book.of(eid).unit!));
  }

  private visible(): Sighting[] {
    return [...this.sight.enemies.values()].filter(e => this.sight.isVisible(e));
  }

  // --- The palace ---

  /**
   * The Death Hand goes for buildings, and waits a while for a wave that is on its way: it falls where they will charge, just before they do. Who is content with a few
   * buildings (`Skill.content`) spares what nobody can do without, and never strikes twice running at the same kind: one missile after the other at the yard, the refinery
   * and the factory ended battles that were open. The Hawk and the lightning do no harm themselves and want a crowd of units.
   */
  private firePalace(step: number): void {
    const { superweaponSystem } = this.ctx, palace = superweaponSystem.palaceOf(this.player);
    if (!palace?.ready) { this.loadedAt = step; return; }
    if (step - this.lastStrike < this.skill.strikes * MINUTE) return;
    const ours = [...this.roster.fighters, ...this.roster.harvesters].map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
    ours.push(...unitsOfAllies(this.ctx, this.player), ...buildingsOfAllies(this.ctx, this.player));
    const target = palace.type === 'DeathHand' ? this.missileTarget(ours, step) : bestStrike(this.visible().filter(e => e.kind.armed && e.kind.unit), ours, SPELL, WORTH_A_SPELL);
    if (!target || !superweaponSystem.fire(this.player, target.x, target.z)) return;
    this.struck = target.name;
    this.lastStrike = step;
    this.note({ kind: 'special', text: `fires its ${palace.type} at ${target.name}` });
  }

  private missileTarget(ours: Point[], step: number): ReturnType<typeof bestStrike> {
    const { mark } = this.army, buildings = this.sight.buildings();
    if (!mark && this.army.isComing(step) && step - this.loadedAt < HOLDS) return null;
    const isMild = this.skill.content < Infinity, vital = isMild ? buildings.filter(b => VITAL.test(b.kind.name)) : [], open = buildings.filter(b => !vital.includes(b));
    const before = mark ? open.filter(b => Math.hypot(b.x - mark.x, b.z - mark.z) < 20 * T) : [], other = isMild ? open.filter(b => b.kind.name !== this.struck) : open;
    return bestStrike(before, [...ours, ...vital], MISSILE) ?? bestStrike(other, [...ours, ...vital], MISSILE) ?? bestStrike(open, ours, MISSILE);
  }

  // --- On the battlefield ---

  /** A Devastator that is lost anyway drives into the thick of them and takes others along. It shoots from further off than its reactor reaches. */
  private overload(): void {
    for (const eid of this.charging) if (!this.roster.owns(eid)) this.charging.delete(eid);
    for (const eid of this.unitsWith(this.roster.fighters, def => def.selfDestruct)) {
      if (Health.current[eid] > Health.max[eid] * DOOMED) continue;
      const near = this.visible().filter(e => this.hands.distance(eid, e.x, e.z) < (this.skill.tricks ? CHARGE : REACTOR));
      const ours = this.roster.fighters.filter(other => other !== eid).map(other => ({ x: Position.x[other], z: Position.z[other] }));
      const crowd = bestStrike(near, ours, REACTOR, WORTH_A_REACTOR);
      // To the edge of a building: nobody gets to its middle
      const around = near.filter(e => this.ctx.combatSystem.fighters.gapTo(Position.x[eid], Position.z[eid], e.eid) < REACTOR * 0.8), worth = around.reduce((sum, e) => sum + e.kind.cost, 0);
      const own = this.roster.worth(this.roster.fighters.filter(other => other !== eid && this.hands.distance(eid, Position.x[other], Position.z[other]) < REACTOR * 1.3));
      const now = own < worth * 0.5 && (worth >= WORTH_A_REACTOR || Health.current[eid] < Health.max[eid] * 0.12);
      if (now && use(this.ctx, eid)) {
        this.note({ kind: 'special', text: `lets a dying ${this.book.of(eid).name} blow up among ${around.length} enemies` });
      } else if (crowd) {
        if (!this.charging.has(eid)) { this.charging.add(eid); this.army.lend([eid]); }
        this.hands.move([eid], crowd.x, crowd.z);
      } else if (this.charging.delete(eid)) this.army.giveBack([eid]);
    }
  }

  /** Whom the gas has turned fights at once, for it does not last; a harvester comes along, away from its field. */
  private leadTheStolen(): void {
    const { deviated } = this.ctx.specials;
    for (const eid of this.stolen) if (!this.roster.owns(eid) || !deviated.has(eid)) this.stolen.delete(eid);
    for (const [eid, { owner }] of deviated) {
      if (!this.roster.owns(eid) || owner === this.player) continue;
      if (!this.stolen.has(eid)) { this.stolen.add(eid); this.army.lend([eid]); }
      const at = { x: Position.x[eid], z: Position.z[eid] }, kind = this.book.of(eid), near = this.visible().filter(e => this.book.damage(kind, e.kind) > 0);
      const first = near.reduce<Sighting | null>((a, b) => a && Math.hypot(a.x - at.x, a.z - at.z) <= Math.hypot(b.x - at.x, b.z - at.z) ? a : b, null);
      if (first) this.hands.attack([eid], first.eid);
      else if (this.hands.isIdle(eid)) this.hands.move([eid], this.army.home.x, this.army.home.z);
    }
  }

  /** Repair vehicles stay with the tanks, and drive home when these have fallen or come home. */
  private mendTheTanks(): void {
    const at = this.army.tanksOut() ?? this.army.front;
    for (const eid of this.unitsWith(this.roster.helpers, def => def.repair)) {
      if (this.hands.distance(eid, at.x, at.z) > 6 * T && !this.hands.isGoingTo(eid, at.x, at.z, 12 * T)) this.hands.move([eid], at.x, at.z);
    }
  }

  /** A projector beside a fight adds a copy of the best tank around; the copy goes ahead and draws the fire. */
  private project(): void {
    const { replicas } = this.ctx.specials, enemies = this.visible().filter(e => e.kind.armed);
    const nearest = (eid: number) => enemies.reduce<Sighting | null>((a, b) => a && this.hands.distance(eid, a.x, a.z) < this.hands.distance(eid, b.x, b.z) ? a : b, null);
    for (const eid of this.unitsWith(this.roster.fighters, def => def.projector)) {
      const enemy = nearest(eid);
      if (!enemy || this.army.isLent(eid) || this.hands.distance(eid, enemy.x, enemy.z) > 18 * T || [...replicas.values()].some(r => r.eid === eid)) continue;
      const models = [...this.roster.fighters].filter(other => other !== eid).sort((a, b) => this.book.of(b).cost - this.book.of(a).cost);
      const model = models.find(other => canUse(this.ctx, eid, { x: Position.x[other], z: Position.z[other], eid: other }));
      if (model !== undefined) use(this.ctx, eid, { x: Position.x[model], z: Position.z[model], eid: model });
    }
    for (const [copy, { eid }] of replicas) {
      if (!this.roster.owns(copy) || !this.roster.owns(eid) || !this.hands.isIdle(copy)) continue;
      const enemy = nearest(copy);
      if (enemy) this.hands.attackMove([copy], enemy.x, enemy.z);
    }
  }

  /** A Niab tank folds space: home when it is badly hurt, to its group when that is far ahead. */
  private fold(): void {
    for (const eid of this.unitsWith(this.roster.fighters, def => def.niabTank)) {
      const { home } = this.army, middle = this.army.groupOf(eid);
      const hurt = Health.current[eid] < Health.max[eid] * 0.35 && this.hands.distance(eid, home.x, home.z) > 30 * T;
      const to = hurt ? home : middle && this.hands.distance(eid, middle.x, middle.z) > 25 * T ? middle : null;
      if (!to) continue;
      for (let i = 0; i < 8; i++) {
        const turn = i * Math.PI / 4, spot = { x: to.x + Math.cos(turn) * 10 * T, z: to.z + Math.sin(turn) * 10 * T };
        if (use(this.ctx, eid, spot)) break;
      }
    }
  }

  // --- Behind the lines ---

  private sneak(step: number): void {
    const men = this.unitsWith(this.roster.helpers, def => def.engineer || def.saboteur || def.infiltrator);
    for (const eid of this.missions.keys()) if (!men.includes(eid)) this.missions.delete(eid);
    const free = this.army.freeHelpers();
    for (const eid of men) {
      const mission = this.missions.get(eid);
      if (mission) { this.goOn(eid, mission, step); continue; }
      if (!free.includes(eid)) continue; // a venture has him
      // They go when the enemy looks elsewhere: alone they only get shot
      if (!this.army.isStriking() || this.army.inDanger) continue;
      const target = this.softSpot(eid);
      if (!target) continue;
      this.missions.set(eid, { target: target.eid, way: this.ways.to(target), leg: 1, since: step });
      this.army.lend([eid]);
      this.note({ kind: 'special', text: `sends ${this.book.of(eid).name} to ${target.kind.name} at ${Math.round(target.x / T)},${Math.round(target.z / T)}` });
    }
  }

  private goOn(eid: number, mission: Mission, step: number): void {
    const target = this.sight.enemies.get(mission.target);
    if (!target || step - mission.since > 5 * MINUTE) { this.missions.delete(eid); this.army.giveBack([eid]); return; }
    if (this.hands.distance(eid, target.x, target.z) < 14 * T && this.sight.isVisible(target) && canWorkOn(this.ctx, eid, target.eid)) {
      this.hands.attack([eid], target.eid);
      return;
    }
    this.walk(eid, mission);
  }

  /** From point to point along the safe way. */
  private walk(eid: number, going: { way: Point[]; leg: number }): boolean {
    let at = going.way[Math.min(going.leg, going.way.length - 1)];
    if (!at) return true;
    if (this.hands.distance(eid, at.x, at.z) < 6 * T) {
      if (going.leg >= going.way.length - 1) return true;
      at = going.way[++going.leg];
      this.hands.move([eid], at.x, at.z);
    } else if (this.hands.isIdle(eid)) this.hands.move([eid], at.x, at.z);
    return false;
  }

  /** A dear building that few guard and that is not somebody else's mission already. */
  private softSpot(eid: number): Sighting | null {
    const taken = new Set([...this.missions.values()].map(m => m.target)), engineer = this.book.of(eid).unit!.engineer;
    let best: Sighting | null = null, bestScore = 0;
    for (const known of this.sight.buildings()) {
      if (known.kind.armed || taken.has(known.eid) || (engineer && !known.kind.building!.canBeEngineered)) continue;
      const cost = this.ways.costTo(known);
      if (cost === Infinity) continue;
      const guards = this.sight.around(known.x, known.z, 12 * T, MINUTE).filter(e => e.kind.armed).length;
      const score = known.kind.cost / (1 + guards) / (60 + cost);
      if (score > bestScore) { best = known; bestScore = score; }
    }
    return best;
  }

  private dropMen(step: number): void {
    const { drop, roster, army, ctx } = this;
    if (!drop) {
      if (step < 7 * MINUTE || step - this.lastDrop < 3 * MINUTE || army.inDanger) return;
      const reserve = army.reserve(), [carrier] = this.unitsWith(reserve, def => def.apc);
      const men = reserve.filter(eid => { const kind = this.book.of(eid); return kind.infantry && kind.hitsGround; })
        .sort((a, b) => this.book.of(b).cost - this.book.of(a).cost).slice(0, 5);
      const goal = carrier === undefined || men.length < 4 ? null : this.softSpot(carrier);
      this.lastDrop = step;
      if (!goal || !board(ctx, men, carrier)) return;
      army.lend([carrier, ...men]);
      this.drop = { carrier, men, stage: 'boarding', goal, way: this.ways.to(goal).slice(0, -1), leg: 1, since: step };
      return;
    }
    const inside = ctx.specials.passengers.get(drop.carrier)?.length ?? 0;
    if (!roster.owns(drop.carrier)) { this.endDrop(); return; }
    if (drop.stage === 'boarding') {
      if (inside < drop.men.length && step - drop.since < 20 * 25) return;
      if (inside < 3) { use(ctx, drop.carrier); this.endDrop(); return; }
      drop.stage = 'driving';
      this.note({ kind: 'raid', text: `sends ${this.book.of(drop.carrier).name} with ${inside} men behind the enemy, to ${drop.goal.kind.name}`, units: inside + 1 });
    }
    const shot = Health.current[drop.carrier] < Health.max[drop.carrier] * 0.5;
    if (!this.walk(drop.carrier, drop) && !shot && step - drop.since < 4 * MINUTE) return;
    use(ctx, drop.carrier);
    const men = drop.men.filter(eid => roster.owns(eid) && Position.x[eid] >= 0);
    const { goal, carrier } = drop;
    this.endDrop();
    army.strikeAt(men, goal, 'landing');
    this.hands.move([carrier], army.home.x, army.home.z);
  }

  private endDrop(): void {
    if (this.drop) this.army.giveBack([this.drop.carrier, ...this.drop.men]);
    this.drop = null;
  }
}

/** Where a weapon that strikes everybody around does most: the dearest enemies close together, and none of our own. */
export function bestStrike(
  known: readonly Pick<Sighting, 'x' | 'z' | 'kind'>[], ours: readonly Point[], reach: number, least = 0,
): (Point & { name: string }) | null {
  let best: (Point & { name: string }) | null = null, bestWorth = least;
  for (const { x, z, kind } of known) {
    if (ours.some(p => Math.hypot(p.x - x, p.z - z) < reach)) continue;
    let worth = 0;
    for (const e of known) if (Math.hypot(e.x - x, e.z - z) < reach) worth += e.kind.building ? Math.max(200, e.kind.cost) : e.kind.cost;
    if (worth > bestWorth) { best = { x, z, name: kind.name }; bestWorth = worth; }
  }
  return best;
}
