import type { GameContext } from '../core/GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import type { UnitDef } from '../config/UnitDefs';
import { EventBus } from '../core/EventBus';
import { TILE_SIZE } from '../utils/MathUtils';
import { BuildingType, Harvester, Health, Owner, Position, Veterancy, hasComponent } from '../core/ECS';
import { clearGround, doorFor, freeSpot, portOf, spawnFreeUnit, type Door } from './Doors';
import { footprintOf, positionOf } from './BuildingGrid';
import { waitForPlace } from './BaseOrders';
import { takeDown } from './Deaths';
import { RANKS } from './combat/Damage';

/** From so high units sink to the ground. */
const DROP_HEIGHT = 15;
/** Without a gathering point a new unit walks so many tiles on from the door, out from behind the building. */
const WALK_ON = 5;

/** What the rules do with a unit or building that a player's production has finished. */
export function registerArrivals(ctx: GameContext): void {
  const { gameRules, gameStats, productionSystem } = ctx;
  EventBus.on('production:started', ({ unitType, owner, isBuilding }) => {
    const cost = productionSystem.getAdjustedCost(owner, unitType, isBuilding);
    if (cost > 0) gameStats.recordCreditsSpent(owner, cost);
  });
  EventBus.on('production:complete', ({ unitType, owner }) => {
    const building = gameRules.buildings.get(unitType), unit = gameRules.units.get(unitType);
    if (building) {
      if (building.countsForStats !== false) gameStats.recordBuildingBuilt(owner);
      const ai = computerPlayer(ctx, owner);
      if (!ai) { // a person places it by hand
        waitForPlace(ctx, owner, unitType);
        return;
      }
      const at = ai.getNextBuildingPlacement(unitType, building);
      if (at) raiseBuilding(ctx, building, owner, at);
      else ctx.harvestSystem.addSolaris(owner, productionSystem.getAdjustedCost(owner, unitType, true)); // no room left
    } else if (unit) {
      const door = doorFor(ctx, unit, owner);
      if (!door) return;
      const eid = stepOut(ctx, unit, owner, door, isTrained(ctx, unit, owner));
      if (eid >= 0) EventBus.emit('unit:built', { entityId: eid, owner, typeName: unit.name });
    }
  });
  EventBus.on('starport:ordered', ({ owner, price }) => gameStats.recordCreditsSpent(owner, price));
  EventBus.on('starport:letOut', ({ owner, unit }) => {
    const port = portOf(ctx, owner), eid = port ? stepOut(ctx, gameRules.units.get(unit)!, owner, port, false) : -1;
    if (eid >= 0) EventBus.emit('unit:delivered', { entityId: eid, owner });
  });
}

function computerPlayer(ctx: GameContext, owner: number) {
  return owner === 0 ? null : ctx.aiPlayers[owner - 1];
}

function stepOut(ctx: GameContext, def: UnitDef, owner: number, door: Door, trained: boolean): number {
  const spot = freeSpot(ctx, door.x, door.z, def.infantry, def.size * TILE_SIZE * 0.5);
  const eid = ctx.spawnUnit(ctx.game.getWorld(), def.name, owner, spot.x, spot.z);
  if (eid < 0) return -1;
  if (def.countsForStats !== false) ctx.gameStats.recordUnitBuilt(owner);
  if (trained && Veterancy.rank[eid] < 1) ctx.combatSystem.addXp(eid, def.veterancy?.[0]?.scoreThreshold ?? 1, true);
  leaveDoor(ctx, eid, def, door);
  return eid;
}

/** Men from an improved Atreides barracks have had their training. */
function isTrained(ctx: GameContext, def: UnitDef, owner: number): boolean {
  return RANKS.trained && def.infantry && housePrefix(ctx, owner) === 'AT' && ctx.productionSystem.isUpgraded(owner, 'ATBarracks');
}

function leaveDoor(ctx: GameContext, eid: number, def: UnitDef, door: Door): void {
  const { commands } = ctx;
  // What has no pad and no harvester to go to hung over the roof of the Hangar, where nobody found it
  const isCalled = def.canFly && !def.eyeInTheSky && !def.airborneMine;
  if (commands.sendToRally(eid, door.eid) || isCalled || hasComponent(ctx.game.getWorld(), Harvester, eid)) return;
  // A tank is half as long again as it is wide: three of them stood in one lump before the factory
  const out = freeSpot(ctx, door.x, door.z - WALK_ON * TILE_SIZE, def.infantry, def.size * TILE_SIZE * (def.infantry ? 0.5 : 2));
  if (commands.canReach([eid], out)) commands.execute({ type: 'move', eids: [eid], ...out });
}

function housePrefix(ctx: GameContext, owner: number): string {
  return owner === 0 ? ctx.house.prefix : ctx.opponents[owner - 1]?.prefix ?? ctx.house.enemyPrefix;
}

export function yardOf(ctx: GameContext, owner: number): BuildingDef | undefined {
  return ctx.gameRules.buildings.get(`${housePrefix(ctx, owner)}ConYard`);
}

function becomeYard(ctx: GameContext, mcv: number, def: BuildingDef, site: { x: number; z: number }): void {
  Health.current[mcv] = 0;
  EventBus.emit('unit:died', { entityId: mcv, killerEntity: -1, silent: true });
  raiseBuilding(ctx, def, Owner.playerId[mcv], site);
}

/** An MCV becomes a yard where it stands, or a few tiles beside if the ground there is no good. False when there is no room. */
export function deployMcv(ctx: GameContext, mcv: number): boolean {
  const def = yardOf(ctx, Owner.playerId[mcv]);
  const site = def && ctx.buildingGrid.findSite(def, Position.x[mcv], Position.z[mcv], null, 4);
  if (!site) return false;
  becomeYard(ctx, mcv, def, site);
  return true;
}

/** And back: the yard folds up into an MCV that stands in its place. */
export function packYard(ctx: GameContext, yard: number): void {
  const owner = Owner.playerId[yard];
  const mcv = [...ctx.gameRules.units.values()].find(unit => unit.mcv);
  if (!mcv || Health.current[yard] <= 0 || ctx.rising.has(yard) || !ctx.commands.isYard(yard)) return;
  const share = Health.current[yard] / Health.max[yard];
  takeDown(ctx, yard);
  ctx.buildingGrid.update(ctx.game.getWorld());
  const eid = ctx.spawnUnit(ctx.game.getWorld(), mcv.name, owner, Position.x[yard], Position.z[yard]);
  Health.current[eid] = Health.max[eid] * share;
  EventBus.emit('building:packed', { entityId: yard, unit: eid, owner });
}

export const riseTicks = (def: BuildingDef): number =>
  def.wall ? Math.max(15, Math.floor(def.buildTime * 0.3)) : Math.max(25, Math.floor(def.buildTime * 0.5));

/** Puts a finished building on its site. It rises for half of its building time, then its free unit comes. */
export function raiseBuilding(ctx: GameContext, def: BuildingDef, owner: number, at: { x: number; z: number }): number {
  const world = ctx.game.getWorld();
  const eid = ctx.spawnBuilding(world, def.name, owner, at.x, at.z);
  ctx.buildingGrid.update(world);
  const ticks = riseTicks(def);
  EventBus.emit('building:placed', { entityId: eid, buildingType: def.name, owner, ticks });
  ctx.rising.set(eid, ctx.game.getTickCount() + ticks);
  clearGround(ctx, def, owner, at);
  return eid;
}

/** Buildings that have risen begin to work, and bring the unit that comes with them. */
export function finishBuildings(ctx: GameContext, tick: number): void {
  const world = ctx.game.getWorld();
  for (const [eid, end] of ctx.rising) {
    const alive = hasComponent(world, BuildingType, eid) && Health.current[eid] > 0;
    if (alive && tick < end) continue;
    ctx.rising.delete(eid);
    const def = alive && ctx.gameRules.buildings.get(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]]);
    if (!def) continue;
    const owner = Owner.playerId[eid];
    EventBus.emit('building:completed', { entityId: eid, playerId: owner, typeName: def.name });
    spawnFreeUnit(ctx, def, owner, eid);
  }
}

/** A line of wall: production paid for the first piece, the others are paid one by one. Returns how many stand. */
export function raiseWall(ctx: GameContext, def: BuildingDef, owner: number, tiles: { tx: number; tz: number }[], firstIsPaid: boolean): number {
  let placed = 0;
  for (const tile of tiles) {
    const paid = placed === 0 && firstIsPaid;
    if (!paid && !ctx.harvestSystem.spendSolaris(owner, def.cost)) break;
    raiseBuilding(ctx, def, owner, positionOf(footprintOf(def), tile.tx, tile.tz));
    placed++;
  }
  return placed;
}

/** Units from the starport or a carryall sink to the ground. */
export function updateDescending(ctx: GameContext, tick: number): void {
  const world = ctx.game.getWorld();
  for (const [eid, { startTick, duration, from }] of ctx.descendingUnits) {
    if (!hasComponent(world, Position, eid) || Health.current[eid] <= 0) {
      ctx.descendingUnits.delete(eid);
      continue;
    }
    const progress = Math.min((tick - startTick) / duration, 1);
    const ground = ctx.terrain.getHeightAt(Position.x[eid], Position.z[eid]) + 0.1;
    Position.y[eid] = ground + (DROP_HEIGHT - ground) * (1 - progress);
    if (progress < 1) continue;
    ctx.combatSystem.setSuppressed(eid, false);
    ctx.descendingUnits.delete(eid);
    if (from !== undefined) ctx.commands.sendToRally(eid, from);
  }
}
