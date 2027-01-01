/**
 * What some mission scripts leave unsaid, in our own words: what the clock at the top counts down to, and what has to be
 * done first. A script only shows a number, and when it came to nothing the battle was lost "all of a sudden".
 */
import type { GameContext } from '../core/GameContext';
import { BuildingType, Health, Owner, Position, buildingQuery } from '../core/ECS';
import { PLAYER } from '../simulation/Diplomacy';
import { directionOf } from '../utils/Compass';
import type { SideHouse } from './Battle';
import { pointAt } from './PointedPlaces';
import { sidePosition } from './scripting/tok/ScriptPlaces';

export interface ClockMeaning {
  /** "... in 5:00" */
  counts: string;
  /** Said when the time is up and the battle goes on */
  after?: string;
}

const WORM: ClockMeaning = { counts: 'The Emperor Worm wakes' };
const CARRYALLS: ClockMeaning = { counts: 'The Carryalls are out of reach' }, LANDING: ClockMeaning = { counts: 'Hold the Outpost: Carryalls land' };

/** By script, in small letters, and the variable of it that is shown */
const CLOCKS: Record<string, Record<number, ClockMeaning>> = {
  'ordos homeworld defense': {
    104: { counts: 'Attack on the Great Hall', after: 'Transports full of explosives drive at the Great Hall now, one after the other. Shoot them on the way: they blow up beside whoever they reach.' },
  },
  'hhk heighliner mission': { 29: { counts: 'The ship leaves' } },
  atendmission: { 72: WORM }, hkendmission: { 68: WORM }, orendmission: { 68: WORM },
  atp1m19gn: { 34: CARRYALLS, 35: LANDING }, hkp1m18gn: { 28: CARRYALLS, 29: LANDING }, orp1m16gn: { 37: CARRYALLS, 38: LANDING },
  hkp2m12sm: { 12: { counts: 'The bomb on the Harvester goes off' } },
};

export const clockMeaning = (script: string, slot: number): ClockMeaning | undefined => CLOCKS[script.toLowerCase()]?.[slot];

/** The numbers that the texts about new allies carry */
const ALLIES: Record<string, SideHouse> = { 1: 'FR', 2: 'SA', 3: 'IX', 4: 'TL' };

/** "They will ally with us" is no news when they have done so long ago. */
export function isOldNews(ctx: GameContext, key: string): boolean {
  const number = /^(?:AT|HK|OR)allygain(\d)$/i.exec(key)?.[1];
  return number !== undefined && (ctx.mission?.battle.player.allies?.includes(ALLIES[number]) ?? false);
}

interface FirstTask { /** The script's own time: the player has the controls by then */ tick: number; /** `way`: in which direction it lies */ text(way: string): string; /** The building that is meant */ building: string }

const FIRST_TASKS: Record<string, FirstTask> = {
  'ordos homeworld defense': { tick: 900, building: 'ORConYard', text: way => `First take our Construction Yard and Factory in the ${way} back: send an engineer into each. The arrow shows the way.` },
};

/** Says at its moment what has to be done first, and points there. */
export function sayFirstTask(ctx: GameContext, script: string, tick: number): void {
  const task = FIRST_TASKS[script.toLowerCase()];
  if (!task || tick !== task.tick) return;
  const { buildingTypeNames } = ctx.typeRegistry;
  const eid = buildingQuery(ctx.game.getWorld()).find(one => buildingTypeNames[BuildingType.id[one]] === task.building && Health.current[one] > 0 && Owner.playerId[one] !== PLAYER);
  if (eid === undefined) return; // who is that quick needs no advice
  const at = { x: Position.x[eid], z: Position.z[eid] }, home = sidePosition(ctx, PLAYER);
  ctx.report.say({ key: '', text: `Mentat : ${task.text(directionOf(at.x - home.x, at.z - home.z))}`, silent: true });
  pointAt(ctx, at);
}
