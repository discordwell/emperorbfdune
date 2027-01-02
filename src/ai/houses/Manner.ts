import type { Step } from '../Openings';
import type { Skill } from '../Skill';

/** How a house fights: what one recognises it by without seeing its colours. It goes for every strength, each in its own measure. */
export interface Manner {
  /** How much it likes each venture (ventures/index.ts); what is not named here it never does */
  ventures: Record<string, number>;
  /** Factors on how gladly it buys a unit, by its name in the rules */
  likes: Record<string, number>;
  /** Factors on its waves: what they are worth and how many go, and the minutes of quiet between them */
  waves: { size: number; pause: number };
  /** What else it does in another way than its strength says */
  leads: (skill: Skill) => Partial<Skill>;
  /** What it builds before anything of its opening */
  opens?: Step[];
  /** What it builds after the opening, in this order, if that is not the usual (Economy.ts) */
  builds?: Step[];
  /** See `Guest` */
  apart?: string[];
  /** When all is lost: a last charge with everybody, or those who are left stand by the yard, or everybody runs for himself */
  end: 'charges' | 'stands' | 'scatters';
}

/** What a side house adds to the house that it stands with. */
export interface Guest {
  ventures: Record<string, number>;
  likes: Record<string, number>;
  /** Units that go only on ventures: no wave takes them along, and they do not defend the base */
  apart?: string[];
}
