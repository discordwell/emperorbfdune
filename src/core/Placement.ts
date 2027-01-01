/**
 * Finds a free place for a unit or building that appears on the map, the way
 * the original does: the wanted tile if it is free, else the first free one
 * in growing square rings around it. A squad put on one spot so stands as a
 * tight block instead of a single pile.
 */
import type { GameContext } from './GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import type { UnitDef } from '../config/UnitDefs';
import { Body, Health, Position, UnitType, buildingQuery, unitQuery } from './ECS';
import { FREE, SOLID, footprintOf, groundsFor, originOf, positionOf } from '../simulation/BuildingGrid';
import { tileToWorld, worldToTile } from '../utils/MathUtils';

interface Tile { tx: number; tz: number }
interface Point { x: number; z: number }

/** `margin`: tiles around a building that must be free of others, so that a lane stays open. */
export function findFreePlace(ctx: GameContext, typeName: string, x: number, z: number, turns = 0, margin = 0): Point | null {
  ctx.buildingGrid.update(ctx.game.getWorld());
  const building = ctx.gameRules.buildings.get(typeName), unit = ctx.gameRules.units.get(typeName);
  if (building) return placeForBuilding(ctx, building, x, z, turns, margin);
  return unit ? placeForUnit(ctx, unit, x, z) : null;
}

function placeForUnit(ctx: GameContext, unit: UnitDef, x: number, z: number): Point | null {
  const at = worldToTile(x, z);
  if (unit.canFly) return tileToWorld(at.tx, at.tz);
  const canStand = groundTest(ctx, unit), inWalls = wallTest(ctx);
  const isFree = (tile: Tile, open: (one: Tile) => boolean) => tilesOf(unit.size, tile).every(one => canStand(one) && ctx.buildingGrid.cellAt(one.tx, one.tz) !== SOLID && open(one));
  const place = search(ctx, at, tile => isFree(tile, one => !inWalls(one))) ?? search(ctx, at, tile => isFree(tile, () => true));
  return place && tileToWorld(place.tx, place.tz);
}

function placeForBuilding(ctx: GameContext, def: BuildingDef, x: number, z: number, turns: number, margin: number): Point | null {
  const fp = footprintOf(def, turns), canStand = groundTest(ctx, def);
  const place = search(ctx, originOf(fp, x, z), ({ tx, tz }) => {
    for (let row = -margin; row < fp.h + margin; row++) for (let column = -margin; column < fp.w + margin; column++) {
      const isInside = row >= 0 && row < fp.h && column >= 0 && column < fp.w;
      if (isInside && fp.cells[row * fp.w + column] === FREE) continue;
      const tile = { tx: tx + column, tz: tz + row };
      if (ctx.buildingGrid.cellAt(tile.tx, tile.tz) !== FREE || (isInside && !canStand(tile))) return false;
    }
    return true;
  });
  return place && positionOf(fp, place.tx, place.tz);
}

/** Is this tile between the walls of a building? A leech that stood in a corner of the Great Hall ate it up, and nobody saw it. */
function wallTest(ctx: GameContext): (tile: Tile) => boolean {
  const houses = [...buildingQuery(ctx.game.getWorld())].filter(eid => Health.current[eid] > 0);
  return ({ tx, tz }) => {
    const { x, z } = tileToWorld(tx, tz);
    return houses.some(eid => Math.abs(x - Position.x[eid]) < Body.halfX[eid] && Math.abs(z - Position.z[eid]) < Body.halfZ[eid]);
  };
}

/** Is this tile on the map, of a ground that bears it, and is nobody there? */
function groundTest(ctx: GameContext, def: BuildingDef | UnitDef): (tile: Tile) => boolean {
  const { terrain, typeRegistry, gameRules } = ctx;
  const width = terrain.getMapWidth(), height = terrain.getMapHeight(), ground = groundsFor(def), taken = new Set<number>();
  for (const eid of unitQuery(ctx.game.getWorld())) {
    if (Health.current[eid] <= 0 || Position.x[eid] < 0 || ctx.movement.isFlyer(eid)) continue;
    const size = gameRules.units.get(typeRegistry.unitTypeNames[UnitType.id[eid]] ?? '')?.size ?? 1;
    for (const { tx, tz } of tilesOf(size, worldToTile(Position.x[eid], Position.z[eid]))) taken.add(tz * width + tx);
  }
  return ({ tx, tz }) => tx >= 1 && tz >= 1 && tx < width - 1 && tz < height - 1
    && ground.has(terrain.getTerrainType(tx, tz)) && !taken.has(tz * width + tx);
}

/** An infantryman stands on one tile, a tank on two by two, a harvester on three by three. */
function tilesOf(size: number, { tx, tz }: Tile): Tile[] {
  const wide = Math.max(1, Math.min(3, size)), first = -Math.floor((wide - 1) / 2);
  return Array.from({ length: wide * wide }, (_, i) => ({ tx: tx + first + i % wide, tz: tz + first + Math.floor(i / wide) }));
}

function search({ terrain }: GameContext, from: Tile, isFree: (place: Tile) => boolean): Tile | null {
  for (let r = 0; r <= Math.max(terrain.getMapWidth(), terrain.getMapHeight()); r++) {
    for (const [dx, dz] of ring(r)) {
      const place = { tx: from.tx + dx, tz: from.tz + dz };
      if (isFree(place)) return place;
    }
  }
  return null;
}

/** Ring r around the middle, in the original's order: down the left side, along the top, down the right, back along the bottom. */
function* ring(r: number): Generator<[number, number]> {
  if (r === 0) { yield [0, 0]; return; }
  for (let dx = r - 1; dx > -r; dx--) yield [dx, r];
  for (let dz = r; dz > -r; dz--) yield [-r, dz];
  for (let dx = -r; dx < r; dx++) yield [dx, -r];
  for (let dz = -r; dz <= r; dz++) yield [r, dz];
}
