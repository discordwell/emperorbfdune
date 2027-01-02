/** The numbers that the page has of every unit, building and shot, as the rules have them: whole rows, after each step. */
import { COMPONENTS, Selectable } from '../core/ECS';
import type { Numbers } from '../core/save/StateImage';
import type { GameContext } from '../core/GameContext';

type Row = (ctx: GameContext) => Numbers;

/** Who is chosen is the page's own affair. */
const COMPONENT_ROWS = Object.values(COMPONENTS).filter(store => store !== Selectable)
  .flatMap(store => Object.keys(store).map(field => (): Numbers => (store as unknown as Record<string, Numbers>)[field]));

const FIGHTER_ROWS = [
  'loadout', 'serial', 'building', 'infantry', 'flies', 'deployed', 'hidden', 'foundBy', 'idle', 'replica', 'aboard', 'onRock', 'crawlsFor', 'berserkFor',
] as const;
const COMBAT_ROWS = ['engaged', 'stance', 'hasPost', 'postX', 'postZ'] as const;

/** By the number of the unit or building. They are asked for anew each time: a system may have got longer ones, or the engine in Rust its own. */
export const BY_ENTITY: readonly Row[] = [
  ...COMPONENT_ROWS,
  ...FIGHTER_ROWS.map((name): Row => ctx => ctx.combatSystem.fighters[name]),
  ...COMBAT_ROWS.map((name): Row => ctx => ctx.combatSystem[name]),
  ctx => ctx.movement['kind'],
  ctx => ctx.movement['lingers'],
];

const SHOT_ROWS = ['serial', 'x', 'y', 'z', 'vx', 'vz', 'toX', 'toY', 'toZ', 'age', 'life', 'owner', 'target'] as const;

/** By the place of a shot in the list of those that fly */
export const BY_SHOT: readonly Row[] = SHOT_ROWS.map((name): Row => ctx => ctx.combatSystem.shots[name]);

/** By cells of the map: what each side sees */
export const BY_CELL: readonly Row[] = (['seen', 'seenOnRock', 'explored'] as const).map((name): Row => ctx => ctx.combatSystem.sight[name]);
