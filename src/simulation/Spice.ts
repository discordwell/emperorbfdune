import type { TerrainRenderer } from '../rendering/TerrainRenderer';
import type { MapPoint } from '../config/MapLoader';
import type { World } from '../core/ECS';
import { BuildingType, Health, Position, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { simRng } from '../utils/DeterministicRNG';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE, tileToWorld } from '../utils/MathUtils';

/** Side of the squares in which spice is summed up, in tiles */
export const PATCH = 8;
/** Below this much a tile is not worth a stop */
export const CRUMB = 0.1;
/** Every tile of a field is looked after once in this many steps (a minute) */
const GROWTH_ROUND = 1500;
/** What a tile gains per round: 4 credits. A field of 130 tiles so keeps about one harvester busy for ever. */
const GROWTH = 0.02;
/** A mound throws out its spice in this many bursts */
const BURSTS = 5;
/** On a map without spice the first money is sent after so many steps, later ones as rules.txt says. */
const FIRST_CASH = 1000;
/** No mound rises this close to a building, in tiles: fresh spice has to be fetched */
const MOUND_CLEAR = 30;

export interface Mound { tx: number; tz: number; ticksLeft: number; totalLife: number; }

/** The spice on the ground: how much lies where, how it grows back, and the mounds that burst. 1 = SpiceValue credits. */
export class Spice {
  /** What it brings, against the usual price */
  worth = 1;
  private w = 0;
  private h = 0;
  private cols = 0;
  private sums = new Float64Array(0);
  private total = 0;
  /** A tile with spice in the middle of each patch, -1 where nobody asked yet */
  private middles = new Int32Array(0);
  /** Tiles on which spice lies or lay */
  private fertile: number[] = [];
  private isFertile = new Uint8Array(0);
  private cursor = 0;
  private tick = 0;
  private mounds: Mound[] = [];
  private pending: { tx: number; tz: number; ticksLeft: number }[] = [];
  private pause = 0;
  private places: MapPoint[] = [];
  /** What is left in each place's mound */
  private stores: number[] = [];
  private noSpiceTimer = 0;
  private noSpiceDelivery = FIRST_CASH;

  constructor(private terrain: TerrainRenderer) {}

  /** Where mounds rise on this map */
  setPlaces(places: MapPoint[]): void {
    this.places = places.map(p => ({ x: Math.floor(p.x), z: Math.floor(p.z) }));
    this.stores = this.places.map(() => GameConstants.SPICE_MOUND_CAPACITY / GameConstants.SPICE_VALUE);
  }

  /** Neither spice nor a place where it could come up: nobody can harvest here. Asked at the start of a game. */
  get isBarren(): boolean { return this.total === 0 && this.places.length === 0; }

  /** Read the whole map once; from then on every change is followed. */
  survey(): void {
    this.w = this.terrain.getMapWidth();
    this.h = this.terrain.getMapHeight();
    this.cols = Math.ceil(this.w / PATCH);
    this.sums = new Float64Array(this.cols * Math.ceil(this.h / PATCH));
    this.middles = new Int32Array(this.sums.length).fill(-1);
    this.isFertile = new Uint8Array(this.w * this.h);
    this.fertile = [];
    this.cursor = 0;
    this.total = 0;
    for (let tz = 0; tz < this.h; tz++) {
      for (let tx = 0; tx < this.w; tx++) {
        const spice = this.terrain.getSpice(tx, tz);
        if (spice > 0) this.changed(tx, tz, spice);
      }
    }
    this.terrain.onSpiceChange = (tx, tz, gain) => this.changed(tx, tz, gain);
  }

  private changed(tx: number, tz: number, gain: number): void {
    this.sums[this.patchOf(tx, tz)] += gain;
    this.total += gain;
    const i = tz * this.w + tx;
    if (!this.isFertile[i]) {
      this.isFertile[i] = 1;
      this.fertile.push(i);
    }
  }

  get ready(): boolean { return this.w === this.terrain.getMapWidth() && this.h === this.terrain.getMapHeight(); }
  get patches(): number { return this.sums.length; }
  patchOf(tx: number, tz: number): number { return Math.floor(tz / PATCH) * this.cols + Math.floor(tx / PATCH); }
  inPatch(patch: number): number { return this.sums[patch]; }
  patchTile(patch: number): { tx: number; tz: number } {
    return { tx: (patch % this.cols) * PATCH, tz: Math.floor(patch / this.cols) * PATCH };
  }

  /** The tile worth a stop that lies most in the middle of a patch, or null */
  middleOf(patch: number): { tx: number; tz: number } | null {
    const known = this.middles[patch];
    if (known >= 0 && this.at(known % this.w, Math.floor(known / this.w)) >= CRUMB) {
      return { tx: known % this.w, tz: Math.floor(known / this.w) };
    }
    const x0 = (patch % this.cols) * PATCH, z0 = Math.floor(patch / this.cols) * PATCH;
    let best = -1, bestDist = Infinity;
    for (let dz = 0; dz < PATCH; dz++) {
      for (let dx = 0; dx < PATCH; dx++) {
        const dist = (dx - PATCH / 2) ** 2 + (dz - PATCH / 2) ** 2;
        if (dist >= bestDist || this.at(x0 + dx, z0 + dz) < CRUMB) continue;
        best = (z0 + dz) * this.w + x0 + dx;
        bestDist = dist;
      }
    }
    this.middles[patch] = best;
    return best < 0 ? null : { tx: best % this.w, tz: Math.floor(best / this.w) };
  }

  at(tx: number, tz: number): number { return this.terrain.getSpice(tx, tz); }

  /** Take up to `amount` from a tile; returns what was there to take. */
  take(tx: number, tz: number, amount: number): number {
    const there = this.terrain.getSpice(tx, tz);
    const taken = Math.min(there, amount);
    // What a scoop leaves over is taken with it
    const left = there - taken < 0.01 ? 0 : there - taken;
    if (taken > 0) this.terrain.setSpice(tx, tz, left);
    return left === 0 ? there : taken;
  }

  getMounds(): readonly Mound[] { return this.mounds; }

  /** One step. Pays `deliver` when no spice is left on the map. */
  update(world: World, players: number, deliver: (amount: number) => void): void {
    this.tick++;
    this.grow();
    this.updateMounds(world, players);
    this.updateCash(deliver);
  }

  private grow(): void {
    const n = this.fertile.length;
    if (n === 0) return;
    const count = Math.floor((this.tick * n) / GROWTH_ROUND) - Math.floor(((this.tick - 1) * n) / GROWTH_ROUND);
    for (let k = 0; k < count; k++) {
      this.cursor = (this.cursor + 1) % n;
      const i = this.fertile[this.cursor], tx = i % this.w, tz = Math.floor(i / this.w);
      const spice = this.terrain.getSpice(tx, tz);
      if (spice >= 1) continue;
      const seeded = spice > 0 || this.terrain.getSpice(tx - 1, tz) > 0 || this.terrain.getSpice(tx + 1, tz) > 0
        || this.terrain.getSpice(tx, tz - 1) > 0 || this.terrain.getSpice(tx, tz + 1) > 0;
      if (seeded) this.terrain.setSpice(tx, tz, spice + GROWTH);
    }
  }

  private updateMounds(world: World, players: number): void {
    for (const mound of [...this.mounds]) {
      mound.ticksLeft--;
      if (mound.ticksLeft < mound.totalLife * 0.3 && mound.ticksLeft % 25 === 0) {
        const at = tileToWorld(mound.tx, mound.tz);
        EventBus.emit('bloom:tremor', { x: at.x, z: at.z, intensity: 1 - mound.ticksLeft / mound.totalLife });
      }
      if (mound.ticksLeft > 0) continue;
      this.mounds.splice(this.mounds.indexOf(mound), 1);
      this.burst(world, mound.tx, mound.tz);
      this.pending.push({ tx: mound.tx, tz: mound.tz, ticksLeft: GameConstants.SPICE_MOUND_APPEAR_DELAY });
      this.pause = GameConstants.SPICE_MOUND_REGROW_MIN
        + Math.floor(simRng.random() * (GameConstants.SPICE_MOUND_REGROW_MAX - GameConstants.SPICE_MOUND_REGROW_MIN));
    }
    for (const bloom of [...this.pending]) {
      if (--bloom.ticksLeft > 0) continue;
      this.pending.splice(this.pending.indexOf(bloom), 1);
      this.spill(bloom.tx, bloom.tz);
    }
    if (this.pause > 0) this.pause--;
    else if (this.tick % 250 === 0 && this.mounds.length < Math.max(1, Math.floor(players / 4))) this.raiseMound(world);
  }

  private raiseMound(world: World): void {
    const place = this.choosePlace(world);
    if (!place) return;
    const life = GameConstants.SPICE_MOUND_MIN_DURATION
      + Math.floor(simRng.random() * GameConstants.SPICE_MOUND_RANDOM_DURATION);
    this.mounds.push({ tx: place.x, tz: place.z, ticksLeft: life, totalLife: life });
    const at = tileToWorld(place.x, place.z);
    EventBus.emit('bloom:warning', { x: at.x, z: at.z });
  }

  private choosePlace(world: World): MapPoint | null {
    const buildings = buildingQuery(world).filter(eid => Health.current[eid] > 0);
    const reach = MOUND_CLEAR * TILE_SIZE;
    const open = this.places.filter((p, i) => this.stores[i] > 0
      && !this.mounds.some(m => m.tx === p.x && m.tz === p.z)
      && !buildings.some(eid => Math.hypot(Position.x[eid] - p.x * TILE_SIZE, Position.z[eid] - p.z * TILE_SIZE) < reach));
    return open.length > 0 ? open[Math.floor(simRng.random() * open.length)] : null;
  }

  private carriesSpice(tx: number, tz: number): boolean {
    return this.terrain.isSand(tx, tz) && this.terrain.isPassableVehicle(tx, tz);
  }

  /** Whoever stands by when a mound bursts is hurt. */
  private burst(world: World, tx: number, tz: number): void {
    const at = tileToWorld(tx, tz), reach = GameConstants.SPICE_BLOOM_DAMAGE_RADIUS;
    for (const eid of [...unitQuery(world), ...buildingQuery(world)]) {
      if (Health.current[eid] <= 0) continue;
      const dist = Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z);
      const damage = Math.floor(GameConstants.SPICE_BLOOM_DAMAGE * (1 - dist / reach));
      if (damage <= 0) continue;
      Health.current[eid] = Math.max(hasComponent(world, BuildingType, eid) ? 1 : 0, Health.current[eid] - damage);
      if (Health.current[eid] <= 0) EventBus.emit('unit:died', { entityId: eid, killerEntity: -1 });
    }
    EventBus.emit('bloom:eruption', { x: at.x, z: at.z, radius: GameConstants.SPICE_BLOOM_RADIUS });
  }

  /** One burst: a fifth of the mound's spice, most of it in the middle. */
  private spill(tx: number, tz: number): void {
    const radius = GameConstants.SPICE_BLOOM_RADIUS;
    const burst = GameConstants.SPICE_MOUND_CAPACITY / GameConstants.SPICE_VALUE / BURSTS;
    const place = this.places.findIndex(p => p.x === tx && p.z === tz);
    if (place >= 0) this.stores[place] = Math.max(0, this.stores[place] - burst);
    const tiles: { tx: number; tz: number; share: number }[] = [];
    let shares = 0;
    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const share = 1.2 - Math.hypot(dx, dz) / radius;
        if (share < 0.2 || !this.carriesSpice(tx + dx, tz + dz)) continue;
        tiles.push({ tx: tx + dx, tz: tz + dz, share });
        shares += share;
      }
    }
    for (const t of tiles) {
      this.terrain.setSpice(t.tx, t.tz, this.terrain.getSpice(t.tx, t.tz) + burst * t.share / shares);
    }
  }

  /** `CashDeliveryWhenNoSpice` in rules.txt: when the whole map is empty, everybody is sent money now and then. */
  private updateCash(deliver: (amount: number) => void): void {
    if (this.total > 1 || this.mounds.length > 0 || this.pending.length > 0) {
      this.noSpiceTimer = 0;
      return;
    }
    if (this.noSpiceDelivery === 0) {
      this.noSpiceDelivery = GameConstants.CASH_NO_SPICE_FREQ_MIN
        + Math.floor(simRng.random() * (GameConstants.CASH_NO_SPICE_FREQ_MAX - GameConstants.CASH_NO_SPICE_FREQ_MIN));
    }
    if (++this.noSpiceTimer < this.noSpiceDelivery) return;
    const amount = this.worth * (GameConstants.CASH_NO_SPICE_AMOUNT_MIN
      + Math.floor(simRng.random() * (GameConstants.CASH_NO_SPICE_AMOUNT_MAX - GameConstants.CASH_NO_SPICE_AMOUNT_MIN)));
    deliver(amount);
    EventBus.emit('spice:cashFallback', { amount });
    this.noSpiceTimer = 0;
    this.noSpiceDelivery = 0;
  }
}
