import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { BuildingType, Health, Owner, hasComponent } from '../core/ECS';
import { GameConstants } from '../utils/Constants';

/** Mending a building from nothing costs half of its price. */
const REPAIR_PRICE = 0.5;

/** Mend a building of any player, until it is whole or its owner has no money left. */
export function startRepair(ctx: GameContext, eid: number): boolean {
  if (!hasComponent(ctx.game.getWorld(), BuildingType, eid) || Health.current[eid] <= 0) return false;
  if (Health.current[eid] >= Health.max[eid] || ctx.repairingBuildings.has(eid)) return false;
  ctx.repairingBuildings.add(eid);
  tell(eid, 'started');
  return true;
}

export function stopRepair(ctx: GameContext, eid: number): void {
  if (ctx.repairingBuildings.delete(eid)) tell(eid, 'stopped');
}

export function toggleRepair(ctx: GameContext, eid: number): void {
  if (ctx.repairingBuildings.has(eid)) stopRepair(ctx, eid);
  else startRepair(ctx, eid);
}

function tell(eid: number, what: 'started' | 'stopped' | 'done' | 'poor'): void {
  EventBus.emit('building:repair', { entityId: eid, owner: Owner.playerId[eid], what });
}

/** Called every ten steps: `RepairRate` in rules.txt is "health increase every 10 ticks". */
export function updateRepairs(ctx: GameContext): void {
  const world = ctx.game.getWorld(), names = ctx.typeRegistry.buildingTypeNames;
  for (const eid of ctx.repairingBuildings) {
    if (!hasComponent(world, BuildingType, eid) || Health.current[eid] <= 0) {
      ctx.repairingBuildings.delete(eid);
      continue;
    }
    const mends = Math.min(GameConstants.REPAIR_RATE * ctx.combatSystem.damage.mending(eid), Health.max[eid] - Health.current[eid]);
    const price = ctx.productionSystem.getAdjustedCost(Owner.playerId[eid], names[BuildingType.id[eid]] ?? '', true);
    if (mends > 0 && !ctx.harvestSystem.spendSolaris(Owner.playerId[eid], price * REPAIR_PRICE * mends / Health.max[eid])) {
      ctx.repairingBuildings.delete(eid);
      tell(eid, 'poor');
      continue;
    }
    Health.current[eid] += mends;
    if (Health.current[eid] < Health.max[eid]) continue;
    ctx.repairingBuildings.delete(eid);
    tell(eid, 'done');
  }
}
