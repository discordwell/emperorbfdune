import type { GameContext } from './GameContext';
import { buildingQuery, Owner, unitQuery } from './ECS';
import { createSeededRng, getSpawnPositions } from '../utils/GameHelpers';
import { simRng } from '../utils/DeterministicRNG';
import { TILE_SIZE } from '../utils/MathUtils';
import { isForSale, type UnitDef } from '../config/UnitDefs';
import type { MapPoint } from '../config/MapLoader';
import { freeSpot, spawnCarryall } from '../simulation/Doors';

export function spawnFreshGame(ctx: GameContext): void {
  placeEverybody(ctx);
  // The result compares who came with who fell
  const world = ctx.game.getWorld(), { gameStats, commands } = ctx;
  for (const eid of unitQuery(world)) if (commands.unitDef(eid)?.countsForStats !== false) gameStats.recordUnitBuilt(Owner.playerId[eid]);
  for (const eid of buildingQuery(world)) if (commands.buildingDef(eid)?.countsForStats !== false) gameStats.recordBuildingBuilt(Owner.playerId[eid]);
}

function placeEverybody(ctx: GameContext): void {
  const {
    terrain, aiPlayers, opponents, house,
    totalPlayers, activeMapId, scene, mapMetadata,
  } = ctx;

  // Distribute spawn positions for all players
  const isObserver = house.gameMode === 'observer';
  const spawnCount = isObserver ? aiPlayers.length : totalPlayers;

  let spawnPositions: { x: number; z: number }[];

  // Use real spawn points from map metadata when available
  if (mapMetadata && mapMetadata.spawnPoints.length >= spawnCount) {
    const points = [...mapMetadata.spawnPoints];
    // The place that the player chose comes first
    if (house.startPlace && house.startPlace <= points.length) points.unshift(...points.splice(house.startPlace - 1, 1));
    spawnPositions = points.slice(0, spawnCount).map(pt => ({
      x: pt.x * TILE_SIZE,
      z: pt.z * TILE_SIZE,
    }));
    console.log(`Using ${spawnCount} real spawn points from map metadata`);
  } else {
    // Fall back to procedural ellipse placement
    let spawnRandom = () => simRng.random();
    if (activeMapId) {
      spawnRandom = createSeededRng(`${activeMapId}|${house.prefix}|${house.enemyPrefix}|${totalPlayers}`);
    }
    spawnPositions = getSpawnPositions(terrain.getMapWidth(), terrain.getMapHeight(), spawnCount, spawnRandom);
  }
  const playerBase = spawnPositions[0];
  const aiOffset = isObserver ? 0 : 1; // AI positions start at index 0 in observer, 1 otherwise

  aiPlayers.forEach((ai, i) => {
    const at = spawnPositions[i + aiOffset];
    ai.setBasePosition(at.x, at.z);
  });

  // Bases (in observer mode player 0 is only a spectator)
  if (!isObserver) placeStartBase(ctx, house.prefix, 0, playerBase);
  for (let i = 0; i < opponents.length; i++) {
    placeStartBase(ctx, opponents[i].prefix, i + 1, spawnPositions[i + aiOffset]);
  }

}

/** Yard, power, refinery, barracks and factory around the start point, and a few units before their doors. */
function placeStartBase(ctx: GameContext, prefix: string, owner: number, start: MapPoint): void {
  const { gameRules, buildingGrid } = ctx;
  const world = ctx.game.getWorld();
  const build = (type: string, x: number, z: number, first = false): { x: number; z: number } => {
    const def = gameRules.buildings.get(`${prefix}${type}`)!;
    const at = buildingGrid.findSite(def, x, z, first ? null : owner) ?? { x, z };
    ctx.spawnBuilding(world, def.name, owner, at.x, at.z);
    buildingGrid.update(world);
    return at;
  };
  buildingGrid.update(world);
  const yard = build('ConYard', start.x, start.z, true);
  // Refinery on the side of the nearest spice, the army's doors towards the middle of the map, power behind
  const spice = nearestSpice(ctx.terrain, yard);
  const refineryX = yard.x + (spice && spice.x < yard.x ? -18 : 18);
  const refinery = spice && build('Refinery', refineryX, yard.z);
  const otherX = 2 * yard.x - refineryX;
  const factory = build('Factory', otherX, yard.z);
  build('Barracks', otherX + Math.sign(otherX - yard.x) * 14, yard.z);
  const behind = yard.z + 13;
  build('SmWindtrap', yard.x - 3, behind);
  if (owner !== 0) build('SmWindtrap', yard.x + 3, behind);

  const starters = [...gameRules.units.values()].filter(def =>
    def.name.startsWith(prefix) && isForSale(def) && !def.canFly && def.techLevel <= 2);
  const spawn = (def: UnitDef, x: number, z: number) => {
    const at = freeSpot(ctx, x, z, def.infantry, def.size * TILE_SIZE);
    ctx.spawnUnit(world, def.name, owner, at.x, at.z);
  };
  const front = factory.z - 22;
  starters.filter(def => def.infantry).slice(0, 3).forEach((def, i) => spawn(def, yard.x - 4 + i * 4, front));
  starters.filter(def => !def.infantry).slice(0, 4).forEach((def, i) => spawn(def, yard.x - 8 + i * 5, front - 5));
  if (!refinery) return;
  spawn(gameRules.units.get('Harvester')!, refinery.x, refinery.z - 20);
  spawnCarryall(ctx, owner, refinery);
}

function nearestSpice(terrain: GameContext['terrain'], from: MapPoint): MapPoint | null {
  let best: MapPoint | null = null, bestDist = Infinity;
  for (let tz = 0; tz < terrain.getMapHeight(); tz++) {
    for (let tx = 0; tx < terrain.getMapWidth(); tx++) {
      if (terrain.getSpice(tx, tz) <= 0) continue;
      const x = tx * TILE_SIZE, z = tz * TILE_SIZE, dist = (x - from.x) ** 2 + (z - from.z) ** 2;
      if (dist < bestDist) { best = { x, z }; bestDist = dist; }
    }
  }
  return best;
}
