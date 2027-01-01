/**
 * Every mission of the campaign as a battle of its own, by the original's rules: for the address /?mission=ATP1M1FR
 * (also &strength=hard&seed=7) and for tools/missions. It belongs to no campaign, so its end changes none.
 */
import type { BattleSetup } from '../core/Session';
import { firstOwner, neighbours, type House } from './Arrakis';
import type { Difficulty } from '../ui/HouseSelect';
import { missionSetup } from './CampaignSetup';
import type { CampaignBattle } from './Battle';
import { LESSON } from './Lesson';
import { MISSION_POOL } from './MissionPool';
import { findScript } from './scripting/MissionScriptLoader';
import { TOK_SCRIPT_NAMES } from './scripting/tok/TokNames';

interface Special { map: string; player: House; enemy: House | null; phase: number; attacks: boolean; mcv: boolean; enemyMcv?: boolean }

/** Missions of the story */
const SPECIAL: Record<string, Special> = {
  ATStart: { map: 'U1', player: 'AT', enemy: null, phase: 0, attacks: false, mcv: false },
  ORStart: { map: 'U2', player: 'OR', enemy: null, phase: 0, attacks: false, mcv: false },
  HKStart: { map: 'U3', player: 'HK', enemy: null, phase: 0, attacks: false, mcv: false },
  'Atreides Heighliner Mission': { map: 'H1', player: 'AT', enemy: null, phase: 10, attacks: true, mcv: false },
  'Ordos Heighliner Mission': { map: 'H2', player: 'OR', enemy: null, phase: 10, attacks: true, mcv: false },
  'HHK Heighliner Mission': { map: 'H3', player: 'HK', enemy: null, phase: 10, attacks: true, mcv: false },
  'DAT Save The Duke': { map: 'D1', player: 'AT', enemy: null, phase: 11, attacks: false, mcv: false },
  'Ordos Homeworld Defense': { map: 'D2', player: 'OR', enemy: null, phase: 11, attacks: false, mcv: false },
  'HHK Civil War Attack Mission': { map: 'C1', player: 'HK', enemy: 'HK', phase: 14, attacks: true, mcv: true },
  'HHK Civil War Defence Mission': { map: 'V1', player: 'HK', enemy: 'HK', phase: 15, attacks: false, mcv: true },
  'T36 Atreides Homeworld Assault': { map: 'A1', player: 'HK', enemy: 'AT', phase: 12, attacks: true, mcv: true },
  'T36 Atreides Homeworld Assault_OR': { map: 'A1', player: 'OR', enemy: 'AT', phase: 12, attacks: true, mcv: true },
  'Ordos homeworld assault': { map: 'A2', player: 'HK', enemy: 'OR', phase: 12, attacks: true, mcv: true },
  'Ordos homeworld assault _Atreides': { map: 'A2', player: 'AT', enemy: 'OR', phase: 12, attacks: true, mcv: true },
  'Harkonnen homeworld assault_AT': { map: 'A3', player: 'AT', enemy: 'HK', phase: 12, attacks: true, mcv: true },
  'Harkonnen homeworld assault_OR': { map: 'A3', player: 'OR', enemy: 'HK', phase: 12, attacks: true, mcv: true },
  ATENDMission: { map: 'E1', player: 'AT', enemy: 'HK', phase: 13, attacks: true, mcv: true },
  ORENDMission: { map: 'E1', player: 'OR', enemy: 'AT', phase: 13, attacks: true, mcv: true },
  HKENDMission: { map: 'E1', player: 'HK', enemy: 'AT', phase: 13, attacks: true, mcv: true },
};

/** The capitals on Arrakis have scripts of their own */
const CAPITALS: Record<string, [territory: number, player: House]> = {
  ATJump_reb: [33, 'HK'], ATJump_reb2: [33, 'OR'], HKjump_reb: [1, 'OR'], HKjump_reb2: [1, 'AT'], ORJump_reb: [31, 'AT'], ORJump2_reb: [31, 'HK'],
};

const NAME = /^(AT|HK|OR)P([123])([MD])(\d+)([A-Z]{2})(fail|win)?$/i;

/** Missions of the story and the lesson; all others are fights for a territory */
export const isStory = (script: string): boolean => !NAME.test(script) && !(script in CAPITALS);

export function missionNames(): string[] {
  return TOK_SCRIPT_NAMES.filter(name => NAME.test(name) || name === LESSON.script || name in SPECIAL || name in CAPITALS);
}

/** Tech levels of the human and the computer by phase */
const TECH: Record<number, [number, number]> = { 1: [3, 2], 2: [5, 4], 3: [7, 7] };

/** Weak in the first chapter, by chance in the second, strong in the third */
const STRENGTH: Record<number, 0 | 1 | 2> = { 1: 0, 2: 1, 3: 2 };

/** In which chapter the campaign deals a mission: many that are called P1 or P2 come only in the third */
function chapterOf(script: string, named: number): number {
  const dealt = MISSION_POOL.find(({ name }) => name === script)?.phases.filter(phase => phase > 0) ?? [];
  return dealt.length === 0 || dealt.includes(named) ? named : Math.max(...dealt);
}

/** `dealt`: with the means of the chapter in which the campaign deals it, and not of the one in its name. */
export function battleOf(script: string, dealt = false): CampaignBattle {
  if (script === LESSON.script) return LESSON;
  const special = SPECIAL[script];
  if (special) {
    const { player, enemy, phase, attacks } = special;
    const tech = phase === 0 ? 2 : phase === 10 ? 5 : phase === 11 || phase > 13 ? 7 : 8;
    return {
      mapId: special.map, territory: null, script, special: true, phase, playerAttacks: attacks, from: null, attackerGetsMcv: special.mcv, untouched: true,
      player: { house: player, money: attacks ? 5000 : 2500, tech, adjacent: [], buildings: [], armies: 0, sideHouses: [], canRetreat: false },
      enemy: enemy && { house: enemy, money: attacks ? 2500 : 5000, tech, adjacent: [], buildings: [], temper: { style: 0, strength: 2 } },
    };
  }
  const capital = CAPITALS[script];
  const name = NAME.exec(script);
  if (!capital && !name) throw new Error(`No such mission: ${script}`);
  const player = capital?.[1] ?? name![1].toUpperCase() as House;
  const named = Number(name?.[2]), phase = capital ? 3 : dealt ? chapterOf(script, named) : named;
  const attacks = capital !== undefined || name![3].toUpperCase() === 'M';
  // Any territory at the border will do: scripts have none of their own. Each gets one by its number.
  const borders = Array.from({ length: 33 }, (_, i) => i + 1).filter(t => (attacks ? firstOwner(t) !== player : firstOwner(t) === player)
    && neighbours(t).some(n => (firstOwner(n) === player) === attacks) && ![1, 31, 33].includes(t));
  const territory = capital?.[0] ?? borders[Number(name![4]) % borders.length];
  const from = attacks ? neighbours(territory).find(n => firstOwner(n) === player) ?? neighbours(territory)[0]
    : neighbours(territory).find(n => firstOwner(n) !== player)!;
  const enemy = capital || attacks ? firstOwner(territory) : firstOwner(from);
  const own = neighbours(territory).filter(n => firstOwner(n) === player), theirs = neighbours(territory).filter(n => firstOwner(n) === enemy);
  const [tech, enemyTech] = TECH[phase];
  return {
    mapId: `T${territory}`, territory, script, special: false, phase, playerAttacks: attacks, from, attackerGetsMcv: true, untouched: true,
    player: { house: player, money: attacks ? 5000 : 2500, tech, adjacent: capital ? [from] : own, buildings: [], armies: 1, sideHouses: [], canRetreat: true },
    enemy: { house: enemy, money: attacks ? 2500 : 5000, tech: enemyTech, adjacent: theirs, buildings: [], temper: { style: attacks ? 2 : 0, strength: STRENGTH[phase] } },
  };
}

/** The mission that an address asks for, or null, also when there is none of that name. */
export function askedMission(query: string): BattleSetup | null {
  const asked = new URLSearchParams(query);
  const name = asked.get('mission');
  const script = name === null ? null : findScript(name);
  if (!script) return null;
  const strength = asked.get('strength');
  return missionSetup(battleOf(script), strength === 'easy' || strength === 'hard' ? strength : 'normal', Number(asked.get('seed')) || Date.now());
}
