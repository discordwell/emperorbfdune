import type { GameContext } from '../../core/GameContext';
import { Health, Owner, Position, Shield, hasComponent, unitQuery } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { GameConstants } from '../../utils/Constants';
import { TILE_SIZE } from '../../utils/MathUtils';
import { removeLarva } from './leech';

/** Steps between two mends, and the share of its health that a repair vehicle gives back. */
const EVERY = 10, BY_VEHICLE = 0.012;

/** Ordos units and those of higher ranks mend themselves; repair vehicles mend one vehicle at a time and take leeches off. */
export function updateRepair(ctx: GameContext, tick: number): void {
  const { fighters: f, nearby, damage } = ctx.combatSystem, world = ctx.game.getWorld();
  for (const eid of unitQuery(world)) {
    if ((tick + eid) % EVERY !== 0 || !f.lives(eid)) continue;
    const def = f.of(eid).unit!;
    // `RepairRate`: health in ten steps, also under fire
    const rate = GameConstants.REPAIR_RATE * damage.mending(eid);
    if (f.rank(eid).repairs) mend(eid, rate);
    if (def.canSelfRepairShield && hasComponent(world, Shield, eid)) Shield.current[eid] = Math.min(Shield.max[eid], Shield.current[eid] + rate);
    if (!def.repair) continue;
    const reach = GameConstants.REPAIR_TILE_RANGE * TILE_SIZE;
    const count = nearby.units(Position.x[eid], Position.z[eid], reach, found);
    let patient = -1, worst = 1;
    for (let i = 0; i < count; i++) {
      const other = found[i];
      if (other === eid || !f.lives(other) || f.infantry[other] || Owner.playerId[other] !== Owner.playerId[eid] || !f.of(other).unit!.canBeRepaired) continue;
      if (f.gapTo(Position.x[eid], Position.z[eid], other) > reach) continue;
      const state = ctx.specials.larvae.has(other) ? -1 : Health.current[other] / Health.max[other];
      if (state < worst) { worst = state; patient = other; }
    }
    if (patient < 0) continue;
    removeLarva(ctx, patient);
    mend(patient, Health.max[patient] * BY_VEHICLE * damage.mending(patient));
    EventBus.emit('unit:repaired', { entityId: patient, by: eid, x: Position.x[patient], z: Position.z[patient] });
  }
}

function mend(eid: number, health: number): void {
  Health.current[eid] = Math.min(Health.max[eid], Health.current[eid] + health);
}
const found = new Int32Array(512);
