/** The ground and the ways on it, worked out by the engine in Rust (rust/src/ways.rs). Movement asks them there; this is for the other rules. */
import { Navigation, type Mover } from '../simulation/Navigation';
import type { BuildingGrid } from '../simulation/BuildingGrid';
import type { TerrainRenderer } from '../rendering/TerrainRenderer';
import { lie, share, type Engine } from './Engine';
import { coveredSoil, layGround, layHeights, markSoil } from './ground';

const MOVERS = [0, 1, 2];

export class RustNavigation extends Navigation {
  /** All that changes in a battle, as bytes. The rest follows from it (`mapOut`). */
  static readonly state = ['image'];

  /** Where something else can come out from under the spice; known from the first step on, when the map is there */
  private covered: readonly number[] | null = null;

  constructor(terrain: TerrainRenderer, grid: BuildingGrid, private readonly engine: Engine) {
    super(terrain, grid);
    const { call, columns } = engine;
    share(grid, 'version', columns.grid_version);
    lie(grid, 'cells', columns.grid_cells);
    lie(grid, 'ids', columns.grid_ids);
    Object.defineProperty(this, 'job', { get: () => call.ways_have_job() ? 'some' : null });
    Object.defineProperty(this, 'version', { get: () => call.ways_version(), set: () => {} });
  }

  override refresh(): void {
    const terrain = this.terrain!, w = terrain.getMapWidth(), h = terrain.getMapHeight(), { call } = this.engine;
    if (w === this.width && h === this.height) { call.ways_refresh(); return; }
    layGround(this.engine, terrain);
    call.ways_open();
    this.look(w, h);
  }

  /** Before each step: what the harvesters have laid bare. */
  lookAtSoil(): void {
    this.covered ??= coveredSoil(this.terrain!);
    markSoil(this.engine, this.terrain!, this.covered);
  }

  /** After loading: the ground, its heights and the grid of buildings are there again. */
  override mapOut(): void {
    if (this.width === 0) return;
    layHeights(this.engine, this.terrain!);
    this.engine.call.ways_map_out();
  }

  private look(w: number, h: number): void {
    const { call } = this.engine;
    [this.width, this.height, this.hasDunes] = [w, h, call.ways_have_dunes() !== 0];
    this.cells = MOVERS.map(mover => this.engine.bytes(call.ways_cells(mover), w * h));
  }

  override landOf(mover: Mover, tile: number): number { return this.engine.call.land_of(mover, tile); }
  override nearestOpen(mover: Mover, x: number, z: number, land = -1, towardsX = x, towardsZ = z): number {
    return this.engine.call.nearest_open(mover, x, z, land, towardsX, towardsZ);
  }
  override canReach(mover: Mover, x0: number, z0: number, x1: number, z1: number): boolean { return this.engine.call.can_reach(mover, x0, z0, x1, z1) !== 0; }
  override travelDistance(mover: Mover, x0: number, z0: number, x1: number, z1: number, most = Infinity): number { return this.engine.call.travel_distance(mover, x0, z0, x1, z1, most); }

  get image(): Uint8Array {
    const { call } = this.engine, image = this.engine.bytes(call.ways_write_image(), call.ways_image_length()).slice();
    call.ways_drop_image();
    return image;
  }
  set image(image: Uint8Array) {
    const { call } = this.engine;
    this.engine.bytes(call.ways_room_for_image(image.length), image.length).set(image);
    call.ways_read_image();
    const [w, h] = new Int32Array(image.buffer, image.byteOffset, 2);
    this.look(w, h);
  }
}
