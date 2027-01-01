/** One battle of the campaign, as the map hands it to the battlefield, and what comes back. */
import type { House } from './Arrakis';

export type SideHouse = 'FR' | 'SA' | 'IX' | 'TL' | 'GU';
export const SIDE_HOUSE_NAMES: Record<SideHouse, string> = {
  FR: 'Fremen', SA: 'Sardaukar', IX: 'House Ix', TL: 'Tleilaxu', GU: 'Spacing Guild',
};
/** Their names in rules.txt, which calls the Sardaukar "Imperial" */
export const SIDE_HOUSE_IN_RULES: Record<SideHouse, string> = { FR: 'Fremen', SA: 'Imperial', IX: 'Ix', TL: 'Tleilaxu', GU: 'Guild' };
/** What their units and buildings begin with */
export const SIDE_HOUSE_PREFIX: Record<SideHouse, string> = { FR: 'FR', SA: 'IM', IX: 'IX', TL: 'TL', GU: 'GU' };

/** A building that outlived an earlier battle on this territory. Place in tiles, turned by quarter turns. */
export interface StandingBuilding {
  type: string;
  x: number;
  z: number;
  turns: number;
}

export interface BattleSide {
  house: House;
  money: number;
  /** Nothing above this level of rules.txt can be built or comes as reinforcement */
  tech: number;
  /** Its own territories that touch the battlefield: each sends reinforcements */
  adjacent: number[];
  buildings: StandingBuilding[];
}

/** How the computer fights here: 0 attacks, 1 mixes, 2 defends; 0 weak, 1 normal, 2 strong. What that is worth says ai/Skill.ts. */
export interface Temper {
  style: 0 | 1 | 2;
  strength: 0 | 1 | 2;
}

export interface CampaignBattle {
  /** "T12" for the territories, "H1", "A2" ... for the missions of the story */
  mapId: string;
  /** The territory fought over; null for a mission of the story */
  territory: number | null;
  /** Mission script, or null when nothing but the battle happens here */
  script: string | null;
  /**
   * A mission of the story: its script alone brings the forces and says when
   * it is over. No first units, no reinforcements, no retreat.
   */
  special: boolean;
  phase: number;
  playerAttacks: boolean;
  /** The territory the attack comes from: it decides where the attacker enters */
  from: number | null;
  /** The attacker of a mission of the story has nothing but one MCV: does he get it? */
  attackerGetsMcv: boolean;
  /** Nobody has fought here yet */
  untouched: boolean;
  player: BattleSide & {
    /** Reserve armies that join in */
    armies: number;
    sideHouses: SideHouse[];
    /** Those of them who were his allies before this battle */
    allies?: SideHouse[];
    canRetreat: boolean;
  };
  /** Null in missions whose script makes all the enemies */
  enemy: (BattleSide & { temper: Temper }) | null;
}

export interface BattleResult {
  won: boolean;
  /** What the mission script asked for was done: not the same as winning */
  objectiveMet: boolean;
  /** The second task in our own words; half of the territories have none */
  task?: string;
  /** What lost it, in the words that the player heard */
  why?: string;
  /** Ten units got away: the battle is lost, an army is saved */
  retreated: boolean;
  /** The winner's buildings, for the next battle here */
  buildings: StandingBuilding[];
  minutes: number;
  /** Kinds of units the player had under his command */
  commanded?: string[];
  score: { unitsKilled: number; unitsLost: number; buildingsKilled: number; buildingsLost: number; spiceHarvested: number; built: number };
}
