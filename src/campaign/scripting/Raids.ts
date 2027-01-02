/** What mission scripts send against the player: fewer men where the difficulty says so, and he is told of them in time. */
import type { GameContext } from '../../core/GameContext';
import { termsOf } from '../../ai/Skill';
import { Owner, UnitType, hasComponent } from '../../core/ECS';
import { PLAYER } from '../../simulation/Diplomacy';
import { directionOf } from '../../utils/Compass';
import { clock, finalTerms } from './tok/ScriptFunctions';
import { sidePosition } from './tok/ScriptPlaces';
import { vanish } from './SideOrders';

/** Somebody who is about to march on the player; without `eid` the script has not made him yet */
export interface Coming { eid?: number; type: string; x: number; z: number }

/** So many are an army, and he has to call his own men home or train more; fewer are raiders, and still fewer are not worth a word */
export const ARMY = 20, RAIDERS = 8;
/** Ticks before they set out at which he is told of them */
export const ARMY_TOLD = 3000;
const RAIDERS_TOLD = 750;

/**
 * Of the men whom a script has just made and never asks for again, a share stays
 * away. Whoever has a name in the script (the convoy, the general, the saboteur)
 * always comes, and so do the troops that stand on the map from the beginning.
 */
export function thinRaids(ctx: GameContext, made: number[]): void {
  const foes = made.filter(eid => eid >= 0 && hasComponent(ctx.game.getWorld(), UnitType, eid) && ctx.diplomacy.isEnemy(Owner.playerId[eid], PLAYER)), come = new Set(raiders(ctx, foes));
  for (const eid of foes) if (!come.has(eid)) vanish(eid);
}

/** Those of them who come */
export const raiders = <T>(ctx: GameContext, men: T[]): T[] => thinned(men, termsOf(ctx).raids);

/** In the final battles the army that comes first is smaller: nobody has held out against all of it while he still built his base. */
export function thinArmy(ctx: GameContext, men: number[]): void {
  const come = new Set(thinned(men, finalTerms(ctx)?.firstArmy ?? 1));
  for (const eid of men) if (!come.has(eid)) vanish(eid);
}

/** Evenly through the list, so that the mixture stays */
const thinned = <T>(men: T[], share: number): T[] => men.filter((_, i) => Math.floor((i + 1) * share) > Math.floor(i * share));

/** Says where they gather, when there are enough of them and it is time. Returns from where they come, or null when there is nothing to tell. */
export function foretell(ctx: GameContext, men: Coming[], left: number, isKnown: boolean): string | null {
  const { warnings } = termsOf(ctx), isArmy = men.length >= ARMY;
  if (warnings === 'nothing' || men.length < RAIDERS || left > (isArmy ? ARMY_TOLD : RAIDERS_TOLD)) return null;
  const base = sidePosition(ctx, PLAYER), middle = { x: average(men.map(({ x }) => x)), z: average(men.map(({ z }) => z)) };
  const from = directionOf(middle.x - base.x, middle.z - base.z);
  if (isKnown) return from;
  const onFoot = men.filter(({ type }) => ctx.gameRules.units.get(type)?.infantry).length, who = warnings === 'where' ? '' : `, ${onFoot} infantry and ${men.length - onFoot} vehicles,`;
  const text = isArmy ? `An army gathers in the ${from}${who} and marches on us in ${clock(left / 25)}` : `Raiders gather in the ${from}${who} and come in ${clock(left / 25)}`;
  ctx.report.say({ key: 'AttackGathers', silent: true, text: `Mentat : ${text}.` });
  const there = men.find(({ eid }) => eid !== undefined)?.eid;
  ctx.report.pointAt({ ...middle, side: there === undefined ? null : Owner.playerId[there], who: 'Enemies', until: ctx.game.getTickCount() + left });
  return from;
}

const average = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
