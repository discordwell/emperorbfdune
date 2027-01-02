import { DESERT, HOSTILE, type Diplomacy } from './Diplomacy';
import type { GameSystem } from '../core/Game';
import type { World } from '../core/ECS';
import {
  Position, Health, Combat, Owner, AttackTarget, MoveTarget, Rotation, Speed,
  Armour, Body, Shield, TurretRotation, Veterancy, ViewRange, combatQuery, unitQuery, hasComponent,
} from '../core/ECS';
import { EventBus } from '../core/EventBus';
import type { BuildingDef } from '../config/BuildingDefs';
import type { GameRules } from '../config/RulesParser';
import type { UnitDef } from '../config/UnitDefs';
import { angleBetween, stepAngle, worldToTile, TILE_SIZE } from '../utils/MathUtils';
import { GameConstants } from '../utils/Constants';
import { simRng } from '../utils/DeterministicRNG';
import { TerrainType, type TerrainRenderer } from '../rendering/TerrainRenderer';
import { AttackRuns } from './Aircraft';
import { Arsenal, Flight, Stand, perSalvo, powerCase, type Gun, type Loadout } from './combat/Arsenal';
import { Damage } from './combat/Damage';
import { Fighters, ROOTED, Rest } from './combat/Fighters';
import { Nearby } from './combat/Nearby';
import { Shots } from './combat/Shots';
import { Sight } from './combat/Sight';
import { Toll } from './combat/Toll';
import { tell } from './abilities/Specials';

/** 0 follows whatever it sees, 1 guards the place where it stands, 2 stays there. */
export type Stance = 0 | 1 | 2;

/** Steps between two searches of a unit without and with a target. */
const SEARCH = 10, LOOK_AGAIN = 25;
/** After so many looks nobody waits for the others any more */
const PATIENT = 6;
/** Heights of the maps' plateaus: one level of `HeightRangeBonus`. */
const LEVEL = 8;
/** Steps after which a unit thinks again about the way to its target. */
const REPATH = 15;
/** How long somebody who was hit goes on looking for the one who did it. */
const GRUDGE = 75;
const TURN_BACK = 0.05;
/** So long after its last target a big gun that set itself up on the way waits for another one before it packs. */
const PATIENCE = 50;
/** Steps after a hit in which a group on the move does not wait for its slow ones, and after a shot or hit in which one that attacks does not. */
const FLIGHT = 125, IN_A_FIGHT = 75;
/**
 * From how far idle fighters come to help a building or harvester, how far from it they follow whoever shoots at it, and for how long.
 * A base is 40 to 60 tiles wide.
 */
const AID_FROM = 32 * TILE_SIZE, AID_TO = 24 * TILE_SIZE, AID_FOR = 250;
/** From how far comrades help a soldier whom somebody shoots from afar, and how far from his place they go before their guns must reach. */
const ANSWER_FROM = 20 * TILE_SIZE, ANSWER_TO = 12 * TILE_SIZE;
/** So far from an enemy whoever has no gun stops when nobody covers him. */
const KEEP_OFF = 13 * TILE_SIZE;
/** From how far he takes cover behind a friend, and the free ground between the two. */
const COVER_FROM = 12 * TILE_SIZE, COVER_GAP = 2;
/**
 * Around himself somebody on an attack-move looks for others of his group who fight. When he is farther ahead of them than `LEAD` he
 * helps them or waits. When they shoot much farther than he does, he goes for armed enemies as far as they reach, and for nothing else.
 */
const COMPANY = 20 * TILE_SIZE, LONGER = 3 * TILE_SIZE, LEAD = 2 * TILE_SIZE;
/** Whoever fights enemies of a smaller share of his own cost does not need the others, and nobody stops for that. */
const TRIFLE = 0.25;
/** An attack order ends when the target has got so far away since the last hit, and no nearer: nobody catches it. */
const TOO_FAST = 25 * TILE_SIZE;
/**
 * On an attack-move nobody stops for a windtrap or a pad when he knows a yard, factory, refinery or barracks so little farther off than
 * his guns reach. What counts more than `LESSER` is one of these.
 */
const AHEAD = 14 * TILE_SIZE, LESSER = 2;
/**
 * A big gun is set up so much nearer than it reaches: it rolls on a little, and others push it. From `CLOSE_BY` its reach on it goes
 * to a place of its own, because nobody makes room for it who is set up already. It looks for one so many times to each side, and of
 * so many free ones it takes that with the shortest way.
 */
const SPARE = 1, CLOSE_BY = 8 * TILE_SIZE, PLACES = 16, TO_CHOOSE = 8;
/** So near to his post somebody is there. */
const AT_POST = 4 * TILE_SIZE;
/** Somebody on an attack-move without a target of his own, while others of his group fight */
const enum Waits { No, Stands, JoinsIn }
/** Steps between two calls for help by the same building. */
const AID_AGAIN = 25;
/** Whoever stands so near to an attacker belongs to him */
const ARMY_ROUND = 14 * TILE_SIZE;
/** So long after his last hit a group on an attack-move goes on after somebody who shells it from far off. */
const SHELLED = 250;
/** More than there are sides, the desert included. */
const PLAYERS = 256;
/** So many men of a group stand in one blast. */
const CROWD = 3;
/** He goes round so many times as far as it is in a straight line, and no farther. */
const DETOUR = 2.5;
/** Whoever does a smaller share of his best damage to something does not run after it: a sniper after a tank. */
const IN_VAIN = 0.12;
/** An engineer or saboteur costs a whole building, so he counts as much as a turret and everybody goes for him. */
const INTRUDER = 80;
/** Close to a building of one's own he comes before everybody else. */
const AT_THE_DOOR = 1e5;

interface Place { x: number; z: number }
interface PlacesForGuns { isAsked(eid: number): boolean; isClean(eid: number, x: number, z: number): boolean; wayTo(eid: number, x: number, z: number): number }

/** Incidental buildings of rules.txt that are no buildings */
export const SCENERY = /^(INBarrel|INCrash|GPSFX|GPIN|CNIN|BeaconFlare)|Wreck$/;

/** He takes or blows up a whole building. */
const isIntruder = (unit: UnitDef | null): boolean => unit !== null && (unit.engineer || unit.saboteur);
/** He can neither shoot nor take, blow up, carry or earn anything. */
const isHarmless = (unit: UnitDef): boolean => !(unit.engineer || unit.saboteur || unit.infiltrator || unit.harvester || unit.apc || unit.canFly || unit.name === 'MCV');

/** By `Score` in rules.txt: yards, factories and refineries 8, barracks and outposts 4, windtraps 2, pads 1; less than any unit. */
export const worthOfBuilding = ({ wall, score }: BuildingDef): number => wall ? 0.2 : 2 ** (score - 1);

/** Who shoots at whom, and what a unit does to get there. */
export class CombatSystem implements GameSystem {
  static readonly transient = ['isFlying', 'march', 'isFartherThan', 'places', 'stepBack', 'worth', 'found', 'toll'];

  readonly arsenal: Arsenal;
  readonly fighters: Fighters;
  readonly nearby: Nearby;
  readonly sight: Sight;
  readonly shots: Shots;
  readonly damage: Damage;
  private readonly runs = new AttackRuns();
  private toll: Toll;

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
  /** Who was sent at somebody that can drive off: where that order was given, and where the target was then or at the last hit, and how far away. */
  private hunts = new Map<number, { target: number; home: Place; x: number; z: number; gap: number; step: number }>();
  /** Targets of orders that were lost in this step (eid * 16 + player), and who was sent at them. */
  private lost = new Map<number, number[]>();
  /** Until when it helps something of its side that was shot at, around which place and how far from there; and when that called last. */
  private aidsUntil = new Int32Array(100_000).fill(-1);
  private aidX = new Float32Array(100_000);
  private aidZ = new Float32Array(100_000);
  private aidReach = new Float32Array(100_000);
  private calledAt = new Int32Array(100_000).fill(-1000);
  /** On an attack-move: stands until the fight behind it is over. */
  private waits = new Uint8Array(100_000);
  /** So many looks in a row he was ahead of the fight */
  private stood = new Uint8Array(100_000);
  /** Who hit somebody on an attack-move from farther off than that one looks (eid * PLAYERS + player), where and when last. */
  private shellers = new Map<number, { x: number; z: number; step: number }>();
  /** Engineers and saboteurs close to a building (eid * PLAYERS + its player), until which step that is known. */
  private atTheDoor = new Map<number, number>();
  /** Leaves poisoned ground; what it was at goes on afterwards. */
  private aside = new Uint8Array(100_000);
  /** Step of the last shot. */
  readonly firedAt = new Int32Array(100_000).fill(-1000);

  private attackMoves = new Map<number, { x: number; z: number }>();
  /** Where somebody on an attack-move left his way for a vehicle without guns, or for an enemy who runs from him. */
  private strayedAt = new Map<number, { x: number; z: number }>();
  /** Who ran from somebody on an attack-move until that one let him go, or was ordered to go somewhere: he does not run after him again. */
  private letGo = new Int32Array(100_000).fill(-1);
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
    this.toll = new Toll(this.fighters, this.nearby, this.damage);
    this.shots = new Shots(this.fighters, this.nearby, this.damage, {
      height: (x, z) => this.terrain?.getHeightAt(x, z) ?? 0,
      isInfantryRock: (x, z) => this.isInfantryRock(x, z),
    });
    this.damage.onPromoted = eid => this.refresh(eid);
    this.damage.onHurt = (eid, attacker) => {
      this.sight.betray(attacker, Owner.playerId[eid], this.step);
      const { unit } = this.fighters.of(eid), fell = Health.current[eid] <= 0, x = Position.x[eid], z = Position.z[eid];
      if (!unit || unit.harvester) this.callForAid(eid, attacker, AID_FROM, x, z, () => AID_TO);
      // A guard of the map would give up whoever shoots from farther than he may leave his post, and let himself be shot dead
      else if (this.garrison.has(eid)) this.callForAid(eid, attacker, ANSWER_FROM, x, z, () => AID_TO);
      else if (this.aids(eid)) this.callForAid(eid, attacker, ANSWER_FROM, this.aidX[eid], this.aidZ[eid], () => this.aidReach[eid]);
      else if (fell || !this.hurts(eid, attacker) || this.fighters.gapTo(x, z, attacker) > this.leash(eid)) this.answerFromAfar(eid, attacker, fell);
    };
  }

  init(_world: World): void {}

  // --- Units come and go ---

  registerUnit(eid: number, typeName: string): void {
    this.fighters.add(eid, this.arsenal.indexOf(typeName));
    this.engaged[eid] = this.second[eid] = this.sentAt[eid] = -1;
    this.claim[eid] = this.hasPost[eid] = this.pursues[eid] = this.waits[eid] = this.stood[eid] = this.aside[eid] = this.repathAt[eid] = 0;
    this.stance[eid] = 1;
    this.firedAt[eid] = this.calledAt[eid] = -1000;
    this.aidsUntil[eid] = -1;
    this.sight.forgetBuilding(eid);
    this.refresh(eid);
  }

  unregisterUnit(eid: number): void {
    this.release(eid);
    this.fighters.forget(eid);
    this.attackMoves.delete(eid);
    this.letGo[eid] = -1;
    this.escorts.delete(eid);
    this.forced.delete(eid);
    this.hunts.delete(eid);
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
    Combat.attackRange[eid] = this.reachAs(eid, lo, this.fighters.deployed[eid]);
    Combat.rof[eid] = this.mainGun(eid, lo).reload;
  }

  /** The first gun that it can use as it stands. */
  private mainGun(eid: number, lo: Loadout, deployed = this.fighters.deployed[eid]): Gun {
    return lo.guns.find(gun => gun.stand !== (deployed ? Stand.Undeployed : Stand.Deployed)) ?? lo.guns[0];
  }

  /** In world units, with the big gun set up or packed, whichever it is now. */
  reachWhen(eid: number, setUp: boolean): number { return this.reachAs(eid, this.fighters.of(eid), Number(setUp)); }

  /** From the middle of its body, without what the ground adds. */
  private reachAs(eid: number, lo: Loadout, deployed: number): number {
    return lo.reach[deployed] * (this.mainGun(eid, lo, deployed).flight === Flight.Arc ? 1 : this.fighters.rank(eid).range);
  }

  // --- Orders and settings ---

  setTerrain(terrain: TerrainRenderer): void { this.terrain = terrain; }
  setDiplomacy(diplomacy: Diplomacy): void { this.fighters.diplomacy = this.sight.diplomacy = diplomacy; }
  /** Who is in the air now: also a harvester that hangs on a carryall. */
  setFlying(fn: (eid: number) => boolean): void { this.isFlying = fn; }
  private isFlying: ((eid: number) => boolean) | null = null;
  /** Sends a group somewhere, each to a place of his own. */
  setMarch(fn: (eids: number[], x: number, z: number) => void): void { this.march = fn; }
  private march: ((eids: number[], x: number, z: number) => void) | null = null;
  /** Length of the way from a unit to another one; Infinity when there is none. */
  setFartherThan(fn: (eid: number, target: number, most: number) => boolean): void { this.isFartherThan = fn; }
  /** Is the way on the ground longer than that? */
  private isFartherThan: ((eid: number, target: number, most: number) => boolean) | null = null;
  /** Where a gun may set itself up. `isAsked`: does it look for a place at all? `isClean`: without poison. `wayTo`: length of the way, Infinity when there is none or no room. */
  setPlacesForGuns(places: PlacesForGuns): void { this.places = places; }
  private places: PlacesForGuns = { isAsked: () => true, isClean: () => true, wayTo: () => 0 };
  /** Sends somebody out of the reach of another one. */
  setStepBack(fn: (eid: number, shooter: number) => void): void { this.stepBack = fn; }
  private stepBack: ((eid: number, shooter: number) => void) | null = null;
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
    this.repathAt[eid] = deployed ? this.step + PATIENCE : 0;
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
    if (this.pursues[eid] && (!toPost || this.attackMoves.has(eid))) return;
    this.attackMoves.delete(eid);
    this.pursues[eid] = this.hasPost[eid] = 0;
  }

  tradePlaces(a: number, b: number): void {
    const toA = this.attackMoves.get(a), toB = this.attackMoves.get(b);
    if (toA && toB) { this.attackMoves.set(a, toB); this.attackMoves.set(b, toA); }
  }

  /** For the movement: on an attack-move, or sent at a target. */
  attacks(eid: number): boolean { return this.attackMoves.has(eid) || AttackTarget.active[eid] === 1; }
  /** For the movement: has fired or was hit within the last seconds. */
  isInAFight(eid: number): boolean { return this.step - Math.max(this.firedAt[eid], this.fighters.attackedAt[eid]) < IN_A_FIGHT; }
  /** For the movement: on a plain move and hit within the last seconds, so the group does not wait for anybody. */
  flees(eid: number): boolean { return this.step - this.fighters.attackedAt[eid] < FLIGHT && !this.attacks(eid); }

  /** A person or a computer player commands it. The guards and squads of a mission script stand and march each for themselves: in a ship all of them came at once. */
  isLed(eid: number): boolean { return !this.fighters.diplomacy.isUnled(Owner.playerId[eid]); }

  /** From the movement: it stepped aside for a friend, and its post is where it stands now, unless it is away from it to fight. */
  madeRoom(eid: number): void { if (this.isAtPost(eid)) this.hasPost[eid] = 0; }

  private isAtPost(eid: number): boolean { return this.away(eid, this.postX[eid], this.postZ[eid]) < AT_POST; }

  setEscortTarget(eid: number, target: number): void { this.escorts.set(eid, target); }
  clearEscortTarget(eid: number): void { this.escorts.delete(eid); }
  getEscortTarget(eid: number): number | undefined { return this.escorts.get(eid); }

  /** Goes where it was going, but stops and fights whatever it meets. Call it after the move order. */
  setAttackMove(eids: number[]): void {
    for (const eid of eids) if (MoveTarget.active[eid] === 1) this.restoreAttackMove(eid, { x: MoveTarget.x[eid], z: MoveTarget.z[eid] });
  }
  restoreAttackMove(eid: number, to: { x: number; z: number }): void {
    this.attackMoves.set(eid, to);
    this.strayedAt.delete(eid);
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
    const target = this.engaged[eid];
    if (target >= 0 && this.attackMoves.has(eid) && this.runsFrom(eid, target) && !this.inReach(eid, target)) this.letGo[eid] = target;
    else this.letGo[eid] = -1;
    this.release(eid);
    this.attackMoves.delete(eid);
    this.escorts.delete(eid);
    this.forced.delete(eid);
    this.strayed.delete(eid);
    this.hunts.delete(eid);
    this.hasPost[eid] = this.pursues[eid] = 0;
  }

  private errandAt = new Int32Array(100_000).fill(-10);

  /** Goes to something and says when it is there: engineers, bombers, men who board. */
  approach(eid: number, target: number, reach: number): boolean {
    this.errandAt[eid] = this.step;
    // Where walls leave only a narrow gap the way ends a little before the door
    const isAtEnd = this.pursues[eid] === 1 && MoveTarget.active[eid] === 0;
    if (this.fighters.gapTo(Position.x[eid], Position.z[eid], target) <= (isAtEnd ? 1.5 * TILE_SIZE : reach) + Body.radius[eid]) { this.halt(eid); return true; }
    if (MoveTarget.active[eid] === 0) this.pursues[eid] = 0;
    this.pursue(eid, Position.x[target], Position.z[target]);
    return false;
  }

  /** Somebody else gave a move order after `approach`. */
  wasSentAway(eid: number): boolean {
    return this.pursues[eid] === 1 && MoveTarget.active[eid] === 1 && !this.onOurWay(eid);
  }

  /** Could it hit that from where it stands? `setUp`: if its big gun were set up. */
  inReach(eid: number, target: number, setUp = false, spare = 0): boolean {
    const lo = this.fighters.of(eid);
    return this.fighters.gapTo(Position.x[eid], Position.z[eid], target) <= this.rangeTo(eid, lo, target, setUp) - spare;
  }

  /** The same for many: the places in `targets` of those that it could hit */
  reached(eid: number, targets: readonly number[], setUp = false): number[] {
    return targets.flatMap((target, i) => this.inReach(eid, target, setUp) ? [i] : []);
  }

  /** Could it leave the spot where it stands? Who was told to stay, or is at work, does not. */
  mayStepAside(eid: number): boolean {
    const f = this.fighters;
    return f.lives(eid) && !f.building[eid] && !f.flies[eid] && !this.isRooted(eid) && this.stance[eid] !== 2
      && MoveTarget.active[eid] === 0 && this.step - this.errandAt[eid] > 1;
  }

  /** His post moves with him, unless he is away from it to fight: then he returns to it. */
  stepAside(eid: number, x: number, z: number): void {
    this.aside[eid] = 1;
    if (this.isAtPost(eid)) this.hasPost[eid] = 0;
    this.pursues[eid] = this.repathAt[eid] = 0;
    this.pursue(eid, x, z);
  }

  private isSteppingAside(eid: number): boolean {
    if (this.aside[eid] === 1 && !(this.pursues[eid] === 1 && this.onOurWay(eid))) this.aside[eid] = 0;
    return this.aside[eid] === 1;
  }

  /** What its big gun would fire at from here if it stood, on its present order; -1 for nothing. */
  targetForBigGun(eid: number): number {
    const f = this.fighters, lo = f.of(eid), target = this.choose(eid, lo, -1, true, this.attackMoves.has(eid), false, 1);
    return target >= 0 && this.inReach(eid, target, true, SPARE) && this.isBetterSetUp(eid, target) ? target : -1;
  }

  /** On an attack-move: is there something for which it is worth to set up? Not for a scout or a harvester that drives past. */
  wantsToSetUp(eid: number): boolean {
    const target = this.targetForBigGun(eid);
    return target >= 0 && (MoveTarget.active[target] !== 1 || !this.isTrifle([eid]));
  }

  private isBetterSetUp(eid: number, target: number): boolean {
    const [light, big] = [0, 1].map(deployed => this.fighters.of(eid).power[powerCase(deployed, this.fighters.flies[target])][Armour.type[target]]);
    return big > light || !this.inReach(eid, target);
  }

  /** What its big gun would fire at from here on its order: the target, or before that a turret that bars the way; -1 for nothing. */
  orderedForBigGun(eid: number, spare = 0): number {
    const target = AttackTarget.entityId[eid];
    if (!this.canTarget(eid, target)) return -1;
    return this.inReach(eid, target, true, spare) ? target : this.turretOnTheWay(eid, target);
  }

  /** Should it set up for its order? A target that drives is left to the small gun as long as that reaches it. */
  needsBigGun(eid: number): boolean {
    const target = this.orderedForBigGun(eid, SPARE);
    return target >= 0 && this.isBetterSetUp(eid, target) && (this.fighters.building[target] === 1 || MoveTarget.active[target] !== 1 || !this.inReach(eid, target));
  }

  /** The nearest enemy turret that his big gun reaches from here, and that would reach him before he can fire at his target. */
  private turretOnTheWay(eid: number, target: number): number {
    if (this.forced.has(eid)) return -1;
    const f = this.fighters, me = Owner.playerId[eid], x = Position.x[eid], z = Position.z[eid], dx = Position.x[target] - x, dz = Position.z[target] - z;
    const far = Math.hypot(dx, dz) || 1, way = Math.max(0, f.gapTo(x, z, target) - this.rangeTo(eid, f.of(eid), target, true)) / far;
    let chosen = -1, near = Infinity;
    for (const turret of this.nearby.buildings) {
      const tx = Position.x[turret] - x, tz = Position.z[turret] - z, gap = Math.hypot(tx, tz);
      if (gap >= near || Owner.playerId[turret] === me || !this.canTarget(eid, turret) || f.of(turret).guns.length === 0 || !this.knows(me, turret) || !this.inReach(eid, turret, true)) continue;
      const part = Math.max(0, Math.min(way, (tx * dx + tz * dz) / (far * far)));
      if (Math.hypot(tx - dx * part, tz - dz * part) > this.rangeTo(turret, f.of(turret), eid, false) + Body.radius[eid] + TILE_SIZE) continue;
      chosen = turret;
      near = gap;
    }
    return chosen;
  }

  /** Without an order and without a target for a while. */
  isOutOfWork(eid: number): boolean {
    return AttackTarget.active[eid] === 0 && !this.forced.has(eid) && !this.attackMoves.has(eid) && this.engaged[eid] < 0 && this.step >= this.repathAt[eid];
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
    return f.lives(target) && f.shownTo(target, Owner.playerId[eid]) && f.powerAgainst(eid, target) > 0;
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
    for (const [key, until] of this.atTheDoor) if (until < this.step) this.atTheDoor.delete(key);
    for (const [key, { step }] of this.shellers) if (this.step - step > SHELLED || !this.fighters.lives(Math.floor(key / PLAYERS))) this.shellers.delete(key);
    this.escort();
    this.holdBackTheUnarmed();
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
      if ((eid + this.step) % SEARCH !== 0 || hasComponent(this.world!, Combat, eid) || !this.fighters.lives(eid) || this.isSteppingAside(eid)) continue;
      const friends = this.armedFriends(eid).filter(friend => this.attackMoves.has(friend)), toGo = (who: number) => this.away(who, goal.x, goal.z);
      if (this.takeCover(eid, friends)) this.goToPost(eid);
      // He does not run ahead of slow guns
      else if (this.seesAFoe(eid) || (friends.length > 0 && friends.every(friend => toGo(friend) > toGo(eid)))) this.halt(eid);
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
      && f.of(other).guns.length > 0 && f.gapTo(x, z, other) < KEEP_OFF && this.knows(me, other);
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
    if (this.isSteppingAside(eid)) {
      const target = this.targetOf(eid);
      if (target >= 0 && this.canTarget(eid, target) && this.inReach(eid, target)) this.useGuns(eid, lo, target, false, false);
      else this.turnBack(eid, lo);
      return;
    }

    const isBuilding = f.building[eid] === 1;
    const place = this.forced.size > 0 ? this.forced.get(eid) : undefined;
    if (place && AttackTarget.active[eid] === 0) { this.fireAtPlace(eid, lo, place); return; }

    let ordered = false, target = -1;
    if (AttackTarget.active[eid] === 1 && f.berserkFor[eid] === 0) {
      target = AttackTarget.entityId[eid];
      ordered = this.canTarget(eid, target) && target !== eid
        && (this.forced.has(eid) || (f.isFoe(Owner.playerId[eid], target) && !this.isCarriedOff(target)));
      if (ordered && this.getsAway(eid, target)) {
        this.comeBack(eid);
        EventBus.emit('unit:gaveUp', { eid, target });
        return;
      }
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
      if (foe >= 0 && f.building[target] === 0 && f.deployed[eid] === 0) {
        this.pursue(eid, Position.x[target], Position.z[target]);
        this.useGuns(eid, lo, foe, false, false);
        return;
      }
      if (foe >= 0) target = foe;
    } else {
      // A unit on its way to somewhere only fires at what it passes
      const passing = underway && !goal;
      if (!isBuilding && !underway && !goal && !this.hasPost[eid]) this.setGuardPosition(eid, Position.x[eid], Position.z[eid]);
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
    if (near && f.deployed[eid]) this.repathAt[eid] = this.step + PATIENCE;
    if (near && !(mows && (ordered || !underway || goal))) {
      if (ordered || goal || this.pursues[eid]) this.halt(eid);
    } else if (!isBuilding && f.deployed[eid] === 0 && (ordered || !underway || goal) && (ordered || this.stance[eid] !== 2)) {
      if (goal && !ordered && (this.isUnarmed(target) || this.runsFrom(eid, target)) && !this.strayedAt.has(eid)) this.strayedAt.set(eid, { x: Position.x[eid], z: Position.z[eid] });
      this.closeIn(eid, lo, target);
    }
    if (gap <= range + 6) this.useGuns(eid, lo, target, knife, MoveTarget.active[eid] === 0);
    else this.turnBack(eid, lo);
  }

  /** Hangs on a carryall that flies home with it. */
  private isCarriedOff(target: number): boolean {
    return this.fighters.flies[target] === 1 && this.fighters.of(target).unit?.canFly === false;
  }

  /** Has it driven off so far that nobody of them will hit it any more? */
  private getsAway(eid: number, target: number): boolean {
    const f = this.fighters;
    if (f.building[target] || f.building[eid] || f.flies[eid] || !this.isLed(eid)) return false; // a mission's squad does what its script says
    const x = Position.x[target], z = Position.z[target], gap = f.gapTo(Position.x[eid], Position.z[eid], target), hunt = this.hunts.get(eid);
    const wasHit = hunt !== undefined && f.attackedAt[target] > hunt.step && Owner.playerId[f.attacker[target]] === Owner.playerId[eid];
    if (!hunt || hunt.target !== target || wasHit) {
      this.hunts.set(eid, { target, home: hunt?.target === target ? hunt.home : { x: Position.x[eid], z: Position.z[eid] }, x, z, gap, step: this.step });
      return false;
    }
    return gap > hunt.gap && Math.hypot(x - hunt.x, z - hunt.z) > TOO_FAST;
  }

  /** Gives the order up and goes back to where it was given. */
  private comeBack(eid: number): void {
    const { home } = this.hunts.get(eid)!;
    AttackTarget.active[eid] = 0;
    this.sentAt[eid] = -1;
    this.hunts.delete(eid);
    this.forced.delete(eid);
    this.halt(eid);
    this.setGuardPosition(eid, home.x, home.z);
  }

  /** The target of its order is dead, carried off or hidden. */
  private loseTarget(eid: number, target: number): void {
    const f = this.fighters, known = this.sentAt[eid] === target, key = target * 16 + Owner.playerId[eid];
    AttackTarget.active[eid] = 0;
    this.sentAt[eid] = -1;
    this.hunts.delete(eid);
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
   * and on the way to any other target a turret fires at what it passes, and a big gun that stands at a turret that bars the way.
   */
  private foeOnTheWay(eid: number, lo: Loadout, target: number): number {
    const f = this.fighters, its = f.of(target), [gun] = lo.guns;
    const turret = f.deployed[eid] === 1 && !this.inReach(eid, target) ? this.turretOnTheWay(eid, target) : -1;
    if (turret >= 0) { this.release(eid); return turret; }
    // A barrel beside a turret is there to be shot: men sent at it fired at the turret instead until they were dead
    const waits = its.building !== null ? its.guns.length === 0 && its.building.house !== 'Incidental' : lo.turns && f.deployed[eid] === 0 && !this.inReach(eid, target);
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
        // Who has begun to help goes on: as soon as he turned to it he was no longer ahead, and ran to and fro
        const helps = this.waits[eid] === Waits.JoinsIn, isAhead = helps || this.isAheadOfTheFight(eid, goal);
        this.stood[eid] = isAhead ? Math.min(PATIENT, this.stood[eid] + 1) : 0;
        const help = isAhead ? this.foeOfComrades(eid, goal, helps || this.stood[eid] >= PATIENT) : -1;
        this.waits[eid] = help >= 0 ? Waits.JoinsIn : isAhead && !helps ? Waits.Stands : Waits.No;
        if (help >= 0) this.pursue(eid, Position.x[help], Position.z[help]);
      }
      if (this.waits[eid] === Waits.Stands) this.halt(eid);
      if (this.waits[eid]) return;
      if (MoveTarget.active[eid] === 1 && !this.pursues[eid]) {
        const from = this.strayedAt.get(eid);
        if (from && this.away(eid, from.x, from.z) > 2 * this.leash(eid)) this.strayedAt.delete(eid);
        return;
      }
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
    if (this.fighters.deployed[eid] === 0 && this.away(eid, this.postX[eid], this.postZ[eid]) > 4) this.pursue(eid, this.postX[eid], this.postZ[eid]);
    else this.halt(eid);
  }

  // --- Choice of target ---

  /** Does a player see it, or has he seen this building before? */
  private knows(player: number, target: number): boolean {
    const f = this.fighters;
    return f.building[target] === 1 ? this.sight.knowsBuilding(player, target) : this.sight.sees(player, Position.x[target], Position.z[target], f.onRock[target] === 1);
  }

  /** Is this an armed enemy on the ground whom that player sees now? */
  isSoldierSeenBy(player: number, eid: number): boolean {
    const f = this.fighters;
    return f.isFoe(player, eid) && Owner.playerId[eid] !== DESERT && f.lives(eid) && !f.flies[eid] && f.of(eid).guns.some(gun => gun.hitsGround) && f.shownTo(eid, player)
      && this.sight.sees(player, Position.x[eid], Position.z[eid], f.onRock[eid] === 1);
  }
  soldiersSeenBy(world: World, player: number): number[] { return unitQuery(world).filter(eid => this.isSoldierSeenBy(player, eid)); }

  private mayGoOn(eid: number, target: number, onlyInRange: boolean): boolean {
    const f = this.fighters, me = Owner.playerId[eid];
    if (!f.lives(target) || !f.shownTo(target, me) || (!f.isFoe(me, target) && f.berserkFor[eid] === 0)) return false;
    if (onlyInRange || this.stance[eid] === 2) return f.gapTo(Position.x[eid], Position.z[eid], target) <= Combat.attackRange[eid] + 3 * TILE_SIZE;
    if (this.attackMoves.has(eid) && this.leadsAstray(eid, target)) { this.letGo[eid] = target; return false; }
    return this.mayFollow(eid, target);
  }

  /** Is an enemy where he stands now near enough to what it guards? */
  private mayFollow(eid: number, target: number): boolean {
    const f = this.fighters;
    if (this.aids(eid) && f.gapTo(this.aidX[eid], this.aidZ[eid], target) <= this.aidReach[eid]) return true;
    const isMarching = this.attackMoves.has(eid);
    if (isMarching || this.stance[eid] === 0) return this.shells(target, Owner.playerId[eid]) || (isMarching && (this.isWorthTheWay(eid, target) || this.isCloseToReach(eid, target, 2 * CLOSE_BY))) || f.gapTo(Position.x[eid], Position.z[eid], target) < this.leash(eid) * 1.5;
    return f.gapTo(this.postX[eid], this.postZ[eid], target) <= this.leash(eid) || this.inReach(eid, target);
  }

  private isLesser(target: number): boolean {
    const { building, guns } = this.fighters.of(target);
    return building !== null && guns.length === 0 && worthOfBuilding(building) <= LESSER;
  }

  private isWorthTheWay(eid: number, target: number): boolean {
    const f = this.fighters, { building, guns } = f.of(target);
    return building !== null && guns.length === 0 && worthOfBuilding(building) > LESSER && f.gapTo(Position.x[eid], Position.z[eid], target) <= Math.max(...f.of(eid).reach) + AHEAD;
  }

  /**
   * The nearest building that is worth the way and nearer to the goal than the lesser one, or the one that he is after already; -1 for none.
   * Whoever sends an army to a windtrap means the windtrap.
   */
  private betterAhead(eid: number, lesser: number, current: number): number {
    const f = this.fighters, me = Owner.playerId[eid], goal = this.attackMoves.get(eid)!, far = f.gapTo(goal.x, goal.z, lesser);
    let chosen = -1, near = Infinity;
    for (const building of this.nearby.buildings) {
      const gap = f.gapTo(Position.x[eid], Position.z[eid], building);
      if (gap >= near || !f.isFoe(me, building) || !this.canTarget(eid, building) || !this.isWorthTheWay(eid, building) || !this.knows(me, building)) continue;
      if (f.gapTo(goal.x, goal.z, building) >= far || this.spared.has(building) || this.isPassedBy(building, goal, true)) continue;
      if (this.isFartherThan?.(eid, building, DETOUR * Math.max(gap, TILE_SIZE))) continue;
      if (building === current) return building;
      chosen = building;
      near = gap;
    }
    return chosen;
  }

  private isUnarmed(target: number): boolean {
    const { unit, guns } = this.fighters.of(target);
    return unit !== null && guns.length === 0 && !unit.engineer && !unit.saboteur;
  }

  /**
   * A harvester, or somebody who runs away, is worth a short way from the road of an attack-move, and then only as long as the guns reach
   * him. Gas men ran after a sniper into his base, one by one, although they had been sent elsewhere meanwhile.
   */
  private leadsAstray(eid: number, target: number): boolean {
    const from = this.strayedAt.get(eid);
    return from !== undefined && (this.isUnarmed(target) || this.runsFrom(eid, target)) && !this.inReach(eid, target) && this.fighters.gapTo(from.x, from.z, target) > this.leash(eid) * 1.5;
  }

  private runsFrom(eid: number, target: number): boolean {
    const x = Position.x[target], z = Position.z[target];
    return this.fighters.building[target] === 0 && MoveTarget.active[target] === 1 && (MoveTarget.x[target] - x) * (x - Position.x[eid]) + (MoveTarget.z[target] - z) * (z - Position.z[eid]) > 0;
  }

  private aids(eid: number): boolean { return this.step < this.aidsUntil[eid]; }

  /**
   * Killed by somebody, or hit by him from farther off than one looks for enemies, or not fit to fight him. On an attack-move the group goes for him. Others go a
   * short way, so that nobody lures them into his base, or, if they are too few for him, step out of his reach.
   */
  private answerFromAfar(eid: number, attacker: number, fell: boolean): void {
    if (this.attackMoves.has(eid)) { this.shellers.set(attacker * PLAYERS + Owner.playerId[eid], { x: Position.x[eid], z: Position.z[eid], step: this.step }); return; }
    if (!this.isLed(eid) || !this.isFree(eid) || (!fell && this.engaged[eid] >= 0) || this.step - this.calledAt[eid] < AID_AGAIN || Owner.playerId[attacker] === DESERT || !this.fighters.lives(attacker)) return;
    const f = this.fighters, count = this.nearby.units(Position.x[eid], Position.z[eid], ANSWER_FROM, this.found);
    const near = Array.from(this.found.subarray(0, count)).filter(other => Owner.playerId[other] === Owner.playerId[eid] && this.isWaiting(other));
    const x = this.hasPost[eid] ? this.postX[eid] : Position.x[eid], z = this.hasPost[eid] ? this.postZ[eid] : Position.z[eid];
    const far = f.gapTo(x, z, attacker), reach = (helper: number) => ANSWER_TO + Combat.attackRange[helper];
    const able = near.filter(other => (this.engaged[other] < 0 || this.engaged[other] === attacker) && !f.flies[other] && this.canTarget(other, attacker)
      && far <= reach(other) && this.hurts(other, attacker));
    if (able.length > 0 && (this.stance[eid] === 0 || this.areEnough(able, attacker))) { this.callForAid(eid, attacker, ANSWER_FROM, x, z, reach); return; }
    this.calledAt[eid] = this.step;
    for (const other of near) if (this.engaged[other] < 0 && !f.of(other).unit!.harvester && this.inReach(attacker, other) && this.hurts(attacker, other)) this.stepBack?.(other, attacker);
  }

  /** Is somebody fit to fight another one, or only scratches him? */
  private hurts(eid: number, target: number): boolean { return this.fighters.powerAgainst(eid, target) >= IN_VAIN * this.fighters.of(eid).bestPower[0]; }

  /** Would these men beat somebody, with those beside him whom they see, before he has killed half of them? */
  private areEnough(men: number[], attacker: number): boolean {
    const f = this.fighters, me = Owner.playerId[men[0]], x = Position.x[attacker], z = Position.z[attacker];
    const foes = Array.from(this.found.subarray(0, this.nearby.units(x, z, COVER_FROM, this.found)))
      .filter(foe => foe !== attacker && Owner.playerId[foe] === Owner.playerId[attacker] && f.lives(foe) && f.shownTo(foe, me) && this.sight.sees(me, Position.x[foe], Position.z[foe]));
    foes.push(attacker);
    let strikes = 0, way = 0, last = 0;
    for (const man of men) {
      const { pace } = f.of(man);
      strikes += f.powerAgainst(man, attacker) * f.of(attacker).pace;
      way += Math.max(0, f.gapTo(Position.x[man], Position.z[man], attacker) - Combat.attackRange[man]) / Speed.max[man] * 25;
      last += Health.current[man] / Math.max(1e-6, foes.reduce((sum, foe) => sum + f.powerAgainst(foe, man) * pace, 0));
    }
    // Who has no gun has crushed or blown up somebody
    const atOnce = f.of(attacker).guns.length > 0 && this.mainGun(attacker, f.of(attacker)).blast > 0 ? Math.min(CROWD, men.length) : 1;
    return way / men.length + Health.current[attacker] / strikes < last / atOnce / 2;
  }

  private shells(attacker: number, player: number): boolean { return this.shellers.size > 0 && this.shellers.has(attacker * PLAYERS + player); }

  /** Of those who shell his group from far off, the nearest whom he can hurt and get at; -1 for nobody. */
  private shellerOf(eid: number, lo: Loadout): number {
    const f = this.fighters, me = Owner.playerId[eid];
    let chosen = -1, near = Infinity;
    for (const [key, at] of this.shellers) {
      const attacker = Math.floor(key / PLAYERS);
      if (key % PLAYERS !== me || this.away(eid, at.x, at.z) > COMPANY || !this.canTarget(eid, attacker) || this.isCarriedOff(attacker)) continue;
      const gap = this.away(attacker, Position.x[eid], Position.z[eid]);
      if (gap >= near || f.powerAgainst(eid, attacker) < IN_VAIN * lo.bestPower[0] || (!f.flies[eid] && this.isFartherThan?.(eid, attacker, DETOUR * gap))) continue;
      chosen = attacker;
      near = gap;
    }
    return chosen;
  }

  /** Idle fighters around go for whoever shoots at somebody, as many as it takes, but no farther from a place than `reach`, and return afterwards. */
  private callForAid(eid: number, attacker: number, from: number, x: number, z: number, reach: (helper: number) => number): void {
    const f = this.fighters, far = f.gapTo(x, z, attacker);
    if (this.step - this.calledAt[eid] < AID_AGAIN || Owner.playerId[attacker] === DESERT || !f.lives(attacker)) return;
    this.calledAt[eid] = this.step;
    const near = this.around(eid, from);
    if (f.of(eid).unit?.harvester && this.isArmyAt(attacker, near)) return;
    for (const { helper, gap } of near) {
      if (!f.isFriend(Owner.playerId[helper], eid) || !f.isFoe(Owner.playerId[helper], attacker)) continue;
      if (this.aids(helper) && this.engaged[helper] >= 0) { this.aidsUntil[helper] = this.step + AID_FOR; continue; }
      if (f.claimed[attacker] > Health.current[attacker] || far > reach(helper) || !this.isIdle(helper) || !this.canTarget(helper, attacker)) continue;
      if (this.hasPost[helper] && Math.hypot(this.postX[helper] - x, this.postZ[helper] - z) > from) continue; // from his place, also while he still goes back to it
      const lo = f.of(helper);
      // A guard of the map has nobody else who could do it better, and for an intruder everybody goes
      if (!this.garrison.has(helper) && !isIntruder(f.of(attacker).unit) && lo.power[f.flies[attacker]][Armour.type[attacker]] < IN_VAIN * lo.bestPower[0]) continue;
      if (gap > ANSWER_FROM && this.isFartherThan?.(helper, attacker, DETOUR * gap)) continue;
      this.sendToAid(helper, attacker, x, z, reach(helper));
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

  /** The units around another one, the nearest first. */
  private around(eid: number, far: number): { helper: number; gap: number }[] {
    const x = Position.x[eid], z = Position.z[eid];
    return Array.from(this.found.subarray(0, this.nearby.units(x, z, far, this.found)))
      .map(helper => ({ helper, gap: this.away(helper, x, z) })).filter(({ gap }) => gap <= far).sort((a, b) => a.gap - b.gap || a.helper - b.helper);
  }

  private sendToAid(eid: number, attacker: number, x: number, z: number, reach: number): void {
    if (!this.hasPost[eid]) this.setGuardPosition(eid, Position.x[eid], Position.z[eid]);
    this.aidsUntil[eid] = this.step + AID_FOR;
    this.aidX[eid] = x;
    this.aidZ[eid] = z;
    this.aidReach[eid] = reach;
    this.engage(eid, attacker);
  }

  /** An engineer or saboteur is close to a building: who reaches him turns to him at once, and idle fighters around come for him. */
  intercept(intruder: number, building: number): void {
    const f = this.fighters, me = Owner.playerId[building], x = Position.x[building], z = Position.z[building];
    this.atTheDoor.set(intruder * PLAYERS + me, this.step + AID_AGAIN);
    const units = Array.from(this.found.subarray(0, this.nearby.units(x, z, ANSWER_FROM, this.found)));
    const near = [...units, ...this.nearby.buildings.filter(eid => this.away(eid, x, z) < ANSWER_FROM)]
      .filter(eid => f.lives(eid) && Owner.playerId[eid] === me && f.of(eid).guns.length > 0) // a building may have fallen in this very step
      .map(eid => ({ eid, gap: f.gapTo(Position.x[eid], Position.z[eid], intruder) })).sort((a, b) => a.gap - b.gap || a.eid - b.eid);
    for (const { eid } of near) {
      if (this.engaged[eid] === intruder) { if (this.aids(eid)) this.aidsUntil[eid] = this.step + AID_FOR; continue; }
      if (f.claimed[intruder] > Health.current[intruder] * 2) return;
      if (!this.canTarget(eid, intruder)) continue;
      if (!this.inReach(eid, intruder)) {
        if (this.isIdle(eid)) this.sendToAid(eid, intruder, x, z, AID_TO);
      } else if (!f.idle[eid] && !this.withoutPower.has(eid) && AttackTarget.active[eid] !== 1 && !this.forced.has(eid)) this.engage(eid, intruder);
    }
  }

  /** A fighter without order or enemy who may leave its place. */
  private isIdle(eid: number): boolean {
    const f = this.fighters;
    return this.isWaiting(eid) && f.of(eid).guns.length > 0 && !f.flies[eid] && this.engaged[eid] < 0;
  }

  /** Without an order, and free to leave its place. */
  isWaiting(eid: number): boolean { return this.fighters.lives(eid) && this.isFree(eid); }

  private isFree(eid: number): boolean {
    const f = this.fighters;
    return !f.building[eid] && !f.idle[eid] && !f.deployed[eid] && this.stance[eid] !== 2
      && AttackTarget.active[eid] === 0 && (MoveTarget.active[eid] === 0 || this.pursues[eid] === 1)
      && !this.attackMoves.has(eid) && !this.escorts.has(eid) && !this.forced.has(eid) && this.step - this.errandAt[eid] > 1;
  }

  private leash(eid: number): number {
    return Math.max(GameConstants.GUARD_TILE_RANGE * TILE_SIZE, Combat.attackRange[eid]);
  }

  private choose(eid: number, lo: Loadout, current: number, onlyInRange: boolean, marching: boolean, onlyArmed: boolean, deployed = this.fighters.deployed[eid]): number {
    const f = this.fighters, me = Owner.playerId[eid], wild = f.berserkFor[eid] > 0;
    const x = Position.x[eid], z = Position.z[eid], gun = this.mainGun(eid, lo, deployed);
    const reach = this.reachAs(eid, lo, deployed) + this.bonus(eid, lo, gun, Position.y[eid] - LEVEL);
    const radius = onlyInRange || deployed ? reach : Math.max(reach, marching ? Math.min(ViewRange.range[eid], this.leash(eid)) : this.leash(eid));
    const best = lo.bestPower[deployed];
    // Looked up only when it decides: most never see a building without guns
    let stops: number | undefined;
    const stop = () => stops ??= this.stopsWithin(eid);
    let chosen = -1, top = 0;
    const weigh = (target: number) => {
      if (target === eid || !f.lives(target)) return;
      if (!wild && !f.isFoe(me, target)) return;
      if (!f.shownTo(target, me)) return;
      const power = lo.power[powerCase(deployed, f.flies[target])][Armour.type[target]];
      if (power <= 0) return;
      const gap = f.gapTo(x, z, target);
      if (deployed && (gap < gun.minRange || gap > this.rangeTo(eid, lo, target, true))) return;
      if (gap > radius || (gap > reach && Owner.playerId[target] === DESERT)) return; // nobody runs after a worm
      const grudge = f.attacker[eid] === target && this.step - f.attackedAt[eid] < GRUDGE;
      if (gap > reach && (marching ? (!grudge && this.letGo[eid] === target) || this.leadsAstray(eid, target) : !onlyInRange && !this.mayFollow(eid, target))) return;
      if (gap > reach && !grudge && guns && f.gapTo(guns.x, guns.z, target) > (f.of(target).guns.length > 0 ? guns.reach : reach + LEAD)) return;
      if (!grudge && !this.knows(me, target)) return;
      const its = f.of(target), said = this.threats.get(f.loadout[target]);
      if (said === undefined && this.isPassedBy(target, way, gap > reach)) return;
      if (this.spared.has(target) && !grudge) return;
      if (its.guns.length === 0 && (onlyArmed || (its.building !== null && gap > LEAD && gap > stop()))) return;
      const intrudes = isIntruder(its.unit);
      let danger = intrudes && this.atTheDoor.get(target * PLAYERS + me)! >= this.step ? AT_THE_DOOR : said !== undefined ? 10 + said : intrudes ? INTRUDER : its.unit ? 10 + its.unit.aiThreat : its.guns.length > 0 ? 80 : worthOfBuilding(its.building!);
      if (grudge) danger += 50;
      let worth = this.worth ? this.worth(eid, target) : 1;
      if (worth <= 0) return;
      const effect = power / best;
      if (effect < IN_VAIN && gap > reach && !intrudes) return;
      if (lo.guns[0].bullet.isLaser && hasComponent(this.world!, Shield, target) && Shield.current[target] > 0) worth *= 0.3;
      if (target !== current && f.incoming[target] + f.claimed[target] > Health.current[target] * 1.2) worth *= 0.2;
      const wounded = 1 - Health.current[target] / Math.max(1, Health.max[target]);
      const score = danger * (0.05 + effect) * worth * (1 + 0.5 * wounded) * (target === current ? 1.3 : 1)
        / ((1 + Math.max(0, gap - reach) / 6) * (1 + gap / 40));
      if (score <= top || (gap <= reach && !wild && this.toll.isTooHigh(gun, eid, target))) return;
      top = score;
      chosen = target;
    };
    const way = marching ? this.attackMoves.get(eid) : undefined;
    const guns = marching && radius > reach ? this.middleOf(this.comradesInFight(eid, reach + LONGER)) : null;
    const count = this.nearby.units(x, z, radius, this.found);
    for (let i = 0; i < count; i++) weigh(this.found[i]);
    for (const building of this.nearby.buildings) weigh(building);
    if (marching && !onlyInRange && !deployed && this.shellers.size > 0 && (chosen < 0 || f.of(chosen).guns.length === 0)) {
      const sheller = this.shellerOf(eid, lo);
      if (sheller >= 0) return sheller;
    }
    if (chosen < 0 && marching && !onlyInRange && !deployed && this.waits[eid]) chosen = this.helpsAgainst(eid, lo);
    if (chosen < 0 && marching && !onlyInRange && !deployed && hasBigGun(lo)) chosen = this.shelledByComrades(eid);
    if (chosen >= 0 && marching && !deployed && f.building[chosen] === 1 && !this.isArmed(chosen) && this.isBehindAFight(eid)) return this.helpsAgainst(eid, lo);
    if (chosen >= 0 && !onlyArmed && this.attackMoves.has(eid) && !f.flies[eid] && this.isLed(eid) && this.isLesser(chosen)) {
      const better = this.betterAhead(eid, chosen, current);
      if (better >= 0) return deployed || Math.max(...lo.reach) > stop() ? -1 : better;
    }
    if (chosen < 0 && current >= 0 && this.aids(eid)) return current;
    const attacker = f.attacker[eid];
    if (chosen < 0 && attacker >= 0 && !onlyInRange && this.step - f.attackedAt[eid] < GRUDGE && f.lives(attacker)
      && f.isFoe(me, attacker) && this.canTarget(eid, attacker) && f.gapTo(x, z, attacker) < this.leash(eid) * 1.3 && (marching || this.mayFollow(eid, attacker))) return attacker;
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
   * Those around him on the same attack-move who fight now and shoot at least so far. The side of a mission script is no group: its
   * squads come from different places, and in the home world of the Ordos all of them stayed at the first building that one attacked.
   */
  private comradesInFight(eid: number, reach: number): number[] {
    const f = this.fighters, goal = this.attackMoves.get(eid)!, comrades: number[] = [];
    if (f.diplomacy.isUnled(Owner.playerId[eid])) return comrades;
    const count = this.nearby.units(Position.x[eid], Position.z[eid], COMPANY, this.found);
    for (let i = 0; i < count; i++) {
      const other = this.found[i];
      const fights = this.targetOf(other) >= 0 || (f.idle[other] & Rest.SettingUp) !== 0;
      if (Owner.playerId[other] !== Owner.playerId[eid] || !fights || other === eid || Combat.attackRange[other] < reach || !f.lives(other)) continue;
      // Nobody waits for those who are after somebody far off
      if (this.shells(this.targetOf(other), Owner.playerId[other]) && !this.inReach(other, this.targetOf(other))) continue;
      const to = this.attackMoves.get(other);
      if (to && Math.hypot(to.x - goal.x, to.z - goal.z) <= COMPANY) comrades.push(other);
    }
    return comrades;
  }

  /** An enemy whom one of them shoots at now, the nearest whom he can hurt and get at, but no building without guns; -1 for nobody. */
  private helpsAgainst(eid: number, lo: Loadout): number {
    const f = this.fighters;
    let chosen = -1, near = Infinity;
    for (const other of this.comradesInFight(eid, 0)) {
      const target = this.targetOf(other);
      if (target < 0 || target === chosen || !this.canTarget(eid, target) || (f.building[target] === 1 && !this.isArmed(target)) || !this.inReach(other, target)) continue;
      const gap = f.gapTo(Position.x[eid], Position.z[eid], target);
      if (gap >= near || f.claimed[target] > Health.current[target] || f.powerAgainst(eid, target) < IN_VAIN * lo.bestPower[0]) continue;
      if (!f.flies[eid] && this.isFartherThan?.(eid, target, DETOUR * Math.max(gap, TILE_SIZE))) continue;
      chosen = target;
      near = gap;
    }
    return chosen;
  }

  /** Is that a building that his big gun reaches, or nearly? */
  private isCloseToReach(eid: number, target: number, within = CLOSE_BY): boolean {
    const f = this.fighters, lo = f.of(eid);
    return f.building[target] === 1 && hasBigGun(lo) && f.gapTo(Position.x[eid], Position.z[eid], target) <= this.rangeTo(eid, lo, target, true) + within;
  }

  /** A building at which the big guns of his group that are set up fire, so that he takes his place beside them and does not drive on between them; -1 for none. */
  private shelledByComrades(eid: number): number {
    const gun = this.comradesInFight(eid, 0).find(other => this.fighters.deployed[other] === 1 && this.isCloseToReach(eid, this.engaged[other]) && this.canTarget(eid, this.engaged[other]));
    return gun === undefined ? -1 : this.engaged[gun];
  }

  private middleOf(units: number[]): { x: number; z: number; reach: number } | null {
    if (units.length === 0) return null;
    const mean = (of: ArrayLike<number>) => units.reduce((sum, eid) => sum + of[eid], 0) / units.length;
    return { x: mean(Position.x), z: mean(Position.z), reach: mean(Combat.attackRange) };
  }

  /**
   * What his comrades shoot at if it is only a house that does not shoot back: then the others help to bring it down. Twelve stood in the
   * enemy's base and looked on while two catapults took apart one windtrap after the other, and seven men while six bikes shot at a barracks.
   * Against somebody who shoots he waits for the others, but not for long: thirty stood beside a Hangar while one of them fought a man far off.
   */
  private foeOfComrades(eid: number, goal: { x: number; z: number }, hasWaited: boolean): number {
    const f = this.fighters, count = this.nearby.units(Position.x[eid], Position.z[eid], COMPANY, this.found);
    let foe = -1, best = Infinity;
    for (let i = 0; i < count; i++) {
      const other = this.found[i], target = f.lives(other) && Owner.playerId[other] === Owner.playerId[eid] ? this.targetOf(other) : -1, to = target >= 0 ? this.attackMoves.get(other) : undefined;
      if (!to || Math.hypot(to.x - goal.x, to.z - goal.z) > COMPANY || !f.lives(target)) continue;
      if (!hasWaited && (!f.building[target] || f.of(target).guns.length > 0)) return -1;
      const gap = f.gapTo(Position.x[eid], Position.z[eid], target);
      if (gap < best && this.canTarget(eid, target)) { best = gap; foe = target; }
    }
    return foe;
  }

  /**
   * Is the fight of his comrades behind him? Those who shell a building without guns are no fight unless they are the stronger part of the
   * group: the others go on. Nor is a harvester, or one or two who are nothing against them.
   */
  private isAheadOfTheFight(eid: number, goal: Place): boolean {
    const f = this.fighters, comrades = this.comradesInFight(eid, 0), armed = comrades.filter(other => this.isArmed(this.foeOf(other)));
    const isSerious = armed.length > 0 && !this.isTrifle(armed), those = isSerious ? armed : comrades.filter(other => this.foeOf(other) >= 0 && f.building[this.foeOf(other)] === 1);
    if (those.length === 0 || (!isSerious && this.costOf(those) < this.costOf(this.comradesWhoGo(eid, goal)))) return false;
    const fight = this.middleOf(those);
    return fight !== null && Math.hypot(fight.x - goal.x, fight.z - goal.z) - LEAD > this.away(eid, goal.x, goal.z);
  }

  /** What he shoots at, or sets his gun up for. */
  private foeOf(eid: number): number { return this.targetOf(eid) >= 0 ? this.targetOf(eid) : this.targetForBigGun(eid); }

  /**
   * Do they only shoot at one or two who are nothing against them? A scout that drove about before three Kobras held up a column of fifteen
   * for twenty seconds, while the battle that they were sent to was lost.
   */
  private isTrifle(comrades: number[]): boolean {
    const f = this.fighters, me = Owner.playerId[comrades[0]], foes = new Set<number>();
    for (const comrade of comrades) {
      const target = this.foeOf(comrade);
      if (target < 0) continue;
      if (f.building[target]) return false;
      const count = this.nearby.units(Position.x[target], Position.z[target], COVER_FROM, this.found);
      for (let i = 0; i < count; i++) {
        const foe = this.found[i];
        if (f.lives(foe) && f.isFoe(me, foe) && f.of(foe).guns.length > 0 && f.shownTo(foe, me) && this.knows(me, foe)) foes.add(foe);
      }
    }
    return this.costOf([...foes]) < TRIFLE * this.costOf(comrades);
  }

  private isArmed(target: number): boolean { return target >= 0 && this.fighters.lives(target) && this.fighters.of(target).guns.length > 0; }

  /** Those around him who go the same way and shoot at nobody, himself included. */
  private comradesWhoGo(eid: number, goal: Place): number[] {
    return [...this.attackMoves].filter(([other, to]) => Owner.playerId[other] === Owner.playerId[eid] && this.targetOf(other) < 0 && this.fighters.lives(other)
      && Math.hypot(to.x - goal.x, to.z - goal.z) <= COMPANY && this.away(other, Position.x[eid], Position.z[eid]) <= COMPANY).map(([other]) => other);
  }

  private costOf(units: number[]): number { return units.reduce((sum, eid) => sum + this.fighters.of(eid).unit!.cost, 0); }

  /**
   * On an attack-move he stops for a building without guns only as far off as most of his group reach it: a few who shoot far would stand
   * alone at something beside the way, and the others wait for them.
   */
  private stopsWithin(eid: number): number {
    const goal = this.attackMoves.get(eid);
    if (!goal || !this.isLed(eid)) return Infinity;
    const reaches: number[] = [];
    for (const [other, to] of this.attackMoves) {
      if (Owner.playerId[other] !== Owner.playerId[eid] || !this.fighters.lives(other) || Math.hypot(to.x - goal.x, to.z - goal.z) > COMPANY || this.away(other, Position.x[eid], Position.z[eid]) > COMPANY) continue;
      const { guns, reach } = this.fighters.of(other);
      if (guns.length > 0) reaches.push(Math.max(...reach));
    }
    return reaches.sort((a, b) => a - b)[reaches.length >> 1] + LEAD;
  }

  /** Does somebody of his side fight an armed enemy now, much nearer to the goal than he is? Then no building without guns holds him up. */
  private isBehindAFight(eid: number): boolean {
    const goal = this.attackMoves.get(eid)!, near = this.away(eid, goal.x, goal.z) - COVER_FROM;
    if (near <= 0 || !this.isLed(eid)) return false;
    return Array.from(this.found.subarray(0, this.nearby.units(goal.x, goal.z, near, this.found))).some(other => {
      const foe = this.targetOf(other);
      return Owner.playerId[other] === Owner.playerId[eid] && this.fighters.lives(other) && this.away(other, goal.x, goal.z) < near && this.isArmed(foe) && this.inReach(other, foe);
    });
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

  private closeIn(eid: number, lo: Loadout, target: number): void {
    const at = { x: Position.x[target], z: Position.z[target] }, isSent = AttackTarget.active[eid] === 1, setsUp = hasBigGun(lo) && (isSent || this.attackMoves.has(eid));
    // The search is dear: now and then is enough
    if (setsUp ? this.step < this.repathAt[eid] : isSent && this.pursues[eid] === 1 && (eid + this.step) % REPATH !== 0) return;
    const looks = (setsUp || isSent) && this.places.isAsked(eid), isAcross = looks && isSent && this.isLed(eid)
      && this.isFartherThan?.(eid, target, DETOUR * Math.max(TILE_SIZE, this.fighters.gapTo(Position.x[eid], Position.z[eid], target))) === true;
    const { x, z } = (looks && (setsUp || isAcross) ? this.firingPlace(eid, lo, target, setsUp, isAcross) : null) ?? at;
    this.pursue(eid, x, z);
    if (setsUp) this.repathAt[eid] = this.step + REPATH;
  }

  /**
   * A spot from which somebody reaches something, and where no other one stands or goes to. For a gun that is to be set up, near by: null far
   * from there. `isAcross`: the road to it is long, across a gap or round a cliff, and he shoots from his own side if he can.
   */
  private firingPlace(eid: number, lo: Loadout, target: number, setsUp: boolean, isAcross: boolean): Place | null {
    const f = this.fighters, x = Position.x[target], z = Position.z[target], reach = this.rangeTo(eid, lo, target, setsUp) - SPARE - Body.radius[eid];
    const chosen = { x: this.wayX[eid], z: this.wayZ[eid] }, isOnTheWay = this.pursues[eid] === 1 && Math.abs(f.gapTo(chosen.x, chosen.z, target) - reach) < SPARE;
    if (reach <= 0 || (!isOnTheWay && !isAcross && f.gapTo(Position.x[eid], Position.z[eid], target) > reach + CLOSE_BY)) return null;
    const isBeside = (other: number) => hasBigGun(f.of(other)) ? this.isRooted(other) || this.pursues[other] === 1 : isAcross && AttackTarget.active[other] === 1 && AttackTarget.entityId[other] === target;
    const others = Array.from(this.found.subarray(0, this.nearby.units(Position.x[eid], Position.z[eid], COMPANY, this.found)))
      .filter(other => other !== eid && Owner.playerId[other] === Owner.playerId[eid] && f.lives(other) && isBeside(other))
      .map(other => this.pursues[other] === 0 || this.isRooted(other) ? { eid: other, x: Position.x[other], z: Position.z[other] } : { eid: other, x: this.wayX[other], z: this.wayZ[other] });
    const isFree = (place: Place, room: number) => others.every(other => Math.hypot(other.x - place.x, other.z - place.z) >= Body.radius[other.eid] + Body.radius[eid] + room);
    const wayTo = ({ x, z }: Place) => { const way = this.places.wayTo(eid, x, z); return way < Infinity && this.places.isClean(eid, x, z) ? way : Infinity; };
    // Who changed his mind on the way might go to and fro between two of them
    if (isOnTheWay && isFree(chosen, 0) && wayTo(chosen) < Infinity) return chosen;
    const from = Math.atan2(Position.x[eid] - x, Position.z[eid] - z), far = reach + Body.radius[target], step = (2 * Body.radius[eid] + SPARE) / far;
    let best = null, shortest = Infinity;
    for (let n = 0, free = 0; n <= 2 * PLACES && free < TO_CHOOSE; n++) {
      const turn = from + Math.ceil(n / 2) * step * (n % 2 === 0 ? 1 : -1), sin = Math.sin(turn), cos = Math.cos(turn);
      const out = far + reach - f.gapTo(x + sin * far, z + cos * far, target), place = { x: x + sin * out, z: z + cos * out };
      if (!isFree(place, SPARE)) continue;
      const way = wayTo(place);
      if (way < Infinity) free++;
      if (way < shortest) { shortest = way; best = place; }
    }
    return best;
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
        if (gap < nearest && this.knows(me, t)) { nearest = gap; own = t; }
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
      // Not among his own people, unless he was told to with Ctrl
      if (target >= 0 && !this.forced.has(eid) && this.fighters.berserkFor[eid] === 0 && this.toll.isTooHigh(gun, eid, target)) {
        if (this.engaged[eid] === target) this.release(eid);
        return;
      }
      timer[eid] = this.runs.reload(eid, gun.reload);
      salvo[eid] = gun.salvo - 1;
    }
    const f = this.fighters;
    if (f.hidden[eid]) {
      f.hidden[eid] = 0;
      tell('shown', eid, Owner.playerId[eid], target >= 0 ? Owner.playerId[target] : Owner.playerId[eid]);
    }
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

const hasBigGun = ({ guns }: Loadout): boolean => guns.some(gun => gun.stand === Stand.Deployed);

function wrap(angle: number): number {
  while (angle > Math.PI) angle -= 2 * Math.PI;
  while (angle < -Math.PI) angle += 2 * Math.PI;
  return angle;
}
