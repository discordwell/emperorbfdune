/** Where things are and where they come in, as mission scripts ask for it. Nothing here is random. */
import type { GameContext } from '../../../core/GameContext';
import { BuildingType, Health, Owner, Position, UnitType, buildingQuery, unitQuery } from '../../../core/ECS';
import { TILE_SIZE } from '../../../utils/MathUtils';
import type { TokPos } from './TokTypes';

const NOWHERE: TokPos = { x: 0, z: 0 };

const distance = (a: TokPos, b: TokPos) => Math.hypot(a.x - b.x, a.z - b.z);
const world = (tile: { x: number; z: number }): TokPos => ({ x: tile.x * TILE_SIZE, z: tile.z * TILE_SIZE });

export function placeOf(eid: number): TokPos {
  return { x: Position.x[eid], z: Position.z[eid] };
}

/**
 * Where a side is: one object of it, never an average. Its construction yard,
 * else its first building, its first MCV, its first unit.
 */
export function sidePosition(ctx: GameContext, side: number): TokPos {
  const { buildingTypeNames, unitTypeNames } = ctx.typeRegistry;
  const own = (query: ArrayLike<number>) => Array.from(query)
    .filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0 && Position.x[eid] >= 0).sort((a, b) => a - b);
  const buildings = own(buildingQuery(ctx.game.getWorld()));
  const yard = buildings.find(eid => buildingTypeNames[BuildingType.id[eid]]?.endsWith('ConYard'));
  if (yard !== undefined) return placeOf(yard);
  // The scenery of a script-made side does not count as its place
  const housed = buildings.find(eid => side < ctx.totalPlayers || ctx.gameRules.buildings.get(buildingTypeNames[BuildingType.id[eid]] ?? '')?.house !== 'Incidental');
  if (housed !== undefined) return placeOf(housed);
  const units = own(unitQuery(ctx.game.getWorld()));
  const first = units.find(eid => unitTypeNames[UnitType.id[eid]] === 'MCV') ?? units[0];
  return first === undefined ? NOWHERE : placeOf(first);
}

export function entrances(ctx: GameContext): TokPos[] {
  return (ctx.mapMetadata?.entrances ?? []).map(world);
}

function best(places: TokPos[], score: (place: TokPos) => number): TokPos | undefined {
  let found: TokPos | undefined, top = -Infinity;
  for (const place of places) {
    const s = score(place);
    if (s > top) { found = place; top = s; }
  }
  return found;
}

export function entranceNear(ctx: GameContext, to: TokPos): TokPos {
  return best(entrances(ctx), e => -distance(e, to)) ?? NOWHERE;
}

export function entranceFar(ctx: GameContext, from: TokPos): TokPos {
  return best(entrances(ctx), e => distance(e, from)) ?? NOWHERE;
}

/** The way in for strangers: far from the player and from his enemy, and never the doorstep of either. */
export function neutralEntrance(ctx: GameContext, enemySide: number, alsoFarFrom?: TokPos): TokPos {
  const player = sidePosition(ctx, 0), enemy = sidePosition(ctx, enemySide);
  const all = entrances(ctx);
  const doorsteps = [entranceNear(ctx, player), entranceNear(ctx, enemy), ...(alsoFarFrom ? [entranceNear(ctx, alsoFarFrom)] : [])];
  const open = all.filter(e => !doorsteps.some(d => distance(d, e) < 1));
  if (open.length === 0) return entranceFar(ctx, player);
  return best(open, e => Math.sqrt(distance(e, player)) + Math.sqrt(distance(e, enemy))
    + (alsoFarFrom ? Math.sqrt(distance(e, alsoFarFrom)) : 0))!;
}

export function scriptPoint(ctx: GameContext, number: number): TokPos {
  const point = ctx.mapMetadata?.scriptPoints[number - 1];
  return point ? world(point) : NOWHERE;
}

/** The start position a side was given when the battle was set up: it stays there whatever becomes of the base. */
export function basePoint(ctx: GameContext, side: number): TokPos {
  return ctx.startPositions[side] ?? sidePosition(ctx, side);
}

/** Of the base positions nobody started from, the one farthest from all who did. */
export function unusedBasePoint(ctx: GameContext): TokPos {
  const starts = ctx.startPositions;
  const free = (ctx.mapMetadata?.spawnPoints ?? []).map(world).filter(p => !starts.some(s => distance(s, p) < 1));
  return best(free, p => starts.reduce((sum, s) => sum + distance(p, s), 0)) ?? starts[starts.length - 1] ?? NOWHERE;
}
