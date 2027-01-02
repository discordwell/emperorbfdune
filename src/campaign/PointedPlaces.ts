/** The places that a mission points at, for as long as the player is shown them. What moves (a convoy, a patrol) is followed. */
import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, unitQuery } from '../core/ECS';
import { spotOf } from './goals/Look';
import { HOSTILE, PLAYER } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';

export interface Place {
  x: number;
  z: number;
  /** The side made by the script that is meant; null for a place on the ground */
  side: number | null;
  /** What the script has just put there */
  who?: 'Reinforcements' | 'Enemies';
  /** In steps */
  until: number;
}

const SHOWN_STEPS = 90 * 25;
/** So many steps after the script pointed there it has said whose enemies they are whom it has just made */
const SETTLED = 25;
/** Two places this near are one */
const SAME = 8 * TILE_SIZE;
const MOST = 3;
/** World units round a place in which units belong together */
const GROUP = 12 * TILE_SIZE;

/** The mission points at a place on the map, or at somebody who stands there. */
export function pointAt(ctx: GameContext, at: { x: number; z: number }): void {
  // Nobody is left of the side whose place was asked for
  if (at.x <= 0 && at.z <= 0) return;
  // A goal has its own mark, which goes along with whoever is meant: an arrow stayed where the Duke had stood
  if (ctx.mission?.goals.marks.some(({ target }) => { const { x, z } = spotOf(target); return Math.hypot(x - at.x, z - at.z) < TILE_SIZE; })) return;
  // A convoy that has just come in stands around the place that is pointed at: the arrow stayed at the edge of the map when it drove on
  const away = (eid: number): number => Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z);
  const [meant] = [...unitQuery(ctx.game.getWorld())].filter(eid => isStranger(ctx, Owner.playerId[eid]) && Health.current[eid] > 0 && away(eid) < SAME).sort((a, b) => away(a) - away(b));
  ctx.report.pointAt({ x: at.x, z: at.z, side: meant === undefined ? null : Owner.playerId[meant], who: whoCame(ctx, at), until: ctx.game.getTickCount() + SHOWN_STEPS });
}

/** Yellow arrows came and went without a word: scripts point at where they have just made units, the player's own or those that come for him. */
function whoCame(ctx: GameContext, at: { x: number; z: number }): Place['who'] {
  const there = [...unitQuery(ctx.game.getWorld())].filter(eid => Health.current[eid] > 0 && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < GROUP);
  const enemies = there.filter(eid => ctx.diplomacy.isEnemy(PLAYER, Owner.playerId[eid])).length, own = there.filter(eid => Owner.playerId[eid] === PLAYER || ctx.diplomacy.isFriend(PLAYER, Owner.playerId[eid])).length;
  return enemies > own ? 'Enemies' : own > 0 ? 'Reinforcements' : undefined;
}

/** A side that a script made, neither a house nor the map's own. */
const isStranger = (ctx: GameContext, side: number): boolean => side !== PLAYER && side >= ctx.totalPlayers && side < HOSTILE;

/** Adds a place, or renews one that is shown already. */
export function addPlace(places: readonly Place[], place: Place): Place[] {
  const old = places.findIndex(p => (place.side !== null && p.side === place.side) || Math.hypot(p.x - place.x, p.z - place.z) < SAME);
  return [...places.filter((_, i) => i !== old), place].slice(-MOST);
}

/** What is still to be shown, each place where those are now who are meant. */
export function placesNow(ctx: GameContext, places: readonly Place[]): Place[] {
  const tick = ctx.game.getTickCount();
  return places.filter(place => place.until > tick).flatMap(place => {
    if (place.side === null) return [place.who || tick > place.until - SHOWN_STEPS + SETTLED ? place : { ...place, who: whoCame(ctx, place) }];
    const at = nearestOf(ctx, place.side, place);
    return at ? [{ ...place, ...at }] : [];
  });
}

/** Null: nobody of them is left. */
function nearestOf(ctx: GameContext, side: number, to: { x: number; z: number }): { x: number; z: number } | null {
  let nearest = -1, best = Infinity;
  for (const eid of unitQuery(ctx.game.getWorld())) {
    if (Owner.playerId[eid] !== side || Health.current[eid] <= 0 || Position.x[eid] < 0) continue;
    const distance = Math.hypot(Position.x[eid] - to.x, Position.z[eid] - to.z);
    if (distance < best) { nearest = eid; best = distance; }
  }
  return nearest < 0 ? null : { x: Position.x[nearest], z: Position.z[nearest] };
}
