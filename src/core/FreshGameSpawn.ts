import type { GameContext } from './GameContext';
import { createSeededRng, getSpawnPositions } from '../utils/GameHelpers';
import { simRng } from '../utils/DeterministicRNG';
import { TILE_SIZE } from '../utils/MathUtils';
import type { GameRules } from '../config/RulesParser';
import { isForSale, type UnitDef } from '../config/UnitDefs';
import type { MapPoint } from '../config/MapLoader';
import { freeSpot, spawnCarryall } from '../simulation/Doors';
import { isShared, type SideSetup } from '../config/sides';

export function spawnFreshGame(ctx: GameContext): void {
  const {
    terrain, aiPlayers, sides, house,
    totalPlayers, activeMapId, scene, mapMetadata,
  } = ctx;

  // Distribute spawn positions for all players
  const isObserver = house.gameMode === 'observer';
  const spawnCount = isObserver ? totalPlayers - 1 : totalPlayers;

  let spawnPositions: { x: number; z: number }[];

  // Use real spawn points from map metadata when available
  if (mapMetadata && mapMetadata.spawnPoints.length >= spawnCount) {
    let points = [...mapMetadata.spawnPoints];
    if (isShared(sides)) points = placesFor(sides, points);
    // The place that the player chose comes first
    else if (house.startPlace && house.startPlace <= points.length) points.unshift(...points.splice(house.startPlace - 1, 1));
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
  // In observer mode player 0 is only a spectator
  const first = isObserver ? 1 : 0;
  for (const ai of aiPlayers) {
    const at = spawnPositions[ai.playerId - first];
    ai.setBasePosition(at.x, at.z);
  }
  for (let side = first; side < totalPlayers; side++) placeStartBase(ctx, sides[side].prefix, side, spawnPositions[side - first]);
}

/** Where several people play: everybody has the place that was chosen for him, the others get one by chance. */
function placesFor(sides: readonly SideSetup[], points: readonly MapPoint[]): MapPoint[] {
  const free = points.map((_, i) => i + 1);
  const chosen = sides.map(({ startPlace }) => (startPlace && free.includes(startPlace) ? free.splice(free.indexOf(startPlace), 1)[0] : 0));
  return chosen.map(place => points[(place || free.splice(simRng.int(0, free.length - 1), 1)[0]) - 1]);
}

/** The first soldiers and vehicles of a house */
function startingUnits({ units }: GameRules, prefix: string): { soldiers: UnitDef[]; vehicles: UnitDef[] } {
  const starters = [...units.values()].filter(def => def.name.startsWith(prefix) && isForSale(def) && !def.canFly && def.techLevel <= 2);
  return { soldiers: starters.filter(def => def.infantry).slice(0, 3), vehicles: starters.filter(def => !def.infantry).slice(0, 4) };
}

/** The types of all who stand there when a house begins, so that their models can come before the battle */
export function typesAtStart(rules: GameRules, prefix: string): string[] {
  const { soldiers, vehicles } = startingUnits(rules, prefix);
  return [...['ConYard', 'Refinery', 'Factory', 'Barracks', 'SmWindtrap'].map(type => prefix + type), ...[...soldiers, ...vehicles].map(({ name }) => name), 'Harvester', 'Carryall'];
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
  const behind = yard.z - 13;
  build('SmWindtrap', yard.x + 3, behind); // in the usual view beside the yard and not hidden by it
  if (!ctx.leaders.isPerson(owner)) build('SmWindtrap', yard.x - 3, behind);

  const { soldiers, vehicles } = startingUnits(gameRules, prefix);
  const spawn = (def: UnitDef, x: number, z: number) => {
    const at = freeSpot(ctx, x, z, def.infantry, def.size * TILE_SIZE);
    ctx.spawnUnit(world, def.name, owner, at.x, at.z);
  };
  const front = factory.z + 22;
  soldiers.forEach((def, i) => spawn(def, yard.x - 4 + i * 4, front));
  vehicles.forEach((def, i) => spawn(def, yard.x - 8 + i * 5, front + 5));
  if (!refinery) return;
  spawn(gameRules.units.get('Harvester')!, refinery.x, refinery.z + 20);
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
