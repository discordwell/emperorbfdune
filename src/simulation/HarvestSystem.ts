import type { GameSystem } from '../core/Game';
import type { GameContext } from '../core/GameContext';
import type { World } from '../core/ECS';
import {
  Body, Combat, Harvester, Health, MoveTarget, Owner, Position, Rotation, Speed,
  buildingQuery, harvestQuery, hasComponent, unitQuery,
} from '../core/ECS';
import type { TerrainRenderer } from '../rendering/TerrainRenderer';
import { EventBus } from '../core/EventBus';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE, angleBetween, stepAngle } from '../utils/MathUtils';
import { freeSpot, spawnCarryall } from './Doors';
import { CRUMB, PATCH, Spice } from './Spice';
import { Carryalls } from './Carryalls';
import { Refineries, type Dock, type Point, type Refinery } from './Refineries';
import { HOSTILE } from './Diplomacy';

/** What a harvester does (`Harvester.state`) */
export const HarvesterState = {
  Idle: 0, ToSpice: 1, Harvesting: 2, Returning: 3, Unloading: 4, Waiting: 5, Leaving: 6, Fleeing: 7, Ordered: 8, Carried: 9, Mending: 10, Searching: 11,
} as const;
const S = HarvesterState;

/** Worth of the spice taken in per step: 700 credits in about 19 seconds */
const HARVEST_RATE = 1.5;
/** A harvester takes in spice from this far, in world units: it is five tiles long */
const REACH = 3;
/** Harvesters keep this far from each other's tiles, in tiles */
const ELBOW_ROOM = 4;
/** Where one was shot at, the others do not go for a minute and a half */
const DANGER_STEPS = 2250;
/** Extra seconds a field may cost before a harvester goes elsewhere */
const DANGER_COST = 60, CROWD_COST = 4;
/** And so many seconds for each second until enemy soldiers may have left it: they may also stay */
const WAIT_COST = 2;
/** How near a sandworm or a whirlwind may come, in world units */
const WORM_REACH = 44, GREAT_WORM_REACH = 14, STORM_REACH = 24;
/** So near to an enemy's buildings the spice is his, in world units; unless one's own are nearer */
const ENEMY_GROUND = 20 * TILE_SIZE;
/** Below this share of its health a harvester goes home, and out again with this much */
const HURT = 0.4;
export const MENDED = 0.8;
/** A known field with less than this is no reason not to look for a better one: 200 credits */
const POOR = 1;
/** How far around the tile the player pointed at his harvester stays, in tiles */
const CHOSEN_FIELD = 12;
/** Who looks for spice stops for so many steps out of so many, to look around */
const LOOK_AROUND = 50, LOOK_EVERY = 125;
/** Nearer than this to its refinery a harvester asks for a pad */
const DOCK_CALL = 24;
const TICKS = 25;
/**
 * So many armed enemies hold a place, each with so many tiles around him, and who shoots far as much more than his gun reaches:
 * whoever works there without an order leaves it. Its player sends nobody to a field that lay a little farther from them, for a
 * while after they were seen last: a harvester waits beside its refinery for it when every other field is so far that this takes longer.
 */
const GUARDS = 3, GUARDED = 15 * TILE_SIZE, BEYOND_REACH = 5 * TILE_SIZE, CLEAR = PATCH * 0.75 * TILE_SIZE;
/** So long after they were seen last, or as long again as they have been there; less where one sees that they have gone. */
const HELD_FOR = 20 * TICKS, HELD_MOST = 80 * TICKS, SEEN_FREE = 5 * TICKS;
/** With more than this share of its hold full it takes that home from there, with less it goes to another field. */
const WORTH_THE_WAY = 0.3;
/** A carryall that is so near to the field sets down there whatever happens. */
const ABOVE = 8;
/** Without a refinery it looks so far for ground away from enemies. */
const QUIET_WITHIN = 40 * TILE_SIZE;
/** So long after a hit, or after a worm came near, a harvester is in danger */
const UNDER_FIRE = 4 * TICKS;

interface Job {
  /** Tile it works on or drives to, -1 for none */
  tx: number;
  tz: number;
  /** Refinery and pad it has reserved, -1 for none */
  refinery: number;
  pad: number;
  /** Has been on the line before its pad already */
  linedUp: boolean;
  /** Its way off the pad */
  out: Point | null;
  /** Step at which it began to wait for a pad, and where it waits */
  waiting: number;
  place: number;
  /** Where it was sent last by this system */
  goal: Point | null;
  tries: number;
  /** For noticing that it does not get on */
  seen: Point;
  still: number;
  /** A few steps aside when it is wedged in, and until when */
  detour: Point | null;
  detourUntil: number;
  /** Tiles it could not get to, and until when it leaves them alone */
  avoid: { tx: number; tz: number; until: number }[];
  /** The refinery the player sent it to, -1 for none */
  wanted: number;
  /** The field the player chose for it: there it harvests also under the enemy's eyes, and hurt until it has unloaded */
  field: { tx: number; tz: number } | null;
  sent: boolean;
  /** Where the player sent it while it hung in the air */
  sentTo: Point | null;
  /** Where its carryall sets it down when there is no refinery any more */
  drop: Point | null;
  /** The player told it to stay where it is */
  stay: boolean;
  /** Being shot at: last step, and health when it began */
  hitAt: number;
  /** Last step in which a worm or a storm was near */
  scaredAt: number;
  healthBefore: number;
  until: number;
  delivered: number;
}

export class HarvestSystem implements GameSystem {
  readonly spice: Spice;
  refineries!: Refineries;
  carryalls!: Carryalls;
  private ctx: GameContext | null = null;
  private solaris = new Map<number, number>();
  private playerCount = 2;
  private tick = 0;
  private jobs = new Map<number, Job>();
  /** Per player: step until which a patch is dangerous */
  private danger = new Map<number, Float64Array>();
  /** Per player: steps since which and until which enemy soldiers hold a patch, as far as he knows */
  private held = new Map<number, { since: Float64Array; until: Float64Array }>();
  /** Per player: patches whose spice somebody of his has seen */
  private known = new Map<number, Uint8Array>();

  /** Has somebody of this player seen the spice there? His harvesters know of no other. */
  knowsSpice(player: number, tx: number, tz: number): boolean {
    return this.known.get(player)?.[this.spice.patchOf(tx, tz)] === 1;
  }

  private replacements: { owner: number; due: number }[] = [];

  constructor(private terrain: TerrainRenderer) {
    this.spice = new Spice(terrain);
  }

  /** Hears what the other rules do. Not in the twin of a battle, which is told what came of it. */
  listen(): void {
    EventBus.on('unit:attacked', ({ attackerEid, targetEid }) => this.onHit(attackerEid, targetEid));
    EventBus.on('unit:move', ({ entityIds, x, z }) => { for (const eid of entityIds) this.order(eid, x, z); });
    EventBus.on('unit:stop', ({ entityIds }) => { for (const eid of entityIds) this.stop(eid); });
    EventBus.on('unit:died', ({ entityId, silent }) => this.onDeath(entityId, silent === true));
    EventBus.on('bloom:eruption', ({ x, z, radius }) => this.forget(x, z, radius));
  }

  /** Called once the map is loaded and the world exists. */
  connect(ctx: GameContext): void {
    this.ctx = ctx;
    this.refineries = new Refineries(ctx.gameRules, ctx.typeRegistry.buildingTypeNames, ctx.movement, ctx.productionSystem);
    this.carryalls = new Carryalls(ctx, this);
    this.spice.setPlaces(ctx.mapMetadata?.spiceFields ?? []);
    this.spice.survey();
    ctx.productionSystem.setBarren(this.spice.isBarren);
  }

  init(_world: World, playerCount = 2): void {
    this.playerCount = playerCount;
    for (let i = 0; i < playerCount; i++) this.solaris.set(i, 5000);
  }

  setPlayerCount(count: number): void { this.playerCount = count; }
  getSolaris(playerId: number): number { return this.solaris.get(playerId) ?? 0; }

  addSolaris(playerId: number, amount: number): void {
    this.solaris.set(playerId, this.getSolaris(playerId) + amount);
  }

  spendSolaris(playerId: number, amount: number): boolean {
    if (this.getSolaris(playerId) < amount) return false;
    this.addSolaris(playerId, -amount);
    return true;
  }

  update(world: World, _dt: number): void {
    if (!this.ctx) return;
    this.tick++;
    if (!this.spice.ready) this.spice.survey();
    this.refineries.update(world, this.ctx.rising);
    if (this.tick % 10 === 0) this.watchDesert(world);
    if (this.tick % 4 === 0) this.look(this.tick / 4 % this.playerCount);
    if (this.tick % 4 === 2) this.watchSoldiers(world, (this.tick - 2) / 4 % this.playerCount);
    for (const eid of harvestQuery(world)) {
      if (Health.current[eid] > 0) this.work(world, eid);
    }
    for (const eid of [...this.jobs.keys()]) {
      if (!hasComponent(world, Harvester, eid) || Health.current[eid] <= 0) this.jobs.delete(eid);
    }
    this.carryalls.update(world, this.tick);
    this.replaceLost(world);
    this.spice.update(world, this.playerCount, amount => {
      // On a ship where nothing can be bought nobody needs it, and the result praised him for having earned it
      const sides = Array.from({ length: this.playerCount }, (_, i) => i).filter(side => this.canBuy(world, side));
      for (const side of sides) this.addSolaris(side, amount);
      EventBus.emit('spice:cashFallback', { amount, sides });
    });
  }

  private canBuy(world: World, player: number): boolean {
    const commands = this.ctx?.commands, isHis = (eid: number): boolean => Owner.playerId[eid] === player && Health.current[eid] > 0;
    return !commands || buildingQuery(world).some(eid => isHis(eid) && (commands.isYard(eid) || commands.makesUnits(eid)))
      || unitQuery(world).some(eid => isHis(eid) && commands.unitDef(eid)?.mcv === true);
  }

  // --- Orders of the player, as in Red Alert 2 ---

  /** On a refinery: unload there, at a friend's also from then on. On spice: harvest there. Elsewhere: drive there and stay. */
  order(eid: number, x: number, z: number): void {
    const world = this.ctx?.game.getWorld();
    if (!world || !hasComponent(world, Harvester, eid)) return;
    const job = this.jobOf(eid);
    job.stay = false;
    if (Harvester.state[eid] === S.Carried) {
      job.sentTo = { x, z };
      return;
    }
    this.release(job);
    job.tx = job.tz = job.wanted = -1;
    job.field = null;
    const refinery = this.refineries.at(x, z);
    if (refinery && this.takesFrom(eid, refinery)) {
      job.wanted = refinery.eid;
      this.sendHome(eid, job, refinery);
      return;
    }
    const tile = this.tileNear(eid, x, z, 3);
    if (tile) {
      job.field = tile;
      job.sent = true;
      this.sendToTile(eid, job, tile);
      return;
    }
    Harvester.state[eid] = S.Ordered;
    job.stay = true;
    job.goal = null;
  }

  /** It was sent aside for a building and not by its player: afterwards it goes on with its work, unless it had been told to stay. */
  makesRoom(eid: number, sendAside: () => void): void {
    const wasTold = this.jobs.get(eid)?.stay ?? false;
    sendAside();
    this.jobOf(eid).stay = wasTold;
  }

  private stop(eid: number): void {
    const world = this.ctx?.game.getWorld();
    if (!world || !hasComponent(world, Harvester, eid)) return;
    const job = this.jobOf(eid);
    if (Harvester.state[eid] === S.Carried) {
      job.sentTo = { x: Position.x[eid], z: Position.z[eid] };
      return;
    }
    this.release(job);
    this.halt(eid, job);
    job.stay = true;
    Harvester.state[eid] = S.Idle;
  }

  /** Home at once with what it has, then back to work. */
  forceReturn(eid: number): void {
    const job = this.jobOf(eid);
    job.stay = false;
    if (Harvester.state[eid] !== S.Unloading && Harvester.state[eid] !== S.Carried) this.sendHome(eid, job, null);
  }

  // --- One harvester, one step ---

  private work(world: World, eid: number): void {
    if (Harvester.state[eid] === S.Carried) return;
    const job = this.jobOf(eid);
    this.watch(eid, job);
    if (job.detour) {
      if (this.tick < job.detourUntil && this.distance(eid, job.detour) > 2.5) return;
      job.detour = null;
      job.goal = null;
    }
    if (this.isHurt(eid) && !job.sent && [S.ToSpice, S.Harvesting, S.Searching].includes(Harvester.state[eid] as 1)) this.takeHome(eid, job);
    switch (Harvester.state[eid]) {
      case S.Idle: return this.idle(eid, job);
      case S.ToSpice: return this.driveToSpice(eid, job);
      case S.Harvesting: return this.harvest(eid, job);
      case S.Returning: return this.driveHome(eid, job);
      case S.Waiting: return this.waitForPad(eid, job);
      case S.Unloading: return this.unload(eid, job);
      case S.Leaving: return this.leave(eid, job);
      case S.Fleeing: return this.flee(eid, job);
      case S.Mending: return this.mend(eid, job);
      case S.Searching: return this.search(eid, job);
      case S.Ordered:
        if (MoveTarget.active[eid] !== 1) Harvester.state[eid] = S.Idle;
    }
  }

  private jobOf(eid: number): Job {
    let job = this.jobs.get(eid);
    if (!job) {
      job = {
        tx: -1, tz: -1, refinery: -1, pad: -1, linedUp: false, out: null, waiting: -1, place: -1, goal: null, tries: 0,
        seen: { x: Position.x[eid], z: Position.z[eid] }, still: 0, detour: null, detourUntil: 0, avoid: [], wanted: -1, field: null, sent: false, sentTo: null, drop: null, stay: false,
        hitAt: -1e9, scaredAt: -1e9, healthBefore: 0, until: 0, delivered: 0,
      };
      this.jobs.set(eid, job);
    }
    return job;
  }

  /** Counts how long a harvester that wants to drive has not moved. */
  private watch(eid: number, job: Job): void {
    if ((this.tick + eid) % TICKS !== 0) return;
    const moved = Math.hypot(Position.x[eid] - job.seen.x, Position.z[eid] - job.seen.z);
    job.still = job.goal && moved < 0.5 ? job.still + TICKS : 0;
    job.seen = { x: Position.x[eid], z: Position.z[eid] };
    if (job.avoid.length > 0) job.avoid = job.avoid.filter(a => a.until > this.tick);
    if (job.still >= 6 * TICKS && job.still % (6 * TICKS) === 0 && job.pad < 0 && Harvester.state[eid] !== S.Harvesting && MoveTarget.active[eid] === 1) this.stepAside(eid, job);
  }

  /** Wedged in: a few steps to another side each time, then on. */
  private stepAside(eid: number, job: Job): void {
    const first = Rotation.y[eid] + Math.PI + (this.tick % 7);
    for (let k = 0; k < 8; k++) {
      const turn = first + k * Math.PI / 4;
      const p = { x: Position.x[eid] + Math.sin(turn) * 10, z: Position.z[eid] + Math.cos(turn) * 10 };
      if (!this.refineries.isFree(p)) continue;
      job.detour = p;
      job.detourUntil = this.tick + 5 * TICKS;
      this.goTo(eid, job, p);
      return;
    }
  }

  private goTo(eid: number, job: Job, goal: Point): void {
    if (job.goal && Math.hypot(job.goal.x - goal.x, job.goal.z - goal.z) < 0.5 && MoveTarget.active[eid] === 1) return;
    job.goal = goal;
    MoveTarget.x[eid] = goal.x;
    MoveTarget.z[eid] = goal.z;
    MoveTarget.active[eid] = 1;
  }

  private halt(eid: number, job: Job): void {
    job.goal = job.detour = null;
    job.still = 0;
    MoveTarget.active[eid] = 0;
  }

  private distance(eid: number, p: Point): number {
    return Math.hypot(Position.x[eid] - p.x, Position.z[eid] - p.z);
  }

  /** Drives to a goal; true when it is within `reach`. Sets out anew when the movement gave up on the way. */
  private arrives(eid: number, job: Job, goal: Point, reach: number): boolean {
    if (this.distance(eid, goal) <= reach) return true;
    if (job.goal !== goal && MoveTarget.active[eid] !== 1) job.tries++;
    this.goTo(eid, job, goal);
    return false;
  }

  private idle(eid: number, job: Job): void {
    if (job.stay || (this.tick + eid) % TICKS !== 0) return;
    this.sendToWork(eid, job);
  }

  /** To the best field that its player knows, or home when it is full. If he knows none worth the way, it looks for one itself. */
  private sendToWork(eid: number, job: Job): void {
    if (this.isHurt(eid) && !job.sent && this.goMending(eid, job)) return;
    const full = this.room(eid) <= 0.001;
    const field = full ? null : this.chooseField(eid), isFree = field !== null && !field.held;
    const unseen = this.room(eid) < Harvester.maxCapacity[eid] / 2 || this.isRich(field) ? null : this.chooseField(eid, true);
    if (unseen && unseen.worth * (1 - LOOK_AROUND / LOOK_EVERY) > (field?.worth ?? 0)) {
      this.sendToTile(eid, job, unseen);
      Harvester.state[eid] = S.Searching;
    } else if (isFree) this.sendToTile(eid, job, field);
    else if (Harvester.spiceCarried[eid] > 0 && this.chooseRefinery(eid)) this.sendHome(eid, job, null);
    else if (!field || !this.goMending(eid, job)) {
      this.halt(eid, job);
      Harvester.state[eid] = S.Idle;
    }
  }

  private isRich(field: Field | null): boolean {
    return field !== null && !field.held && this.spice.inPatch(this.spice.patchOf(field.tx, field.tz)) >= POOR;
  }

  /** Slowly to spice that nobody has seen yet, until its player knows a good field: his scouts are faster. */
  private search(eid: number, job: Job): void {
    const beat = (this.tick + eid) % LOOK_EVERY;
    if (beat === 0) {
      const field = this.chooseField(eid);
      if (this.isRich(field)) return this.sendToTile(eid, job, field!);
    }
    if (beat < LOOK_AROUND) MoveTarget.active[eid] = 0;
    else if (this.arrives(eid, job, middleOf(job), REACH) || job.still >= 8 * TICKS) this.sendToWork(eid, job);
  }

  // --- What a player knows ---

  /** What his units and buildings see now of the spice is known from then on. */
  private look(owner: number): void {
    const { sight } = this.ctx!.combatSystem, known = this.knownBy(owner);
    for (let patch = 0; patch < known.length; patch++) {
      if (known[patch] === 1 || this.spice.inPatch(patch) < CRUMB) continue;
      const middle = this.spice.middleOf(patch);
      if (!middle) continue;
      const at = middleOf(middle);
      if (sight.sees(owner, at.x, at.z)) known[patch] = 1;
    }
  }

  private knownBy(owner: number): Uint8Array {
    let known = this.known.get(owner);
    if (known?.length !== this.spice.patches) this.known.set(owner, known = new Uint8Array(this.spice.patches));
    return known;
  }

  /** Spice that has just come up where none lay has been seen by nobody yet. */
  private forget(x: number, z: number, radius = 0): void {
    for (const known of this.known.values()) {
      for (let patch = 0; patch < known.length; patch++) {
        const corner = this.spice.patchTile(patch), half = PATCH / 2;
        const far = Math.hypot(corner.tx + half - x / TILE_SIZE, corner.tz + half - z / TILE_SIZE);
        if (far < radius + PATCH && this.spice.inPatch(patch) < CRUMB) known[patch] = 0;
      }
    }
  }

  /** Does spice lie anywhere that this harvester could fetch? */
  hasWork(eid: number): boolean {
    return this.chooseField(eid) !== null;
  }

  private room(eid: number): number {
    return Harvester.maxCapacity[eid] - Harvester.spiceCarried[eid];
  }

  private sendToTile(eid: number, job: Job, tile: { tx: number; tz: number }): void {
    this.release(job);
    job.tx = tile.tx;
    job.tz = tile.tz;
    job.tries = 0;
    job.still = 0;
    Harvester.state[eid] = S.ToSpice;
    this.goTo(eid, job, middleOf(tile));
  }

  private driveToSpice(eid: number, job: Job): void {
    if (this.spice.at(job.tx, job.tz) <= 0.01) {
      this.nextTile(eid, job);
      return;
    }
    if (this.arrives(eid, job, middleOf(job), REACH)) {
      Harvester.state[eid] = S.Harvesting;
      return;
    }
    if (job.still >= 4 * TICKS || job.tries > 60) {
      job.avoid.push({ tx: job.tx, tz: job.tz, until: this.tick + 750 });
      this.nextTile(eid, job);
    }
  }

  private harvest(eid: number, job: Job): void {
    if (this.room(eid) <= 0.001) {
      this.sendHome(eid, job, null);
      return;
    }
    if (this.distance(eid, middleOf(job)) > REACH + 1) {
      Harvester.state[eid] = S.ToSpice;
      return;
    }
    const taken = this.spice.take(job.tx, job.tz, Math.min(this.room(eid), HARVEST_RATE / GameConstants.SPICE_VALUE));
    Harvester.spiceCarried[eid] += taken;
    if (this.spice.at(job.tx, job.tz) <= 0) this.nextTile(eid, job);
  }

  /** On across the field: the nearest tile, straight on rather than back, clear of the others. */
  private nextTile(eid: number, job: Job): void {
    if (this.room(eid) <= 0.001) {
      this.sendHome(eid, job, null);
      return;
    }
    const facing = Rotation.y[eid], fx = Math.sin(facing), fz = Math.cos(facing);
    const others = this.tilesOfOthers(eid), ground = this.groundAround(Owner.playerId[eid]);
    let best: { tx: number; tz: number } | null = null, bestCost = Infinity;
    for (let dz = -6; dz <= 6; dz++) {
      for (let dx = -6; dx <= 6; dx++) {
        const spice = this.spice.at(job.tx + dx, job.tz + dz);
        if (spice < CRUMB) continue;
        const tile = { tx: job.tx + dx, tz: job.tz + dz };
        if (this.avoids(job, tile) || !this.refineries.isFree(middleOf(tile))) continue;
        if (!isChosen(job, tile) && isHostile(ground, middleOf(tile))) continue;
        const dist = Math.hypot(dx, dz);
        const turn = dist > 0 ? 1 - (dx * fx + dz * fz) / dist : 0;
        const crowd = others.some(o => Math.hypot(o.tx - tile.tx, o.tz - tile.tz) < ELBOW_ROOM) ? 8 : 0;
        const cost = dist + turn + crowd - Math.min(1, spice);
        if (cost < bestCost) { best = tile; bestCost = cost; }
      }
    }
    if (!best) {
      this.sendToWork(eid, job);
      return;
    }
    job.tx = best.tx;
    job.tz = best.tz;
    job.tries = 0;
    Harvester.state[eid] = S.ToSpice;
    this.goTo(eid, job, middleOf(best));
  }

  private avoids(job: Job, tile: { tx: number; tz: number }): boolean {
    return job.avoid.some(a => Math.abs(a.tx - tile.tx) <= 1 && Math.abs(a.tz - tile.tz) <= 1);
  }

  private tilesOfOthers(eid: number): { tx: number; tz: number }[] {
    const tiles: { tx: number; tz: number }[] = [];
    for (const [other, job] of this.jobs) {
      const state = Harvester.state[other];
      if (other !== eid && job.tx >= 0 && (state === S.ToSpice || state === S.Harvesting || state === S.Carried)) tiles.push(job);
    }
    return tiles;
  }

  /**
   * The field that brings most credits per second: way there and back, what lies there, who works there, who shoots there.
   * Only what its player has seen, or only what he has not seen; the field he chose before all others; none beside an enemy's buildings.
   * It may be one that enemy soldiers hold: then waiting for it is better than any other.
   */
  private chooseField(eid: number, unseen = false): Field | null {
    const owner = Owner.playerId[eid], job = this.jobOf(eid), speed = Math.max(0.5, Speed.max[eid]), need = this.room(eid);
    const homes = this.homesOf(owner);
    const isHome = homes.some(h => this.distance(eid, h) < DOCK_CALL);
    const others = this.tilesOfOthers(eid), ground = this.groundAround(owner), danger = this.danger.get(owner), held = this.held.get(owner), threats = this.threats();
    const fields: { patch: number; at: Point; lies: number; extra: number; atBest: number; chosen: boolean; held: boolean }[] = [];
    const known = this.knownBy(owner);
    const value = (lies: number, extra: number, there: number, back: number) =>
      (lies + Harvester.spiceCarried[eid]) / ((there + back) / speed + extra);
    for (let patch = 0; patch < this.spice.patches; patch++) {
      if (this.spice.inPatch(patch) < CRUMB || (known[patch] === 1) === unseen) continue;
      const middle = this.spice.middleOf(patch);
      if (!middle) continue;
      const at = middleOf(middle), chosen = isChosen(job, middle), isDangerous = danger !== undefined && danger[patch] > this.tick;
      const mustWait = !chosen && held !== undefined && held.until[patch] > this.tick;
      if ((unseen && (isDangerous || mustWait)) || (!chosen && isHostile(ground, at))) continue;
      if (threats.some(t => Math.hypot(t.x - at.x, t.z - at.z) < t.reach + 20)) continue;
      let crowd = 0;
      for (const o of others) if (Math.abs(o.tx - middle.tx) < PATCH && Math.abs(o.tz - middle.tz) < PATCH) crowd++;
      const lies = Math.max(0.05, Math.min(need, this.spice.inPatch(patch) - crowd * 2));
      let extra = 19 * lies / Harvester.maxCapacity[eid] + 20 + crowd * CROWD_COST;
      if (isDangerous) extra += DANGER_COST;
      if (mustWait) extra += WAIT_COST * (held!.until[patch] - this.tick) / TICKS;
      let near = homes.length > 0 ? Infinity : 0;
      for (const home of homes) near = Math.min(near, Math.hypot(home.gate.x - at.x, home.gate.z - at.z));
      fields.push({ patch, at, lies, extra, chosen, held: mustWait, atBest: value(lies, extra, isHome ? near : this.distance(eid, at) * 1.2, near) });
    }
    // Real ways are dear to find: only as long as a field could still be the best
    fields.sort((a, b) => Number(b.chosen) - Number(a.chosen) || b.atBest - a.atBest || a.patch - b.patch);
    let best: Field | null = null, bestValue = 0;
    for (const { patch, at, lies, extra, atBest, chosen, held } of fields) {
      if (atBest <= bestValue || (best && isChosen(job, best) && !chosen)) break;
      let back = homes.length > 0 ? Infinity : 0;
      for (const home of homes) back = Math.min(back, this.way(at, home));
      if (back === Infinity) continue;
      const worth = value(lies, extra, isHome ? back : this.distance(eid, at) * 1.2, back);
      if (worth <= bestValue) continue;
      const tile = this.tileOfPatch(patch, eid, job, others);
      if (tile) { best = { ...tile, worth, held }; bestValue = worth; }
    }
    return best;
  }

  /** Where to begin in a field: near, and clear of the others */
  private tileOfPatch(patch: number, eid: number, job: Job, others: { tx: number; tz: number }[]): { tx: number; tz: number } | null {
    const corner = this.spice.patchTile(patch), px = Position.x[eid] / TILE_SIZE, pz = Position.z[eid] / TILE_SIZE;
    let best: { tx: number; tz: number } | null = null, bestCost = Infinity;
    for (let tz = corner.tz; tz < corner.tz + PATCH; tz++) {
      for (let tx = corner.tx; tx < corner.tx + PATCH; tx++) {
        const spice = this.spice.at(tx, tz);
        if (spice < CRUMB) continue;
        const crowd = others.some(o => Math.hypot(o.tx - tx, o.tz - tz) < ELBOW_ROOM) ? 20 : 0;
        const cost = Math.hypot(tx - px, tz - pz) + crowd - Math.min(1, spice);
        if (cost >= bestCost) continue;
        const tile = { tx, tz };
        if (this.avoids(job, tile) || !this.refineries.isFree(middleOf(tile))) continue;
        best = tile;
        bestCost = cost;
      }
    }
    return best;
  }

  private tileNear(eid: number, x: number, z: number, tiles: number): { tx: number; tz: number } | null {
    const cx = Math.floor(x / TILE_SIZE), cz = Math.floor(z / TILE_SIZE), job = this.jobOf(eid);
    let best: { tx: number; tz: number } | null = null, bestDist = Infinity;
    for (let dz = -tiles; dz <= tiles; dz++) {
      for (let dx = -tiles; dx <= tiles; dx++) {
        const tile = { tx: cx + dx, tz: cz + dz }, dist = dx * dx + dz * dz;
        if (dist >= bestDist || this.spice.at(tile.tx, tile.tz) < CRUMB || this.avoids(job, tile)) continue;
        best = tile;
        bestDist = dist;
      }
    }
    return best;
  }

  /** How far one drives from a point to a refinery; Infinity when no way leads there */
  private way(from: Point, home: Refinery): number {
    return this.ctx!.movement.travelDistance(from.x, from.z, home.gate.x, home.gate.z);
  }

  /** One's own buildings and those of enemies, with what they take up around their middle. Wrecks and barrels frighten nobody. */
  private groundAround(owner: number): Ground[] {
    const { game, diplomacy } = this.ctx!, world = game.getWorld(), ground: Ground[] = [];
    for (const eid of buildingQuery(world)) {
      const other = Owner.playerId[eid];
      if (Health.current[eid] <= 0 || (other !== owner && !diplomacy.isEnemy(owner, other)) || (other === HOSTILE && !hasComponent(world, Combat, eid))) continue;
      ground.push({ eid, x: Position.x[eid], z: Position.z[eid], half: Math.max(Body.halfX[eid], Body.halfZ[eid]), own: other === owner });
    }
    return ground;
  }

  /** Refineries of a player. One that stands among an enemy's buildings, as after engineers took it, counts only when he has no other. */
  private homesOf(owner: number): Refinery[] {
    const homes = this.refineries.all.filter(refinery => refinery.owner === owner);
    if (homes.length < 2) return homes;
    const ground = this.groundAround(owner);
    const safe = homes.filter(home => !isHostile(ground.filter(building => building.eid !== home.eid), home));
    return safe.length > 0 ? safe : homes;
  }

  // --- Home ---

  /** The own refinery where it is empty again soonest: way, and those before it. */
  private chooseRefinery(eid: number): Refinery | null {
    const owner = Owner.playerId[eid], speed = Math.max(0.5, Speed.max[eid]);
    let best: Refinery | null = null, bestSeconds = Infinity;
    for (const refinery of this.homesOf(owner)) {
      let before = 0;
      for (const [other, job] of this.jobs) {
        if (other === eid || job.refinery !== refinery.eid) continue;
        const state = Harvester.state[other];
        if (state === S.Returning || state === S.Waiting || state === S.Unloading || state === S.Carried) before++;
      }
      const road = this.way({ x: Position.x[eid], z: Position.z[eid] }, refinery);
      const way = road === Infinity ? this.distance(eid, refinery) * 3 : road;
      const seconds = way / speed + Math.floor(before / refinery.docks.length) * 18;
      if (seconds < bestSeconds) { best = refinery; bestSeconds = seconds; }
    }
    return best;
  }

  private sendHome(eid: number, job: Job, refinery: Refinery | null): void {
    const home = refinery ?? this.wantedBy(eid, job) ?? this.chooseRefinery(eid);
    this.release(job);
    job.tx = job.tz = -1;
    if (!home) {
      this.halt(eid, job);
      Harvester.state[eid] = S.Idle;
      return;
    }
    job.refinery = home.eid;
    Harvester.state[eid] = S.Returning;
    this.goTo(eid, job, home.gate);
  }

  private wantedBy(eid: number, job: Job): Refinery | null {
    const refinery = this.refineries.get(job.wanted);
    return refinery && this.takesFrom(eid, refinery) ? refinery : null;
  }

  /** One's own refinery, or a friend's, who gets the money then: some missions ask for it. */
  private takesFrom(eid: number, { owner }: Refinery): boolean {
    return owner === Owner.playerId[eid] || this.ctx!.diplomacy.isFriend(Owner.playerId[eid], owner);
  }

  private release(job: Job): void {
    job.refinery = job.pad = job.place = job.waiting = -1;
    job.linedUp = false;
    job.out = job.detour = null;
    job.tries = 0;
  }

  private homeOf(eid: number, job: Job): Refinery | null {
    const home = this.refineries.get(job.refinery);
    return home && this.takesFrom(eid, home) ? home : null;
  }

  private driveHome(eid: number, job: Job): void {
    const home = this.homeOf(eid, job);
    if (!home) return this.sendHome(eid, job, null);
    if (job.pad < 0) {
      if (this.distance(eid, home.gate) > DOCK_CALL) {
        this.arrives(eid, job, home.gate, 1);
        return;
      }
      if (job.waiting < 0) job.waiting = this.tick;
      if (!this.reservePad(eid, job, home)) {
        Harvester.state[eid] = S.Waiting;
        return;
      }
    }
    const dock = home.docks.find(d => d.pad === job.pad);
    if (!dock) {
      job.pad = -1;
      return;
    }
    if (!job.linedUp) {
      if (this.arrives(eid, job, dock.enter, 5) || job.still >= 4 * TICKS) {
        job.linedUp = true;
        job.still = 0;
      }
      return;
    }
    if (this.arrives(eid, job, dock, 1.6)) {
      this.halt(eid, job);
      Harvester.state[eid] = S.Unloading;
    } else if (job.still >= 8 * TICKS) {
      job.linedUp = false;
      job.still = 0;
    }
  }

  /** The pad goes to whoever has waited longest at this refinery. */
  private reservePad(eid: number, job: Job, home: Refinery): boolean {
    const free = home.docks.filter(dock => {
      for (const [other, o] of this.jobs) {
        if (other !== eid && o.refinery === home.eid && o.pad === dock.pad) return false;
      }
      return true;
    });
    if (this.waitingBefore(eid, job) >= free.length) return false;
    free.sort((a, b) => this.distance(eid, a.enter) - this.distance(eid, b.enter));
    job.pad = free[0].pad;
    job.place = -1;
    job.linedUp = false;
    return true;
  }

  private waitingBefore(eid: number, job: Job): number {
    let before = 0;
    for (const [other, o] of this.jobs) {
      if (other !== eid && o.refinery === job.refinery && o.pad < 0 && o.waiting >= 0
        && (o.waiting < job.waiting || (o.waiting === job.waiting && other < eid))) before++;
    }
    return before;
  }

  private waitForPad(eid: number, job: Job): void {
    const home = this.homeOf(eid, job);
    if (!home) return this.sendHome(eid, job, null);
    if (this.reservePad(eid, job, home)) {
      Harvester.state[eid] = S.Returning;
      job.still = 0;
      return;
    }
    const next = this.waitingBefore(eid, job) === 0 ? this.nextFree(home) : null;
    if (next) {
      job.place = -1;
      if (this.arrives(eid, job, next.enter, 1.5)) this.halt(eid, job);
      return;
    }
    const places = this.refineries.waitingPlaces(home);
    if (job.place < 0 || job.still >= 6 * TICKS) {
      const taken = new Set<number>([job.place]);
      for (const [other, o] of this.jobs) if (other !== eid && o.refinery === home.eid) taken.add(o.place);
      let place = 0;
      while (place < places.length - 1 && taken.has(place)) place++;
      job.place = place;
      job.still = 0;
    }
    if (this.arrives(eid, job, places[Math.min(job.place, places.length - 1)], 2)) this.halt(eid, job);
  }

  /** The pad that will be free first. None while those who have the pads are still on their way: the line is theirs. */
  private nextFree(home: Refinery): Dock | null {
    let next: Dock | null = null, least = Infinity;
    for (const [eid, job] of this.jobs) {
      const dock = job.refinery === home.eid ? home.docks.find(d => d.pad === job.pad) : undefined;
      if (!dock || Harvester.state[eid] === S.Returning || Harvester.spiceCarried[eid] >= least) continue;
      next = dock;
      least = Harvester.spiceCarried[eid];
    }
    return next;
  }

  private unload(eid: number, job: Job): void {
    const home = this.homeOf(eid, job), dock = home?.docks.find(d => d.pad === job.pad);
    if (!home || !dock) return this.sendHome(eid, job, null);
    MoveTarget.active[eid] = 0;
    Position.x[eid] += clamp(dock.x - Position.x[eid], 0.1);
    Position.z[eid] += clamp(dock.z - Position.z[eid], 0.1);
    Rotation.y[eid] = stepAngle(Rotation.y[eid], dock.angle, Math.max(0.05, Speed.turnRate[eid]));
    if (Math.abs(angleGap(Rotation.y[eid], dock.angle)) > 0.05) return;

    const { owner } = home;
    const poured = Math.min(Harvester.spiceCarried[eid], Harvester.unloadRate[eid]);
    Harvester.spiceCarried[eid] -= poured;
    this.addSolaris(owner, poured * GameConstants.SPICE_VALUE * this.spice.worth);
    job.delivered += poured * GameConstants.SPICE_VALUE * this.spice.worth;
    if (Harvester.spiceCarried[eid] > 0.0001) return;
    Harvester.spiceCarried[eid] = 0;
    const amount = Math.round(job.delivered);
    job.delivered = 0;
    if (owner === Owner.playerId[eid]) job.wanted = -1;
    job.sent = false;
    if (amount > 0) EventBus.emit('harvest:delivered', { amount, owner });
    Harvester.state[eid] = S.Leaving;
    job.still = 0;
  }

  /** Hurt in the field: home with what it has, or straight to the mending. */
  private takeHome(eid: number, job: Job): void {
    if (Harvester.spiceCarried[eid] <= 0) this.goMending(eid, job);
    else if (this.chooseRefinery(eid)) this.sendHome(eid, job, null);
  }

  private isHurt(eid: number): boolean {
    return Health.current[eid] < Health.max[eid] * HURT;
  }

  /** Beside the refinery, out of the way of those who wait for a pad. False without a refinery. */
  private goMending(eid: number, job: Job): boolean {
    const home = this.chooseRefinery(eid);
    if (!home) return false;
    this.release(job);
    job.refinery = home.eid;
    job.tx = job.tz = -1;
    const places = this.refineries.waitingPlaces(home), taken = new Set<number>();
    for (const [other, o] of this.jobs) if (other !== eid && o.refinery === home.eid) taken.add(o.place);
    job.place = places.length - 1;
    while (job.place > 0 && (taken.has(job.place) || Math.hypot(places[job.place].x - home.gate.x, places[job.place].z - home.gate.z) > DOCK_CALL)) job.place--;
    Harvester.state[eid] = S.Mending;
    return true;
  }

  /** At a refinery a harvester is mended as fast as a building: `RepairRate` in ten steps. */
  private mend(eid: number, job: Job): void {
    const home = this.homeOf(eid, job);
    if (!home || (Health.current[eid] >= Health.max[eid] * MENDED && (this.tick + eid) % TICKS === 0)) return this.sendToWork(eid, job);
    // A carryall on its way to it has reserved a pad for it, and with that its place was given up
    if (job.place < 0 && !this.goMending(eid, job)) return this.sendToWork(eid, job);
    const places = this.refineries.waitingPlaces(home);
    if (this.arrives(eid, job, places[Math.min(job.place, places.length - 1)], 3)) this.halt(eid, job);
    if ((this.tick + eid) % 10 !== 0 || this.distance(eid, home.gate) > DOCK_CALL + 4) return;
    Health.current[eid] = Math.min(Health.max[eid], Health.current[eid] + GameConstants.REPAIR_RATE * this.ctx!.combatSystem.damage.mending(eid));
    EventBus.emit('unit:repaired', { entityId: eid, by: home.eid, x: Position.x[eid], z: Position.z[eid] });
  }

  /** Off the pad by another way than it came, so that the next can drive in. */
  private leave(eid: number, job: Job): void {
    // The carryall is right above: it takes the harvester from the pad
    if (!job.out && this.carryalls.of(eid)?.near) {
      this.halt(eid, job);
      return;
    }
    if (!job.out) {
      const home = this.homeOf(eid, job), dock = home?.docks.find(d => d.pad === job.pad);
      if (!home || !dock) return this.sendToWork(eid, job);
      job.out = this.wayOut(eid, home, dock);
    }
    const dock = this.refineries.get(job.refinery)?.docks.find(d => d.pad === job.pad);
    if (dock && this.distance(eid, dock) > 5) job.refinery = job.pad = -1;
    if (this.arrives(eid, job, job.out, 2.5) || job.still >= 4 * TICKS) this.sendToWork(eid, job);
  }

  /** The nearest way out that no waiting harvester stands in. */
  private wayOut(eid: number, home: Refinery, dock: Dock): Point {
    for (const way of dock.leave) {
      let blocked = false;
      for (const [other, o] of this.jobs) {
        if (other !== eid && o.refinery === home.eid && this.distance(other, way) < 5) blocked = true;
      }
      if (!blocked) return way;
    }
    return dock.leave[0];
  }

  // --- Under fire ---

  private onHit(attacker: number, eid: number): void {
    const world = this.ctx?.game.getWorld();
    if (!world || !this.jobs.has(eid) || Health.current[eid] <= 0) return;
    if (this.ctx!.diplomacy.isFriend(Owner.playerId[eid], Owner.playerId[attacker])) return;
    const job = this.jobOf(eid), owner = Owner.playerId[eid];
    if (this.tick - job.hitAt > 5 * TICKS) job.healthBefore = Health.current[eid];
    job.hitAt = this.tick;
    const state = Harvester.state[eid];
    if (state === S.ToSpice || state === S.Harvesting || state === S.Searching) this.markDanger(owner, eid);
    if (state === S.Unloading || state === S.Mending || state === S.Leaving || state === S.Fleeing || state === S.Ordered) return;
    const lost = job.healthBefore - Health.current[eid];
    if (lost < Health.max[eid] * 0.06 && Health.current[eid] > Health.max[eid] * 0.5) return;
    this.runFrom(eid, job, { x: Position.x[attacker], z: Position.z[attacker] });
  }

  /** Worms and whirlwinds: whoever has a carryall is lifted, the others run. */
  private watchDesert(world: World): void {
    const threats = this.threats();
    if (threats.length === 0) return;
    for (const eid of harvestQuery(world)) {
      const state = Harvester.state[eid];
      if (Health.current[eid] <= 0 || (state !== S.ToSpice && state !== S.Harvesting && state !== S.Searching && state !== S.Idle && state !== S.Fleeing)) continue;
      const threat = threats.find(t => this.distance(eid, t) < t.reach);
      if (!threat) continue;
      const job = this.jobOf(eid), onSand = this.terrain.isSand(Math.floor(Position.x[eid] / TILE_SIZE), Math.floor(Position.z[eid] / TILE_SIZE));
      if (job.stay || (!onSand && state !== S.Fleeing)) continue;
      if (this.tick - job.scaredAt > 5 * TICKS) this.markDanger(Owner.playerId[eid], eid);
      job.scaredAt = this.tick;
      if (!onSand) continue;
      // The great worm comes up where it saw somebody: only driving off helps. From the others one is safe in the air or on rock.
      if (threat.great) this.runAway(eid, job, this.placeAway(eid, threat));
      else if (!this.carryalls.of(eid)?.near) this.runAway(eid, job, this.nearestRock(eid) ?? this.placeAway(eid, threat));
    }
  }

  private isDangerous(at: Point): boolean {
    return this.threats().some(t => Math.hypot(t.x - at.x, t.z - at.z) < t.reach + 20);
  }

  private threats(): { x: number; z: number; reach: number; great: boolean }[] {
    const threats = this.ctx!.sandwormSystem.getWorms().filter(worm => worm.kind !== 'ridden')
      .map(worm => ({ x: worm.x, z: worm.z, reach: worm.kind === 'great' ? GREAT_WORM_REACH : WORM_REACH, great: worm.kind === 'great' }));
    const storm = this.ctx!.sandstorm.at;
    if (storm) threats.push({ x: storm.x, z: storm.z, reach: STORM_REACH, great: false });
    return threats;
  }

  /** Nobody waits until he is shot at: whoever works where enemy soldiers are leaves, unless the player sent him there. */
  private watchSoldiers(world: World, owner: number): void {
    const soldiers = this.soldiersSeenBy(owner), { sight } = this.ctx!.combatSystem;
    let held = this.held.get(owner);
    if (soldiers.length < GUARDS && !held) return;
    if (held?.until.length !== this.spice.patches) this.held.set(owner, held = { since: new Float64Array(this.spice.patches), until: new Float64Array(this.spice.patches) });
    for (let patch = 0; patch < this.spice.patches; patch++) {
      const corner = this.spice.patchTile(patch), at = middleOf({ tx: corner.tx + PATCH / 2, tz: corner.tz + PATCH / 2 });
      if (this.spice.inPatch(patch) >= CRUMB && isHeld(at, soldiers, CLEAR)) {
        if (this.tick > held.until[patch] + HELD_FOR) held.since[patch] = this.tick;
        held.until[patch] = this.tick + Math.max(HELD_FOR, Math.min(HELD_MOST, this.tick - held.since[patch]));
      } else if (held.until[patch] > this.tick + SEEN_FREE && sight.sees(owner, at.x, at.z)) held.until[patch] = this.tick + SEEN_FREE;
    }
    if (soldiers.length < GUARDS) return;
    for (const eid of harvestQuery(world)) {
      if (Owner.playerId[eid] !== owner || Health.current[eid] <= 0) continue;
      const state = Harvester.state[eid], job = this.jobOf(eid);
      if ((state !== S.ToSpice && state !== S.Harvesting && state !== S.Searching) || job.field !== null) continue;
      const place = state === S.ToSpice ? middleOf(job) : { x: Position.x[eid], z: Position.z[eid] };
      if (isHeld(place, soldiers)) this.leaveField(eid, job, soldiers);
    }
  }

  private leaveField(eid: number, job: Job, soldiers: Soldier[]): void {
    const other = Harvester.spiceCarried[eid] < Harvester.maxCapacity[eid] * WORTH_THE_WAY ? this.chooseField(eid) : null;
    if (other && this.isRich(other)) return this.sendToTile(eid, job, other);
    const nearest = soldiers.reduce((a, b) => this.distance(eid, b) < this.distance(eid, a) ? b : a);
    this.runFrom(eid, job, nearest);
    if (Harvester.state[eid] === S.Fleeing) job.scaredAt = this.tick;
  }

  private soldiersSeenBy(owner: number): Soldier[] {
    return this.ctx!.combatSystem.soldiersSeenBy(this.ctx!.game.getWorld(), owner).map(eid => ({ x: Position.x[eid], z: Position.z[eid], holds: heldBy(eid) }));
  }

  /** `isHeld` for one place alone: first who is near, for of thousands few are. Every harvester on a rope asks in every step. */
  private isHeldNow(owner: number, at: Point): boolean {
    let near = 0;
    return unitQuery(this.ctx!.game.getWorld()).some(eid => {
      const reach = heldBy(eid), dx = Position.x[eid] - at.x, dz = Position.z[eid] - at.z;
      return dx * dx + dz * dz < reach * reach && this.ctx!.combatSystem.isSoldierSeenBy(owner, eid) && ++near >= GUARDS;
    });
  }

  /** Free ground near where it hangs, and not before the guns of an enemy. */
  private quietGround(eid: number): Point {
    const x = Position.x[eid], z = Position.z[eid], soldiers = this.soldiersSeenBy(Owner.playerId[eid]);
    for (let far = 0; far <= QUIET_WITHIN; far += 2 * TILE_SIZE) {
      for (let turn = 0; turn < 2 * Math.PI; turn += far === 0 ? 7 : Math.PI / 8) {
        const at = { x: x + Math.sin(turn) * far, z: z + Math.cos(turn) * far };
        if (this.refineries.isFree(at) && !soldiers.some(s => Math.hypot(s.x - at.x, s.z - at.z) < s.holds)) return freeSpot(this.ctx!, at.x, at.z, false, 4);
      }
    }
    return freeSpot(this.ctx!, x, z, false, 4);
  }

  private markDanger(owner: number, eid: number): void {
    let map = this.danger.get(owner);
    if (!map || map.length !== this.spice.patches) {
      map = new Float64Array(this.spice.patches);
      this.danger.set(owner, map);
    }
    const tx = Position.x[eid] / TILE_SIZE, tz = Position.z[eid] / TILE_SIZE;
    for (let patch = 0; patch < map.length; patch++) {
      const corner = this.spice.patchTile(patch);
      if (Math.hypot(corner.tx + PATCH / 2 - tx, corner.tz + PATCH / 2 - tz) < 12) map[patch] = this.tick + DANGER_STEPS;
    }
  }

  /** Home, unless the attacker stands in the way: then away from him first. */
  private runFrom(eid: number, job: Job, from: Point): void {
    const home = this.chooseRefinery(eid);
    if (home) {
      const toHome = angleBetween(Position.x[eid], Position.z[eid], home.gate.x, home.gate.z);
      const toEnemy = angleBetween(Position.x[eid], Position.z[eid], from.x, from.z);
      const past = Math.abs(angleGap(toHome, toEnemy)) < Math.PI / 4 && this.distance(eid, from) < this.distance(eid, home.gate);
      if (!past) {
        if (Harvester.state[eid] !== S.Returning && Harvester.state[eid] !== S.Waiting) this.sendHome(eid, job, home);
        return;
      }
    }
    this.runAway(eid, job, this.placeAway(eid, from));
  }

  private runAway(eid: number, job: Job, to: Point | null): void {
    if (!to) return;
    this.release(job);
    Harvester.state[eid] = S.Fleeing;
    job.until = this.tick + 12 * TICKS;
    this.goTo(eid, job, to);
  }

  private nearestRock(eid: number): Point | null {
    const cx = Math.floor(Position.x[eid] / TILE_SIZE), cz = Math.floor(Position.z[eid] / TILE_SIZE);
    let best: Point | null = null, bestDist = Infinity;
    for (let dz = -14; dz <= 14; dz++) {
      for (let dx = -14; dx <= 14; dx++) {
        const dist = dx * dx + dz * dz;
        if (dist >= bestDist || this.terrain.isSand(cx + dx, cz + dz)) continue;
        const at = middleOf({ tx: cx + dx, tz: cz + dz });
        if (!this.refineries.isFree(at)) continue;
        best = at;
        bestDist = dist;
      }
    }
    return best;
  }

  private placeAway(eid: number, from: Point): Point | null {
    const back = angleBetween(from.x, from.z, Position.x[eid], Position.z[eid]);
    for (const turn of [0, 0.5, -0.5, 1, -1]) {
      for (const far of [30, 20, 12]) {
        const p = { x: Position.x[eid] + Math.sin(back + turn) * far, z: Position.z[eid] + Math.cos(back + turn) * far };
        if (this.refineries.isFree(p)) return p;
      }
    }
    return null;
  }

  private flee(eid: number, job: Job): void {
    if (this.tick - job.scaredAt < 3 * TICKS && this.tick < job.until + 30 * TICKS) {
      // Safe on the rock: wait there until the worm has gone
      if (MoveTarget.active[eid] !== 1) this.halt(eid, job);
      return;
    }
    if (this.tick < job.until && this.tick - job.hitAt < 6 * TICKS && MoveTarget.active[eid] === 1 && job.still < 2 * TICKS) return;
    if (Harvester.spiceCarried[eid] > 0 || Health.current[eid] < Health.max[eid] * 0.5 || !this.hasWork(eid)) this.sendHome(eid, job, null);
    else this.sendToWork(eid, job);
  }

  // --- What carryalls want to know ---

  /** Harvesters that want to be carried, those in danger first; `seconds` is what they would need without. */
  wantLift(world: World): { eid: number; urgent: boolean; way: number; seconds: number }[] {
    const wants: { eid: number; urgent: boolean; way: number; seconds: number }[] = [];
    for (const eid of harvestQuery(world)) {
      if (Health.current[eid] <= 0 || !this.stillWantsLift(eid)) continue;
      const job = this.jobOf(eid), urgent = this.inDanger(eid, job);
      const way = this.wayAhead(eid, job), driving = way / Math.max(0.5, Speed.max[eid]);
      // Called ahead of time, so that the carryall is there when the harvester is full or empty
      const busy = Harvester.state[eid] === S.Harvesting ? this.room(eid) * GameConstants.SPICE_VALUE / HARVEST_RATE / TICKS
        : Harvester.state[eid] === S.Unloading ? Harvester.spiceCarried[eid] / Harvester.unloadRate[eid] / TICKS : 0;
      if (way >= GameConstants.MIN_CARRY_TILE_DIST * TILE_SIZE || urgent) wants.push({ eid, urgent, way, seconds: driving + busy });
    }
    return wants.sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.seconds - a.seconds);
  }

  private inDanger(eid: number, job: Job): boolean {
    return Math.max(job.hitAt, job.scaredAt) > this.tick - UNDER_FIRE && Harvester.state[eid] !== S.Unloading;
  }

  /** The refinery it is bound for, if any */
  boundFor(eid: number): Refinery | null {
    const job = this.jobs.get(eid);
    return job ? this.homeOf(eid, job) : null;
  }

  private wayAhead(eid: number, job: Job): number {
    const at = { x: Position.x[eid], z: Position.z[eid] };
    const home = Harvester.state[eid] === S.ToSpice ? null : this.homeOf(eid, job) ?? this.chooseRefinery(eid);
    const way = Harvester.state[eid] === S.ToSpice ? this.distance(eid, middleOf(job))
      // From the pad to a field one does not know yet: far enough as a rule
      : Harvester.state[eid] === S.Unloading || Harvester.state[eid] === S.Leaving ? 60 : home ? this.way(at, home) : 0;
    return Number.isFinite(way) ? way : 200;
  }

  stillWantsLift(eid: number): boolean {
    const job = this.jobOf(eid), state = Harvester.state[eid];
    if (job.stay) return false;
    if (state === S.Harvesting) return this.room(eid) < Harvester.maxCapacity[eid] * 0.25 || this.inDanger(eid, job);
    if (state === S.Unloading) return Harvester.spiceCarried[eid] < Harvester.maxCapacity[eid] * 0.35;
    if (state === S.ToSpice) return this.distance(eid, middleOf(job)) > 16;
    if (state === S.Returning) return job.pad < 0;
    return (state === S.Leaving && !this.isHurt(eid)) || state === S.Fleeing;
  }

  /** Not while somebody shoots at it: it has to get away from him, or its friends drive him off. */
  readyForLift(eid: number): boolean {
    const job = this.jobOf(eid);
    return Harvester.state[eid] !== S.Unloading && this.tick - job.hitAt > UNDER_FIRE
      && (Harvester.state[eid] !== S.Harvesting || this.inDanger(eid, job));
  }

  /** The carryall is above it: stand still. */
  hooked(eid: number): void {
    const job = this.jobOf(eid);
    this.halt(eid, job);
    if (Harvester.state[eid] !== S.ToSpice) job.tx = job.tz = -1;
    Harvester.state[eid] = S.Carried;
  }

  /** In the air, off the pad: where to? */
  lifted(eid: number): void {
    const job = this.jobOf(eid);
    this.release(job);
    if (job.tx < 0 && !this.wantedBy(eid, job) && !this.isHurt(eid) && this.room(eid) > Harvester.maxCapacity[eid] * 0.4 && this.tick - job.hitAt > 10 * TICKS) {
      // Where nobody knows a good field there is nowhere to fly to: it is set down and looks for one itself
      const tile = this.chooseField(eid);
      job.tx = this.isRich(tile) ? tile!.tx : -1;
      job.tz = this.isRich(tile) ? tile!.tz : -1;
    }
  }

  /** Where to set it down. `wait`: hold it above, the pad is not free yet. */
  landing(eid: number): { at: Point; angle: number | null; wait: boolean } {
    const job = this.jobOf(eid);
    if (job.sentTo) {
      const refinery = this.refineries.at(job.sentTo.x, job.sentTo.z);
      if (!refinery || !this.takesFrom(eid, refinery)) {
        const ground = this.refineries.isFree(job.sentTo) ? job.sentTo : freeSpot(this.ctx!, job.sentTo.x, job.sentTo.z, false, 4);
        return { at: ground, angle: null, wait: false };
      }
      this.release(job);
      job.sentTo = null;
      job.tx = job.tz = -1;
      job.wanted = job.refinery = refinery.eid;
    }
    if (job.tx >= 0 && this.spice.at(job.tx, job.tz) > 0 && !this.isDangerous(middleOf(job))) {
      if (isChosen(job, job) || this.distance(eid, middleOf(job)) < ABOVE || !this.isHeldNow(Owner.playerId[eid], middleOf(job))) return { at: middleOf(job), angle: null, wait: false };
      const other = this.chooseField(eid);
      if (other && this.isRich(other)) {
        job.tx = other.tx;
        job.tz = other.tz;
        return { at: middleOf(job), angle: null, wait: false };
      }
    }
    let home = this.homeOf(eid, job);
    if (!home) {
      home = this.wantedBy(eid, job) ?? this.chooseRefinery(eid);
      if (!home) return { at: job.drop ??= this.quietGround(eid), angle: null, wait: false };
      this.release(job);
      job.refinery = home.eid;
      job.tx = job.tz = -1;
    }
    if (Harvester.spiceCarried[eid] <= 0.001) return { at: this.refineries.waitingPlaces(home)[0], angle: null, wait: false };
    if (job.waiting < 0 && this.distance(eid, home) < 40) job.waiting = this.tick;
    if (job.pad < 0 && job.waiting >= 0) this.reservePad(eid, job, home);
    const dock = home.docks.find(d => d.pad === job.pad);
    return dock ? { at: dock, angle: dock.angle, wait: false } : { at: home.gate, angle: null, wait: true };
  }

  landed(eid: number): void {
    const job = this.jobOf(eid);
    job.still = 0;
    const sentTo = job.sentTo;
    job.sentTo = job.drop = null;
    if (sentTo) {
      Harvester.state[eid] = S.Idle;
      this.order(eid, sentTo.x, sentTo.z);
      return;
    }
    if (job.tx >= 0) Harvester.state[eid] = S.ToSpice;
    else if (job.pad >= 0) Harvester.state[eid] = S.Unloading;
    else Harvester.state[eid] = S.Idle;
  }

  /** Its carryall was shot down. */
  fell(eid: number): void {
    const job = this.jobOf(eid);
    this.release(job);
    job.tx = job.tz = -1;
    job.drop = null;
    Harvester.state[eid] = S.Idle;
  }

  /** Where a carryall without work waits */
  nearestHome(eid: number): Point | null {
    let best: Point | null = null, bestDist = Infinity;
    for (const refinery of this.refineries.all) {
      if (refinery.owner !== Owner.playerId[eid]) continue;
      const dist = this.distance(eid, refinery);
      if (dist < bestDist) { best = refinery.gate; bestDist = dist; }
    }
    return best;
  }

  // --- Lost harvesters ---

  /** `HarvReplacementDelay` in rules.txt: every refinery and pad gets back the harvester it came with. */
  private onDeath(eid: number, silent: boolean): void {
    if (silent || !this.jobs.has(eid)) return;
    this.replacements.push({ owner: Owner.playerId[eid], due: this.tick + GameConstants.HARV_REPLACEMENT_DELAY });
  }

  /** Steps until this side gets one back, or null */
  nextReplacement(owner: number): number | null {
    const due = this.replacements.filter(lost => lost.owner === owner).map(lost => lost.due);
    return due.length > 0 ? Math.max(0, Math.min(...due) - this.tick) : null;
  }

  private replaceLost(world: World): void {
    if (this.replacements.length === 0) return;
    for (const lost of this.replacements.filter(r => r.due <= this.tick)) {
      this.replacements.splice(this.replacements.indexOf(lost), 1);
      const homes = this.refineries.all.filter(r => r.owner === lost.owner);
      const pads = homes.reduce((sum, r) => sum + r.docks.length, 0);
      const alive = harvestQuery(world).filter(eid => Owner.playerId[eid] === lost.owner && Health.current[eid] > 0).length;
      if (alive >= pads) continue;
      this.bringHarvester(world, homes[0]);
      EventBus.emit('harvester:replaced', { owner: lost.owner });
    }
  }

  private bringHarvester(world: World, home: Refinery): void {
    this.ctx!.spawnUnit(world, home.def.getUnitWhenBuilt || 'Harvester', home.owner, home.gate.x, home.gate.z);
    const pads = this.refineries.all.reduce((sum, r) => sum + (r.owner === home.owner ? r.docks.length : 0), 0);
    if (this.carryalls.count(home.owner) < pads) spawnCarryall(this.ctx!, home.owner, home.gate);
  }

  // --- Save and load ---
}

/** A tile to begin with, credits per second from there, and whether enemy soldiers must leave first */
interface Field { tx: number; tz: number; worth: number; held: boolean }
interface Ground { eid: number; x: number; z: number; half: number; own: boolean; }
interface Soldier extends Point { holds: number; }

/** World units round him in which he holds a place */
const heldBy = (eid: number): number => Math.max(GUARDED, Combat.attackRange[eid] + BEYOND_REACH);

/** Do so many of these stand round a field that nobody is sent there? */
function isHeld(at: Point, soldiers: Soldier[], clear = 0): boolean {
  let near = 0;
  for (const s of soldiers) {
    const reach = s.holds + clear, dx = s.x - at.x, dz = s.z - at.z;
    if (dx * dx + dz * dz < reach * reach && ++near >= GUARDS) return true;
  }
  return false;
}

/** Does this place belong to an enemy: near to his buildings, and not nearer to one's own? */
function isHostile(ground: Ground[], at: Point): boolean {
  let own = Infinity, enemy = Infinity;
  for (const b of ground) {
    const gap = Math.max(Math.abs(b.x - at.x), Math.abs(b.z - at.z)) - b.half;
    if (b.own) own = Math.min(own, gap); else enemy = Math.min(enemy, gap);
  }
  return enemy < ENEMY_GROUND && enemy < own;
}

function isChosen(job: Job, tile: { tx: number; tz: number }): boolean {
  return job.field !== null && Math.hypot(job.field.tx - tile.tx, job.field.tz - tile.tz) < CHOSEN_FIELD;
}

function middleOf(tile: { tx: number; tz: number }): Point {
  return { x: (tile.tx + 0.5) * TILE_SIZE, z: (tile.tz + 0.5) * TILE_SIZE };
}

function clamp(v: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, v));
}

function angleGap(a: number, b: number): number {
  let gap = (a - b) % (2 * Math.PI);
  if (gap > Math.PI) gap -= 2 * Math.PI;
  if (gap < -Math.PI) gap += 2 * Math.PI;
  return gap;
}
