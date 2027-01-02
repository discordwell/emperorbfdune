import type { GameContext } from '../../core/GameContext';
import type { BuildingDef } from '../../config/BuildingDefs';
import { Health, MoveTarget, Owner, Position, buildingQuery } from '../../core/ECS';
import { TILE_SIZE, worldToTile } from '../../utils/MathUtils';
import { deployMcv, yardOf } from '../Arrivals';
import { FREE, footprintOf, groundsFor, positionOf } from '../BuildingGrid';
import { GameConstants } from '../../utils/Constants';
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
  const site = ctx.leaders.isPerson(Owner.playerId[mcv]) ? nearestRock(ctx, mcv) : null;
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

/** The place with the shortest way to it where the yard and a base fit, or else the yard alone. The rock next to it may lie on a cliff, with the way up at the other end of the map. */
function nearestRock(ctx: GameContext, mcv: number): { x: number; z: number } | null {
  const def = yardOf(ctx, Owner.playerId[mcv]), x = Position.x[mcv], z = Position.z[mcv], from = worldToTile(x, z), mover = ctx.movement.moverOf(mcv);
  if (!def) return null;
  const fp = footprintOf(def), owner = Owner.playerId[mcv];
  // Whoever has a yard wants new ground, and not another one in the base that he has
  const hasYard = buildingQuery(ctx.game.getWorld()).some(eid => Owner.playerId[eid] === owner && Health.current[eid] > 0 && ctx.commands.isYard(eid));
  const largest = hasYard ? largestOf(ctx, def) : null;
  const isGood = (tx: number, tz: number): boolean => largest ? bringsGround(ctx, def, largest, tx, tz, owner) : bearsBase(ctx, def, tx, tz);
  let base: { x: number; z: number } | null = null, yardOnly: { x: number; z: number } | null = null, toBase = Infinity, toYard = Infinity;
  for (let r = 0; r <= LOOKS && r * TILE_SIZE < toBase; r += 2) for (let dz = -r; dz <= r; dz += 2) for (let dx = -r; dx <= r; dx += Math.abs(dz) === r ? 2 : 2 * r) {
    const tx = from.tx + dx, tz = from.tz + dz;
    if (!ctx.buildingGrid.fits(def, tx, tz)) continue;
    const place = positionOf(fp, tx, tz);
    // From there to here: the map of ways to one goal is made once
    const far = ctx.movement.travelDistance(place.x, place.z, x, z, mover);
    if (far < toBase && isGood(tx, tz)) { base = place; toBase = far; }
    if (far < toYard) { yardOnly = place; toYard = far; }
  }
  return base ?? (hasYard ? null : yardOnly);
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

/** The building of this house that needs the most room */
function largestOf({ gameRules }: GameContext, yard: BuildingDef): BuildingDef {
  const size = (def: BuildingDef): number => { const { w, h } = footprintOf(def); return w * h; };
  return [...gameRules.buildings.values()].filter(def => def.house === yard.house && !def.dockable && !def.wall && def.cost > 0 && def.techLevel > 0).reduce((a, b) => size(b) > size(a) ? b : a, yard);
}

/** Does a yard here bring a place for the largest building that the base does not reach yet? */
function bringsGround({ buildingGrid }: GameContext, yard: BuildingDef, largest: BuildingDef, tx: number, tz: number, owner: number): boolean {
  const own = footprintOf(yard), { w, h } = footprintOf(largest), reach = GameConstants.MAX_BUILDING_PLACEMENT_TILE_DIST;
  for (let z = tz - h - reach; z <= tz + own.h + reach; z++) for (let x = tx - w - reach; x <= tx + own.w + reach; x++) {
    const isBeside = x + w <= tx || x >= tx + own.w || z + h <= tz || z >= tz + own.h;
    if (isBeside && buildingGrid.fits(largest, x, z) && !buildingGrid.isNearOwn(largest, x, z, owner)) return true;
  }
  return false;
}
