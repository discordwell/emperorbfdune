import type { GameContext } from '../core/GameContext';
import { BuildingType, Health, Owner, PowerSource, buildingQuery, hasComponent } from '../core/ECS';

const LOW_POWER_SPEED = 0.5;

/** Counts every player's power; without enough of it production is slow and some buildings stand still. What a mission gives other sides works without. */
export function updatePower(ctx: GameContext): void {
  const { gameRules, productionSystem, combatSystem, typeRegistry, totalPlayers } = ctx;
  const world = ctx.game.getWorld();
  const made = new Array<number>(totalPlayers).fill(0), used = new Array<number>(totalPlayers).fill(0);
  const buildings = buildingQuery(world);
  for (const eid of buildings) {
    if (Health.current[eid] <= 0 || Owner.playerId[eid] >= totalPlayers || !hasComponent(world, PowerSource, eid)) continue;
    const amount = PowerSource.amount[eid];
    if (amount > 0) made[Owner.playerId[eid]] += amount;
    else used[Owner.playerId[eid]] -= amount;
  }
  for (let player = 0; player < totalPlayers; player++) {
    const speed = made[player] < used[player] ? LOW_POWER_SPEED : 1;
    productionSystem.setPowerInfo(player, made[player], used[player]);
    productionSystem.setPowerMultiplier(player, speed);
  }
  for (const eid of buildings) {
    if (Health.current[eid] <= 0 || Owner.playerId[eid] >= totalPlayers) continue;
    const def = gameRules.buildings.get(typeRegistry.buildingTypeNames[BuildingType.id[eid]]);
    if (def?.disableWithLowPower) combatSystem.setDisabledBuilding(eid, made[Owner.playerId[eid]] < used[Owner.playerId[eid]]);
  }
}
