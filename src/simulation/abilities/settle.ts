import type { GameContext } from '../../core/GameContext';
import type { BuildingDef } from '../../config/BuildingDefs';
import { MoveTarget, Owner, Position } from '../../core/ECS';
import { worldToTile } from '../../utils/MathUtils';
import { deployMcv, yardOf } from '../Arrivals';
import { FREE, footprintOf, groundsFor, positionOf } from '../BuildingGrid';
import { PLAYER } from '../Diplomacy';
import { tell } from './Specials';

/** So far it looks for rock, in tiles */
const LOOKS = 90;
/** A base needs so many free tiles of rock, no farther from the yard than this */
const BASE = 150, BASE_REACH = 11;
/** So near to its goal, in world units, it has arrived, and an order to this place is still the same order */
const THERE = 8;

/** An MCV unpacks here. A person's drives to the nearest rock for a base where there is no room, and unpacks there: he need not know the ground. */
export function settle(ctx: GameContext, mcv: number): void {
  ctx.specials.settling.delete(mcv);
  if (deployMcv(ctx, mcv)) return;
  const site = Owner.playerId[mcv] === PLAYER ? nearestRock(ctx, mcv) : null;
  if (!site) { tell('noRoom', mcv); return; }
  ctx.commands.execute({ type: 'move', eids: [mcv], ...site });
  ctx.specials.settling.set(mcv, site);
  tell('settling', mcv);
}

export function updateSettling(ctx: GameContext): void {
  for (const [mcv, site] of ctx.specials.settling) {
    const isNear = (x: number, z: number): boolean => Math.hypot(x - site.x, z - site.z) < THERE;
    if (MoveTarget.active[mcv] === 1 && isNear(MoveTarget.x[mcv], MoveTarget.z[mcv])) continue;
    // Stopped, sent elsewhere, or there
    ctx.specials.settling.delete(mcv);
    if (MoveTarget.active[mcv] !== 1 && isNear(Position.x[mcv], Position.z[mcv]) && !deployMcv(ctx, mcv)) tell('noRoom', mcv);
  }
}

/** The nearest place it can drive to where the yard and a base fit, or else the yard alone. */
function nearestRock(ctx: GameContext, mcv: number): { x: number; z: number } | null {
  const def = yardOf(ctx, Owner.playerId[mcv]), x = Position.x[mcv], z = Position.z[mcv], from = worldToTile(x, z);
  if (!def) return null;
  const fp = footprintOf(def);
  let yardOnly: { x: number; z: number } | null = null;
  for (let r = 0; r <= LOOKS; r += 2) for (let dz = -r; dz <= r; dz += 2) for (let dx = -r; dx <= r; dx += Math.abs(dz) === r ? 2 : 2 * r) {
    const tx = from.tx + dx, tz = from.tz + dz;
    if (!ctx.buildingGrid.fits(def, tx, tz)) continue;
    const place = positionOf(fp, tx, tz);
    if (!ctx.movement.canReach(x, z, place.x, place.z)) continue;
    if (bearsBase(ctx, def, tx, tz)) return place;
    yardOnly ??= place;
  }
  return yardOnly;
}

function bearsBase({ terrain, buildingGrid }: GameContext, def: BuildingDef, tx: number, tz: number): boolean {
  const ground = groundsFor(def);
  let free = 0;
  for (let z = tz - BASE_REACH; z <= tz + BASE_REACH; z++) for (let x = tx - BASE_REACH; x <= tx + BASE_REACH; x++) {
    const isOnMap = x >= 0 && z >= 0 && x < terrain.getMapWidth() && z < terrain.getMapHeight();
    if (isOnMap && ground.has(terrain.getTerrainType(x, z)) && buildingGrid.cellAt(x, z) === FREE) free++;
  }
  return free >= BASE;
}
