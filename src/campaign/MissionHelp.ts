/**
 * What some mission scripts leave unsaid, in our own words: what the clock at the top counts down to, and who is meant.
 * A script only shows a number, and when it came to nothing the battle was lost "all of a sudden".
 * What has to be done in the missions of the story stands in goals/StoryGoals.ts.
 */
import type { GameContext } from '../core/GameContext';
import { Health, Position, UnitType, unitQuery } from '../core/ECS';
import { termsOf } from '../ai/Skill';
import type { SideHouse } from './Battle';
import type { MissionMessage } from './CampaignData';
import { pointAt } from './PointedPlaces';

export interface ClockMeaning {
  /** "... in 5:00" */
  counts: string;
  /** Said when the time is up and the battle goes on */
  after?: string;
  /** Why the script makes the time shorter all at once */
  sooner?: string;
}

const WORM: ClockMeaning = { counts: 'The Emperor Worm wakes' };
const CARRYALLS: ClockMeaning = { counts: 'The Carryalls are out of reach' }, LANDING: ClockMeaning = { counts: 'Hold the Outpost: Carryalls land' };

/** By script, in small letters, and the variable of it that is shown */
const CLOCKS: Record<string, Record<number, ClockMeaning>> = {
  'ordos homeworld defense': {
    104: { counts: 'Explosives set out for the Great Hall', sooner: 'The Tleilaxu have seen your men at the Great Hall', after: 'Transports full of explosives drive at the Great Hall now, one after the other. Shoot them on the way: they blow up beside whoever they reach.' },
  },
  'hhk heighliner mission': { 29: { counts: 'The ship leaves' } },
  atendmission: { 72: WORM }, hkendmission: { 68: WORM }, orendmission: { 68: WORM },
  atp1m19gn: { 34: CARRYALLS, 35: LANDING }, hkp1m18gn: { 28: CARRYALLS, 29: LANDING }, orp1m16gn: { 37: CARRYALLS, 38: LANDING },
  hkp2m12sm: { 12: { counts: 'The bomb on the Harvester goes off' } },
};

/**
 * What a script makes whole again at this tick, by script and the variable of the object. Until then the player has no way to
 * it, so it neither falls nor is he alarmed: the Great Hall was told three times to be lost, and then stood as new.
 */
const KEPT: Record<string, { slot: number; until: number }> = { 'ordos homeworld defense': { slot: 106, until: 5000 } };

export const isKept = (script: string, slot: number, tick: number): boolean => { const kept = KEPT[script.toLowerCase()]; return kept?.slot === slot && tick < kept.until; };

export const clockMeaning = (script: string, slot: number): ClockMeaning | undefined => CLOCKS[script.toLowerCase()]?.[slot];

/** The numbers that the texts about new allies carry */
const ALLIES: Record<string, SideHouse> = { 1: 'FR', 2: 'SA', 3: 'IX', 4: 'TL' };

/** "They will ally with us" is no news when they have done so long ago. */
export function isOldNews(ctx: GameContext, key: string): boolean {
  const number = /^(?:AT|HK|OR)allygain(\d)$/i.exec(key)?.[1];
  return number !== undefined && (ctx.mission?.battle.player.allies?.includes(ALLIES[number]) ?? false);
}

/** Lines that cannot wait until the others have been read: there is a bomb on its way to the base */
const WARNINGS: readonly string[] = ['ATP2D11SMe', 'HKP2D12SMe'];

export const inTime = (line: MissionMessage): MissionMessage => (WARNINGS.includes(line.key) ? { ...line, urgent: true } : line);
/** The script tells of the Guild's sixteen only when they march, and they do as soon as one man comes near them, in the middle of the map. In the second minute nobody has gone there yet */
const GUILD = { tick: 2250, text: 'The Guild holds the middle of the map. Its army attacks when our men come near.' };
const IN_TIME: Record<string, typeof GUILD> = { atendmission: GUILD, hkendmission: GUILD, orendmission: GUILD };

/** Says what a person has to know before it is too late, where the difficulty tells anything. */
export function tellInTime(ctx: GameContext, script: string | null, tick: number): void {
  const line = IN_TIME[script?.toLowerCase() ?? ''];
  if (line?.tick === tick && termsOf(ctx).warnings !== 'nothing') ctx.report.say({ key: 'InTime', silent: true, text: `Mentat : ${line.text}` });
}

/** Whom a line of the script speaks of without saying where he is */
const MEANT: Record<string, Record<string, string>> = { hkp3m5hk: { HKP3M5HKa: 'IXScientist' } };

export function helpAfter(ctx: GameContext, script: string | null, key: string): void {
  const meant = MEANT[script?.toLowerCase() ?? '']?.[key];
  const who = meant && [...unitQuery(ctx.game.getWorld())].find(eid => ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] === meant && Health.current[eid] > 0);
  if (typeof who === 'number') pointAt(ctx, { x: Position.x[who], z: Position.z[who] });
}
