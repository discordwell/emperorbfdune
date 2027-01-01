/** What a campaign remembers, as one plain JSON object, and simple questions about it. */
import { neighbours, TERRITORIES, type House } from './Arrakis';
import type { SideHouse, StandingBuilding, Temper } from './Battle';
import type { CampaignDifficulty, Debriefing, DefeatReason } from './CampaignGame';
import type { Baron } from './Films';

/** Where the browser keeps the campaign that is being played */
export const CAMPAIGN_KEY = 'ebfd_campaign';

/** Whose turn: the player, then the two enemies in the order of `turnOrder()` */
export type Slot = 0 | 1 | 2;

export interface TerritoryState {
  owner: House;
  storm: boolean;
  /** Nobody has fought here yet, or the player gave it up without a fight */
  untouched: boolean;
  /** Craters from an earlier battle */
  scarred: boolean;
  /** The mission waiting here for an attack of the player */
  script: string | null;
  /** Turns of the player it still waits */
  life: number;
  /** How the enemy will defend this turn */
  temper: Temper;
  /** What the owner has left standing */
  buildings: StandingBuilding[];
}

/** An army and where it stood when the turn began: it moves one step from there. */
export interface ArmyState {
  id: number;
  at: number;
  home: number;
}

/** An enemy's attack on the player, settled when it is announced */
export interface Defence {
  attacker: House;
  from: number;
  territory: number;
  script: string | null;
  temper: Temper;
  /** Armies the player holds back */
  heldBack: number[];
}

/** One thing to show or to do. What has no text here is written out by `CampaignGame.step()`. */
export type Stage =
  | { kind: 'films'; films: string[] }
  | { kind: 'choose-baron' }
  | { kind: 'mission' }
  | { kind: 'player-turn' }
  | { kind: 'enemy-battle'; attacker: House; defender: House; from: number; territory: number; taken: boolean }
  | ({ kind: 'defence' } & Defence)
  /** `title` null: the name of the territory. `outcome` and `text` are keys. */
  | { kind: 'debriefing'; debriefing: Omit<Debriefing, 'title' | 'outcome' | 'texts'>; title: string | null; outcome: string | null; text: string | null }
  | { kind: 'won' }
  | { kind: 'lost'; reason: DefeatReason };

/** The battle that has been handed out and not come back */
export interface Fighting {
  /** Null for a mission of the story */
  territory: number | null;
  from: number | null;
  /** Armies that take part */
  armies: number[];
}

export interface CampaignState {
  version: 1;
  house: House;
  difficulty: CampaignDifficulty;
  baron: Baron;
  rng: [number, number, number, number];
  /** 1 to 3 are the chapters on Arrakis, 0 and 10 to 15 the missions of the story */
  phase: number;
  /** Tech level of the campaign: one less than the player has in battle */
  tech: number;
  /** Battles of the player since the phase began */
  battles: number;
  lost: number;
  /** Territories taken since the last tech level */
  captured: number;
  /** The house whose capital on Arrakis has fallen, so its homeworld is next */
  target: House | null;
  /** How often the player lost a territory in front of the own capital */
  lastLineLosses: number;
  defeat: DefeatReason | null;
  /** The warning has been shown and its reason still stands */
  warned: boolean;
  /** Defeats in the current mission of the story */
  missionDefeats: number;
  /** The phase whose films were shown last */
  filmPhase: number | null;
  turn: Slot;
  /** An enemy has already attacked the player in this round */
  playerAttacked: boolean;
  /** Where the player's last battle was: the enemies look elsewhere next */
  lastBattle: number | null;
  /** The defence script that follows from the player's attack in this round */
  nextDefence: string | null;
  /** Index 0 is territory 1 */
  territories: TerritoryState[];
  /** Scripts that have lain on a territory. None is dealt twice. */
  dealt: string[];
  friends: SideHouse[];
  /** Kinds of units the player has had in his battles: they are no news to him */
  commanded: string[];
  armies: ArmyState[];
  armiesRaised: number;
  /** What comes now, and what follows it. Never empty between two calls. */
  stages: Stage[];
  fighting: Fighting | null;
}

/** A state is plain JSON, and copying it that way is much faster than `structuredClone()`. */
export function copyOf<T>(data: T): T {
  return JSON.parse(JSON.stringify(data)) as T;
}

/** The player comes first, then Harkonnen before the others and Atreides before Ordos. */
export function turnOrder(player: House): [House, House, House] {
  switch (player) {
    case 'AT': return ['AT', 'HK', 'OR'];
    case 'OR': return ['OR', 'HK', 'AT'];
    case 'HK': return ['HK', 'AT', 'OR'];
  }
}

export function land(state: CampaignState, territory: number): TerritoryState {
  const found = state.territories[territory - 1];
  if (!found) throw new Error(`There is no territory ${territory}`);
  return found;
}

export function neighboursOf(state: CampaignState, territory: number, house: House): number[] {
  return neighbours(territory).filter(t => land(state, t).owner === house);
}

/** Can `house` send an attack from `from` to `to`? Nothing gets through a storm. */
function canAttack(state: CampaignState, house: House, from: number, to: number): boolean {
  const start = land(state, from);
  const goal = land(state, to);
  return start.owner === house && goal.owner !== house && !start.storm && !goal.storm && neighbours(from).includes(to);
}

/** Lowest number first: that is where the original's enemies start from. */
export function launchPoints(state: CampaignState, house: House, target: number): number[] {
  return TERRITORIES.filter(t => canAttack(state, house, t, target));
}

/** What `house` can attack now, in the order in which its territories find it. */
export function attackTargets(state: CampaignState, house: House, victim?: House): number[] {
  const found = new Set<number>();
  for (const from of TERRITORIES) {
    for (const to of neighbours(from)) {
      if (canAttack(state, house, from, to) && (!victim || land(state, to).owner === victim)) found.add(to);
    }
  }
  return [...found];
}
