import { DESERT, HOSTILE, type Diplomacy } from './Diplomacy';
import type { GameSystem } from '../core/Game';
import type { World } from '../core/ECS';
import {
  Position, Health, Combat, Owner, AttackTarget, MoveTarget, Rotation, Speed,
  Armour, Body, Shield, TurretRotation, Veterancy, ViewRange, combatQuery, unitQuery, hasComponent,
} from '../core/ECS';
import type { GameRules } from '../config/RulesParser';
import type { UnitDef } from '../config/UnitDefs';
import { angleBetween, stepAngle, worldToTile, TILE_SIZE } from '../utils/MathUtils';
import { GameConstants } from '../utils/Constants';
import { simRng } from '../utils/DeterministicRNG';
import { TerrainType, type TerrainRenderer } from '../rendering/TerrainRenderer';
import { AttackRuns } from './Aircraft';
import { Arsenal, Flight, Stand, perSalvo, type Gun, type Loadout } from './combat/Arsenal';
import { Damage } from './combat/Damage';
import { Fighters, ROOTED, Rest } from './combat/Fighters';
import { Nearby } from './combat/Nearby';
import { Shots } from './combat/Shots';
import { Sight } from './combat/Sight';

/** 0 follows whatever it sees, 1 guards the place where it stands, 2 stays there. */
export type Stance = 0 | 1 | 2;

/** Steps between two searches of a unit without and with a target. */
const SEARCH = 10, LOOK_AGAIN = 25;
/** Heights of the maps' plateaus: one level of `HeightRangeBonus`. */
const LEVEL = 8;
/** Steps after which a unit thinks again about the way to its target. */
const REPATH = 15;
/** How long somebody who was hit goes on looking for the one who did it. */
const GRUDGE = 75;
const TURN_BACK = 0.05;
/** Steps after a hit in which a group on the move does not wait for its slow ones. */
const FLIGHT = 125;
/** From how far idle fighters come to help a building or harvester, how far from their place they go for it, and for how long. */
const AID_FROM = 20 * TILE_SIZE, AID_HOME = 32 * TILE_SIZE, AID_TO = 42 * TILE_SIZE, AID_FOR = 250;
/** So far from an enemy whoever has no gun stops when nobody covers him. */
const KEEP_OFF = 13 * TILE_SIZE;
/** From how far he takes cover behind a friend, and the free ground between the two. */
const COVER_FROM = 12 * TILE_SIZE, COVER_GAP = 2;
/**
 * Around himself somebody on an attack-move looks for others of his group who fight. He waits when he is farther ahead of them than
 * `LEAD`, and runs no farther ahead than that after an enemy when they shoot much farther than he does.
 */
const COMPANY = 20 * TILE_SIZE, LONGER = 3 * TILE_SIZE, LEAD = 2 * TILE_SIZE;
/** Somebody on an attack-move without a target of his own, while others of his group fight */
const enum Waits { No, Stands, JoinsIn }
/** Steps between two calls for help by the same building. */
const AID_AGAIN = 25;
/** So near to a building an engineer or saboteur is after it */
const INTRUDES = 20 * TILE_SIZE;
/** Whoever stands so near to an attacker belongs to him */
const ARMY_ROUND = 14 * TILE_SIZE;

/** Incidental buildings of rules.txt that are no buildings */
const SCENERY = /^(INBarrel|INCrash|GPSFX|GPIN|CNIN|BeaconFlare)|Wreck$/;

/** Who shoots at whom, and what a unit does to get there. */
/** He can neither shoot nor take, blow up, carry or earn anything. */
const isHarmless = (unit: UnitDef): boolean => !(unit.engineer || unit.saboteur || unit.infiltrator || unit.harvester || unit.apc || unit.canFly || unit.name === 'MCV');

export class CombatSystem implements GameSystem {
  static readonly transient = ['isFlying', 'march', 'worth', 'found'];

  readonly arsenal: Arsenal;
  readonly fighters: Fighters;
  readonly nearby: Nearby;
  readonly sight: Sight;
  readonly shots: Shots;
  readonly damage: Damage;
  private readonly runs = new AttackRuns();

  private world: World | null = null;
  private terrain: TerrainRenderer | null = null;
  private step = 0;
  private playerFactions = new Map<number, string>();

  // By entity id. `engaged` is the target a unit chose by itself.
  private engaged = new Int32Array(100_000).fill(-1);
  private claim = new Float32Array(100_000);
  private stance = new Uint8Array(100_000).fill(1);
  private hasPost = new Uint8Array(100_000);
  private postX = new Float32Array(100_000);
  private postZ = new Float32Array(100_000);
  /** This system's own move orders: a different MoveTarget is somebody else's order. */
  private pursues = new Uint8Array(100_000);
  private wayX = new Float32Array(100_000);
  private wayZ = new Float32Array(100_000);
  private repathAt = new Int32Array(100_000);
  private second = new Int32Array(100_000).fill(-1);
  /** Whom it was ordered to attack, and where that was last. */
  private sentAt = new Int32Array(100_000).fill(-1);
  private sentX = new Float32Array(100_000);
  private sentZ = new Float32Array(100_000);
  /** Targets of orders that were lost in this step (eid * 16 + player), and who was sent at them. */
  private lost = new Map<number, number[]>();
  /** Until when it helps something of its side that was shot at, and when that called last. */
  private aidsUntil = new Int32Array(100_000).fill(-1);
  private calledAt = new Int32Array(100_000).fill(-1000);
  /** On an attack-move: stands until the fight behind it is over. */
  private waits = new Uint8Array(100_000);
  /** Step of the last shot. */
  readonly firedAt = new Int32Array(100_000).fill(-1000);

  private attackMoves = new Map<number, { x: number; z: number }>();
  private escorts = new Map<number, number>();
  /** Ctrl-click: fires at friends, at bystanders and at bare ground, and at nobody else on the way. */
  private forced = new Map<number, { x: number; z: number } | null>();
  private withoutPower = new Set<number>();
  /** The garrison of a map: each guards the place that the map gave it, and no computer player leads it. */
  private garrison = new Set<number>();
  /** Nobody shoots at these without an order: a mission wants them whole, and they belong to an enemy */
  readonly spared = new Set<number>();
  /** Who ran from a worm and must come back, and the place where he stood. Any order ends it. */
  readonly strayed = new Map<number, { x: number; z: number }>();
  /** What a mission says about a type, by its number in `loadouts`, in place of its `AiThreat`. */
  private threats = new Map<number, number>();
  private rapid = new Set<number>();
  private found = new Int32Array(2048);

  constructor(rules: GameRules) {
    this.arsenal = new Arsenal(rules);
    this.fighters = new Fighters(this.arsenal.loadouts);
    this.nearby = new Nearby(this.fighters);
    this.sight = new Sight();
    this.damage = new Damage(this.fighters, this.nearby, this.arsenal);
    this.shots = new Shots(this.fighters, this.nearby, this.damage, {
      height: (x, z) => this.terrain?.getHeightAt(x, z) ?? 0,
      isInfantryRock: (x, z) => this.isInfantryRock(x, z),
    });
    this.damage.onPromoted = eid => this.refresh(eid);
    this.damage.onHurt = (eid, attacker) => {
      this.sight.betray(attacker, Owner.playerId[eid], this.step);
      const { unit } = this.fighters.of(eid);
      // A guard of the map would give up whoever shoots from farther than he may leave his post, and let himself be shot dead
      if (!unit || unit.harvester || this.garrison.has(eid)) this.callForAid(eid, attacker);
    };
  }

  init(_world: World): void {}

  // --- Units come and go ---

  registerUnit(eid: number, typeName: string): void {
    this.fighters.add(eid, this.arsenal.indexOf(typeName));
    this.engaged[eid] = this.second[eid] = this.sentAt[eid] = -1;
    this.claim[eid] = this.hasPost[eid] = this.pursues[eid] = this.waits[eid] = this.repathAt[eid] = 0;
    this.stance[eid] = 1;
    this.firedAt[eid] = this.calledAt[eid] = -1000;
    this.aidsUntil[eid] = -1;
    this.refresh(eid);
  }

  unregisterUnit(eid: number): void {
    this.release(eid);
    this.fighters.forget(eid);
    this.attackMoves.delete(eid);
    this.escorts.delete(eid);
    this.forced.delete(eid);
    this.withoutPower.delete(eid);
    this.garrison.delete(eid);
    this.strayed.delete(eid);
    this.spared.delete(eid);
    this.runs.forget(eid);
  }

  /** Range and rate of fire as others show them, after a promotion or when a big gun is set up. */
  refresh(eid: number): void {
    const lo = this.fighters.of(eid);
    if (!lo || lo.guns.length === 0) return;
    const deployed = this.fighters.deployed[eid];
    const gun = this.mainGun(eid, lo);
    Combat.attackRange[eid] = lo.reach[deployed] * (gun.flight === Flight.Arc ? 1 : this.fighters.rank(eid).range);
    Combat.rof[eid] = gun.reload;
  }

  /** The first gun that it can use as it stands. */
  private mainGun(eid: number, lo: Loadout): Gun {
    return lo.guns.find(gun => gun.stand !== (this.fighters.deployed[eid] ? Stand.Undeployed : Stand.Deployed)) ?? lo.guns[0];
  }

  // --- Orders and settings ---

  setTerrain(terrain: TerrainRenderer): void { this.terrain = terrain; }
  setDiplomacy(diplomacy: Diplomacy): void { this.fighters.diplomacy = diplomacy; }
  /** Who is in the air now: also a harvester that hangs on a carryall. */
  setFlying(fn: (eid: number) => boolean): void { this.isFlying = fn; }
  private isFlying: ((eid: number) => boolean) | null = null;
  /** Sends a group somewhere, each to a place of his own. */
  setMarch(fn: (eids: number[], x: number, z: number) => void): void { this.march = fn; }
  private march: ((eids: number[], x: number, z: number) => void) | null = null;
  setPlayerFaction(player: number, prefix: string): void { this.playerFactions.set(player, prefix); }
  getPlayerFaction(player: number): string | undefined { return this.playerFactions.get(player); }

  setDisabledBuilding(eid: number, disabled: boolean): void {
    if (disabled) this.withoutPower.add(eid); else this.withoutPower.delete(eid);
  }
  isStealthed(eid: number): boolean { return this.fighters.hidden[eid] === 1; }
  setSuppressed(eid: number, idle: boolean): void { this.rest(eid, Rest.Other, idle); }
  rest(eid: number, why: Rest, on: boolean): void {
    if (on) this.fighters.idle[eid] |= why; else this.fighters.idle[eid] &= ~why;
  }
  setDeployed(eid: number, deployed: boolean): void {
    this.fighters.deployed[eid] = deployed ? 1 : 0;
    this.release(eid);
    this.refresh(eid);
  }
  isDeployed(eid: number): boolean { return this.fighters.deployed[eid] === 1; }

  setStance(eid: number, stance: number): void { this.stance[eid] = stance; }
  getStance(eid: number): number { return this.stance[eid]; }

  setGuardPosition(eid: number, x: number, z: number): void {
    this.hasPost[eid] = 1;
    this.postX[eid] = x;
    this.postZ[eid] = z;
  }
  clearGuardPosition(eid: number): void { this.hasPost[eid] = 0; this.strayed.delete(eid); }
  getGuardPosition(eid: number): { x: number; z: number } | undefined {
    return this.hasPost[eid] ? { x: this.postX[eid], z: this.postZ[eid] } : undefined;
  }

  post(eid: number): void {
    this.garrison.add(eid);
    this.setGuardPosition(eid, Position.x[eid], Position.z[eid]);
  }
  holdsPost(eid: number): boolean { return this.garrison.has(eid); }

  setThreatLevel(typeName: string, level: number): void { this.threats.set(this.arsenal.indexOf(typeName), level); }

  /** From the movement: as near to where it was sent as it gets. */
  arrived(eid: number): void {
    const toPost = this.wayX[eid] === this.postX[eid] && this.wayZ[eid] === this.postZ[eid];
    if (this.pursues[eid] && !toPost) return;
    this.attackMoves.delete(eid);
    this.pursues[eid] = this.hasPost[eid] = 0;
  }

  tradePlaces(a: number, b: number): void {
    const toA = this.attackMoves.get(a), toB = this.attackMoves.get(b);
    if (toA && toB) { this.attackMoves.set(a, toB); this.attackMoves.set(b, toA); }
  }

  /** For the movement: on a plain move and hit within the last seconds, so the group does not wait for anybody. */
  flees(eid: number): boolean { return this.step - this.fighters.attackedAt[eid] < FLIGHT && !this.attackMoves.has(eid); }

  /** From the movement: it stepped aside for a friend, and its post is where it stands now. */
  madeRoom(eid: number): void { this.hasPost[eid] = 0; }

  setEscortTarget(eid: number, target: number): void { this.escorts.set(eid, target); }
  clearEscortTarget(eid: number): void { this.escorts.delete(eid); }
  getEscortTarget(eid: number): number | undefined { return this.escorts.get(eid); }

  /** Goes where it was going, but stops and fights whatever it meets. Call it after the move order. */
  setAttackMove(eids: number[]): void {
    for (const eid of eids) if (MoveTarget.active[eid] === 1) this.restoreAttackMove(eid, { x: MoveTarget.x[eid], z: MoveTarget.z[eid] });
  }
  restoreAttackMove(eid: number, to: { x: number; z: number }): void {
    this.attackMoves.set(eid, to);
    this.pursues[eid] = 0;
  }
  clearAttackMove(eids: number[]): void { for (const eid of eids) this.attackMoves.delete(eid); }
  isAttackMove(eid: number): boolean { return this.attackMoves.has(eid); }
  getAttackMoveDestination(eid: number): { x: number; z: number } | undefined { return this.attackMoves.get(eid); }

  /** Attack one thing until it is gone; `force`: whatever else happens, and also one's own, friends and bystanders. */
  attack(eid: number, target: number, force = false): void {
    AttackTarget.entityId[eid] = target;
    AttackTarget.active[eid] = 1;
    if (force) this.forced.set(eid, null); else this.forced.delete(eid);
  }
  /** Fire at a place until told otherwise. */
  attackGround(eid: number, x: number, z: number): void {
    AttackTarget.active[eid] = 0;
    this.forced.set(eid, { x, z });
  }

  isSuppressed(eid: number): boolean { return this.fighters.crawlsFor[eid] > 0; }
  hasFiredThisTick(eid: number): boolean { return this.rapid.has(eid); }
  addXp(eid: number, points: number, quietly = false): void { this.damage.earn(eid, points, quietly); }
  /** So many ranks above its present one, for those who come trained. */
  promote(eid: number, ranks: number): void {
    if (eid < 0 || this.fighters.building[eid]) return;
    const levels = this.fighters.of(eid).ranks, rank = Math.min(levels.length - 1, Veterancy.rank[eid] + ranks);
    if (rank > Veterancy.rank[eid]) this.damage.earn(eid, levels[rank].score - Veterancy.xp[eid], true);
  }

  /** Everything a unit was told or had in mind is over. */
  forgetOrders(eid: number): void {
    this.release(eid);
    this.attackMoves.delete(eid);
    this.escorts.delete(eid);
    this.forced.delete(eid);
    this.strayed.delete(eid);
    this.hasPost[eid] = this.pursues[eid] = 0;
  }

  private errandAt = new Int32Array(100_000).fill(-10);

  /** Goes to something and says when it is there: engineers, bombers, men who board. */
  approach(eid: number, target: number, reach: number): boolean {
    this.errandAt[eid] = this.step;
    if (this.fighters.gapTo(Position.x[eid], Position.z[eid], target) <= reach + Body.radius[eid]) { this.halt(eid); return true; }
    if (MoveTarget.active[eid] === 0) this.pursues[eid] = 0;
    this.pursue(eid, Position.x[target], Position.z[target]);
    return false;
  }

  /** Somebody else gave a move order after `approach`. */
  wasSentAway(eid: number): boolean {
    return this.pursues[eid] === 1 && MoveTarget.active[eid] === 1 && !this.onOurWay(eid);
  }

  /** Could it hit that from where it stands? `setUp`: if its big gun were set up. */
  inReach(eid: number, target: number, setUp = false): boolean {
    const lo = this.fighters.of(eid);
    return this.fighters.gapTo(Position.x[eid], Position.z[eid], target) <= this.rangeTo(eid, lo, target, setUp);
  }

  /** Neither drives nor makes room: a gun set up, a tank asleep. */
  isRooted(eid: number): boolean {
    return this.fighters.deployed[eid] === 1 || (this.fighters.idle[eid] & ROOTED) !== 0;
  }

  /** What is left of a unit's speed: a higher rank may be faster, a hit slows most houses' vehicles, men under fire crawl. */
  speedFactor(eid: number): number {
    const f = this.fighters, unit = f.loadout[eid] >= 0 ? f.of(eid).unit : null;
    if (!unit || unit.speed <= 0) return 1;
    if (this.isRooted(eid)) return 0;
    let factor = f.rank(eid).speed / unit.speed;
    if (f.slowedFor[eid] > 0) factor *= 1 - unit.hitSlowDownAmount / 100;
    if (f.crawlsFor[eid] > 0) factor *= GameConstants.SUPPRESSION_SPEED_MULT;
    return factor;
  }

  isFoe(side: number, eid: number): boolean { return this.fighters.isFoe(side, eid); }

  /** The unit or building that a player's units could attack now. */
  canTarget(eid: number, target: number): boolean {
    const f = this.fighters;
    return f.lives(target) && f.shownTo(target, Owner.playerId[eid]) && (f.idle[target] & Rest.Rising) === 0 && f.powerAgainst(eid, target) > 0;
  }

  // --- The step ---

  update(world: World, _dt: number): void {
    this.world = world;
    this.step++;
    this.damage.step = this.step;
    this.damage.begin(world);
    this.rapid.clear();
    if (this.terrain) {
      this.nearby.fit(this.terrain.getMapWidth(), this.terrain.getMapHeight());
      this.sight.fit(this.terrain.getMapWidth(), this.terrain.getMapHeight());
    }
    this.nearby.rebuild(world);
    this.sight.update(world, this.step, this.fighters.rangeIntoRock);
    this.recover(world);
    this.shots.update();
    this.escort();
    this.holdBackTheUnarmed();
    if (this.step % AID_AGAIN === 0) this.callAgainstIntruders(world);
    const armed = combatQuery(world);
    for (let i = 0; i < armed.length; i++) {
      const eid = armed[i];
      if (this.fighters.lives(eid)) this.think(eid, this.fighters.of(eid));
    }
    this.goOnWithoutTarget();
  }

  /** Slow-downs wear off, and who stands on infantry rock is looked up now and then. */
  private recover(world: World): void {
    const f = this.fighters, units = unitQuery(world);
    for (let i = 0; i < units.length; i++) {
      const eid = units[i];
      if (f.loadout[eid] < 0) continue;
      if (this.isFlying) f.flies[eid] = this.isFlying(eid) ? 1 : 0;
      if (f.slowedFor[eid] > 0) f.slowedFor[eid]--;
      if (f.crawlsFor[eid] > 0) f.crawlsFor[eid]--;
      if (f.berserkFor[eid] > 0) f.berserkFor[eid]--;
      if (f.infantry[eid] && (eid + this.step) % 8 === 0) f.onRock[eid] = this.isInfantryRock(Position.x[eid], Position.z[eid]) ? 1 : 0;
    }
  }

  private escort(): void {
    for (const [eid, whom] of this.escorts) {
      if (Health.current[whom] > 0 && Position.x[whom] < 0) continue; // he sits in a transport: they wait until he comes out
      const isArmed = hasComponent(this.world!, Combat, eid);
      if (!this.fighters.lives(whom) || this.fighters.isFoe(Owner.playerId[eid], whom)) {
        const next = isArmed ? undefined : this.armedFriends(eid).find(friend => friend !== whom);
        if (next !== undefined) this.escorts.set(eid, next);
        else { this.escorts.delete(eid); this.hasPost[eid] = 0; }
        continue;
      }
      if (isArmed || !this.takeCover(eid, [whom])) this.setGuardPosition(eid, Position.x[whom] + (eid % 5 - 2) * 2, Position.z[whom] + (eid % 3 - 1) * 2);
      // Who has no gun does not think for himself
      if (!isArmed) this.goToPost(eid);
    }
  }

  /** On an attack-move whoever has no gun stays behind the vehicles that fight beside him, and alone he stops before an enemy. */
  private holdBackTheUnarmed(): void {
    for (const [eid, goal] of this.attackMoves) {
      if ((eid + this.step) % SEARCH !== 0 || hasComponent(this.world!, Combat, eid) || !this.fighters.lives(eid)) continue;
      if (this.takeCover(eid, this.armedFriends(eid).filter(friend => this.attackMoves.has(friend)))) this.goToPost(eid);
      else if (this.seesAFoe(eid)) this.halt(eid);
      else if (MoveTarget.active[eid] === 0 || this.pursues[eid]) {
        this.pursues[eid] = this.hasPost[eid] = 0;
        MoveTarget.x[eid] = goal.x;
        MoveTarget.z[eid] = goal.z;
        MoveTarget.active[eid] = 1;
      }
    }
  }

  /** The vehicles with a gun around somebody, or the men when there are none; the nearest first. */
  private armedFriends(eid: number): number[] {
    const f = this.fighters, x = Position.x[eid], z = Position.z[eid];
    const friends = Array.from(this.found.subarray(0, this.nearby.units(x, z, COVER_FROM, this.found)))
      .filter(other => other !== eid && Owner.playerId[other] === Owner.playerId[eid] && f.lives(other) && !f.flies[other] && f.of(other).guns.length > 0)
      .sort((a, b) => this.away(a, x, z) - this.away(b, x, z) || a - b);
    const vehicles = friends.filter(other => f.infantry[other] === 0);
    return vehicles.length > 0 ? vehicles : friends;
  }

  /** His post is behind the hindmost of them, as seen from whom they fight. False when they fight nobody. */
  private takeCover(eid: number, friends: number[]): boolean {
    const fighting = friends.find(friend => this.targetOf(friend) >= 0);
    if (fighting === undefined) return false;
    const foe = this.targetOf(fighting), x = Position.x[foe], z = Position.z[foe];
    const last = friends.reduce((a, b) => this.away(b, x, z) > this.away(a, x, z) ? b : a), far = this.away(last, x, z) || 1;
    const backX = (Position.x[last] - x) / far, backZ = (Position.z[last] - z) / far;
    const back = Body.radius[last] + Body.radius[eid] + COVER_GAP, aside = ((eid * 0.618) % 1 - 0.5) * 8;
    this.setGuardPosition(eid, Position.x[last] + backX * back - backZ * aside, Position.z[last] + backZ * back + backX * aside);
    return true;
  }

  private goToPost(eid: number): void {
    if (this.away(eid, this.postX[eid], this.postZ[eid]) > 4) this.pursue(eid, this.postX[eid], this.postZ[eid]);
    else if (this.pursues[eid] || this.attackMoves.has(eid)) this.halt(eid);
  }

  private seesAFoe(eid: number): boolean {
    const f = this.fighters, me = Owner.playerId[eid], x = Position.x[eid], z = Position.z[eid];
    const isFoe = (other: number) => f.isFoe(me, other) && Owner.playerId[other] !== DESERT && f.lives(other) && f.shownTo(other, me)
      && f.of(other).guns.length > 0 && f.gapTo(x, z, other) < KEEP_OFF && this.sight.sees(me, Position.x[other], Position.z[other], f.onRock[other] === 1);
    const count = this.nearby.units(x, z, KEEP_OFF, this.found);
    for (let i = 0; i < count; i++) if (isFoe(this.found[i])) return true;
    return this.nearby.buildings.some(isFoe);
  }

  private think(eid: number, lo: Loadout): void {
    const f = this.fighters;
    if (Combat.fireTimer[eid] > 0) Combat.fireTimer[eid]--;
    if (Combat.fireTimer2[eid] > 0) Combat.fireTimer2[eid]--;
    if (f.idle[eid] || this.withoutPower.has(eid)) { this.release(eid); return; }
    if (this.step - this.errandAt[eid] <= 1) return; // on his way to a door, not to fight

    const isBuilding = f.building[eid] === 1;
    const place = this.forced.size > 0 ? this.forced.get(eid) : undefined;
    if (place && AttackTarget.active[eid] === 0) { this.fireAtPlace(eid, lo, place); return; }

    let ordered = false, target = -1;
    if (AttackTarget.active[eid] === 1 && f.berserkFor[eid] === 0) {
      target = AttackTarget.entityId[eid];
      ordered = this.canTarget(eid, target) && target !== eid
        && (this.forced.has(eid) || (f.isFoe(Owner.playerId[eid], target) && !this.isCarriedOff(target)));
      if (ordered) { this.sentAt[eid] = target; this.sentX[eid] = Position.x[target]; this.sentZ[eid] = Position.z[target]; }
      else { this.loseTarget(eid, target); target = -1; }
    }
    const goal = this.attackMoves.size > 0 ? this.attackMoves.get(eid) : undefined;
    if (this.pursues[eid] && !this.onOurWay(eid)) {
      this.pursues[eid] = 0; // arrived, or somebody gave another order
    }
    const underway = !isBuilding && MoveTarget.active[eid] === 1 && this.pursues[eid] === 0 && f.berserkFor[eid] === 0;
    if (goal && underway && !ordered) { goal.x = MoveTarget.x[eid]; goal.z = MoveTarget.z[eid]; }

    if (ordered) {
      this.hasPost[eid] = 0;
      const foe = this.foeOnTheWay(eid, lo, target);
      if (foe >= 0 && f.building[target] === 0) {
        this.pursue(eid, Position.x[target], Position.z[target]);
        this.useGuns(eid, lo, foe, false, false);
        return;
      }
      if (foe >= 0) target = foe;
    } else {
      // A unit on its way to somewhere only fires at what it passes
      const passing = underway && !goal;
      if (passing && !lo.turns) this.release(eid);
      else target = this.lookOut(eid, lo, passing || isBuilding || this.stance[eid] === 2, goal !== undefined);
    }

    if (target < 0) {
      this.relax(eid, lo, isBuilding, underway, goal);
      return;
    }

    const knife = this.drawsKnife(lo, target, eid);
    const range = this.rangeTo(eid, lo, target, knife), gap = f.gapTo(Position.x[eid], Position.z[eid], target);
    const near = gap <= range;
    if (f.flies[eid] && lo.unit?.ornithopter && (ordered || !underway || goal) && this.stance[eid] !== 2) { this.flyAt(eid, lo, target, near); return; }
    // A Buzzsaw cuts men down by driving through them
    const mows = lo.unit?.prefersCrush === true && f.infantry[target] === 1 && f.onRock[target] === 0 && this.stance[eid] !== 2;
    if (near && !(mows && (ordered || !underway || goal))) {
      if (ordered || goal || this.pursues[eid]) this.halt(eid);
    } else if (!isBuilding && f.deployed[eid] === 0 && (ordered || !underway || goal) && (ordered || this.stance[eid] !== 2)) {
      this.pursue(eid, Position.x[target], Position.z[target]);
    }
    if (gap <= range + 6) this.useGuns(eid, lo, target, knife, MoveTarget.active[eid] === 0);
    else this.turnBack(eid, lo);
  }

  /** Hangs on a carryall that flies home with it. */
  private isCarriedOff(target: number): boolean {
    return this.fighters.flies[target] === 1 && this.fighters.of(target).unit?.canFly === false;
  }

  /** The target of its order is dead, carried off or hidden. */
  private loseTarget(eid: number, target: number): void {
    const f = this.fighters, known = this.sentAt[eid] === target, key = target * 16 + Owner.playerId[eid];
    AttackTarget.active[eid] = 0;
    this.sentAt[eid] = -1;
    this.forced.delete(eid);
    this.halt(eid);
    if (!known || f.building[eid] || f.flies[eid] || f.deployed[eid] || this.stance[eid] === 2) return;
    const sent = this.lost.get(key);
    if (sent) sent.push(eid); else this.lost.set(key, [eid]);
  }

  /** A group whose target got away goes on to where it was last. If it is dead, those who were not there yet come as near as they can shoot. */
  private goOnWithoutTarget(): void {
    for (const [key, sent] of this.lost) {
      const target = key >> 4, [first] = sent, x = this.sentX[first], z = this.sentZ[first];
      const isOver = !this.fighters.lives(target) || !this.fighters.isFoe(Owner.playerId[first], target);
      const reach = (eid: number) => Combat.attackRange[eid] + Body.radius[target];
      const late = isOver ? sent.filter(eid => this.away(eid, x, z) > reach(eid)) : sent;
      if (late.length === 0) continue;
      const fromX = late.reduce((sum, eid) => sum + Position.x[eid], 0) / late.length - x, fromZ = late.reduce((sum, eid) => sum + Position.z[eid], 0) / late.length - z;
      const short = isOver ? Math.min(1, Math.min(...late.map(reach)) / Math.hypot(fromX, fromZ)) : 0;
      this.march?.(late, x + fromX * short, z + fromZ * short);
      this.setAttackMove(late);
    }
    this.lost.clear();
  }

  /**
   * An armed enemy in reach whom it shoots at although it was sent at something else: a building that does not shoot can wait,
   * and on the way to any other target a turret fires at what it passes.
   */
  private foeOnTheWay(eid: number, lo: Loadout, target: number): number {
    const f = this.fighters, its = f.of(target), [gun] = lo.guns;
    const waits = its.building !== null ? its.guns.length === 0 : lo.turns && f.deployed[eid] === 0 && !this.inReach(eid, target);
    if (!waits || this.forced.has(eid) || f.building[eid] || f.flies[eid] || gun.bullet.deviate || gun.bullet.leech) { this.release(eid); return -1; }
    const foe = this.lookOut(eid, lo, true, false, true);
    return foe >= 0 && this.inReach(eid, foe) ? foe : -1;
  }

  /** The target that it chooses by itself. */
  private lookOut(eid: number, lo: Loadout, onlyInRange: boolean, marching: boolean, onlyArmed = false): number {
    let target = this.engaged[eid];
    if (target >= 0 && !this.mayGoOn(eid, target, onlyInRange)) { this.release(eid); target = -1; }
    // In the middle of a salvo it turns to the next one at once
    if ((eid + this.step) % (target < 0 ? SEARCH : LOOK_AGAIN) === 0 || (target < 0 && Combat.salvo[eid] > 0)) {
      target = this.choose(eid, lo, target, onlyInRange, marching, onlyArmed);
      this.engage(eid, target);
    }
    return target;
  }

  private onOurWay(eid: number): boolean {
    return MoveTarget.active[eid] === 1 && Math.abs(MoveTarget.x[eid] - this.wayX[eid]) + Math.abs(MoveTarget.z[eid] - this.wayZ[eid]) <= 0.5;
  }

  /** Nothing to shoot at: on to the goal, or back to the post. */
  private relax(eid: number, lo: Loadout, isBuilding: boolean, underway: boolean, goal: { x: number; z: number } | undefined): void {
    if (lo.guns.length > 1 && !isBuilding) this.useGuns(eid, lo, -1, false, MoveTarget.active[eid] === 0);
    else this.turnBack(eid, lo);
    if (isBuilding) return;
    if (goal) {
      if ((eid + this.step) % LOOK_AGAIN === 0) {
        this.waits[eid] = this.isAheadOfTheFight(eid, goal) ? Waits.Stands : Waits.No;
        const house = this.waits[eid] && !this.fighters.infantry[eid] ? this.houseOfComrades(eid, goal) : -1;
        if (house >= 0) { this.waits[eid] = Waits.JoinsIn; this.pursue(eid, Position.x[house], Position.z[house]); }
      }
      if (this.waits[eid] === Waits.Stands) this.halt(eid);
      if (this.waits[eid]) return;
      if (MoveTarget.active[eid] === 1 && !this.pursues[eid]) return;
      if (this.away(eid, goal.x, goal.z) <= 3) {
        this.attackMoves.delete(eid);
        this.hasPost[eid] = 0;
        return;
      }
      if (this.step < this.repathAt[eid]) return;
      this.pursues[eid] = 0;
      this.repathAt[eid] = this.step + REPATH;
      MoveTarget.x[eid] = goal.x;
      MoveTarget.z[eid] = goal.z;
      MoveTarget.active[eid] = 1;
      return;
    }
    if (underway) {
      if (!this.escorts.has(eid)) this.hasPost[eid] = 0;
      return;
    }
    if (this.pursues[eid] && this.wayX[eid] === this.postX[eid] && this.wayZ[eid] === this.postZ[eid]) return;
    if (!this.hasPost[eid]) this.setGuardPosition(eid, Position.x[eid], Position.z[eid]);
    else if (this.fighters.deployed[eid] === 0 && this.away(eid, this.postX[eid], this.postZ[eid]) > 4) this.pursue(eid, this.postX[eid], this.postZ[eid]);
    else this.halt(eid);
  }

  // --- Choice of target ---

  private mayGoOn(eid: number, target: number, onlyInRange: boolean): boolean {
    const f = this.fighters, me = Owner.playerId[eid];
    if (!f.lives(target) || !f.shownTo(target, me) || (!f.isFoe(me, target) && f.berserkFor[eid] === 0)) return false;
    if (onlyInRange || this.stance[eid] === 2) return f.gapTo(Position.x[eid], Position.z[eid], target) <= Combat.attackRange[eid] + 3 * TILE_SIZE;
    if (this.attackMoves.has(eid) || this.stance[eid] === 0) return f.gapTo(Position.x[eid], Position.z[eid], target) < this.leash(eid) * 1.5;
    return f.gapTo(this.postX[eid], this.postZ[eid], target) <= (this.aids(eid) ? AID_TO : this.leash(eid));
  }

  /** An engineer went through a base full of idle tanks and took the yard: nobody was hit, so nobody was called. */
  private callAgainstIntruders(world: World): void {
    const f = this.fighters;
    for (const eid of unitQuery(world)) {
      if (!f.lives(eid) || !(f.of(eid).unit?.engineer || f.of(eid).unit?.saboteur)) continue;
      const x = Position.x[eid], z = Position.z[eid];
      let house = -1, best = INTRUDES;
      for (const building of this.nearby.buildings) {
        if (!f.lives(building) || !f.isFoe(Owner.playerId[building], eid) || f.of(building).building?.wall || !this.sight.sees(Owner.playerId[building], x, z)) continue;
        const gap = f.gapTo(x, z, building);
        if (gap < best) { best = gap; house = building; }
      }
      if (house >= 0) this.callForAid(house, eid);
    }
  }

  private aids(eid: number): boolean { return this.step < this.aidsUntil[eid]; }

  /** Idle fighters nearby go for whoever shoots at a building, a harvester or a guard of the map, as many as it takes, and return afterwards. */
  private callForAid(eid: number, attacker: number): void {
    const f = this.fighters;
    if (this.step - this.calledAt[eid] < AID_AGAIN || Owner.playerId[attacker] === DESERT || !f.lives(attacker)) return;
    this.calledAt[eid] = this.step;
    const x = Position.x[eid], z = Position.z[eid];
    // An army stood in the west of the base while a refinery in the east of it was razed
    const from = f.building[eid] ? AID_HOME : AID_FROM;
    const near = Array.from(this.found.subarray(0, this.nearby.units(x, z, from, this.found)))
      .map(helper => ({ helper, gap: this.away(helper, x, z) })).sort((a, b) => a.gap - b.gap || a.helper - b.helper);
    if (f.of(eid).unit?.harvester && this.isArmyAt(attacker, near)) return;
    for (const { helper, gap } of near) {
      if (gap > from) return;
      if (!f.isFriend(Owner.playerId[helper], eid) || !f.isFoe(Owner.playerId[helper], attacker)) continue;
      if (this.aids(helper)) { this.aidsUntil[helper] = this.step + AID_FOR; continue; }
      if (f.claimed[attacker] > Health.current[attacker] || !this.isIdle(helper) || !this.canTarget(helper, attacker)) continue;
      const lo = f.of(helper);
      // A guard of the map has nobody else who could do it better
      if (!this.garrison.has(helper) && lo.power[f.flies[attacker]][Armour.type[attacker]] < 0.12 * lo.bestPower[0]) continue;
      if (!this.hasPost[helper]) this.setGuardPosition(helper, Position.x[helper], Position.z[helper]);
      this.aidsUntil[helper] = this.step + AID_FOR;
      this.engage(helper, attacker);
    }
  }

  /** Do more stand round this enemy than those could beat who would come? For one harvester they ran one by one into a whole army. */
  private isArmyAt(attacker: number, near: { helper: number }[]): boolean {
    const f = this.fighters, side = Owner.playerId[attacker], worth = (eid: number) => (f.lives(eid) && f.of(eid).guns.length > 0 ? f.of(eid).unit?.cost ?? 0 : 0);
    let help = 0, foes = 0;
    for (const { helper } of near) if (f.lives(helper) && f.isFoe(Owner.playerId[helper], attacker) && (this.aids(helper) || this.isIdle(helper))) help += worth(helper);
    const count = this.nearby.units(Position.x[attacker], Position.z[attacker], ARMY_ROUND, this.found);
    for (let i = 0; i < count; i++) if (Owner.playerId[this.found[i]] === side) foes += worth(this.found[i]);
    return foes > help;
  }

  /** A fighter without order or enemy who may leave its place. */
  private isIdle(eid: number): boolean {
    const f = this.fighters;
    return this.isWaiting(eid) && f.of(eid).guns.length > 0 && !f.flies[eid] && this.engaged[eid] < 0;
  }

  /** Without an order, and free to leave its place. */
  isWaiting(eid: number): boolean {
    const f = this.fighters;
    return f.lives(eid) && !f.building[eid] && !f.idle[eid] && !f.deployed[eid] && this.stance[eid] !== 2
      && AttackTarget.active[eid] === 0 && (MoveTarget.active[eid] === 0 || this.pursues[eid] === 1)
      && !this.attackMoves.has(eid) && !this.escorts.has(eid) && !this.forced.has(eid) && this.step - this.errandAt[eid] > 1;
  }

  private leash(eid: number): number {
    return Math.max(GameConstants.GUARD_TILE_RANGE * TILE_SIZE, Combat.attackRange[eid]);
  }

  private choose(eid: number, lo: Loadout, current: number, onlyInRange: boolean, marching: boolean, onlyArmed: boolean): number {
    const f = this.fighters, me = Owner.playerId[eid], wild = f.berserkFor[eid] > 0;
    const x = Position.x[eid], z = Position.z[eid];
    const deployed = f.deployed[eid];
    const reach = Combat.attackRange[eid] + this.bonus(eid, lo, this.mainGun(eid, lo), Position.y[eid] - LEVEL);
    const radius = onlyInRange || deployed ? reach : Math.max(reach, marching ? Math.min(ViewRange.range[eid], this.leash(eid)) : this.leash(eid));
    const best = lo.bestPower[deployed];
    let chosen = -1, top = 0;
    const weigh = (target: number) => {
      if (target === eid || !f.lives(target)) return;
      if (!wild && !f.isFoe(me, target)) return;
      if (!f.shownTo(target, me) || (f.idle[target] & Rest.Rising) !== 0) return;
      const power = lo.power[deployed * 2 + f.flies[target]][Armour.type[target]];
      if (power <= 0) return;
      const gap = f.gapTo(x, z, target);
      if (gap > radius || (gap > reach && Owner.playerId[target] === DESERT)) return; // nobody runs after a worm
      const grudge = f.attacker[eid] === target && this.step - f.attackedAt[eid] < GRUDGE;
      if (gap > reach && !grudge && guns && f.gapTo(guns.x, guns.z, target) > reach + LEAD) return;
      if (!grudge && !this.sight.sees(me, Position.x[target], Position.z[target], f.onRock[target] === 1)) return;
      const its = f.of(target), said = this.threats.get(f.loadout[target]);
      if (said === undefined && this.isPassedBy(target, way, gap > reach)) return;
      if (this.spared.has(target) && !grudge) return;
      if (onlyArmed && its.guns.length === 0) return;
      let danger = said !== undefined ? 10 + said : its.unit ? 10 + its.unit.aiThreat : its.guns.length > 0 ? 80 : its.building?.wall ? 0.2 : 4;
      if (grudge) danger += 50;
      let worth = this.worth ? this.worth(eid, target) : 1;
      if (worth <= 0) return;
      const effect = power / best;
      if (effect < 0.12 && gap > reach) return; // a sniper does not run after a tank
      if (lo.guns[0].bullet.isLaser && hasComponent(this.world!, Shield, target) && Shield.current[target] > 0) worth *= 0.3;
      if (target !== current && f.incoming[target] + f.claimed[target] > Health.current[target] * 1.2) worth *= 0.2;
      const wounded = 1 - Health.current[target] / Math.max(1, Health.max[target]);
      const score = danger * (0.05 + effect) * worth * (1 + 0.5 * wounded) * (target === current ? 1.3 : 1)
        / ((1 + Math.max(0, gap - reach) / 6) * (1 + gap / 40));
      if (score > top) { top = score; chosen = target; }
    };
    const way = marching ? this.attackMoves.get(eid) : undefined;
    const guns = marching && radius > reach ? this.comradesInFight(eid, reach + LONGER) : null;
    const count = this.nearby.units(x, z, radius, this.found);
    for (let i = 0; i < count; i++) weigh(this.found[i]);
    for (const building of this.nearby.buildings) weigh(building);
    if (chosen < 0 && current >= 0 && this.aids(eid)) return current;
    const attacker = f.attacker[eid];
    if (chosen < 0 && attacker >= 0 && !onlyInRange && this.step - f.attackedAt[eid] < GRUDGE && f.lives(attacker)
      && f.isFoe(me, attacker) && this.canTarget(eid, attacker) && f.gapTo(x, z, attacker) < this.leash(eid) * 1.3) return attacker;
    return chosen;
  }

  /**
   * Nobody fights barrels, wrecks and scenery by himself. Empty houses and walls of the map's own villages, and a mission's tents and
   * windtraps, are fought only where an attack-move leads: a whole army stood for a minute and a half before a deserted village on its way,
   * and another left the four windtraps standing that the script wanted down. Nobody leaves his way or his post for a civilian: ten men
   * ran after them through a whole ship while its clock went down.
   */
  private isPassedBy(target: number, way: { x: number; z: number } | undefined, isOutOfReach: boolean): boolean {
    const { building, unit, guns } = this.fighters.of(target), owner = Owner.playerId[target], isOfTheMap = owner >= HOSTILE;
    if (guns.length > 0) return false;
    if (unit) return isHarmless(unit) && this.fighters.diplomacy.isUnled(owner) && (isOutOfReach || (way !== undefined && this.away(target, way.x, way.z) > COMPANY));
    if (!building) return false;
    const isScenery = building.house === 'Incidental';
    if (isScenery && (isOfTheMap || SCENERY.test(building.name))) return true;
    if (!isScenery && !isOfTheMap) return false;
    return way ? this.away(target, way.x, way.z) > COMPANY : isOfTheMap;
  }

  /**
   * The middle of those around him on the same attack-move who fight now and shoot at least so far. The side of a mission script is no
   * group: its squads come from different places, and in the home world of the Ordos all of them stayed at the first building that one attacked.
   */
  private comradesInFight(eid: number, reach: number): { x: number; z: number } | null {
    const f = this.fighters, goal = this.attackMoves.get(eid)!;
    if (f.diplomacy.isUnled(Owner.playerId[eid])) return null;
    let n = 0, x = 0, z = 0;
    const count = this.nearby.units(Position.x[eid], Position.z[eid], COMPANY, this.found);
    for (let i = 0; i < count; i++) {
      const other = this.found[i];
      if (Owner.playerId[other] !== Owner.playerId[eid] || this.targetOf(other) < 0 || other === eid || Combat.attackRange[other] < reach || !f.lives(other)) continue;
      const to = this.attackMoves.get(other);
      if (!to || Math.hypot(to.x - goal.x, to.z - goal.z) > COMPANY) continue;
      n++; x += Position.x[other]; z += Position.z[other];
    }
    return n > 0 ? { x: x / n, z: z / n } : null;
  }

  /**
   * What his comrades shoot at if it is only a house that does not shoot back: then the others help to bring it down. Twelve stood in the
   * enemy's base and looked on while two catapults took apart one windtrap after the other. Men keep out of it: the shells would hit them.
   */
  private houseOfComrades(eid: number, goal: { x: number; z: number }): number {
    const f = this.fighters, count = this.nearby.units(Position.x[eid], Position.z[eid], COMPANY, this.found);
    let house = -1, best = Infinity;
    for (let i = 0; i < count; i++) {
      const other = this.found[i], target = f.lives(other) && Owner.playerId[other] === Owner.playerId[eid] ? this.targetOf(other) : -1, to = target >= 0 ? this.attackMoves.get(other) : undefined;
      if (!to || Math.hypot(to.x - goal.x, to.z - goal.z) > COMPANY || !f.lives(target)) continue;
      if (!f.building[target] || f.of(target).guns.length > 0) return -1;
      const gap = f.gapTo(Position.x[eid], Position.z[eid], target);
      if (gap < best) { best = gap; house = target; }
    }
    return house;
  }

  private isAheadOfTheFight(eid: number, goal: { x: number; z: number }): boolean {
    const fight = this.comradesInFight(eid, 0);
    return fight !== null && Math.hypot(fight.x - goal.x, fight.z - goal.z) - LEAD > this.away(eid, goal.x, goal.z);
  }

  /** How much a special weapon is worth against a target (deviator, leech, contaminator); 0 = never by itself. */
  worth: ((eid: number, target: number) => number) | null = null;

  private engage(eid: number, target: number): void {
    if (this.engaged[eid] === target) return;
    this.release(eid);
    if (target < 0) return;
    this.engaged[eid] = target;
    const f = this.fighters, lo = f.of(eid);
    let salvo = 0;
    for (const gun of lo.guns) if (gun.stand !== (f.deployed[eid] ? Stand.Undeployed : Stand.Deployed)) salvo += perSalvo(gun) * gun.versus[Armour.type[target]];
    this.claim[eid] = salvo * f.of(target).pace;
    f.claimed[target] += this.claim[eid];
  }

  private release(eid: number): void {
    const target = this.engaged[eid];
    if (target < 0) return;
    this.engaged[eid] = -1;
    this.fighters.claimed[target] = Math.max(0, this.fighters.claimed[target] - this.claim[eid]);
  }

  /** What a unit fights now, by order or by itself; -1 = nothing. */
  targetOf(eid: number): number {
    return this.engaged[eid] < 0 && AttackTarget.active[eid] === 1 ? AttackTarget.entityId[eid] : this.engaged[eid];
  }

  // --- Movement towards a target ---

  private pursue(eid: number, x: number, z: number): void {
    if (this.pursues[eid] && Math.abs(this.wayX[eid] - x) + Math.abs(this.wayZ[eid] - z) < 2) return;
    if (this.step < this.repathAt[eid]) return;
    this.repathAt[eid] = this.step + REPATH;
    this.pursues[eid] = 1;
    MoveTarget.x[eid] = this.wayX[eid] = x;
    MoveTarget.z[eid] = this.wayZ[eid] = z;
    MoveTarget.active[eid] = 1;
  }

  private flyAt(eid: number, lo: Loadout, target: number, isInRange: boolean): void {
    const [gun] = lo.guns, size = this.fighters.building[target] ? Body.radius[target] : 0;
    const way = this.runs.steer(eid, target, this.step, size, gun.maxYaw >= Math.PI, gun.reload);
    MoveTarget.x[eid] = this.wayX[eid] = way.x;
    MoveTarget.z[eid] = this.wayZ[eid] = way.z;
    MoveTarget.active[eid] = this.pursues[eid] = 1;
    if (!isInRange || !way.shoots) return;
    // It passes too fast for its slow rack, and the missiles find their way by themselves
    const yaw = wrap(angleBetween(Position.x[eid], Position.z[eid], Position.x[target], Position.z[target]) - Rotation.y[eid]);
    TurretRotation.y[eid] = Rotation.y[eid] + Math.max(gun.minYaw, Math.min(gun.maxYaw, yaw));
    this.useGuns(eid, lo, target, false, false);
  }

  private halt(eid: number): void {
    this.pursues[eid] = 0;
    if (this.fighters.building[eid] === 0) MoveTarget.active[eid] = 0;
  }

  private away(eid: number, x: number, z: number): number {
    return Math.hypot(Position.x[eid] - x, Position.z[eid] - z);
  }

  // --- Guns ---

  /**
   * Extra range from high ground and infantry rock; none for lobbed shells, which the powder carries just so far. A building's
   * guns reach as far from its walls as others do towards them.
   */
  private bonus(eid: number, lo: Loadout, gun: Gun, targetY: number): number {
    const f = this.fighters;
    if (f.flies[eid]) return 0;
    const walls = f.building[eid] ? Body.radius[eid] : 0;
    if (gun.flight === Flight.Arc) return walls;
    let tiles = 0;
    if (lo.unit?.getsHeightAdvantage ?? lo.building?.getsHeightAdvantage) {
      tiles += Math.max(0, Math.round((Position.y[eid] - targetY) / LEVEL)) * GameConstants.HEIGHT_RANGE_BONUS;
    }
    if (f.onRock[eid] && lo.unit!.getsInfRockRangeBonus) tiles += GameConstants.INF_ROCK_RANGE_BONUS;
    return walls + tiles * TILE_SIZE;
  }

  /** To the edge of the target's body. Lobbed shells come down on its middle, which must be in range. */
  private rangeOf(gun: Gun, eid: number, lo: Loadout, target: number): number {
    if (gun.knife) return gun.range;
    if (gun.flight === Flight.Arc) return gun.range + this.bonus(eid, lo, gun, 0) - (this.fighters.building[target] ? 0 : Body.radius[target]);
    const targetY = this.fighters.flies[target] ? Position.y[eid] : Position.y[target];
    return gun.range * this.fighters.rank(eid).range + this.bonus(eid, lo, gun, targetY);
  }

  /** From where the unit fires with its best gun for this target. */
  private rangeTo(eid: number, lo: Loadout, target: number, knife: boolean): number {
    let range = 0;
    for (const gun of lo.guns) if (this.works(gun, eid, target, knife)) range = Math.max(range, this.rangeOf(gun, eid, lo, target));
    return range;
  }

  private works(gun: Gun, eid: number, target: number, knife: boolean): boolean {
    const f = this.fighters, stands = knife || f.deployed[eid] === 1;
    if (gun.stand === (stands ? Stand.Undeployed : Stand.Deployed)) return false;
    return (f.flies[target] ? gun.hitsAir : gun.hitsGround) && gun.versus[Armour.type[target]] > 0;
  }

  /** The Sardaukar elite goes for men close by with the knife. */
  private drawsKnife(lo: Loadout, target: number, eid: number): boolean {
    const f = this.fighters;
    return lo.unit !== null && lo.unit.knifeRange > 0 && f.infantry[target] === 1
      && f.gapTo(Position.x[eid], Position.z[eid], target) <= lo.unit.knifeRange * TILE_SIZE;
  }

  private useGuns(eid: number, lo: Loadout, target: number, knife: boolean, standing: boolean): void {
    for (let n = 0; n < lo.guns.length && n < 2; n++) {
      if (!this.fighters.lives(eid)) return; // his first gun was the end of him
      const gun = lo.guns[n];
      let its = target;
      if (n === 1 && gun.stand === Stand.Any) its = this.targetOfSecondGun(eid, lo, gun, target);
      if (its < 0 || !this.works(gun, eid, its, knife)) {
        if (n === 0) Combat.salvo[eid] = 0; else Combat.salvo2[eid] = 0;
        if (gun.turns) this.turnGunBack(eid, n, gun);
        continue;
      }
      const gap = this.fighters.gapTo(Position.x[eid], Position.z[eid], its);
      const aimed = this.aimAt(eid, n, gun, Position.x[its], Position.z[its], standing && its === target);
      if (gap <= this.rangeOf(gun, eid, lo, its) && gap >= gun.minRange) this.pull(eid, n, gun, aimed, its, 0, 0);
      else if (n === 0) Combat.salvo[eid] = 0; else Combat.salvo2[eid] = 0;
    }
  }

  /** A second gun looks for its own target when it cannot help with the first. */
  private targetOfSecondGun(eid: number, lo: Loadout, gun: Gun, target: number): number {
    const f = this.fighters, me = Owner.playerId[eid];
    const fits = (t: number) => f.lives(t) && f.shownTo(t, me) && (t === target || f.isFoe(me, t)) && this.works(gun, eid, t, false)
      && f.gapTo(Position.x[eid], Position.z[eid], t) <= this.rangeOf(gun, eid, lo, t) && this.inArc(eid, gun, Position.x[t], Position.z[t]);
    let own = this.second[eid];
    if (own >= 0 && !fits(own)) own = this.second[eid] = -1;
    // The rockets of a Devastator keep off aircraft while its plasma fires at the ground
    if (own >= 0 && (f.flies[own] || target < 0 || !fits(target))) return own;
    if (own < 0 && (eid + this.step) % 15 === 0) {
      let nearest = Infinity;
      const count = this.nearby.units(Position.x[eid], Position.z[eid], gun.range + 4, this.found);
      for (let i = 0; i < count; i++) {
        const t = this.found[i];
        if (!f.isFoe(me, t) || !fits(t)) continue;
        const gap = f.gapTo(Position.x[eid], Position.z[eid], t) / (0.1 + gun.versus[Armour.type[t]]) - (f.flies[t] ? 1000 : 0);
        if (gap < nearest && this.sight.sees(me, Position.x[t], Position.z[t], f.onRock[t] === 1)) { nearest = gap; own = t; }
      }
      this.second[eid] = own;
    }
    return own >= 0 && (f.flies[own] || target < 0 || !fits(target)) ? own : target >= 0 && fits(target) ? target : own;
  }

  private inArc(eid: number, gun: Gun, x: number, z: number): boolean {
    if (!gun.turns) return true;
    const yaw = wrap(angleBetween(Position.x[eid], Position.z[eid], x, z) - Rotation.y[eid]);
    return yaw >= gun.minYaw - gun.aim && yaw <= gun.maxYaw + gun.aim;
  }

  /** Turns gun, or body when the gun is fixed, and says if it points at the place. */
  private aimAt(eid: number, n: number, gun: Gun, x: number, z: number, standing: boolean): boolean {
    const wanted = angleBetween(Position.x[eid], Position.z[eid], x, z);
    const isBuilding = this.fighters.building[eid] === 1;
    if (!gun.turns) {
      if (isBuilding) return true;
      if (standing) Rotation.y[eid] = stepAngle(Rotation.y[eid], wanted, Speed.turnRate[eid]);
      return Math.abs(wrap(wanted - Rotation.y[eid])) <= gun.aim;
    }
    const yaw = wrap(wanted - Rotation.y[eid]);
    const held = isBuilding ? yaw : Math.max(gun.minYaw, Math.min(gun.maxYaw, yaw));
    if (standing && Math.abs(held - yaw) > 0.01) Rotation.y[eid] = stepAngle(Rotation.y[eid], wanted, Speed.turnRate[eid]);
    const angles = n === 0 ? TurretRotation.y : TurretRotation.y2;
    angles[eid] = stepAngle(angles[eid], Rotation.y[eid] + held, gun.turnRate);
    return Math.abs(wrap(wanted - angles[eid])) <= gun.aim;
  }

  /** Fires when loaded and aimed; the further shots of a salvo follow by themselves. */
  private pull(eid: number, n: number, gun: Gun, aimed: boolean, target: number, x: number, z: number): void {
    const timer = n === 0 ? Combat.fireTimer : Combat.fireTimer2, salvo = n === 0 ? Combat.salvo : Combat.salvo2;
    if (salvo[eid] > 0) {
      if ((gun.reload - timer[eid]) % gun.gap !== 0) return;
      salvo[eid]--;
    } else {
      if (!aimed || timer[eid] > 0) return;
      timer[eid] = this.runs.reload(eid, gun.reload);
      salvo[eid] = gun.salvo - 1;
    }
    const f = this.fighters;
    let strength = f.rank(eid).damage;
    if (f.onRock[eid]) strength *= GameConstants.INF_ROCK_DAMAGE_MULT;
    this.shots.fire(gun, eid, target, x, z, strength);
    if (gun.arcs > 1 && target >= 0) this.strikeOthers(gun, eid, target, strength);
    this.rapid.add(eid);
    this.firedAt[eid] = this.step;
  }

  /** The further arcs of a discharge: the nearest other enemies in range. */
  private strikeOthers(gun: Gun, eid: number, first: number, strength: number): void {
    const f = this.fighters, me = Owner.playerId[eid], x = Position.x[eid], z = Position.z[eid], range = this.rangeOf(gun, eid, f.of(eid), first);
    const count = this.nearby.units(x, z, range + 3, this.found);
    const others: { eid: number; gap: number }[] = [];
    for (let i = 0; i < count; i++) {
      const other = this.found[i];
      if (other === first || !f.isFoe(me, other) || !f.lives(other) || !f.shownTo(other, me) || !this.works(gun, eid, other, false)) continue;
      const gap = f.gapTo(x, z, other);
      if (gap <= range) others.push({ eid: other, gap });
    }
    others.sort((a, b) => a.gap - b.gap || a.eid - b.eid);
    for (const other of others.slice(0, gun.arcs - 1)) this.shots.fire(gun, eid, other.eid, 0, 0, strength);
  }

  private fireAtPlace(eid: number, lo: Loadout, at: { x: number; z: number }): void {
    this.release(eid);
    const gun = lo.guns.find(g => g.stand !== (this.fighters.deployed[eid] ? Stand.Undeployed : Stand.Deployed) && g.hitsGround);
    if (!gun) { this.forced.delete(eid); return; }
    const n = lo.guns.indexOf(gun);
    const range = (gun.flight === Flight.Arc ? gun.range : gun.range * this.fighters.rank(eid).range) + this.bonus(eid, lo, gun, this.terrain?.getHeightAt(at.x, at.z) ?? 0);
    if (this.away(eid, at.x, at.z) > range) {
      if (this.fighters.building[eid] === 0 && this.fighters.deployed[eid] === 0) this.pursue(eid, at.x, at.z);
      return;
    }
    if (this.pursues[eid]) this.halt(eid);
    else if (this.fighters.building[eid] === 0 && MoveTarget.active[eid] === 1) { this.forced.delete(eid); return; }
    this.pull(eid, n, gun, this.aimAt(eid, n, gun, at.x, at.z, true), -1, at.x, at.z);
  }

  private turnBack(eid: number, lo: Loadout): void {
    if (this.fighters.building[eid]) return;
    for (let n = 0; n < lo.guns.length && n < 2; n++) {
      if (n === 0) Combat.salvo[eid] = 0; else Combat.salvo2[eid] = 0;
      if (lo.guns[n].turns) this.turnGunBack(eid, n, lo.guns[n]);
    }
  }

  private turnGunBack(eid: number, n: number, gun: Gun): void {
    if (this.fighters.building[eid]) return;
    const angles = n === 0 ? TurretRotation.y : TurretRotation.y2;
    angles[eid] = stepAngle(angles[eid], Rotation.y[eid], Math.max(TURN_BACK, gun.turnRate));
  }

  private isInfantryRock(x: number, z: number): boolean {
    if (!this.terrain) return false;
    const tile = worldToTile(x, z);
    return this.terrain.getTerrainType(tile.tx, tile.tz) === TerrainType.InfantryRock;
  }
}

function wrap(angle: number): number {
  while (angle > Math.PI) angle -= 2 * Math.PI;
  while (angle < -Math.PI) angle += 2 * Math.PI;
  return angle;
}
