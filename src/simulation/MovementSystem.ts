import type { GameSystem } from '../core/Game';
import type { World } from '../core/ECS';
import {
  Position, Velocity, Speed, MoveTarget, AttackTarget, Rotation, Health, Body, Owner, Harvester, BuildingType,
  movableQuery, hasComponent,
} from '../core/ECS';
import type { UnitDef } from '../config/UnitDefs';
import type { TerrainRenderer } from '../rendering/TerrainRenderer';
import { EventBus } from '../core/EventBus';
import { HarvesterState } from './HarvestSystem';
import { stepAngle, TILE_SIZE } from '../utils/MathUtils';
import { Navigation, INFANTRY, VEHICLE, HOVERER, OPEN, WALL, type Field, type Mover, type Road } from './Navigation';
import { placesAround } from './Places';
import { DESERT } from './Diplomacy';

const STEP = 1 / 25;
/** Tiles of new ways per step */
const NAVIGATION_BUDGET = 20000;
/** So near to its landing pad an aircraft no longer flies in curves. */
const STRAIGHT_DOWN = 9;
/** Aircraft fly at `HeightOffset` of rules.txt over the ground, over the roofs, but not higher than this: the camera stands there. */
const HIGHEST = 14;

/** A unit looks for its way every so many steps, and for the others around it a little more often. */
const LOOK_EVERY = 6;
const STEER_EVERY = 2;
/** Steps without getting on after which a man or a vehicle squeezes past friends, and for how long */
const JAMMED_MAN = 125;
const JAMMED_VEHICLE = 200;
const SQUEEZE = 75;
/** Steps after which a harvester among enemy men drives over them */
const HEMMED_IN = 100;
/** Seconds that a unit thinks ahead to avoid others */
const FORESIGHT = 1.1;
const MOST_NEIGHBOURS = 20;

// What a unit is
const FLIES = 1;
const MAN = 2;
const SLIDES = 4;
const CRUSHES = 8;
const CRUSHABLE = 16;
const HOVERS = 32;
const CIRCLES = 64;
/** Hangs on a carryall, which moves it */
const CARRIED = 128;
/** Has no gun, such as a harvester: drives round enemy men, and over them only where they shut it in. */
const PEACEFUL = 256;

/** What a body needs beside it to pass a wall, less than its radius: men brush along, vehicles' corners hang over. */
const wallRoom = (radius: number) => radius > 1.5 ? 0.95 : 0.5;

/** Directions a unit may take to get past others: straight on first, then ever farther to both sides */
const TURNS = [0, 0.3, -0.3, 0.65, -0.65, 1.1, -1.1, 1.65, -1.65, 2.3, -2.3];
const TURN_SIN = TURNS.map(Math.sin);
const TURN_COS = TURNS.map(Math.cos);
/** Reluctance to turn off, with a little more to the left, so that two who meet pass each other */
const TURN_COST = TURNS.map(turn => 0.55 * (1 - Math.cos(turn)) + (turn < 0 ? 0.04 : 0));
/** Reluctance to change the mind, to turn the nose of a vehicle, and to run into somebody */
const KEEP_ON = 0.05;
const NOSE = 0.3;
const HIT = 1.6;
/** How far ahead one looks for a whirlwind or a worm, and the reluctance to drive into it */
const PERIL_AHEAD = 10, PERIL = 3;
/** So much farther from a whirlwind everybody turns away from it: within its haze a man is slower than it. */
const SHY = 4;
/** Seconds before a collision at which a unit slows down */
const CLOSE = 0.35;

/**
 * Who is ahead waits for the others, but not for those who need more seconds than these to come up to the first third of the group, or
 * who have more than so many times as far to go as that: whoever stands before the enemy does not wait for men who have just left home.
 */
const LEFT_BEHIND = 25, FARTHER = 2;
/** He does not wait either when somebody of the group fights before him, or no farther behind him than this, in world units. */
const BESIDE = 20;
/** Steps without getting on after which nobody waits for somebody. */
const STUCK = 75;
/**
 * Share of his speed that is left to who is far ahead. He lingers only for some who come after him on an attack order, and only when he
 * is farther ahead than a column of them is long, so much for each: on a narrow road he would stand in the way of those close behind.
 */
const SAUNTER = 0.35, LINGER = 0.1, COLUMN = 1;

/** This near to the group's goal a unit takes the foremost place that is left. */
const CHOOSE_PLACE = 40;

const BOTH_SIDES = [1, -1];
const OTHER_SIDE_FIRST = [-1, 1];

const mean = (list: number[]) => list.reduce((sum, n) => sum + n, 0) / Math.max(1, list.length);

const CELL = 4;
const GROUPS = 1024;

/** Seconds before it reaches him that a man notices a tank; the slowest are caught. */
const noticeOf = (eid: number) => 0.05 + ((eid * 0.618) % 1) * 0.6;

/** A place that everybody who may drives round: a whirlwind, or a worm, which only concerns who is on sand and does not fight */
export interface Peril { x: number; z: number; room: number; isWorm: boolean }
/** It goes on in the direction (toX, toZ). */
export interface Whirlwind extends Peril { isWorm: false; toX: number; toZ: number }

/** Away from it, and where it comes straight at somebody, out of its path: it is as fast as a tank. */
function wayFrom({ x, z, toX, toZ }: Whirlwind, px: number, pz: number): { x: number; z: number } {
  const offX = px - x, offZ = pz - z, off = Math.hypot(offX, offZ) || 1, ahead = offX * toX + offZ * toZ;
  if (ahead <= 0) return { x: offX / off, z: offZ / off };
  const side = offX * toZ - offZ * toX >= 0 ? 1 : -1, wayX = toZ * side + offX / off * 0.5, wayZ = -toX * side + offZ / off * 0.5, way = Math.hypot(wayX, wayZ) || 1;
  return { x: wayX / way, z: wayZ / way };
}

/** What those who fight want to know about where they stand */
export interface Fighters {
  arrived(eid: number): void;
  madeRoom(eid: number): void;
  /** -1 for nobody */
  targetOf(eid: number): number;
  /** Goes somewhere and fights what it meets on the way, perhaps now. */
  isAttackMove(eid: number): boolean;
  /** The same, or goes to the target that it was sent at. */
  attacks(eid: number): boolean;
  /** Has fired or was hit a moment ago. */
  isInAFight(eid: number): boolean;
  mayStepAside(eid: number): boolean;
  /** Goes without looking for a fight, and was hit a moment ago. */
  flees(eid: number): boolean;
  /** Does this side run over that unit? All others it drives around. */
  isFoe(side: number, eid: number): boolean;
  /** A person or a computer player commands it, and no mission script. */
  isLed(eid: number): boolean;
  /** Two units of a group have exchanged the places they go to. */
  tradePlaces(a: number, b: number): void;
}

/** Moves everything that moves: finds the way, keeps units apart, and lets those who stand make room. */
export class MovementSystem implements GameSystem {
  /** Functions of others, and the lists that every step makes anew */
  static readonly transient = [
    'rootedFn', 'speedModifierFn', 'padHeight', 'perilsNow', 'perils', 'storm',
    'ids', 'x', 'z', 'newX', 'newZ', 'radius', 'vx', 'vz', 'pushX', 'pushZ', 'next', 'count', 'cellsX', 'cellsZ', 'heads',
    'road', 'near', 'nearX', 'nearZ', 'nearRoom', 'nearVx', 'nearVz', 'nearWeight', 'nearGap',
  ];

  readonly nav: Navigation;
  private world: World | null = null;
  private terrain: TerrainRenderer | null = null;
  private mapMaxX = 256;
  private mapMaxZ = 256;
  private tick = 0;
  private rootedFn: ((eid: number) => boolean) | null = null;
  private speedModifierFn: ((eid: number) => number) | null = null;
  private fighters: Fighters | null = null;

  // By entity
  private kind = new Uint16Array(0);
  private altitude = new Float32Array(0);
  private goalX = new Float32Array(0);
  private goalZ = new Float32Array(0);
  /** Where the group goes; its members share the ways to there while they go to their own places (placeX, placeZ). */
  private anchorX = new Float32Array(0);
  private anchorZ = new Float32Array(0);
  private placeX = new Float32Array(0);
  private placeZ = new Float32Array(0);
  /** How often it will still go back to that place after making room for others */
  private returns = new Uint8Array(0);
  /** Its kind within the group: those of one rank and size may exchange their places. -1 when it has taken its final one. */
  private rank = new Int8Array(0);
  private group = new Int32Array(0);
  /** -1 to 1: left or right in the group, and so on the road */
  private lane = new Float32Array(0);
  private underway = new Uint8Array(0);
  private lookIn = new Uint8Array(0);
  private wayX = new Float32Array(0);
  private wayZ = new Float32Array(0);
  private wayIsGoal = new Uint8Array(0);
  private remaining = new Float32Array(0);
  /** The same to its place in the group */
  private toGo = new Float32Array(0);
  private best = new Float32Array(0);
  private stall = new Uint16Array(0);
  private turn = new Uint8Array(0);
  private dirX = new Float32Array(0);
  private dirZ = new Float32Array(0);
  private pace = new Float32Array(0);
  /** Steps left of making room for somebody */
  private aside = new Uint8Array(0);
  /** Steps left of squeezing past friends, after it stood jammed among them */
  private squeeze = new Uint8Array(0);
  private asideX = new Float32Array(0);
  private asideZ = new Float32Array(0);
  /** Where the group looks, and steps left to turn there after arriving */
  private face = new Float32Array(0);
  private facing = new Uint8Array(0);
  /** Far ahead of slower ones on his way to a fight, and slow himself for that */
  private lingers = new Uint8Array(0);
  private fieldSerial = new Int32Array(0);
  private fields: (Field | null)[] = [];

  // By place in this step's list of units on the ground (or in the air)
  private ids = new Int32Array(256);
  private x = new Float64Array(256);
  private z = new Float64Array(256);
  private newX = new Float64Array(256);
  private newZ = new Float64Array(256);
  private radius = new Float64Array(256);
  private vx = new Float64Array(256);
  private vz = new Float64Array(256);
  private pushX = new Float64Array(256);
  private pushZ = new Float64Array(256);
  private next = new Int32Array(256);
  private count = 0;
  private cellsX = 0;
  private cellsZ = 0;
  private heads = new Int32Array(0);

  private road = new Int32Array(14);
  private near = new Int32Array(MOST_NEIGHBOURS);
  private nearX = new Float64Array(MOST_NEIGHBOURS);
  private nearZ = new Float64Array(MOST_NEIGHBOURS);
  private nearRoom = new Float64Array(MOST_NEIGHBOURS);
  private nearVx = new Float64Array(MOST_NEIGHBOURS);
  private nearVz = new Float64Array(MOST_NEIGHBOURS);
  private nearWeight = new Float64Array(MOST_NEIGHBOURS);
  private nearGap = new Float64Array(MOST_NEIGHBOURS);

  private lastGroup = 0;
  /** For each group the speeds in it, the slowest first, how far those have to go for whom somebody of that speed waits, and if they are on their way to a fight. */
  private groupSpeeds: { speed: number; toGo: number; come: boolean }[][] = [];
  private groupCount = new Int32Array(GROUPS);
  /** How far the foremost who is in a fight has to go, -1 when they only run from one. */
  private groupFight = new Float32Array(GROUPS);
  private groupRoad: (Road | null)[] = [];

  constructor(nav: Navigation = new Navigation(null)) {
    this.nav = nav;
  }

  init(world: World): void { this.world = world; }

  // --- Orders and questions, for the player's input, the computer players and the other systems ---

  /** Send units to a point as a group: each gets its own place there. A place nobody can reach becomes the nearest one. */
  orderMove(eids: readonly number[], x: number, z: number): void {
    const world = this.world;
    if (!world) return;
    this.nav.refresh();
    const walkers: number[] = [], flyers: number[] = [];
    for (const eid of eids) {
      this.ensure(eid);
      if (Speed.max[eid] > 0) (this.kind[eid] & FLIES ? flyers : walkers).push(eid);
    }
    const places = walkers.length > 0 ? placesAround(world, this.nav, walkers, eid => this.moverOf(eid), x, z, (tx, tz) => this.terrain?.isSand(tx, tz) === true) : [];
    flyers.forEach((eid, i) => {
      const ring = Math.sqrt(i) * (2 * (Body.radius[eid] || 2) + 2), turn = i * 2.4;
      places.push({ eid, x: x + Math.cos(turn) * ring, z: z + Math.sin(turn) * ring, lane: 0, rank: -1 });
    });
    const group = this.nextGroup();
    let fromX = 0, fromZ = 0;
    for (const { eid } of places) { fromX += Position.x[eid] / places.length; fromZ += Position.z[eid] / places.length; }
    this.groupRoad[group] = walkers.length > 0 && this.fighters?.isLed(walkers[0]) !== false ? this.roadFor(walkers, x, z) : null;
    const face = Math.atan2(x - fromX, z - fromZ), turns = places.length > 1 && Math.hypot(x - fromX, z - fromZ) > 3;
    for (const place of places) {
      const { eid } = place;
      MoveTarget.x[eid] = this.placeX[eid] = place.x;
      MoveTarget.z[eid] = this.placeZ[eid] = place.z;
      MoveTarget.active[eid] = 1;
      AttackTarget.active[eid] = 0;
      this.anchorX[eid] = x;
      this.anchorZ[eid] = z;
      this.group[eid] = places.length > 1 ? group : 0;
      this.lane[eid] = place.lane;
      this.face[eid] = face;
      this.facing[eid] = turns ? 60 : 0;
      this.returns[eid] = places.length > 1 ? 1 : 0;
      this.toGo[eid] = Math.hypot(place.x - Position.x[eid], place.z - Position.z[eid]);
      this.rank[eid] = place.rank;
      this.underway[eid] = 0;
    }
  }

  /** Those who were sent at a target go there each by himself: this way they take one road and wait for the slower. */
  marchTogether(eids: readonly number[], x: number, z: number): void {
    const walkers = eids.filter(eid => !this.isFlyer(eid) && Speed.max[eid] > 0);
    if (walkers.length < 2 || this.fighters?.isLed(walkers[0]) === false) return;
    this.nav.refresh();
    const group = this.nextGroup();
    this.groupRoad[group] = this.roadFor(walkers, x, z);
    walkers.forEach((eid, i) => {
      this.ensure(eid);
      this.group[eid] = group;
      this.placeX[eid] = this.anchorX[eid] = x;
      this.placeZ[eid] = this.anchorZ[eid] = z;
      this.lane[eid] = ((i * 0.618) % 1) * 1.4 - 0.7;
      this.rank[eid] = -1;
      this.returns[eid] = this.facing[eid] = this.underway[eid] = 0;
      this.toGo[eid] = Math.hypot(x - Position.x[eid], z - Position.z[eid]);
    });
  }

  private nextGroup(): number { return this.lastGroup = this.lastGroup % (GROUPS - 1) + 1; }

  /** One way for men and tanks: from the one in the middle, where vehicles can go if there are any. */
  private roadFor(eids: readonly number[], x: number, z: number): Road | null {
    if (eids.length < 2) return null;
    const movers = new Set(eids.map(eid => this.moverOf(eid))), mover = movers.size > 1 ? VEHICLE : this.moverOf(eids[0]);
    const those = movers.size > 1 ? eids.filter(eid => this.moverOf(eid) !== INFANTRY) : eids;
    const midX = those.reduce((sum, eid) => sum + Position.x[eid], 0) / those.length, midZ = those.reduce((sum, eid) => sum + Position.z[eid], 0) / those.length;
    const off = (eid: number) => Math.hypot(Position.x[eid] - midX, Position.z[eid] - midZ);
    const middle = those.reduce((a, b) => off(b) < off(a) ? b : a);
    return this.nav.roadTo(mover, Position.x[middle], Position.z[middle], x, z);
  }

  /** Halt where they are. */
  orderStop(eids: readonly number[]): void {
    for (const eid of eids) {
      this.stay(eid);
      AttackTarget.active[eid] = 0;
    }
  }

  /** It is where it should be now and does not go on to its place in the group. */
  stay(eid: number): void {
    this.ensure(eid);
    this.returns[eid] = this.facing[eid] = 0;
    MoveTarget.active[eid] = 0;
  }

  /** Infantry, vehicle or hoverer: what `canReach` and `travelDistance` want to know */
  moverOf(eid: number): Mover {
    const kind = this.kind[eid] ?? 0;
    return kind & MAN ? INFANTRY : kind & HOVERS && this.nav.hasDunes ? HOVERER : VEHICLE;
  }

  /** Is there a way from one place to another, or to the edge of the building that stands there? */
  canReach(fromX: number, fromZ: number, toX: number, toZ: number, mover: Mover = VEHICLE): boolean {
    this.nav.refresh();
    return this.nav.canReach(mover, fromX, fromZ, toX, toZ);
  }

  /** Length of the way in world units, about; Infinity if there is none, or none as short as `most`. */
  travelDistance(fromX: number, fromZ: number, toX: number, toZ: number, mover: Mover = VEHICLE, most = Infinity): number {
    this.nav.refresh();
    return this.nav.travelDistance(mover, fromX, fromZ, toX, toZ, most);
  }

  /** Another one whenever something was built or fell, so that others can keep what they have asked `isBlocked`. */
  get groundVersion(): number { this.nav.refresh(); return this.nav.version; }

  /** Is this spot a wall, a cliff, a building or too narrow for such a unit? */
  isBlocked(x: number, z: number, mover: Mover = VEHICLE): boolean {
    this.nav.refresh();
    return this.nav.cellAt(mover, x, z) === WALL;
  }

  // --- What others tell ---

  /** Says who cannot leave his place: guns that are set up. */
  setRooted(fn: (eid: number) => boolean): void { this.rootedFn = fn; }
  setSpeedModifier(fn: (eid: number) => number): void { this.speedModifierFn = fn; }

  /** Landing pads are solid to all who drive, aircraft come down on them: says how high one is. */
  setPads(padHeight: (x: number, z: number) => number): void { this.padHeight = padHeight; }
  /** 0 = no pad there */
  private padHeight: ((x: number, z: number) => number) | null = null;
  setFighters(fighters: Fighters): void { this.fighters = fighters; }
  private isFoe(side: number, eid: number): boolean { return this.fighters ? this.fighters.isFoe(side, eid) : Owner.playerId[eid] !== side; }
  /** Says where whirlwinds and worms are now. */
  setPerils(fn: () => Peril[]): void { this.perilsNow = fn; }
  private perilsNow: (() => Peril[]) | null = null;
  private perils: Peril[] = [];
  private storm: Whirlwind | undefined;
  /** Whose units wait for the present whirlwind */
  private stormHolds = new Set<number>();

  setMapBounds(maxX: number, maxZ: number): void {
    this.mapMaxX = maxX;
    this.mapMaxZ = maxZ;
  }

  setTerrain(terrain: TerrainRenderer): void {
    this.terrain = terrain;
    this.nav.setTerrain(terrain);
  }

  registerUnit(eid: number, def: UnitDef): void {
    this.unregisterEntity(eid);
    this.kind[eid] = (def.canFly ? FLIES : 0) | (def.infantry ? MAN : 0) | (def.canMoveAnyDirection || def.infantry ? SLIDES : 0)
      | (def.crushes ? CRUSHES : 0) | (def.crushable ? CRUSHABLE : 0) | (def.turretAttach ? 0 : PEACEFUL)
      | (def.terrain.some(name => name.trim().toLowerCase() === 'dustbowl') ? HOVERS : 0)
      | (def.canFly && (def.ornithopter || /Carryall/.test(def.name)) ? CIRCLES : 0);
    this.altitude[eid] = Math.min(HIGHEST, def.heightOffset);
  }

  /** How high over the ground an aircraft flies */
  altitudeOf(eid: number): number { return this.altitude[eid]; }

  isFlyer(eid: number): boolean { return ((this.kind[eid] ?? 0) & (FLIES | CARRIED)) !== 0; }

  setCarried(eid: number, carried: boolean): void {
    this.ensure(eid);
    if (carried) this.kind[eid] |= CARRIED;
    else this.kind[eid] &= ~CARRIED;
    this.underway[eid] = this.aside[eid] = 0;
  }

  /** Forget a dead unit: its number will be used again. */
  unregisterEntity(eid: number): void {
    this.ensure(eid);
    this.kind[eid] = 0;
    this.fields[eid] = null;
    this.underway[eid] = this.aside[eid] = this.squeeze[eid] = this.facing[eid] = this.returns[eid] = 0;
    this.group[eid] = 0;
    this.placeX[eid] = this.placeZ[eid] = NaN;
  }

  private ensure(eid: number): void {
    if (eid < this.kind.length) return;
    const size = Math.max(1024, eid + 1, this.kind.length * 2);
    const grow = <T extends Float32Array | Uint8Array | Int8Array | Uint16Array | Int32Array>(old: T): T => {
      const bigger = new (old.constructor as new (n: number) => T)(size);
      bigger.set(old);
      return bigger;
    };
    for (const name of [
      'kind', 'altitude', 'goalX', 'goalZ', 'anchorX', 'anchorZ', 'placeX', 'placeZ', 'returns', 'rank', 'group', 'lane', 'underway', 'lookIn', 'wayX', 'wayZ', 'wayIsGoal',
      'remaining', 'toGo', 'best', 'stall', 'turn', 'dirX', 'dirZ', 'pace', 'aside', 'squeeze', 'asideX', 'asideZ', 'face', 'facing', 'lingers', 'fieldSerial',
    ] as const) (this as any)[name] = grow(this[name]);
    while (this.fields.length < size) this.fields.push(null);
  }

  // --- The step ---

  update(world: World, _dt: number): void {
    this.world = world;
    this.tick++;
    this.nav.refresh();
    this.nav.work(NAVIGATION_BUDGET);
    this.perils = this.perilsNow?.() ?? [];
    this.storm = this.perils.find((peril): peril is Whirlwind => !peril.isWorm);
    if (!this.storm) this.stormHolds.clear();
    this.collect(world, false);
    if (this.tick % 10 === 0) this.measureGroups();
    for (let i = 0; i < this.count; i++) {
      const eid = this.ids[i];
      if (MoveTarget.active[eid] === 1) this.march(i, eid);
      else this.stand(i, eid);
    }
    this.separate();
    this.settle();
    this.collect(world, true);
    for (let i = 0; i < this.count; i++) this.fly(i, this.ids[i]);
    this.separateFlyers();
  }

  /** List those who are on the ground or in the air, and sort them into cells. */
  private collect(world: World, inAir: boolean): void {
    const all = movableQuery(world);
    if (this.ids.length < all.length) {
      const size = all.length * 2;
      this.ids = new Int32Array(size);
      this.next = new Int32Array(size);
      for (const name of ['x', 'z', 'newX', 'newZ', 'radius', 'vx', 'vz', 'pushX', 'pushZ'] as const) this[name] = new Float64Array(size);
    }
    this.cellsX = Math.ceil(this.mapMaxX / CELL) + 1;
    this.cellsZ = Math.ceil(this.mapMaxZ / CELL) + 1;
    if (this.heads.length !== this.cellsX * this.cellsZ) this.heads = new Int32Array(this.cellsX * this.cellsZ);
    this.heads.fill(-1);
    let count = 0;
    for (let k = 0; k < all.length; k++) {
      const eid = all[k];
      if (Health.current[eid] <= 0 && hasComponent(world, Health, eid)) continue;
      const px = Position.x[eid], pz = Position.z[eid];
      if (eid >= this.kind.length) this.ensure(eid);
      const flies = (this.kind[eid] & FLIES) !== 0;
      if (flies !== inAir || (this.kind[eid] & CARRIED) !== 0 || hasComponent(world, BuildingType, eid)) continue;
      // Passengers wait outside the map.
      if (px < 0 || pz < 0 || px > this.mapMaxX || pz > this.mapMaxZ) continue;
      if (!inAir && this.terrain && MoveTarget.active[eid] !== 1) {
        const ground = this.terrain.getHeightAt(px, pz) + 0.1;
        // Still coming down from a carryall or on the back of something
        if (Position.y[eid] > ground + 1.3) continue;
        if (Position.y[eid] < ground) Position.y[eid] = ground;
      }
      const i = count++;
      this.ids[i] = eid;
      this.x[i] = this.newX[i] = px;
      this.z[i] = this.newZ[i] = pz;
      this.radius[i] = Body.radius[eid] || 1;
      this.vx[i] = Velocity.x[eid];
      this.vz[i] = Velocity.z[eid];
      this.pushX[i] = this.pushZ[i] = 0;
      const cell = Math.floor(pz / CELL) * this.cellsX + Math.floor(px / CELL);
      this.next[i] = this.heads[cell];
      this.heads[cell] = i;
    }
    this.count = count;
  }

  /** On its way to its place in the group; otherwise it goes somewhere on its own account, after an enemy or to work. */
  private goesToPlace(eid: number): boolean {
    return MoveTarget.active[eid] === 1 && MoveTarget.x[eid] === this.placeX[eid] && MoveTarget.z[eid] === this.placeZ[eid];
  }

  /** How far does each group still have to go? Those who have stopped to fight count as well. */
  private measureGroups(): void {
    this.groupCount.fill(0);
    this.groupFight.fill(Infinity);
    const groups = new Map<number, { toGo: number[]; attacks: boolean; bySpeed: Map<number, { ways: number[]; fighting: number }> }>();
    for (let i = 0; i < this.count; i++) {
      const eid = this.ids[i], group = this.group[eid];
      if (group === 0) continue;
      const attacks = this.fighters?.attacks(eid) === true, comes = this.goesToPlace(eid) && this.underway[eid] === 2;
      if (comes) this.toGo[eid] = this.remaining[eid];
      else if (!attacks) continue;
      let all = groups.get(group);
      if (!all) groups.set(group, all = { toGo: [], attacks: false, bySpeed: new Map() });
      all.toGo.push(this.toGo[eid]);
      all.attacks ||= attacks;
      if (this.fighters?.flees(eid)) this.groupFight[group] = -1;
      else if (attacks && this.fighters?.isInAFight(eid)) this.groupFight[group] = Math.min(this.groupFight[group], this.toGo[eid]);
      if (attacks && comes && this.stall[eid] > STUCK) continue;
      let same = all.bySpeed.get(Speed.max[eid]);
      if (!same) all.bySpeed.set(Speed.max[eid], same = { ways: [], fighting: 0 });
      same.ways.push(this.toGo[eid]);
      if (!comes) same.fighting++;
    }
    for (const [group, { toGo, attacks, bySpeed }] of groups) {
      const front = mean(toGo.sort((a, b) => a - b).slice(0, Math.ceil(toGo.length / 3)));
      const kinds = [...bySpeed].sort(([a], [b]) => a - b).map(([speed, { ways, fighting }]) => {
        const limit = Math.min(front * FARTHER, front + LEFT_BEHIND * speed);
        return { speed, ways: ways.filter(way => way <= limit), come: fighting * 2 <= ways.length };
      });
      let last = mean(kinds.flatMap(({ ways }) => ways)), theyCome = false;
      this.groupSpeeds[group] = kinds.map(({ speed, ways, come }) => {
        const way = mean(ways);
        if (attacks && way > last) { last = way; theyCome = come; }
        return { speed, toGo: last, come: theyCome };
      });
      this.groupCount[group] = toGo.length;
    }
  }

  /** Those ahead of the others wait for them, so that a group arrives together. Under fire each runs as fast as he can. */
  private groupPace(eid: number): number {
    const group = this.group[eid], remaining = this.remaining[eid], own = Speed.max[eid];
    if (group === 0 || remaining < 24 || !this.goesToPlace(eid) || this.groupCount[group] < 2 || this.groupFight[group] <= remaining + BESIDE) return 1;
    const speeds = this.groupSpeeds[group];
    let slower = null;
    for (const kind of speeds) if (kind.speed <= own) slower = kind;
    if (!slower) return 1;
    // A large crowd takes more room, a very large one goes in a long column
    const count = this.groupCount[group], before = slower.toGo - remaining, ahead = before - Math.max(6, 1.2 * Math.sqrt(count), 0.15 * count);
    if (ahead < 0) return 1;
    return Math.max(slower.come && before > count * COLUMN ? LINGER : Math.min(SAUNTER, 0.8 * speeds[0].speed / own), 1 - ahead * 0.05);
  }

  /** On its way to a fight, far ahead of slower ones who come after it. */
  waits(eid: number): boolean { return MoveTarget.active[eid] === 1 && this.lingers[eid] === 1; }

  // --- Those who go ---

  private march(i: number, eid: number): void {
    if (this.rootedFn?.(eid)) { this.brake(eid); return; } // packs its gun first
    const tx = MoveTarget.x[eid], tz = MoveTarget.z[eid], moved = Math.abs(tx - this.goalX[eid]) + Math.abs(tz - this.goalZ[eid]);
    if (this.underway[eid] === 0 || moved > 4) {
      this.underway[eid] = 1;
      this.aside[eid] = 0;
      this.lookIn[eid] = 0;
      this.stall[eid] = 0;
      this.best[eid] = Infinity;
      this.turn[eid] = 0;
      this.pace[eid] = -1;
      if (!this.goesToPlace(eid)) this.facing[eid] = this.returns[eid] = 0;
    } else if (moved > 0 && this.wayIsGoal[eid]) {
      this.wayX[eid] = tx;
      this.wayZ[eid] = tz;
    }
    this.goalX[eid] = tx;
    this.goalZ[eid] = tz;

    const px = this.x[i], pz = this.z[i], r = this.radius[i];
    if (this.lookIn[eid] === 0) {
      this.lookIn[eid] = LOOK_EVERY + (eid & 1);
      if (!this.lookForWay(i, eid)) { this.halt(i, eid); return; }
    } else this.lookIn[eid]--;

    let wx = this.wayX[eid] - px, wz = this.wayZ[eid] - pz;
    let far = Math.sqrt(wx * wx + wz * wz);
    if (this.wayIsGoal[eid]) {
      this.remaining[eid] = far;
      const slides = (this.kind[eid] & SLIDES) !== 0;
      const past = !slides && far < r && wx * Math.sin(Rotation.y[eid]) + wz * Math.cos(Rotation.y[eid]) < 0;
      if (far < (slides ? 0.15 : 0.35) || past) { this.halt(i, eid); return; }
    } else if (far < 1.5) this.lookIn[eid] = 0;
    if (far < 0.01) { this.brake(eid); return; }
    wx /= far;
    wz /= far;

    const storm = this.storm;
    if (storm && !hasComponent(this.world!, Harvester, eid)) {
      if (Math.hypot(px - storm.x, pz - storm.z) < storm.room + SHY) {
        // Away from it first
        const away = wayFrom(storm, px, pz), into = Math.min(0, wx * away.x + wz * away.z);
        wx += (1 - into) * away.x;
        wz += (1 - into) * away.z;
        const length = Math.hypot(wx, wz) || 1;
        wx /= length;
        wz /= length;
      } else if (leadsInto(storm, px, pz, wx, wz) && !this.leadsRound(eid, storm, px, pz)) {
        this.brake(eid);
        this.tellOfWaiting(Owner.playerId[eid], px, pz);
        return;
      }
    }

    const remaining = this.remaining[eid];
    if (remaining < this.best[eid] - 0.3) { this.best[eid] = remaining; this.stall[eid] = 0; }
    else if (this.stall[eid] < 60000) {
      // To turn round before setting out is no delay.
      const turning = this.stall[eid] === 0 && Speed.current[eid] < 1 && (this.kind[eid] & SLIDES) === 0 && wx * Math.sin(Rotation.y[eid]) + wz * Math.cos(Rotation.y[eid]) < 0.5;
      if (!turning) this.stall[eid]++;
    }
    const stall = this.stall[eid];
    if (this.squeeze[eid] > 0) this.squeeze[eid]--;
    else if (stall > 0 && stall % (this.kind[eid] & MAN ? JAMMED_MAN : JAMMED_VEHICLE) === 0) this.squeeze[eid] = SQUEEZE;
    // Somebody stands where it wants to go: near is good enough, the longer it tries the more so.
    if (stall > 10 && far < 1 + r + stall * 0.03 && this.wayIsGoal[eid]) { this.halt(i, eid); return; }
    if (stall > 10 && stall % 5 === 0 && remaining < 60 && this.meetsComrade(i, eid)) { this.halt(i, eid); return; }

    const share = this.groupPace(eid);
    this.lingers[eid] = share < 0.5 && this.fighters?.attacks(eid) ? 1 : 0;
    let speed = Speed.max[eid] * share;
    if (this.speedModifierFn) speed *= this.speedModifierFn(eid);
    const rise = Speed.acceleration[eid] || speed, brake = rise * 2;
    if (this.wayIsGoal[eid]) speed = Math.min(speed, Math.max(0.6, Math.sqrt(2 * brake * 25 * far)));

    if (this.pace[eid] < 0 || (this.tick + eid) % STEER_EVERY === 0) this.steer(i, eid, wx, wz, speed, far);
    this.drive(i, eid, this.dirX[eid], this.dirZ[eid], Math.min(speed, this.pace[eid]), false);
  }

  /** Is there open ground on one side of the whirlwind? If not, it stands in a gap, and they wait until it has gone on. */
  private leadsRound(eid: number, storm: Peril, x: number, z: number): boolean {
    const { nav } = this, mover = this.moverOf(eid), toX = storm.x - x, toZ = storm.z - z, far = Math.hypot(toX, toZ) || 1, wide = storm.room + SHY;
    return BOTH_SIDES.some(side => {
      const besideX = storm.x + toZ / far * wide * side, besideZ = storm.z - toX / far * wide * side;
      return nav.cellAt(mover, besideX, besideZ) >= OPEN && nav.clear(mover, x, z, besideX, besideZ, OPEN);
    });
  }

  /** Once for each whirlwind */
  private tellOfWaiting(owner: number, x: number, z: number): void {
    if (this.stormHolds.has(owner)) return;
    this.stormHolds.add(owner);
    EventBus.emit('storm:holds', { owner, x, z });
  }

  /** Where to next? False when it is there, or when there is no way. */
  private lookForWay(i: number, eid: number): boolean {
    const { nav } = this, mover = this.moverOf(eid), px = this.x[i], pz = this.z[i];
    const goalX = this.goalX[eid], goalZ = this.goalZ[eid];
    const inGroup = this.goesToPlace(eid);
    if (inGroup && this.rank[eid] >= 0 && this.group[eid] > 0 && Math.hypot(this.anchorX[eid] - px, this.anchorZ[eid] - pz) < CHOOSE_PLACE) {
      if (this.chooseFrontPlace(i, eid)) return this.lookForWay(i, eid);
    }
    const from = nav.tileAt(px, pz);
    if (nav.width === 0) return this.headFor(eid, goalX, goalZ, Math.hypot(goalX - px, goalZ - pz));
    const cells = nav.cells[mover];
    if (cells[from] === WALL) {
      const open = nav.nearestOpen(mover, px, pz);
      if (open < 0) return false;
      this.wayX[eid] = nav.xOf(open);
      this.wayZ[eid] = nav.zOf(open);
      this.wayIsGoal[eid] = 0;
      this.lookIn[eid] = 2;
      this.remaining[eid] = Math.hypot(goalX - px, goalZ - pz);
      return true;
    }
    const far = Math.hypot(goalX - px, goalZ - pz);
    const wide = Math.min(cells[from], this.radius[i] > 1.5 ? OPEN + 1 : OPEN), room = wallRoom(this.radius[i]) - 0.2;
    if (far < 48 && nav.cellAt(mover, goalX, goalZ) >= OPEN && nav.clearFor(mover, px, pz, goalX, goalZ, Math.min(wide, nav.cellAt(mover, goalX, goalZ)), room)) {
      return this.headFor(eid, goalX, goalZ, far);
    }

    // Together with the group until the own place is closer than the group's
    const together = inGroup && Math.hypot(this.anchorX[eid] - goalX, this.anchorZ[eid] - goalZ) < far * 0.6;
    // From then on it goes its own way: who could change back might go to and fro between two roads.
    if (inGroup && !together) { this.anchorX[eid] = goalX; this.anchorZ[eid] = goalZ; }
    let aimX = together ? this.anchorX[eid] : goalX, aimZ = together ? this.anchorZ[eid] : goalZ;
    const distant = far > 48;
    if (distant && nav.cellAt(mover, aimX, aimZ) < OPEN) {
      const open = nav.nearestOpen(mover, aimX, aimZ, nav.landOf(mover, from));
      if (open < 0) return false;
      aimX = nav.xOf(open);
      aimZ = nav.zOf(open);
    }
    const common = together ? this.groupRoad[this.group[eid]] ?? null : null;
    let field = this.fields[eid];
    if (field && (field.serial !== this.fieldSerial[eid] || field.road !== common || !this.leadsTo(field, mover, from, aimX, aimZ, far))) field = null;
    if (!field) {
      field = nav.fieldTo(mover, aimX, aimZ, from, this.tick, this.underway[eid] === 1 ? Math.max(8, far * 0.15) : 8, common);
      this.fields[eid] = field;
      if (!field) return false;
      this.fieldSerial[eid] = field.serial;
    }
    field.lastUse = this.tick;
    if (!nav.ask(field, from)) {
      // Not worked out yet; it will be in a step or two.
      this.lookIn[eid] = 1;
      if (this.wayIsGoal[eid] || this.underway[eid] === 1) { this.wayX[eid] = px; this.wayZ[eid] = pz; this.wayIsGoal[eid] = 0; }
      this.remaining[eid] = far;
      return true;
    }
    this.underway[eid] = 2;
    const road = this.road;
    let length = 0;
    for (let tile = from; length < road.length; length++) {
      const ahead = nav.nextTile(field, tile);
      if (ahead === tile) break;
      road[length] = tile = ahead;
    }
    // Straight to the farthest tile of the road that it can see
    let way = length > 0 ? road[0] : from, narrowest = Math.min(cells[from], cells[way], wide);
    for (let n = length; n > 1; n = Math.floor(n * 0.7)) {
      let narrow = wide;
      for (let k = 0; k < n; k++) if (cells[road[k]] < narrow) narrow = cells[road[k]];
      if (!nav.clearFor(mover, px, pz, nav.xOf(road[n - 1]), nav.zOf(road[n - 1]), narrow, room)) continue;
      way = road[n - 1];
      narrowest = narrow;
      break;
    }
    if (way === from) {
      if (together) { this.anchorX[eid] = goalX; this.anchorZ[eid] = goalZ; }
      // The end of the way that it shared with others: now its own.
      const own = nav.fieldTo(mover, goalX, goalZ, from, this.tick, 0, common);
      if (own && own !== field) {
        this.fields[eid] = own;
        this.fieldSerial[eid] = own.serial;
        this.lookIn[eid] = 0;
        return true;
      }
      return this.headFor(eid, nav.xOf(from), nav.zOf(from), Math.hypot(nav.xOf(from) - px, nav.zOf(from) - pz));
    }
    let wx = nav.xOf(way), wz = nav.zOf(way);
    // Where the road is wide, everybody keeps to his side of it.
    const dx = wx - px, dz = wz - pz, d = Math.sqrt(dx * dx + dz * dz) || 1;
    const off = Math.max(0, (cells[way] - OPEN + 0.5) * TILE_SIZE - this.radius[i]) * (inGroup ? this.lane[eid] : ((eid * 0.618) % 1) * 1.4 - 0.7);
    const sideX = wx - dz / d * off, sideZ = wz + dx / d * off;
    if (d > 4 && nav.clearFor(mover, px, pz, sideX, sideZ, narrowest, room)) { wx = sideX; wz = sideZ; }
    this.wayX[eid] = wx;
    this.wayZ[eid] = wz;
    this.wayIsGoal[eid] = 0;
    this.remaining[eid] = field.cost[from] * TILE_SIZE / 10;
    return true;
  }

  /** The first to come go to the front, so that nobody has to pass through those who stand already. */
  private chooseFrontPlace(i: number, eid: number): boolean {
    const faceX = Math.sin(this.face[eid]), faceZ = Math.cos(this.face[eid]);
    const toX = this.anchorX[eid] - this.x[i], toZ = this.anchorZ[eid] - this.z[i];
    // Who comes from the side or from the front is not in anybody's way.
    if (toX * faceX + toZ * faceZ < 0.7 * Math.sqrt(toX * toX + toZ * toZ)) { this.rank[eid] = -1; return false; }
    let best = -1, front = this.placeX[eid] * faceX + this.placeZ[eid] * faceZ + 1;
    for (let j = 0; j < this.count; j++) {
      const other = this.ids[j];
      if (this.group[other] !== this.group[eid] || this.rank[other] !== this.rank[eid] || this.radius[j] !== this.radius[i] || j === i) continue;
      const ahead = this.placeX[other] * faceX + this.placeZ[other] * faceZ;
      if (ahead > front && this.goesToPlace(other)) { best = other; front = ahead; }
    }
    this.rank[eid] = -1;
    if (best < 0) return false;
    for (const place of [this.placeX, this.placeZ]) { const own = place[eid]; place[eid] = place[best]; place[best] = own; }
    for (const unit of [eid, best]) {
      MoveTarget.x[unit] = this.goalX[unit] = this.placeX[unit];
      MoveTarget.z[unit] = this.goalZ[unit] = this.placeZ[unit];
      this.lookIn[unit] = 0;
    }
    this.fighters?.tradePlaces(eid, best);
    return true;
  }

  private headFor(eid: number, x: number, z: number, far: number): boolean {
    this.wayX[eid] = x;
    this.wayZ[eid] = z;
    this.wayIsGoal[eid] = 1;
    this.remaining[eid] = far;
    this.underway[eid] = 2;
    return true;
  }

  /** Is a known field still good for a goal that may have moved a little? */
  private leadsTo(field: Field, mover: Mover, from: number, x: number, z: number, far: number): boolean {
    if (field.mover !== mover || field.land !== this.nav.landOf(mover, from)) return false;
    const goalX = this.nav.xOf(field.goal), goalZ = this.nav.zOf(field.goal), off = Math.hypot(goalX - x, goalZ - z);
    return off < 2 * TILE_SIZE || (off < far * 0.2 && this.nav.clear(mover, goalX, goalZ, x, z, OPEN));
  }

  /** Does it touch somebody who already stands at the same goal? Then it has arrived too. */
  private meetsComrade(i: number, eid: number): boolean {
    const px = this.x[i], pz = this.z[i], r = this.radius[i];
    const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL);
    for (let z = Math.max(0, cz - 2); z <= Math.min(this.cellsZ - 1, cz + 2); z++) {
      for (let x = Math.max(0, cx - 2); x <= Math.min(this.cellsX - 1, cx + 2); x++) {
        for (let j = this.heads[z * this.cellsX + x]; j >= 0; j = this.next[j]) {
          const other = this.ids[j];
          // Who is on an attack-move still has only stopped to fight
          if (j === i || MoveTarget.active[other] === 1 || this.fighters?.isAttackMove(other)) continue;
          if (Math.abs(this.goalX[other] - this.goalX[eid]) + Math.abs(this.goalZ[other] - this.goalZ[eid]) > 2) continue;
          const dx = this.x[j] - px, dz = this.z[j] - pz, reach = r + this.radius[j] + 1;
          if (dx * dx + dz * dz < reach * reach) return true;
        }
      }
    }
    return false;
  }

  /** Choose a direction near the wanted one that hits nobody soon, and a pace that hits nobody at all. */
  private steer(i: number, eid: number, wx: number, wz: number, speed: number, far: number): void {
    const px = this.x[i], pz = this.z[i], r = this.radius[i], kind = this.kind[eid], owner = Owner.playerId[eid];
    const reach = Math.min(speed * FORESIGHT, 10, far + r + 1), span = Math.ceil((r + 3 + reach) / CELL);
    const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL), stall = this.stall[eid];
    const { near, nearX, nearZ, nearRoom, nearVx, nearVz, nearWeight, nearGap } = this;
    let n = 0;
    for (let z = Math.max(0, cz - span); z <= Math.min(this.cellsZ - 1, cz + span); z++) {
      for (let x = Math.max(0, cx - span); x <= Math.min(this.cellsX - 1, cx + span); x++) {
        for (let j = this.heads[z * this.cellsX + x]; j >= 0; j = this.next[j]) {
          if (j === i) continue;
          const qx = this.x[j] - px, qz = this.z[j] - pz, rj = this.radius[j], room = (r + rj) * 0.97;
          const d2 = qx * qx + qz * qz, most = room + reach;
          if (d2 > most * most) continue;
          const ahead = qx * wx + qz * wz;
          if (ahead < -0.3 * room && d2 > room * room) continue;
          const other = this.ids[j], friend = !this.isFoe(owner, other);
          const goes = MoveTarget.active[other] === 1;
          if (friend && (this.squeeze[eid] > 0 || this.squeeze[other] > 0)) continue;
          if (!friend && (kind & CRUSHES) !== 0 && (this.kind[other] & CRUSHABLE) !== 0) {
            if (!goes && ahead < speed * noticeOf(other) + room) this.dodge(j, other, eid, qx, qz, room);
            if ((kind & PEACEFUL) === 0 || this.squeeze[eid] > 0) continue;
            if (stall > HEMMED_IN) { this.squeeze[eid] = SQUEEZE; continue; }
          }
          let weight = 1;
          if (friend) {
            if (!goes) weight = this.anchored(other) ? 1 : 0.45;
            else {
              // The right of way: the heavier before the lighter, then the one in front.
              if (r > rj * 1.5) weight = 0.5;
              if (ahead < 0) weight *= 0.35;
            }
          }
          const gap = Math.sqrt(d2) - room;
          let at = n;
          if (n === MOST_NEIGHBOURS) {
            at = 0;
            for (let k = 1; k < n; k++) if (nearGap[k] > nearGap[at]) at = k;
            if (nearGap[at] <= gap) continue;
          } else n++;
          near[at] = j;
          nearX[at] = qx;
          nearZ[at] = qz;
          nearRoom[at] = room;
          nearVx[at] = goes ? this.vx[j] : 0;
          nearVz[at] = goes ? this.vz[j] : 0;
          nearWeight[at] = weight;
          nearGap[at] = gap;
        }
      }
    }
    const { nav } = this, mover = this.moverOf(eid), known = nav.width > 0, perils = this.perils.length > 0 ? this.perils.filter(peril => !peril.isWorm || this.mindsWorms(eid, px, pz)) : this.perils;
    const slides = (kind & SLIDES) !== 0, noseX = Math.sin(Rotation.y[eid]), noseZ = Math.cos(Rotation.y[eid]);
    const last = this.turn[eid], choices = stall > 30 ? TURNS.length : TURNS.length - 2;
    let best = 0, bestCost = Infinity, bestTime = FORESIGHT, dirX = wx, dirZ = wz;
    for (let k = 0; k < choices; k++) {
      const base = TURN_COST[k] + (k === last ? 0 : KEEP_ON);
      if (base >= bestCost) continue;
      const ux = wx * TURN_COS[k] + wz * TURN_SIN[k], uz = wz * TURN_COS[k] - wx * TURN_SIN[k];
      const free = base + (slides ? 0 : NOSE * (1 - ux * noseX - uz * noseZ));
      let cost = free, time = FORESIGHT;
      if (known) {
        const feel = r + 0.6, side = wallRoom(r) * 0.9, on = side + 0.4;
        if ((k > 0 && nav.cellAt(mover, px + ux * feel, pz + uz * feel) < OPEN)
          || nav.cellAt(mover, px + ux * on - uz * side, pz + uz * on + ux * side) === WALL
          || nav.cellAt(mover, px + ux * on + uz * side, pz + uz * on - ux * side) === WALL) cost += 1.2;
        else if (k > 0 && nav.cellAt(mover, px + ux * feel * 2, pz + uz * feel * 2) < OPEN) cost += 0.4;
      }
      if (perils.some(peril => leadsInto(peril, px, pz, ux, uz))) cost += PERIL;
      for (let m = 0; m < n && cost < bestCost; m++) {
        const vx = ux * speed - nearVx[m], vz = uz * speed - nearVz[m];
        const along = nearX[m] * vx + nearZ[m] * vz;
        if (along <= 0) continue;
        const c = nearX[m] * nearX[m] + nearZ[m] * nearZ[m] - nearRoom[m] * nearRoom[m];
        let t = 0, into = 1;
        if (c > 0) {
          const a = vx * vx + vz * vz, disc = along * along - a * c;
          if (disc <= 0) continue;
          t = (along - Math.sqrt(disc)) / a;
          if (t >= FORESIGHT) continue;
        } else {
          // They touch: along each other's side is fine, into each other is not.
          into = along / Math.sqrt((vx * vx + vz * vz) * (nearX[m] * nearX[m] + nearZ[m] * nearZ[m]) + 1e-9);
          if (into < 0.5) t = CLOSE;
        }
        const hit = free + nearWeight[m] * HIT * into * (1 - t / FORESIGHT);
        if (hit > cost) cost = hit;
        if (t < time) time = t;
      }
      if (cost < bestCost) { best = k; bestCost = cost; bestTime = time; dirX = ux; dirZ = uz; }
    }
    this.turn[eid] = best;
    this.dirX[eid] = dirX;
    this.dirZ[eid] = dirZ;
    let pace = speed;
    if (bestTime < CLOSE) pace = speed * Math.max(0.12, bestTime / CLOSE);
    this.pace[eid] = pace;
    // Friends who stand in the way are asked to step aside.
    for (let m = 0; m < n; m++) {
      const other = this.ids[near[m]];
      if (MoveTarget.active[other] === 1 || this.isFoe(owner, other) || this.aside[other] > 0) continue;
      const ahead = nearX[m] * dirX + nearZ[m] * dirZ, side = nearX[m] * dirZ - nearZ[m] * dirX;
      if (ahead < 0 || Math.abs(side) > nearRoom[m] || nearGap[m] > speed || this.anchored(other)) continue;
      this.askAside(near[m], other, dirX, dirZ, side, nearRoom[m]);
    }
  }

  /** Who fights somebody else does not leave him for it. */
  private mindsWorms(eid: number, x: number, z: number): boolean {
    const target = this.fighters?.targetOf(eid) ?? -1;
    return (target < 0 || Owner.playerId[target] === DESERT) && this.terrain?.isSand(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)) === true;
  }

  /** A man who stands and sees a hostile crusher come for him jumps out of its way. He goes on shooting. */
  private dodge(j: number, man: number, crusher: number, qx: number, qz: number, room: number): void {
    if (this.aside[man] > 0 || this.anchored(man)) return;
    const noseX = Math.sin(Rotation.y[crusher]), noseZ = Math.cos(Rotation.y[crusher]), side = qx * noseZ - qz * noseX;
    if (qx * noseX + qz * noseZ > 0 && Math.abs(side) < room) this.askAside(j, man, noseX, noseZ, side, room);
  }

  /** Is it busy where it stands? */
  private anchored(eid: number): boolean {
    return this.rootedFn?.(eid) === true || hasComponent(this.world!, Harvester, eid) && (Harvester.state[eid] === HarvesterState.Harvesting || Harvester.state[eid] === HarvesterState.Unloading);
  }

  /** Leave the road of somebody who comes along (dirX, dirZ): over the shorter side, unless a wall stands there. */
  private askAside(j: number, eid: number, dirX: number, dirZ: number, side: number, room: number): void {
    const speed = Speed.max[eid] * 0.8;
    if (speed <= 0) return;
    const { nav } = this, mover = this.moverOf(eid), r = this.radius[j];
    this.asideX[eid] = dirX;
    this.asideZ[eid] = dirZ;
    this.aside[eid] = 12;
    for (const sign of side >= 0 ? BOTH_SIDES : OTHER_SIDE_FIRST) {
      const go = room - side * sign + 0.4, ux = dirZ * sign, uz = -dirX * sign, feel = go + r * 0.7;
      if (nav.width > 0 && nav.cellAt(mover, this.x[j] + ux * feel, this.z[j] + uz * feel) < OPEN) continue;
      this.asideX[eid] = ux;
      this.asideZ[eid] = uz;
      this.aside[eid] = Math.min(60, Math.ceil(go / (speed * STEP)) + (this.kind[eid] & SLIDES ? 2 : 10));
      return;
    }
  }

  /** Turn and go: whoever cannot slide goes where the nose points. */
  private drive(i: number, eid: number, dirX: number, dirZ: number, speed: number, mayReverse: boolean): void {
    const rise = Speed.acceleration[eid], slides = (this.kind[eid] & SLIDES) !== 0;
    let heading = Rotation.y[eid], forward = 1;
    let along = dirX * Math.sin(heading) + dirZ * Math.cos(heading);
    if (mayReverse && !slides && along < 0) { forward = -1; along = -along; }
    const turnRate = Speed.turnRate[eid] || 0.2;
    heading = stepAngle(heading, Math.atan2(dirX * forward, dirZ * forward), turnRate);
    if (!mayReverse || !slides) Rotation.y[eid] = heading;
    let goX = dirX, goZ = dirZ;
    if (!slides) {
      goX = Math.sin(heading) * forward;
      goZ = Math.cos(heading) * forward;
      along = goX * dirX + goZ * dirZ;
      speed *= Math.max(0, Math.min(1, (along - 0.15) * 1.6));
    }
    const now = Speed.current[eid];
    speed = rise > 0 ? (speed > now ? Math.min(speed, now + rise) : Math.max(speed, now - rise * 2)) : speed;
    // Whoever is touched blocks the way there, except those who will be run over.
    const px = this.x[i], pz = this.z[i], r = this.radius[i], kind = this.kind[eid], owner = Owner.playerId[eid];
    const cx = Math.floor(px / CELL), cz = Math.floor(pz / CELL), span = r > 1.5 ? 2 : 1;
    let share = 1;
    for (let z = Math.max(0, cz - span); z <= Math.min(this.cellsZ - 1, cz + span); z++) {
      for (let x = Math.max(0, cx - span); x <= Math.min(this.cellsX - 1, cx + span); x++) {
        for (let j = this.heads[z * this.cellsX + x]; j >= 0; j = this.next[j]) {
          if (j === i) continue;
          const qx = this.x[j] - px, qz = this.z[j] - pz, room = r + this.radius[j], d2 = qx * qx + qz * qz;
          if (d2 >= room * room || d2 < 1e-6) continue;
          const other = this.ids[j], friend = !this.isFoe(owner, other);
          if (friend ? this.squeeze[eid] > 0 || this.squeeze[other] > 0 : (kind & CRUSHES) !== 0 && (this.kind[other] & CRUSHABLE) !== 0) continue;
          const d = Math.sqrt(d2), into = (qx * goX + qz * goZ) / d;
          if (into <= 0) continue;
          const small = Math.min(r, this.radius[j]), deep = (room - d) / small;
          let yields = 0;
          if (friend && r > this.radius[j] * 1.5) yields = 0.55;
          else if (friend && MoveTarget.active[other] !== 1 && !this.anchored(other)) yields = 0.35;
          const free = 1 - into * into * Math.min(1, deep * 6) * (1 - yields);
          if (free < share) share = free;
        }
      }
    }
    Speed.current[eid] = speed;
    speed *= share;
    this.newX[i] = px + goX * speed * STEP;
    this.newZ[i] = pz + goZ * speed * STEP;
  }

  private halt(i: number, eid: number): void {
    MoveTarget.active[eid] = 0;
    this.fighters?.arrived(eid);
    this.underway[eid] = 0;
    this.fields[eid] = null;
    this.stand(i, eid);
  }

  // --- Those who stand ---

  private stand(i: number, eid: number): void {
    this.underway[eid] = this.squeeze[eid] = 0;
    if (this.storm) this.leaveStorm(i, eid, this.storm);
    if (this.aside[eid] > 0) {
      this.aside[eid]--;
      this.drive(i, eid, this.asideX[eid], this.asideZ[eid], Speed.max[eid] * 0.8, true);
      return;
    }
    const { nav } = this, tile = nav.width > 0 ? nav.tileAt(this.x[i], this.z[i]) : -1;
    if (tile >= 0 && nav.cells[this.moverOf(eid)][tile] === WALL && Speed.max[eid] > 0) {
      // Something was built here, or it was set down in a gap: out.
      const open = nav.nearestOpen(this.moverOf(eid), this.x[i], this.z[i]);
      if (open >= 0) {
        const dx = nav.xOf(open) - this.x[i], dz = nav.zOf(open) - this.z[i], d = Math.hypot(dx, dz) || 1;
        this.drive(i, eid, dx / d, dz / d, Speed.max[eid], true);
        return;
      }
    }
    if (this.returns[eid] > 0 && (this.tick + eid) % 50 === 0 && (this.fighters?.targetOf(eid) ?? -1) < 0
      && Math.abs(this.placeX[eid] - this.x[i]) + Math.abs(this.placeZ[eid] - this.z[i]) > 3) {
      this.returns[eid]--;
      this.facing[eid] = 60;
      MoveTarget.x[eid] = this.placeX[eid];
      MoveTarget.z[eid] = this.placeZ[eid];
      MoveTarget.active[eid] = 1;
      return;
    }
    if (this.facing[eid] > 0) {
      this.facing[eid] = AttackTarget.active[eid] === 1 ? 0 : this.facing[eid] - 1;
      Rotation.y[eid] = stepAngle(Rotation.y[eid], this.face[eid], Speed.turnRate[eid] * 0.5);
    }
    this.brake(eid);
  }

  /** Who stands and may leave his place makes way for a whirlwind. */
  private leaveStorm(i: number, eid: number, storm: Whirlwind): void {
    if (Math.hypot(this.x[i] - storm.x, this.z[i] - storm.z) > storm.room + SHY || this.fighters?.mayStepAside(eid) !== true || this.anchored(eid)) return;
    const away = wayFrom(storm, this.x[i], this.z[i]);
    this.asideX[eid] = away.x;
    this.asideZ[eid] = away.z;
    this.aside[eid] = Math.max(this.aside[eid], 12);
  }

  private brake(eid: number): void {
    const now = Speed.current[eid];
    Speed.current[eid] = Math.max(0, now - (Speed.acceleration[eid] * 2 || now));
  }

  // --- Bodies ---

  /** Nobody stands in anybody else: push them apart, the lighter and the idle more than the others. */
  private separate(): void {
    const { x, z, newX, newZ, radius, pushX, pushZ, ids, kind } = this;
    for (let i = 0; i < this.count; i++) {
      const cx = Math.floor(x[i] / CELL), cz = Math.floor(z[i] / CELL), ri = radius[i], a = ids[i], owner = Owner.playerId[a];
      const span = ri > 1.5 ? 2 : 1;
      for (let gz = Math.max(0, cz - span); gz <= Math.min(this.cellsZ - 1, cz + span); gz++) {
        for (let gx = Math.max(0, cx - span); gx <= Math.min(this.cellsX - 1, cx + span); gx++) {
          for (let j = this.heads[gz * this.cellsX + gx]; j >= 0; j = this.next[j]) {
            const rj = radius[j];
            // Each pair once: by the larger, whose search reaches the smaller.
            if (rj > ri || (rj === ri && j <= i)) continue;
            let dx = newX[j] - newX[i], dz = newZ[j] - newZ[i];
            const room = ri + rj - 0.05 * rj, d2 = dx * dx + dz * dz;
            if (d2 >= room * room) continue;
            const b = ids[j], friend = !this.isFoe(owner, b) && !this.isFoe(Owner.playerId[b], a);
            if (friend ? this.squeeze[a] > 0 || this.squeeze[b] > 0
              : ((kind[a] & CRUSHES) !== 0 && (kind[b] & CRUSHABLE) !== 0) || ((kind[b] & CRUSHES) !== 0 && (kind[a] & CRUSHABLE) !== 0)) continue;
            let d = Math.sqrt(d2);
            if (d < 0.01) { const turn = (a * 7 + b * 13) % 6.28; dx = Math.sin(turn) * 0.01; dz = Math.cos(turn) * 0.01; d = 0.01; }
            let massA = ri * ri, massB = rj * rj;
            if (friend) {
              if (MoveTarget.active[a] !== 1) massA *= 0.4;
              if (MoveTarget.active[b] !== 1) massB *= 0.4;
            }
            if (this.anchored(a)) massA *= 50;
            if (this.anchored(b)) massB *= 50;
            const push = (room - d) * 0.5 / d, partA = massB / (massA + massB);
            pushX[i] -= dx * push * partA;
            pushZ[i] -= dz * push * partA;
            pushX[j] += dx * push * (1 - partA);
            pushZ[j] += dz * push * (1 - partA);
          }
        }
      }
    }
  }

  /** Bring pushes and walls together, and take over the new places. */
  private settle(): void {
    const { nav } = this, known = nav.width > 0;
    for (let i = 0; i < this.count; i++) {
      const eid = this.ids[i], x0 = this.x[i], z0 = this.z[i];
      let x = this.newX[i], z = this.newZ[i], px = this.pushX[i], pz = this.pushZ[i];
      if (px !== 0 || pz !== 0) {
        const man = (this.kind[eid] & MAN) !== 0;
        if ((this.kind[eid] & SLIDES) === 0) {
          const sin = Math.sin(Rotation.y[eid]), cos = Math.cos(Rotation.y[eid]);
          let along = px * sin + pz * cos, across = px * cos - pz * sin;
          along = Math.max(-0.12, Math.min(0.12, along));
          across = Math.max(-0.05, Math.min(0.05, across));
          px = along * sin + across * cos;
          pz = along * cos - across * sin;
        } else {
          const push = Math.sqrt(px * px + pz * pz), most = man ? 0.2 : 0.12;
          if (push > most) { px *= most / push; pz *= most / push; }
        }
        x += px;
        z += pz;
      }
      if (x === x0 && z === z0) { Velocity.x[eid] = Velocity.z[eid] = 0; continue; }
      if (MoveTarget.active[eid] !== 1) this.fighters?.madeRoom(eid);
      x = Math.max(0.5, Math.min(this.mapMaxX - 0.5, x));
      z = Math.max(0.5, Math.min(this.mapMaxZ - 0.5, z));
      if (known) {
        const cells = nav.cells[this.moverOf(eid)], before = nav.tileAt(x0, z0), tile = nav.tileAt(x, z);
        if (before >= 0 && cells[before] !== WALL && cells[tile] <= OPEN) {
          const room = wallRoom(this.radius[i]), tx = Math.floor(x / TILE_SIZE), tz = Math.floor(z / TILE_SIZE);
          for (let wz = tz - 1; wz <= tz + 1; wz++) {
            for (let wx = tx - 1; wx <= tx + 1; wx++) {
              if (wx >= 0 && wz >= 0 && wx < nav.width && wz < nav.height && cells[wz * nav.width + wx] !== WALL) continue;
              const nx = Math.max(wx * TILE_SIZE, Math.min((wx + 1) * TILE_SIZE, x)), nz = Math.max(wz * TILE_SIZE, Math.min((wz + 1) * TILE_SIZE, z));
              const dx = x - nx, dz = z - nz, d = Math.sqrt(dx * dx + dz * dz);
              if (d >= room || d === 0) continue;
              x += dx / d * (room - d);
              z += dz / d * (room - d);
            }
          }
          if (nav.cellAt(this.moverOf(eid), x, z) === WALL) { x = x0; z = z0; }
        }
      }
      Position.x[eid] = x;
      Position.z[eid] = z;
      Velocity.x[eid] = (x - x0) / STEP;
      Velocity.z[eid] = (z - z0) / STEP;
      if (this.terrain) Position.y[eid] = this.terrain.getHeightAt(x, z) + 0.1;
    }
  }

  // --- In the air ---

  private fly(i: number, eid: number): void {
    const px = this.x[i], pz = this.z[i], kind = this.kind[eid], circles = (kind & CIRCLES) !== 0;
    const active = MoveTarget.active[eid] === 1, most = Speed.max[eid] * (this.speedModifierFn?.(eid) ?? 1);
    if (active) { this.goalX[eid] = MoveTarget.x[eid]; this.goalZ[eid] = MoveTarget.z[eid]; this.underway[eid] = 1; }
    else if (this.underway[eid] === 0) { this.underway[eid] = 1; this.goalX[eid] = px; this.goalZ[eid] = pz; }
    let wx = this.goalX[eid] - px, wz = this.goalZ[eid] - pz, speed = most;
    const far = Math.sqrt(wx * wx + wz * wz), rise = Speed.acceleration[eid] || most;
    if (active && far < (circles ? 3 : 0.8)) { MoveTarget.active[eid] = 0; this.fighters?.arrived(eid); }
    else if (!active) this.fighters?.madeRoom(eid);
    let level = this.altitude[eid];
    const attacks = circles && (this.fighters?.targetOf(eid) ?? -1) >= 0;
    // Close to its pad it goes straight for it: in a curve it would fly round it for ever
    const lands = circles && (active ? far < STRAIGHT_DOWN && !attacks && (this.padHeight?.(this.goalX[eid], this.goalZ[eid]) ?? 0) > 0 : this.isLandingPlace(this.goalX[eid], this.goalZ[eid]));
    // It stands in the air while it fires
    const hovers = lands || (!active && attacks);
    if (lands) {
      if (far < 4) level = this.padHeight?.(this.goalX[eid], this.goalZ[eid]) || 0.6;
      speed = far < 0.5 ? 0 : Math.min(speed * 0.4, Math.max(1, Math.sqrt(2 * rise * 5 * far)));
    } else if (!active && circles && !hovers) {
      // Around the place, with the nose along the circle
      speed = Math.max(4, most * 0.3);
      const d = far || 1, out = (far - 7) / 7, ax = -wz / d, az = wx / d;
      wx = ax + wx / d * out;
      wz = az + wz / d * out;
    } else if (!active || far < 0.8) speed = 0;
    else if (!circles) speed = Math.min(speed, Math.max(1, Math.sqrt(2 * rise * 5 * far)));
    const d = Math.sqrt(wx * wx + wz * wz) || 1;
    let vx = 0, vz = 0;
    if (circles && !hovers && speed > 0) {
      // As in the original: in the air it turns twice as fast as `TurnRate` says, and nearer to its goal than its turning
      // circle it slows down until it looks there. Otherwise a fast one flies round it for ever.
      const want = Math.atan2(wx, wz), along = Math.cos(want - Rotation.y[eid]), turn = Speed.turnRate[eid] || 0.05, circle = most * STEP / turn;
      const heading = stepAngle(Rotation.y[eid], want, turn * 2);
      if (active && far < circle && heading !== want) speed *= far / circle;
      Rotation.y[eid] = heading;
      speed = Math.max(Math.min(speed, 4), speed * (0.35 + 0.65 * Math.max(0, along)));
      const now = Speed.current[eid];
      Speed.current[eid] = speed = speed > now ? Math.min(speed, now + rise * 0.25) : Math.max(speed, now - rise * 0.25);
      vx = Math.sin(heading) * speed;
      vz = Math.cos(heading) * speed;
    } else {
      // Hoverers drift: their speed changes little by little.
      const change = rise * 0.4;
      vx = this.vx[i];
      vz = this.vz[i];
      let dx = wx / d * speed - vx, dz = wz / d * speed - vz;
      const jump = Math.sqrt(dx * dx + dz * dz);
      if (jump > change) { dx *= change / jump; dz *= change / jump; }
      vx += dx;
      vz += dz;
      Speed.current[eid] = Math.sqrt(vx * vx + vz * vz);
      if (active && far > 2) Rotation.y[eid] = stepAngle(Rotation.y[eid], Math.atan2(wx, wz), Speed.turnRate[eid] || 0.1);
    }
    this.newX[i] = px + vx * STEP;
    this.newZ[i] = pz + vz * STEP;
    if (this.terrain) {
      const ahead = this.terrain.getHeightAt(px + vx, pz + vz), below = this.terrain.getHeightAt(px, pz);
      const want = Math.max(below, level > 1 ? ahead : below) + level, y = Position.y[eid];
      Position.y[eid] = y + Math.max(-0.2, Math.min(0.35, want - y));
    } else Position.y[eid] = level;
  }

  /** Is there a deck to land on? */
  private isLandingPlace(x: number, z: number): boolean {
    return this.nav.isDeck(x, z) || (this.padHeight?.(x, z) ?? 0) > 0;
  }

  private separateFlyers(): void {
    const { x, z, newX, newZ, radius, pushX, pushZ } = this;
    for (let i = 0; i < this.count; i++) {
      const cx = Math.floor(x[i] / CELL), cz = Math.floor(z[i] / CELL);
      for (let gz = Math.max(0, cz - 2); gz <= Math.min(this.cellsZ - 1, cz + 2); gz++) {
        for (let gx = Math.max(0, cx - 2); gx <= Math.min(this.cellsX - 1, cx + 2); gx++) {
          for (let j = this.heads[gz * this.cellsX + gx]; j >= 0; j = this.next[j]) {
            if (j <= i) continue;
            let dx = newX[j] - newX[i], dz = newZ[j] - newZ[i], d = Math.sqrt(dx * dx + dz * dz);
            const room = radius[i] + radius[j] + 1.5;
            if (d >= room) continue;
            if (d < 0.01) { dx = Math.sin(i * 2.4) * 0.01; dz = Math.cos(i * 2.4) * 0.01; d = 0.01; }
            const push = Math.min(0.3, (room - d) * 0.15) / d;
            pushX[i] -= dx * push; pushZ[i] -= dz * push;
            pushX[j] += dx * push; pushZ[j] += dz * push;
          }
        }
      }
    }
    for (let i = 0; i < this.count; i++) {
      const eid = this.ids[i];
      Velocity.x[eid] = (newX[i] - x[i]) / STEP;
      Velocity.z[eid] = (newZ[i] - z[i]) / STEP;
      Position.x[eid] = Math.max(0, Math.min(this.mapMaxX, newX[i] + pushX[i]));
      Position.z[eid] = Math.max(0, Math.min(this.mapMaxZ, newZ[i] + pushZ[i]));
    }
  }
}

function leadsInto(peril: Peril, x: number, z: number, dirX: number, dirZ: number): boolean {
  const toX = peril.x - x, toZ = peril.z - z, along = toX * dirX + toZ * dirZ;
  return along > 0 && along < peril.room + PERIL_AHEAD && toX * toX + toZ * toZ - along * along < peril.room * peril.room;
}
