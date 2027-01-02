import type { GameContext } from '../../core/GameContext';
import { Owner, Position, unitQuery } from '../../core/ECS';
import { TerrainType } from '../../rendering/TerrainRenderer';
import { GameConstants } from '../../utils/Constants';
import { TILE_SIZE, worldToTile } from '../../utils/MathUtils';
import type { Fighters } from '../combat/Fighters';
import { tell } from './Specials';

/** Small movements do not give a hidden unit away. */
const SNEAKS = 2 * TILE_SIZE;
/** From how near units without `UnstealthRange` find somebody. */
const FOUND_BY_MEN = 2.5 * TILE_SIZE, FOUND_BY_OTHERS = 1.5 * TILE_SIZE;
const LOOK_EVERY = 6;
/**
 * After a shot. In rules.txt it is 10 steps: one Fremen then shot a whole platoon that stood still, man by man, and nobody could answer.
 * Three seconds are enough for those around to hit back, and for him to get away when nobody is near.
 */
const SEEN_AFTER_SHOT = 75;

/** Who can hide: some always, some when they stand still, Dust Scouts in the bowls of dust, snipers of the third rank. */
function hides(ctx: GameContext, f: Fighters, eid: number): 'always' | 'still' | null {
  const def = f.of(eid).unit!;
  if (def.stealthMoving || ctx.specials.veiled.has(eid)) return 'always';
  if (f.rank(eid).stealth) return 'still';
  if (!def.dustScout) return null;
  const tile = worldToTile(Position.x[eid], Position.z[eid]);
  return ctx.terrain.getTerrainType(tile.tx, tile.tz) === TerrainType.Dunes ? 'still' : null;
}

export function updateStealth(ctx: GameContext, tick: number): void {
  const { combatSystem: combat, specials } = ctx, f = combat.fighters;
  for (const [eid, { until }] of specials.exposed) if (tick >= until) specials.exposed.delete(eid);
  for (const eid of unitQuery(ctx.game.getWorld())) {
    if (!f.lives(eid)) continue;
    const how = hides(ctx, f, eid);
    if (!how) {
      if (f.hidden[eid]) show(ctx, eid);
      continue;
    }
    let at = specials.stillness.get(eid);
    if (!at) specials.stillness.set(eid, at = { x: Position.x[eid], z: Position.z[eid], still: 0 });
    const strayed = Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z);
    if (strayed > (f.hidden[eid] ? SNEAKS : 0.3)) { at.x = Position.x[eid]; at.z = Position.z[eid]; at.still = 0; } else at.still++;
    const quiet = tick - combat.firedAt[eid] > SEEN_AFTER_SHOT;
    const hidden = quiet && !specials.exposed.has(eid) && !f.replica[eid] && (how === 'always' || at.still >= (f.hidden[eid] ? 1 : GameConstants.STEALTH_DELAY));
    if (hidden && !f.hidden[eid]) { f.hidden[eid] = 1; f.foundBy[eid] = 0; at.x = Position.x[eid]; at.z = Position.z[eid]; tell('hidden', eid); }
    else if (!hidden && f.hidden[eid]) show(ctx, eid);
    if (f.hidden[eid] && (tick + eid) % LOOK_EVERY === 0) f.foundBy[eid] = finders(ctx, f, eid);
  }
}

function show(ctx: GameContext, eid: number): void {
  ctx.combatSystem.fighters.hidden[eid] = 0;
  const at = ctx.specials.stillness.get(eid);
  if (at) at.still = 0;
  tell('shown', eid);
}

/** A bit for each other side that has somebody or something near enough to notice. */
function finders(ctx: GameContext, f: Fighters, eid: number): number {
  const x = Position.x[eid], z = Position.z[eid], owner = Owner.playerId[eid];
  let bits = 0;
  const count = ctx.combatSystem.nearby.units(x, z, 11, found);
  for (let i = 0; i < count; i++) {
    const other = found[i];
    if (Owner.playerId[other] === owner || !f.lives(other)) continue;
    const { unit } = f.of(other);
    const range = Math.max((unit?.unstealthRange ?? 0) * TILE_SIZE, unit?.infantry ? FOUND_BY_MEN : FOUND_BY_OTHERS);
    if (f.gapTo(x, z, other) < range) bits |= 1 << Owner.playerId[other];
  }
  for (const other of ctx.combatSystem.nearby.buildings) {
    if (!f.lives(other)) continue;
    const range = f.of(other).building!.unstealthRange * TILE_SIZE;
    if (range > 0 && Owner.playerId[other] !== owner && f.gapTo(x, z, other) < range) bits |= 1 << Owner.playerId[other];
  }
  return bits;
}
const found = new Int32Array(256);
