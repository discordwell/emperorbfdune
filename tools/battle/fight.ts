/**
 * The fight by which the engines are compared (engines.mjs, docs/ENGINE.md): the melee of five sides, and around it what goes on
 * in every battle, a refinery with four harvesters for each side and one crawling worm. No computer player thinks, and neither
 * weather nor crates come by themselves.
 */
import { TILE_SIZE } from '../../src/utils/MathUtils';
import { freeSpot } from '../../src/simulation/Doors';
import type { GameContext } from '../../src/core/GameContext';
import type { Skirmish } from './battle';
import { melee } from './melee';

const HARVESTERS = 4;
/** So many steps the harvesters work alone, until they are spread over field, road and refinery */
export const PEACE = 1500;

export const FIGHT: Skirmish = { map: 'M29', seed: 1, unitCap: 1000, person: 'AT', players: ['HK', 'OR', 'AT', 'HK'].map(prefix => ({ prefix, difficulty: 'hard' })), start: 'empty' };

/** Call the result before each step. It returns how many live now. */
export function fight(ctx: GameContext, living: number): () => number {
  ctx.victorySystem.setEnabled(false);
  ctx.sandwormSystem.wild = false;
  (ctx.sandstorm as unknown as { wait: number }).wait = Infinity;
  (ctx.crates as unknown as { random: number }).random = Infinity;
  [ctx.house, ...ctx.opponents].forEach(({ prefix }, side) => settle(ctx, prefix, side));
  const fighting = melee(ctx, living);
  return () => {
    if (ctx.game.getTickCount() < PEACE) return 0;
    if (ctx.sandwormSystem.getWorms().length === 0) ctx.sandwormSystem.sendCrawler(ctx);
    return fighting();
  };
}

/** A refinery by the spice that lies nearest to the start place of a side, with its harvesters before it */
function settle(ctx: GameContext, prefix: string, side: number): void {
  const world = ctx.game.getWorld(), spice = spiceNear(ctx, ctx.mapMetadata!.spawnPoints[side]), def = ctx.gameRules.buildings.get(`${prefix}Refinery`)!;
  ctx.buildingGrid.update(world);
  const at = ctx.buildingGrid.findSite(def, spice.x * TILE_SIZE, spice.z * TILE_SIZE, null)!;
  ctx.spawnBuilding(world, def.name, side, at.x, at.z);
  ctx.buildingGrid.update(world);
  for (let n = 0; n < HARVESTERS; n++) {
    const spot = freeSpot(ctx, at.x + (n - 1.5) * 8, at.z + 20, false, 4);
    ctx.spawnUnit(world, 'Harvester', side, spot.x, spot.z);
  }
}

/** In tiles, as the start places are */
function spiceNear({ terrain }: GameContext, from: { x: number; z: number }): { x: number; z: number } {
  let best = from, least = Infinity;
  for (let z = 0; z < terrain.getMapHeight(); z++) for (let x = 0; x < terrain.getMapWidth(); x++) {
    const far = Math.hypot(x - from.x, z - from.z);
    if (far < least && terrain.getSpice(x, z) > 0) { best = { x, z }; least = far; }
  }
  return best;
}
