/** Which mission waits where. Missions are dealt at random to the territories the player can attack; no mission belongs to a place. */
import type { DeterministicRNG } from '../utils/DeterministicRNG';
import { TERRITORIES, type House } from './Arrakis';
import type { SideHouse } from './Battle';
import { attackTargets, land, type CampaignState } from './CampaignState';
import { JUMP_POINT_SCRIPTS, MISSION_POOL, STORY_MISSIONS } from './MissionPool';

/** `divided`: some are with the player, some against him. */
export type Stance = 'friend' | 'enemy' | 'neutral' | 'divided';

/** What the game's list of missions says about one script. Texts are keys. */
export interface MissionScript {
  /** Spelled as its file */
  name: string;
  phases: readonly number[];
  players: readonly House[];
  /** Whose territory it may lie on. For an attack on a homeworld: whose homeworld. */
  owners: readonly House[];
  /** Turns of the player it waits on its territory */
  life: number;
  /** Comes only as the defence after another mission */
  linkedOnly: boolean;
  /** For a defence: the house that should attack */
  attacker: House | null;
  /** [MiniBriefing] */
  mini: string | null;
  /** The side houses that line speaks of, and how they stand to the player when the battle begins */
  people?: Readonly<Partial<Record<SideHouse, Stance>>>;
  /** [Briefing] */
  briefing: string | null;
  /** [Debriefing] when its objective was met, and when not */
  met: string | null;
  missed: string | null;
  /** The player's next defence in the same round */
  nextIfMet: string | null;
  nextIfMissed: string | null;
  /** 1: a friend from now on, -1: no longer */
  friends: Readonly<Partial<Record<SideHouse, 1 | -1>>>;
}

export interface StoryMission {
  phase: number;
  house: House;
  target: House | null;
  script: string;
  map: string;
}

const BY_NAME = new Map(MISSION_POOL.map(script => [script.name, script]));

export function missionScript(name: string): MissionScript {
  const script = BY_NAME.get(name);
  if (!script) throw new Error(`There is no mission script "${name}"`);
  return script;
}

/** The mission of the story for this phase; `target` counts only for the attack on a homeworld. */
export function storyMission(house: House, phase: number, target: House | null): StoryMission {
  const found = STORY_MISSIONS.find(m => m.phase === phase && m.house === house && (m.target === null || m.target === target));
  if (!found) throw new Error(`House ${house} has no mission of the story in phase ${phase} against ${target}`);
  return found;
}

function fits(state: CampaignState, script: MissionScript, territory: number): boolean {
  return script.phases.includes(state.phase) && script.players.includes(state.house)
    && script.owners.includes(land(state, territory).owner);
}

/**
 * Deal for the turn that begins. A mission stays where it lies until its time
 * is up or the territory changes hands, and is then gone for good. Attacks on
 * a capital have their own script each time.
 */
export function dealMissions(state: CampaignState, rng: DeterministicRNG): void {
  const attackable = new Set(attackTargets(state, state.house));
  const empty: number[] = [];
  for (const id of TERRITORIES) {
    const territory = land(state, id);
    const forced = JUMP_POINT_SCRIPTS[id]?.[state.house];
    if (!attackable.has(id)) {
      territory.script = null;
    } else if (forced) {
      territory.script = forced;
      territory.life = missionScript(forced).life;
    } else if (territory.script && territory.life > 1 && fits(state, missionScript(territory.script), id)) {
      territory.life--;
    } else {
      territory.script = null;
      empty.push(id);
    }
  }
  shuffle(empty, rng);
  for (const id of empty) {
    const pool = MISSION_POOL.filter(s => !s.linkedOnly && !state.dealt.includes(s.name) && fits(state, s, id));
    if (pool.length === 0) continue;
    const script = rng.pick(pool);
    state.dealt.push(script.name);
    land(state, id).script = script.name;
    land(state, id).life = script.life;
  }
}

function shuffle(list: number[], rng: DeterministicRNG): void {
  for (let i = list.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [list[i], list[j]] = [list[j], list[i]];
  }
}
