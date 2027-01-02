/** Combat by the engine in Rust (rust/src/combat.rs), over the numbers of this class and its parts, which lie in the common memory. */
import type { GameRules } from '../config/RulesParser';
import type { Diplomacy } from '../simulation/Diplomacy';
import { Owner, Position, buildingQuery, combatQuery, unitQuery, type World } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { CombatSystem } from '../simulation/CombatSystem';
import { tell } from '../simulation/abilities/Specials';
import { Arsenal, Flight } from '../simulation/combat/Arsenal';
import { DEATHS, RustDamage, RustHunts, RustNearby, RustRuns, RustShots, RustSight } from './combatParts';
import { adopt, share, type Engine, type Numbers } from './Engine';
import { DoorList, EntitySet, ForcedMap, ShellerList, SpotMap, WhomMap } from './lists';
import { writeRules } from './rulesTables';

/** Fields of the classes that it takes over, some of them private: written once, here. */
type Open = Record<string, unknown>;

export class RustCombat extends CombatSystem {
  static override readonly transient = [...CombatSystem.transient, 'engine', 'armed'];
  /** The list of `combatQuery` itself: whoever comes while combat runs stands at its end at once. */
  private armed: readonly number[] = [];

  constructor(rules: GameRules, private readonly engine: Engine) {
    super(rules);
    const { columns } = engine, { arsenal } = this, own = this as unknown as Open;
    writeRules(engine, arsenal);
    adopt(this, 'cb_', engine);
    adopt(this.fighters, 'ft_', engine);
    own.attackMoves = new SpotMap(engine, 'attackMoves');
    own.strayed = new SpotMap(engine, 'strayed');
    own.strayedAt = new SpotMap(engine, 'strayedAt');
    own.hunts = new RustHunts(engine);
    own.atTheDoor = new DoorList(engine);
    own.forced = new ForcedMap(engine, 'forced');
    own.escorts = new WhomMap(engine, 'escorts');
    own.shellers = new ShellerList(engine);
    for (const name of ['withoutPower', 'garrison', 'spared']) own[name] = new EntitySet(columns[name]);
    own.rapid = columns.rapid;
    own.threats = columns.lo_said;
    own.nearby = new RustNearby(engine);
    own.sight = new RustSight(engine);
    own.damage = new RustDamage(this.fighters, this.nearby, arsenal, engine);
    own.shots = new RustShots(engine, arsenal.guns);
    own.runs = new RustRuns(engine);
    share(this, 'step', columns.cb_step);
    arsenal.takeWholeHits = (concerns, pace) => {
      Arsenal.prototype.takeWholeHits.call(arsenal, concerns, pace);
      arsenal.loadouts.forEach(({ pace }, i) => { columns.lo_pace[i] = pace; });
    };
    this.answer();
  }

  override update(world: World): void {
    const { engine: { call, world: w, columns }, nearby } = this, shots = this.shots as unknown as RustShots;
    this.list('units', unitQuery(world));
    this.list('buildings', buildingQuery(world));
    columns.nb_wild.set(nearby.wild);
    columns.nb_wild_count[0] = nearby.wild.length;
    call.combat_begin(w);
    call.combat_shots(w);
    // Shots may have brought somebody: survivors of a building, a leech
    this.list('units', unitQuery(world));
    this.armed = combatQuery(world);
    this.list('armed', this.armed);
    call.combat_fight(w);
    shots.list();
  }

  private list(name: 'units' | 'buildings' | 'armed', eids: readonly number[]): void {
    this.engine.columns[name].set(eids);
    this.engine.columns[`${name}_count`][0] = eids.length;
  }

  /** What Rust tells and asks while it runs: rust/src/calls.rs */
  private answer(): void {
    const { engine: { answers, columns }, arsenal: { guns }, fighters, damage } = this;
    const count = columns.armed_count;
    const withNewcomers = (): void => {
      for (let i = count[0]; i < this.armed.length; i++) columns.armed[i] = this.armed[i];
      count[0] = this.armed.length;
    };
    // The same objects again for every shot and hit, as in Shots.ts and Damage.ts
    const shot = { attackerX: 0, attackerZ: 0, targetX: 0, targetZ: 0, weaponType: '', attackerEntity: 0, targetEntity: 0, impactType: 0, impactDamage: 0, instant: false };
    const impact = { x: 0, y: 0, z: 0, owner: 0, impactType: 0, damage: 0, weaponType: '' };
    const hit = { entityId: 0, attackerEntity: -1, x: 0, z: 0, damage: 0, targetOwner: 0, attackerOwner: 0 };
    Object.assign(answers, {
      combat_fired: (_w, gunId, shooter, target, x, z) => {
        const gun = guns[gunId];
        shot.attackerX = Position.x[shooter]; shot.attackerZ = Position.z[shooter]; shot.targetX = x; shot.targetZ = z;
        shot.weaponType = gun.bullet.name; shot.attackerEntity = shooter; shot.targetEntity = target;
        shot.impactType = gun.impact; shot.impactDamage = gun.damage; shot.instant = gun.flight === Flight.Instant;
        EventBus.emit('combat:fire', shot);
        if (target >= 0) EventBus.emit('unit:attacked', { attackerEid: shooter, targetEid: target });
      },
      combat_landed: (_w, gunId, x, y, z, owner) => {
        const gun = guns[gunId];
        impact.x = x; impact.y = y; impact.z = z; impact.owner = owner;
        impact.impactType = gun.impact; impact.damage = gun.damage; impact.weaponType = gun.bullet.name;
        EventBus.emit('combat:impact', impact);
      },
      combat_blasted: (_w, x, z, radius) => EventBus.emit('combat:blast', { x, z, radius }),
      combat_shielded: (_w, eid, absorbed) => EventBus.emit('shield:hit', { eid, absorbed }),
      combat_hit: (_w, target, by, side, amount) => {
        const owner = Owner.playerId[target];
        hit.entityId = target; hit.attackerEntity = by; hit.x = Position.x[target]; hit.z = Position.z[target];
        hit.damage = amount; hit.targetOwner = owner; hit.attackerOwner = side;
        EventBus.emit('combat:hit', hit);
        if (side !== owner) EventBus.emit('unit:damaged', { entityId: target, attackerEntity: by, attackerOwner: side, x: hit.x, z: hit.z, isBuilding: fighters.building[target] === 1 });
      },
      combat_died: (_w, target, by, death) => {
        EventBus.emit('unit:died', { entityId: target, killerEntity: by, deathType: DEATHS[death] });
        withNewcomers();
      },
      combat_promoted: (_w, eid, rank) => EventBus.emit('unit:promoted', { entityId: eid, rank }),
      combat_specialHit: (_w, gunId, target, by, side) => {
        const isAll = damage.onSpecialHit?.(guns[gunId], target, { eid: by, owner: side });
        withNewcomers();
        return Number(isAll ?? false);
      },
      combat_replicaHit: (_w, eid) => { damage.onReplicaHit?.(eid); withNewcomers(); },
      combat_gaveUp: (_w, eid, target) => EventBus.emit('unit:gaveUp', { eid, target }),
      combat_stepBack: (_w, eid, shooter) => this['stepBack']?.(eid, shooter),
      combat_shown: (_w, eid, target) => tell('shown', eid, Owner.playerId[eid], Owner.playerId[target >= 0 ? target : eid]),
      combat_looksForPlace: (_w, eid) => Number(this['places'].isAsked(eid)),
      combat_isClean: (_w, eid, x, z) => Number(this['places'].isClean(eid, x, z)),
      combat_worth: (_w, eid, target) => this.worth?.(eid, target) ?? 1,
    } satisfies Engine['answers']);
  }

  override setDiplomacy(diplomacy: Diplomacy): void {
    super.setDiplomacy(diplomacy);
    const { columns } = this.engine, own = diplomacy as unknown as { cells: Uint8Array; eyes: Uint16Array; players: number };
    columns.relations.set(own.cells);
    own.cells = columns.relations as Uint8Array;
    columns.eyes.set(own.eyes);
    own.eyes = columns.eyes as Uint16Array;
    columns.led_sides[0] = own.players;
  }

  override setThreatLevel(typeName: string, level: number): void {
    const i = this.arsenal.indexOf(typeName);
    if (i >= 0) this.engine.columns.lo_said[i] = level;
  }

  // In the common memory a place is no object that could change hands
  override tradePlaces(a: number, b: number): void {
    const toA = this.getAttackMoveDestination(a), toB = this.getAttackMoveDestination(b);
    if (!toA || !toB) return;
    const { x, z } = toA;
    Object.assign(toA, { x: toB.x, z: toB.z });
    Object.assign(toB, { x, z });
  }

  override hasFiredThisTick(eid: number): boolean { const step = this.engine.columns.cb_step[0]; return step > 0 && this.engine.columns.rapid[eid] === step; }
  override refresh(eid: number): void { this.engine.call.combat_refresh(this.engine.world, eid); }
  override approach(eid: number, target: number, reach: number): boolean { return this.engine.call.combat_approach(this.engine.world, eid, target, reach) !== 0; }
  override inReach(eid: number, target: number, setUp = false, spare = 0): boolean { return this.engine.call.combat_inReach(this.engine.world, eid, target, Number(setUp), spare) !== 0; }
  override reached(eid: number, targets: readonly number[], setUp = false): number[] {
    const { listed } = this.engine.columns;
    listed.set(targets);
    return Array.from(listed.subarray(0, this.engine.call.combat_reached(this.engine.world, eid, targets.length, Number(setUp))));
  }
  override soldiersSeenBy(world: World, player: number): number[] {
    this.list('units', unitQuery(world));
    return Array.from(this.engine.columns.listed.subarray(0, this.engine.call.combat_soldiersSeenBy(this.engine.world, player)));
  }
  override canTarget(eid: number, target: number): boolean { return this.engine.call.combat_canTarget(this.engine.world, eid, target) !== 0; }
  override targetForBigGun(eid: number): number { return this.engine.call.combat_targetForBigGun(this.engine.world, eid); }
  override orderedForBigGun(eid: number, spare = 0): number { return this.engine.call.combat_orderedForBigGun(this.engine.world, eid, spare); }
  override needsBigGun(eid: number): boolean { return this.engine.call.combat_needsBigGun(this.engine.world, eid) !== 0; }
  override wantsToSetUp(eid: number): boolean { return this.engine.call.combat_wantsToSetUp(this.engine.world, eid) !== 0; }
  override intercept(intruder: number, building: number): void { this.engine.call.combat_intercept(this.engine.world, intruder, building); }
  override isWaiting(eid: number): boolean { return this.engine.call.combat_isWaiting(this.engine.world, eid) !== 0; }
}
