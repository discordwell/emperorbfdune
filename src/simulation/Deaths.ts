import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { PLAYER } from './Diplomacy';
import { simRng } from '../utils/DeterministicRNG';
import { ruinTicks } from './Ruins';
import { BuildingType, Health, Owner, Position, Selectable, UnitType, hasComponent } from '../core/ECS';

/** How long a dead unit still lies there before its place in the world is free again. */
const CORPSE_TICKS = 13;

const SURVIVORS: Record<string, string> = {
  AT: 'ATInfantry', HK: 'HKLightInf', OR: 'ORChemical', FR: 'FRFremen',
  IM: 'IMSardaukar', IX: 'IXSlave', TL: 'TLContaminator', GU: 'GUMaker',
};

/** What the rules do when a unit or building dies. */
export function registerDeaths(ctx: GameContext): void {
  const { gameRules, gameStats } = ctx;
  const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;

  EventBus.on('unit:died', ({ entityId, silent, isEnd }) => {
    if (ctx.processedDeaths.has(entityId)) return;
    const world = ctx.game.getWorld();
    const owner = Owner.playerId[entityId];
    forget(ctx, entityId);

    if (hasComponent(world, BuildingType, entityId)) {
      const name = buildingTypeNames[BuildingType.id[entityId]] ?? '';
      const def = gameRules.buildings.get(name) ?? null;
      if (!silent && def?.countsForStats !== false) {
        gameStats.recordBuildingLost(owner);
        if (ctx.diplomacy.isEnemy(PLAYER, owner)) gameStats.enemiesLost.buildings++;
      }
      loseBuilding(ctx, entityId, name);
      ctx.deferAction(ruinTicks(name, def), { kind: 'removeEntity', eid: entityId });
      if (def && def.numInfantryWhenGone > 0 && !isEnd) spawnSurvivors(ctx, name, owner, entityId, Math.min(def.numInfantryWhenGone, 5));
      return;
    }

    const name = unitTypeNames[UnitType.id[entityId]] ?? '';
    if (!silent && gameRules.units.get(name)?.countsForStats !== false) {
      gameStats.recordUnitLost(owner);
      if (ctx.diplomacy.isEnemy(PLAYER, owner)) gameStats.enemiesLost.units++;
    }
    ctx.deferAction(CORPSE_TICKS, { kind: 'removeEntity', eid: entityId });
  });
}

/** Nobody shoots at, drives or repairs it any more. */
function forget(ctx: GameContext, eid: number): void {
  ctx.processedDeaths.add(eid);
  ctx.combatSystem.unregisterUnit(eid);
  ctx.movement.unregisterEntity(eid);
  ctx.commands.forget(eid);
  ctx.aircraftAmmo.delete(eid);
  ctx.rearmingAircraft.delete(eid);
  ctx.descendingUnits.delete(eid);
  ctx.repairingBuildings.delete(eid);
  ctx.popupTurrets.delete(eid);
  ctx.specials.forget(eid);
}

function loseBuilding(ctx: GameContext, eid: number, name: string): void {
  if (hasComponent(ctx.game.getWorld(), Selectable, eid)) Selectable.selected[eid] = 0;
  const owner = Owner.playerId[eid];
  EventBus.emit('building:destroyed', { entityId: eid, owner, x: Position.x[eid], z: Position.z[eid] });
  if (name) ctx.productionSystem.removePlayerBuilding(owner, name);
}

function spawnSurvivors(ctx: GameContext, building: string, owner: number, eid: number, count: number): void {
  const type = SURVIVORS[building.substring(0, 2)];
  if (!type || !ctx.gameRules.units.has(type)) return;
  const x = Position.x[eid], z = Position.z[eid];
  for (let i = 0; i < count; i++) {
    ctx.spawnUnit(ctx.game.getWorld(), type, owner, x + (simRng.random() - 0.5) * 4, z + (simRng.random() - 0.5) * 4);
    ctx.gameStats.recordUnitBuilt(owner); // who can be lost must have come: the result once counted more lost than built
  }
  EventBus.emit('building:survivors', { x, z, count, owner });
}

const SELL_TICKS = 50;

/** Half of what it costs its side, less when it is damaged. */
export function sellPrice({ commands, productionSystem }: GameContext, eid: number): number {
  return Math.floor(productionSystem.getAdjustedCost(Owner.playerId[eid], commands.buildingDef(eid)?.name ?? '', true) * 0.5 * Health.current[eid] / Math.max(1, Health.max[eid]));
}

export function sellBuilding(ctx: GameContext, eid: number): void {
  const world = ctx.game.getWorld();
  if (!hasComponent(world, BuildingType, eid) || Health.current[eid] <= 0) return;
  const owner = Owner.playerId[eid], refund = sellPrice(ctx, eid);
  ctx.harvestSystem.addSolaris(owner, refund);
  takeDown(ctx, eid);
  EventBus.emit('building:sold', { entityId: eid, owner, refund, ticks: SELL_TICKS });
}

/** A building goes without a fight. */
export function takeDown(ctx: GameContext, eid: number): void {
  Health.current[eid] = 0;
  forget(ctx, eid);
  loseBuilding(ctx, eid, ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]]);
  ctx.deferAction(SELL_TICKS, { kind: 'removeEntity', eid: eid });
}
