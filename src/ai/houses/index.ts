import type { Skill } from '../Skill';
import { ATREIDES } from './atreides';
import { GUESTS } from './guests';
import { HARKONNEN } from './harkonnen';
import type { Manner } from './Manner';
import { ORDOS } from './ordos';

const HOUSES: Record<string, Manner> = { AT: ATREIDES, HK: HARKONNEN, OR: ORDOS };

/** In a large battle every house leads its legions alike (GreatArmy.ts), and nobody sets out with a handful: small bands began wars of hundreds in the second minute. */
export const LEGIONS: Manner = { ventures: {}, likes: {}, waves: { size: 1, pause: 1 }, leads: () => ({}), end: 'charges' };

/** The manner of a house together with its side house */
export function mannerOf(house: string, subhouse: string): Manner {
  const own = HOUSES[house] ?? ATREIDES, guest = GUESTS[subhouse];
  return guest ? { ...own, ventures: { ...own.ventures, ...guest.ventures }, likes: { ...own.likes, ...guest.likes }, apart: [...own.apart ?? [], ...guest.apart ?? []] } : own;
}

/** A strength as this house leads it */
export function ledBy({ waves: { size, pause }, leads }: Manner, skill: Skill): Skill {
  return {
    ...skill, wave: skill.wave * size, waveGrowth: skill.waveGrowth * size, waveMost: skill.waveMost * size, waveUnits: skill.waveUnits * size, moreUnits: skill.moreUnits * size, mostUnits: skill.mostUnits * size,
    quiet: skill.quiet * pause, rest: skill.rest * pause, ...leads(skill),
  };
}
