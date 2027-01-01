import type { GameContext } from '../core/GameContext';
import { TILE_SIZE } from '../utils/MathUtils';
import { BuildingType, Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';

const DEFAULT_VIEW = 10;

/** Some turrets hide in the ground, unable to fire, until an enemy comes into view. `ctx.popupTurrets` says which are up. */
export function updatePopupTurrets(ctx: GameContext, look: boolean): void {
  const world = ctx.game.getWorld();
  for (const eid of buildingQuery(world)) {
    if (Health.current[eid] <= 0) continue;
    const def = ctx.gameRules.buildings.get(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]]);
    if (!def?.popupTurret) continue;
    const isUp = ctx.popupTurrets.get(eid);
    if (isUp !== undefined && !look) continue;
    const reach = (def.viewRange || DEFAULT_VIEW) * TILE_SIZE;
    const wanted = look && unitQuery(world).some(unit => ctx.diplomacy.isEnemy(Owner.playerId[eid], Owner.playerId[unit]) && Health.current[unit] > 0
      && (Position.x[unit] - Position.x[eid]) ** 2 + (Position.z[unit] - Position.z[eid]) ** 2 < reach ** 2);
    if (wanted === isUp) continue;
    ctx.popupTurrets.set(eid, wanted);
    ctx.combatSystem.setSuppressed(eid, !wanted);
  }
}
