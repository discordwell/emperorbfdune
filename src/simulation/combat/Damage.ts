import { simRng } from '../../utils/DeterministicRNG';
import { EventBus, type DeathType } from '../../core/EventBus';
import { Armour, Body, Health, Owner, Position, Shield, Veterancy, hasComponent, type World } from '../../core/ECS';
import { GameConstants } from '../../utils/Constants';
import type { UnitDef } from '../../config/UnitDefs';
import type { Arsenal, Gun } from './Arsenal';
import type { Fighters } from './Fighters';
import type { Nearby } from './Nearby';

/** Who did it. `eid` is -1 when he is dead or nobody. `sparesOwn`: a shot meant for a building or a worm, which does nothing to his own side. */
export interface Culprit { eid: number; owner: number; sparesOwn?: boolean }
export const NOBODY: Culprit = { eid: -1, owner: 255 };

/**
 * How much of the damage in rules.txt gets through, so that a person can follow a fight, turn back or bring help. What beats
 * what stays the same. Bombs, reactors, worms and crushing keep their full strength. Engineers and saboteurs take all of it: a
 * walk of ten seconds costs a whole building, so guards must be able to stop them. Construction yards have an armour of their own
 * that lets little through as it is.
 */
export const PACE = { intruders: 1, units: 0.4, turrets: 0.2, yards: 0.12, buildings: 0.055 };

/** What guns do, as shares of rules.txt; what is not named stays as it is there. */
export interface Correction {
  damage?: number;
  /** Radius of the blast. */
  blast?: number;
  reach?: number;
  /** Time from one salvo to the next. */
  pause?: number;
}
/**
 * Deliberate departures from rules.txt, so that no one unit decides every battle: as few as can be, each with its reason in a line.
 * By unit or building for all its guns, or by the name of one gun.
 */
export const CORRECTIONS: Record<string, Correction> = {
  // Four shells at once from as far off as a Kobra that has dug in, and it walks: alone it did a third to a half of all that Atreides destroyed
  ATMinotaurus: { damage: 0.7 },
};
/** Share of a rank's bonus on damage and armour that counts. */
export const RANKS = { damage: 1, armour: 1 };
/** So long after a hit something is under fire. */
const UNDER_FIRE = 75;

/** So much nearer than its middle a blast finds a unit, for each tile of its `Size`: 12.8 of the original's 32 units. */
const BLAST_BODY = 0.8;
/** How far from the middle of a blast a unit is out of it. */
export const blastRoom = (gun: Gun, unit: Pick<UnitDef, 'size'>) => gun.blast + unit.size * BLAST_BODY;
/** Men with masks, whom the gas of their own side does not hurt, and neither their buildings. */
const MASKED = new Set(['ORChemical']);
/** Share of a unit's health that makes a hit a severe one. */
const SEVERE = 0.2;

const DEATHS: Record<string, DeathType> = { Burnt: 'burn', Gassed: 'dissolve', BlowUp: 'explode' };

/** Everything that takes health away from something goes through here. */
export class Damage {
  static readonly transient = ['onSpecialHit', 'onReplicaHit', 'onHurt', 'onPromoted', 'found', 'hitEvent'];

  /** Effects of a hit beyond damage (deviator gas, leech, contaminator). True: the hit does nothing else. */
  onSpecialHit: ((gun: Gun, target: number, by: Culprit) => boolean) | null = null;
  onReplicaHit: ((eid: number) => void) | null = null;
  /** By an enemy who is still there. Whom it killed has no health left. */
  onHurt: ((eid: number, attacker: number) => void) | null = null;
  private world: World | null = null;
  private found = new Int32Array(1024);
  private hitEvent = { entityId: 0, attackerEntity: -1, x: 0, z: 0, damage: 0, targetOwner: 0, attackerOwner: 0 };

  constructor(private fighters: Fighters, private nearby: Nearby, protected arsenal: Arsenal) {}

  begin(world: World): void { this.world = world; }

  /** One bullet meets one body. `strength` is the shooter's bonus. */
  hit(gun: Gun, target: number, by: Culprit, strength: number): void {
    const f = this.fighters;
    if (!f.lives(target)) return;
    if (f.replica[target]) { this.onReplicaHit?.(target); return; }
    if ((gun.bullet.deviate || gun.bullet.leech) && this.onSpecialHit?.(gun, target, by)) return;
    const shielded = hasComponent(this.world!, Shield, target) && Shield.current[target] > 0;
    if (gun.bullet.isLaser && shielded) {
      // The manual: a laser on a shield destroys "both shielded unit, and the unit that fired"
      EventBus.emit('combat:blast', { x: Position.x[target], z: Position.z[target], radius: 4 });
      this.take(target, Infinity, by, 'explode');
      if (by.eid >= 0) this.take(by.eid, Infinity, NOBODY, 'explode');
      return;
    }
    let amount = gun.damage * strength * this.share(gun, target);
    if (shielded && !gun.ignoresShield) {
      const kept = Math.min(Shield.current[target], amount);
      Shield.current[target] -= kept;
      amount -= kept;
      EventBus.emit('shield:hit', { eid: target, absorbed: kept });
      if (amount <= 0) this.blame(target, by);
    }
    this.take(target, amount, by, DEATHS[gun.bullet.infantryDeathType] ?? 'normal');
  }

  /** A blast hits all that stand on the ground, or all that fly, up to its radius from the edge of their bodies. */
  blast(gun: Gun, x: number, z: number, inAir: boolean, by: Culprit, strength: number, spare = -1): void {
    EventBus.emit('combat:blast', { x, z, radius: gun.blast });
    this.spread(gun, x, z, inAir, by, strength, spare);
  }

  /** The same without a bang: poison and fallout on the ground. */
  spread(gun: Gun, x: number, z: number, inAir: boolean, by: Culprit, strength: number, spare = -1): void {
    const f = this.fighters, fly = inAir ? 1 : 0;
    const count = this.nearby.units(x, z, gun.blast + 3, this.found);
    // A blast can set off another one while it goes through its list
    const hit = count > 0 ? Array.from(this.found.subarray(0, count)) : [];
    for (const eid of hit) if (f.flies[eid] === fly) this.blastOne(gun, eid, x, z, by, strength, spare);
    if (!inAir) for (const eid of this.nearby.buildings) this.blastOne(gun, eid, x, z, by, strength, spare);
  }

  private blastOne(gun: Gun, eid: number, x: number, z: number, by: Culprit, strength: number, spare: number): void {
    const f = this.fighters;
    if (eid === spare || !f.lives(eid)) return;
    const gap = f.building[eid] ? f.gapTo(x, z, eid) : this.blastGap(x, z, eid);
    if (gap >= gun.blast) return;
    const share = (gun.bullet.reduceDamageWithDistance ? 1 - gap / gun.blast : 1) * this.sideOf(gun, eid, by);
    if (share > 0) this.hit(gun, eid, by, strength * share);
  }

  /** From a blast or jet to a unit's body. */
  blastGap(x: number, z: number, unit: number): number {
    return Math.max(0, Math.hypot(Position.x[unit] - x, Position.z[unit] - z) - this.fighters.of(unit).unit!.size * BLAST_BODY);
  }

  /** Share of the damage that a blast or jet does to this body, less to the shooter's own side and its friends. */
  sideOf(gun: Gun, eid: number, by: Culprit): number {
    if (!this.fighters.isFriend(by.owner, eid)) return 1;
    if (by.sparesOwn || !this.fighters.lives(eid)) return 0; // the shot before was the end of him
    const { unit } = this.fighters.of(eid);
    return gun.bullet.infantryDeathType === 'Gassed' && (!unit || MASKED.has(unit.name)) ? 0 : gun.toFriends;
  }

  /** A bomb without a gun: saboteur, reactor, Death Hand. */
  explode(bulletName: string, x: number, z: number, by: Culprit, inAir = false, spare = -1): void {
    const before = this.bursting;
    this.bursting = spare;
    this.blast(this.arsenal.bomb(bulletName), x, z, inAir, by, 1, spare);
    this.bursting = before;
  }

  /** What blows up at this moment because it fell, a Palace or a barrel; -1 for nothing. Whoever hears of a death reads here what killed him. */
  bursting = -1;

  /** Takes health, armour already counted. */
  take(target: number, amount: number, by: Culprit, death: DeathType = 'normal'): void {
    if (!(amount > 0) || !this.fighters.lives(target)) return;
    const f = this.fighters;
    // A worm is only driven off
    amount = Math.min(amount, Health.current[target] - (f.of(target).unit?.worm ? 1 : 0));
    Health.current[target] -= amount;
    const owner = Owner.playerId[target];
    const e = this.hitEvent;
    e.entityId = target; e.attackerEntity = by.eid; e.x = Position.x[target]; e.z = Position.z[target];
    e.damage = amount; e.targetOwner = owner; e.attackerOwner = by.owner;
    EventBus.emit('combat:hit', e);
    if (by.owner !== owner) {
      EventBus.emit('unit:damaged', { entityId: target, attackerEntity: by.eid, attackerOwner: by.owner, x: e.x, z: e.z, isBuilding: f.building[target] === 1 });
    }

    if (Health.current[target] <= 0) {
      Health.current[target] = 0;
      const isByAnother = by.eid >= 0 && !f.isFriend(by.owner, target);
      if (isByAnother) this.onHurt?.(target, by.eid);
      if (isByAnother && !f.building[by.eid]) this.earn(by.eid, this.score(target));
      EventBus.emit('unit:died', { entityId: target, killerEntity: by.eid, deathType: death });
      return;
    }
    this.blame(target, by);
    const unit = f.of(target).unit;
    if (!unit) return;
    // The manual: slow "once it has been severely hit"
    if (amount >= Health.max[target] * SEVERE * PACE.units) f.slowedFor[target] = unit.hitSlowDownDuration;
    if (unit.canBeSuppressed && f.crawlsFor[target] === 0 && simRng.random() < GameConstants.SUPPRESSION_CHANCE * PACE.units) {
      f.crawlsFor[target] = GameConstants.SUPPRESSION_DELAY;
    }
  }

  /** It knows who shoots at it, also when its shield has kept the shot off. */
  private blame(target: number, by: Culprit): void {
    if (by.eid < 0) return;
    this.fighters.attacker[target] = by.eid;
    this.fighters.attackedAt[target] = this.step;
    if (by.owner !== Owner.playerId[target]) this.onHurt?.(target, by.eid);
  }

  step = 0;

  /** Share of its usual rate at which something mends: under fire as much slower as the damage. */
  mending(eid: number): number {
    const f = this.fighters;
    if (this.step - f.attackedAt[eid] > UNDER_FIRE) return 1;
    return f.of(eid).pace;
  }

  /** Points towards the next rank. `quietly`: nobody is told of a promotion, for those who come trained. */
  earn(eid: number, points: number, quietly = false): void {
    const f = this.fighters;
    if (f.loadout[eid] < 0 || f.building[eid]) return;
    Veterancy.xp[eid] += points;
    const { ranks } = f.of(eid);
    const old = Math.min(Veterancy.rank[eid], ranks.length - 1);
    let rank = old;
    while (rank + 1 < ranks.length && Veterancy.xp[eid] >= ranks[rank + 1].score) rank++;
    if (rank === old) return;
    Veterancy.rank[eid] = rank;
    const more = ranks[rank].health - ranks[old].health;
    if (more > 0) { Health.max[eid] += more; Health.current[eid] += more; }
    this.onPromoted?.(eid);
    if (!quietly) EventBus.emit('unit:promoted', { entityId: eid, rank });
  }

  onPromoted: ((eid: number) => void) | null = null;

  /** Share of a gun's damage that the target takes: its armour and rank, the rocks it hides in, the pace of battle. */
  share(gun: Gun, target: number): number {
    const f = this.fighters, { unit, pace } = f.of(target);
    const share = gun.versus[Armour.type[target]] * (gun.full ? 1 : pace);
    if (!unit) return share;
    const rocks = f.onRock[target] && unit.armourTerrainBonus > 0 ? 1 - unit.armourTerrainBonus / 100 : 1;
    return share * f.rank(target).through * rocks;
  }

  private score(target: number): number {
    const { unit, building } = this.fighters.of(target);
    return unit?.score ?? building?.score ?? 0;
  }

  /** Middle of the part of a body that is nearest to a point: where one aims at a wide building. */
  static aimAt(f: Fighters, target: number, x: number, z: number, out: { x: number; z: number }): void {
    out.x = Position.x[target];
    out.z = Position.z[target];
    if (!f.building[target]) return;
    const hx = Math.max(0, Body.halfX[target] - 1), hz = Math.max(0, Body.halfZ[target] - 1);
    out.x += Math.min(hx, Math.max(-hx, x - out.x));
    out.z += Math.min(hz, Math.max(-hz, z - out.z));
  }
}
