import { createBattle, step } from './battle';
export { createBattle, step } from './battle';
export { HarvesterState } from '../../src/simulation/HarvestSystem';
export { Harvester, Health, Owner, Position } from '../../src/core/ECS';
export { raiseBuilding } from '../../src/simulation/Arrivals';
export { startRepair } from '../../src/simulation/Repairs';
export { EventBus } from '../../src/core/EventBus';
import { BuildingType, Harvester, Health, UnitType, buildingQuery, unitQuery, MoveTarget, Position, harvestQuery, hasComponent } from '../../src/core/ECS';
import { EventBus } from '../../src/core/EventBus';
import { freeSpot } from '../../src/simulation/Doors';
import { TILE_SIZE } from '../../src/utils/MathUtils';
import type { GameContext } from '../../src/core/GameContext';

const STEPS_PER_MINUTE = 1500;

export interface IncomeTask { map: string; setup: string; minutes: number; worms?: boolean; }

export async function measureIncome(root: string, task: IncomeTask) {
  const [, harvesters, refineries, carryalls] = /^(\d+)x(\d+)(\+c)?$/.exec(task.setup)!;
  const ctx = await createBattle(root, { map: task.map, players: [{ prefix: 'AT', difficulty: 'normal' }], seed: 3, start: 'empty', credits: 0 });
  placeBase(ctx, Number(harvesters), Number(refineries), carryalls !== undefined);
  // Worms are left out: how many harvesters they eat says nothing about harvesting
  if (!task.worms) ctx.sandwormSystem.update = () => undefined;
  const world = ctx.game.getWorld();
  const time = new Array(13).fill(0), idle = new Map<number, number>(), wait = new Map<number, number>();
  const stuck = new Map<number, { x: number; z: number; steps: number }>();
  let longestIdle = 0, longestWait = 0, longestStuck = 0, credits = 0, count = 0;
  let lost = 0;
  EventBus.on('unit:died', ({ entityId }) => { if (hasComponent(world, Harvester, entityId)) lost++; });
  const income: number[] = [];
  const spans = Math.max(1, Math.round(task.minutes / 10));
  const steps = task.minutes * STEPS_PER_MINUTE;
  for (let i = 1; i <= steps; i++) {
    step(ctx);
    const reachable = i % 25 === 0 ? null : undefined;
    for (const eid of harvestQuery(world)) {
      if (Health.current[eid] <= 0) continue;
      const state = Harvester.state[eid];
      time[state]++;
      count++;
      const idles = state === 0 && MoveTarget.active[eid] !== 1 ? (idle.get(eid) ?? 0) + 1 : 0;
      idle.set(eid, idles);
      if (idles > longestIdle && reachable === null && ctx.harvestSystem.hasWork(eid)) longestIdle = idles;
      // On its way, and yet not a unit farther than a second ago
      if (i % 25 === 0) {
        const at = stuck.get(eid), moves = state === 1 || state === 3 || state === 6;
        const stands = at && moves && Math.hypot(at.x - Position.x[eid], at.z - Position.z[eid]) < 0.5;
        const steps = stands ? at.steps + 25 : 0;
        stuck.set(eid, { x: Position.x[eid], z: Position.z[eid], steps });
        longestStuck = Math.max(longestStuck, steps);
      }
      const waits = state === 5 ? (wait.get(eid) ?? 0) + 1 : 0;
      wait.set(eid, waits);
      longestWait = Math.max(longestWait, waits);
    }
    if (i % (steps / spans) === 0) {
      const now = ctx.harvestSystem.getSolaris(1);
      income.push((now - credits) / (task.minutes / spans));
      credits = now;
    }
  }
  return {
    map: task.map, setup: task.setup, income, perHarvester: credits / task.minutes / Number(harvesters),
    shares: time.map(t => t / Math.max(1, count)), longestIdle: longestIdle / 25, longestWait: longestWait / 25, longestStuck: longestStuck / 25, lost,
  };
}

/** Where every harvester is and what it does, in an order that does not hang on entity numbers */
export function harvesters(ctx: GameContext) {
  return harvestQuery(ctx.game.getWorld()).filter(eid => Health.current[eid] > 0).map(eid => ({
    x: Position.x[eid], y: Position.y[eid] - ctx.terrain.getHeightAt(Position.x[eid], Position.z[eid]), z: Position.z[eid], state: Harvester.state[eid], load: Harvester.spiceCarried[eid],
    home: { x: ctx.harvestSystem.boundFor(eid)?.x, z: ctx.harvestSystem.boundFor(eid)?.z },
  })).sort((a, b) => a.x - b.x);
}

export function units(ctx: GameContext, type: string): number[] {
  return unitQuery(ctx.game.getWorld()).filter(eid => Health.current[eid] > 0 && ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] === type);
}

export function buildings(ctx: GameContext, type: string): number[] {
  return buildingQuery(ctx.game.getWorld()).filter(eid => Health.current[eid] > 0 && ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] === type);
}

/** One more building for player 1, near his yard. */
export function place(ctx: GameContext, type: string): number {
  const [yard] = buildings(ctx, 'ATConYard'), def = ctx.gameRules.buildings.get(type)!;
  const site = ctx.buildingGrid.findSite(def, Position.x[yard], Position.z[yard], 1)!;
  const eid = ctx.spawnBuilding(ctx.game.getWorld(), type, 1, site.x, site.z);
  ctx.buildingGrid.update(ctx.game.getWorld());
  return eid;
}

/** A yard, power, refineries and harvesters for player 1 at the map's first start point. */
export function placeBase(ctx: GameContext, harvesters: number, refineries: number, carryalls: boolean): void {
  const world = ctx.game.getWorld(), { buildingGrid, gameRules } = ctx;
  const start = ctx.mapMetadata!.spawnPoints[0];
  const at = { x: start.x * TILE_SIZE, z: start.z * TILE_SIZE };
  buildingGrid.update(world);
  const homes: { x: number; z: number }[] = [];
  const build = (type: string, x: number, z: number, first: boolean) => {
    const site = buildingGrid.findSite(gameRules.buildings.get(type)!, x, z, first ? null : 1) ?? { x, z };
    ctx.spawnBuilding(world, type, 1, site.x, site.z);
    buildingGrid.update(world);
    return site;
  };
  build('ATConYard', at.x, at.z, true);
  build('ATSmWindtrap', at.x, at.z + 14, false);
  for (let i = 0; i < refineries; i++) homes.push(build('ATRefinery', at.x + (i % 2 ? -26 : 26), at.z, false));
  for (let i = 0; i < harvesters; i++) {
    const home = homes[i % homes.length];
    for (const type of carryalls ? ['Harvester', 'Carryall'] : ['Harvester']) {
      const spot = freeSpot(ctx, home.x + i * 3, home.z - 20, false, 6);
      ctx.spawnUnit(world, type, 1, spot.x, spot.z);
    }
  }
}
