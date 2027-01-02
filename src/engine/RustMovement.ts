/** Movement by the engine in Rust (rust/src/movement.rs), over the numbers of this class, which lie in the common memory. */
import { MovementSystem, type Whirlwind } from '../simulation/MovementSystem';
import { EventBus } from '../core/EventBus';
import { movableQuery, type World } from '../core/ECS';
import { adopt, share, type Engine } from './Engine';
import { EntitySet } from './lists';
import type { RustNavigation } from './RustNavigation';

export class RustMovement extends MovementSystem {
  static override readonly transient = [...MovementSystem.transient, 'engine', 'eye', 'soil'];

  /** `eye`: the middle of the whirlwind, in which everybody is slow */
  constructor(private readonly soil: RustNavigation, private readonly engine: Engine, private readonly eye: () => { x: number; z: number } | null) {
    super(soil);
    const { columns } = engine, own = this as unknown as Record<string, unknown>;
    // As long as all others from the beginning: nothing has to grow later
    (own.ensure as (eid: number) => void).call(this, columns.mv_kind.length - 1);
    adopt(this, 'mv_', engine);
    // Numbers in Rust, where this class has the ways themselves: 0 is none, and so is null
    own.fields = columns.mv_field;
    for (const name of ['groupFirst', 'groupKinds', 'kindSpeed', 'kindToGo', 'kindCome']) own[name] = columns[`mv_${name}`];
    own.stormHolds = new EntitySet(columns.mv_stormHolds);
    for (const name of ['tick', 'lastGroup', 'mapMaxX', 'mapMaxZ']) share(this, name, columns[`mv_${name}`]);
  }

  override update(world: World): void {
    const { columns, call } = this.engine, storm = this.eye();
    this.init(world);
    this.nav.refresh();
    this.soil.lookAtSoil();
    const all = movableQuery(world);
    columns.movable.set(all);
    columns.movable_count[0] = all.length;
    columns.storm_is[0] = storm ? 1 : 0;
    if (storm) [columns.storm_x[0], columns.storm_z[0]] = [storm.x, storm.z];
    const perils = this['perilsNow']?.() ?? [];
    columns.peril_count[0] = perils.length;
    perils.forEach((peril, i) => {
      for (const field of ['x', 'z', 'room', 'isWorm'] as const) columns[`peril_${field}`][i] = Number(peril[field]);
      const { toX, toZ } = peril as Partial<Whirlwind>;
      [columns.peril_toX[i], columns.peril_toZ[i]] = [toX ?? 0, toZ ?? 0];
    });
    call.move_step();
    for (let i = 0; i < columns.held_count[0]; i++) EventBus.emit('storm:holds', { owner: columns.held_owner[i], x: columns.held_x[i], z: columns.held_z[i] });
  }

  override orderMove(eids: readonly number[], x: number, z: number): void {
    this.nav.refresh();
    this.engine.columns.listed.set(eids);
    this.engine.call.order_move(eids.length, x, z);
  }

  override marchTogether(eids: readonly number[], x: number, z: number): void {
    this.nav.refresh();
    this.engine.columns.listed.set(eids);
    this.engine.call.march_together(eids.length, x, z);
  }

  override orderStop(eids: readonly number[]): void {
    this.engine.columns.listed.set(eids);
    this.engine.call.order_stop(eids.length);
  }
}
