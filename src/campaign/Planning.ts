/** From the state of the campaign to a battle: what the player is told before it, and what the battlefield gets. */
import { HOUSES, JUMP_POINT, neighbours, type House } from './Arrakis';
import type { BattleSide, CampaignBattle, SideHouse, Temper } from './Battle';
import type { Army, BattlePlan } from './CampaignGame';
import { copyOf, land, neighboursOf, type CampaignState, type Defence } from './CampaignState';
import { missionScript, storyMission, type StoryMission } from './MissionDeck';
import { storyText, type StoryText } from './StoryTexts';
import { SKILLS, firstForces, usualTroops } from '../ai/Skill';
import { GameConstants } from '../utils/Constants';

const SIDE_HOUSES: readonly SideHouse[] = ['IX', 'TL', 'FR', 'SA', 'GU'];
/** The number the texts about each side house carry. The Guild has none. */
const ALLY_TEXT: Partial<Record<SideHouse, number>> = { FR: 1, SA: 2, IX: 3, TL: 4 };

const ATTACK_MONEY = 5000;
const DEFENCE_MONEY = 2500;
const MAX_TECH = 8;

/** The missions of the story bring their enemies at full strength */
const STORY_TEMPER: Temper = { style: 0, strength: 2 };

/** Who stands where in the missions of the story. `enemy` is null where the script makes all of them. */
interface StoryRoles {
  playerAttacks: boolean;
  enemy: House | null;
  attackerGetsMcv: boolean;
}

function storyRoles(state: CampaignState): StoryRoles {
  switch (state.phase) {
    case 10: return { playerAttacks: true, enemy: null, attackerGetsMcv: false };
    case 12: return { playerAttacks: true, enemy: state.target, attackerGetsMcv: true };
    case 13: return { playerAttacks: true, enemy: state.house === 'AT' ? 'HK' : 'AT', attackerGetsMcv: true };
    case 14: return { playerAttacks: true, enemy: 'HK', attackerGetsMcv: true };
    case 15: return { playerAttacks: false, enemy: 'HK', attackerGetsMcv: true };
    default: return { playerAttacks: false, enemy: null, attackerGetsMcv: false };
  }
}

/** A plan for one of the 33 territories: here nothing is left open. */
export type TerritoryPlan = BattlePlan & { territory: number; from: number; temper: Temper; defender: House };

export function currentStoryMission(state: CampaignState): StoryMission {
  return storyMission(state.house, state.phase, state.target);
}

export function isCapital(territory: number): boolean {
  return HOUSES.some(house => JUMP_POINT[house] === territory);
}

/** The level in battle: one above the campaign's. The enemies lag behind by one in the first two chapters. */
export function battleTech(state: CampaignState, side: 'player' | 'enemy'): number {
  const behind = side === 'enemy' && (state.phase === 1 || state.phase === 2);
  return Math.min(MAX_TECH, behind ? state.tech : state.tech + 1);
}

/** Value of one column from a neighbouring territory, of a turret and of a yard that stands already, as rules.txt counts units */
const COLUMN = 10, TURRET = 5, BASE = 10;

/**
 * The attacker's share of what both sides bring: first troops, armies, turrets and the
 * columns on their way. The original's number counted neighbours only, and nothing in
 * the battle followed it.
 */
function percent(state: CampaignState, { territory, attacker, defender, armies }: Pick<BattlePlan, 'territory' | 'attacker' | 'defender' | 'armies'>, temper: Temper): number {
  if (territory === null || !attacker || !defender) return 50; // a mission of the story: its script alone brings the forces
  const level = SKILLS[state.difficulty].campaign, attacks = attacker === state.house;
  const committed = armies.filter(a => a.committed).length, enemy = attacks ? defender : attacker;
  const columns = (house: House) => neighboursOf(state, territory, house).length * COLUMN;
  const { troops, turrets } = firstForces(level, temper, { attacks: !attacks, armies: committed, phase: state.phase });
  const theirs = troops + turrets * TURRET + columns(enemy) * level.reinforcements.computer / 100 + (attacks ? BASE : 0);
  const ours = usualTroops(attacks) + level.playerTroops + committed * GameConstants.UNIT_VALUE_RESERVES + columns(state.house) * level.reinforcements.player / 100 + (attacks ? 0 : BASE);
  return Math.round(100 * (attacks ? ours : theirs) / (ours + theirs));
}

/** Armies on the battlefield and next to it. One that stands where the fighting starts cannot stay out of it. */
function armiesAt(state: CampaignState, territory: number, start: number, heldBack: readonly number[]): Army[] {
  const near = [territory, ...neighbours(territory)].filter(t => land(state, t).owner === state.house);
  return near.flatMap(t => state.armies.filter(a => a.at === t)).map(({ id, at }) => {
    const bound = at === start;
    return { id, at, committed: bound || !heldBack.includes(id), bound };
  });
}

export function territoryName(territory: number): string {
  return storyText('FrontEnd', `#T${territory}`).text;
}

/** Who was no ally before. */
function newFriends(state: CampaignState, script: string | null): SideHouse[] {
  return sideHouses(state, script).filter(side => !state.friends.includes(side));
}

/** The lines about alliances this mission makes or breaks. */
function allyLines(state: CampaignState, script: string): StoryText[] {
  const { friends } = missionScript(script);
  return SIDE_HOUSES.flatMap(side => {
    const change = friends[side];
    const text = ALLY_TEXT[side];
    if (!text || !change || (change > 0) === state.friends.includes(side)) return [];
    return [storyText('MissionMessages', `${state.house}ally${change > 0 ? 'gain' : 'break'}${text}`)];
  });
}

const ATTACK_WITHOUT_MISSION: Record<House, string> = { AT: 'ATDestroyBrief', OR: 'ORDestroyBrief', HK: 'HKDestroyBrief' };
/** The original takes these from the debriefings */
const DEFENCE_WITHOUT_MISSION: Record<House, string> = { AT: 'ATGenDebrief4', OR: 'ORGenDebrief2', HK: 'HKGenDebrief1' };

/** The table of the original names the general text here ("capture the territory"), and the one written for it lies unused beside it */
const FITTING: Record<string, string> = { 'Ordos Heighliner Mission': 'ORHLBrief' };

function orders(house: House, script: string | null, attacks: boolean): StoryText {
  // "You will be briefed on the battlefield" was all that 60 missions said, and then nobody did
  const own = script ? FITTING[script] ?? missionScript(script).briefing : undefined;
  // Ten defences have the words of an attack there, and the territory to be captured was the player's own
  if (own && !own.endsWith('GenericBrief') && (attacks || !own.endsWith('DestroyBrief'))) return storyText('Briefing', own);
  return attacks ? storyText('Briefing', ATTACK_WITHOUT_MISSION[house]) : storyText('Debriefing', DEFENCE_WITHOUT_MISSION[house]);
}

function briefing(state: CampaignState, script: string | null, attacks: boolean): StoryText[] {
  return [orders(state.house, script, attacks), ...script ? allyLines(state, script) : []];
}

/** What the mentat said before a battle that is being fought. */
export function battleBriefing({ player, script, playerAttacks }: CampaignBattle): StoryText[] {
  return [orders(player.house, script, playerAttacks)];
}

/** More than four buildings: that is all the original looks at */
const LARGE_BASE = 5;

/** What the original writes about a chosen territory: who holds it and how, what stands there, what happened there. */
function reports(state: CampaignState, id: number, temper: Temper): StoryText[] {
  const territory = land(state, id);
  const own = territory.owner === state.house;
  const base = territory.untouched ? (own ? 'BaseStandard' : 'BaseUnknown')
    : territory.buildings.length >= LARGE_BASE ? 'BaseLarge' : 'BaseStandard';
  const history = territory.untouched
    ? (own ? 'HistoryHeldSinceStart' : territory.scarred ? 'HistoryNewDamaged' : 'HistoryNew')
    : territory.scarred ? 'HistoryDamaged' : 'HistoryLongTime';
  return [
    storyText('ExtraFrontEnd', `${territory.owner}Occupied`),
    storyText('AIDifficulty', `Difficulty${temper.style * 3 + temper.strength}`),
    storyText('ExtraFrontEnd', base),
    storyText('ExtraFrontEnd', history),
  ];
}

export function attackPlan(state: CampaignState, territory: number, from: number, heldBack: readonly number[]): TerritoryPlan {
  const { owner, script, temper } = land(state, territory);
  const sides = { territory, attacker: state.house, defender: owner, armies: armiesAt(state, territory, from, heldBack) };
  return {
    ...sides, from,
    title: territoryName(territory),
    launchFrom: neighboursOf(state, territory, state.house),
    script, temper,
    briefing: briefing(state, script, true),
    reports: reports(state, territory, temper),
    percent: percent(state, sides, temper),
    money: ATTACK_MONEY,
    tech: battleTech(state, 'player'),
    newFriends: newFriends(state, script),
  };
}

export function defencePlan(state: CampaignState, defence: Defence): TerritoryPlan {
  const { territory, attacker, from, script, temper } = defence;
  const sides = { territory, attacker, defender: state.house, armies: armiesAt(state, territory, territory, defence.heldBack) };
  return {
    ...sides, from,
    title: territoryName(territory),
    launchFrom: null,
    script, temper,
    briefing: briefing(state, script, false),
    reports: reports(state, territory, temper),
    percent: percent(state, sides, temper),
    money: DEFENCE_MONEY,
    tech: battleTech(state, 'player'),
    newFriends: newFriends(state, script),
  };
}

/** The homeworlds come after the 33 territories in the list of names */
const HOMEWORLD_NAME: Record<House, string> = { HK: '#T34', OR: '#T35', AT: '#T36' };

function storyTitle(state: CampaignState): string {
  switch (state.phase) {
    case 0: return 'Arrakis';
    case 11: return storyText('FrontEnd', HOMEWORLD_NAME[state.house]).text;
    case 12: return storyText('FrontEnd', HOMEWORLD_NAME[state.target!]).text;
    default: return chapterName(state.phase);
  }
}

const CHAPTER_NAME: Record<number, string> = {
  0: 'AutosaveChap1', 1: 'AutosaveChap1', 2: 'AutosaveChap2', 3: 'AutosaveChap3', 10: 'AutosaveHiliner', 11: 'AutosaveHWDef',
  12: 'AutosaveHWAss', 13: 'AutosaveEndGame', 14: 'AutosaveCivilWar', 15: 'AutosaveCivilWar',
};

export function chapterName(phase: number): string {
  return storyText('FrontEnd', CHAPTER_NAME[phase]).text;
}

export function storyPlan(state: CampaignState): BattlePlan {
  const { script } = currentStoryMission(state);
  const { playerAttacks, enemy } = storyRoles(state);
  // Without an enemy house only the player's own is named
  const attacker = playerAttacks || !enemy ? state.house : enemy;
  const defender = playerAttacks ? enemy : enemy && state.house;
  return {
    territory: null, from: null, launchFrom: null, armies: [], reports: [],
    title: storyTitle(state),
    attacker, defender, script,
    briefing: briefing(state, script, playerAttacks),
    temper: enemy ? STORY_TEMPER : null,
    percent: 50,
    money: playerAttacks ? ATTACK_MONEY : DEFENCE_MONEY,
    tech: battleTech(state, 'player'),
    newFriends: newFriends(state, script),
  };
}

export function changeCommitment(state: CampaignState, plan: BattlePlan, armyId: number, committed: boolean): BattlePlan {
  const armies = plan.armies.map(a => (a.id === armyId && !a.bound ? { ...a, committed } : a));
  return { ...plan, armies, percent: 'temper' in plan && plan.temper ? percent(state, { ...plan, armies }, plan.temper) : plan.percent };
}

/** The side houses that fight for the player here: a new friend already does, a lost one no longer. */
function sideHouses(state: CampaignState, script: string | null): SideHouse[] {
  const changes = script ? missionScript(script).friends : {};
  return SIDE_HOUSES.filter(side => (state.friends.includes(side) ? 1 : 0) + (changes[side] ?? 0) > 0);
}

export function storyBattle(state: CampaignState): CampaignBattle {
  const { script, map } = currentStoryMission(state);
  const { playerAttacks, enemy, attackerGetsMcv } = storyRoles(state);
  const side = (house: House, attacks: boolean, tech: number): BattleSide =>
    ({ house, money: attacks ? ATTACK_MONEY : DEFENCE_MONEY, tech, adjacent: [], buildings: [] });
  return {
    mapId: map, territory: null, script, special: true, phase: state.phase, playerAttacks, from: null, attackerGetsMcv, untouched: true,
    player: {
      ...side(state.house, playerAttacks, battleTech(state, 'player')),
      armies: 0, sideHouses: sideHouses(state, script), allies: [...state.friends], canRetreat: false,
    },
    enemy: enemy && { ...side(enemy, !playerAttacks, battleTech(state, 'enemy')), temper: STORY_TEMPER },
  };
}

export function territoryBattle(state: CampaignState, plan: TerritoryPlan): CampaignBattle {
  const { territory, attacker, defender, script } = plan;
  const { untouched, buildings } = land(state, territory);
  const playerAttacks = attacker === state.house;
  // Only the defender finds something standing: what is left there is his
  const side = (house: House, tech: number): BattleSide => ({
    house, tech,
    money: house === attacker ? ATTACK_MONEY : DEFENCE_MONEY,
    adjacent: neighboursOf(state, territory, house),
    buildings: house === defender ? copyOf(buildings) : [],
  });
  const player = side(state.house, battleTech(state, 'player'));
  return {
    mapId: `T${territory}`, territory, script, special: false, phase: state.phase, playerAttacks, from: plan.from, attackerGetsMcv: true, untouched,
    player: {
      ...player,
      armies: plan.armies.filter(a => a.committed).length,
      sideHouses: sideHouses(state, script), allies: [...state.friends],
      canRetreat: player.adjacent.length > 0,
    },
    enemy: { ...side(playerAttacks ? defender : attacker, battleTech(state, 'enemy')), temper: plan.temper },
  };
}
