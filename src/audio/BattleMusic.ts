/** Which pieces go with a battle: in the campaign new ones come with the story, as in the original's lists. */
import type { MusicTrack } from './SoundTables';

const HOUSES: Record<string, string> = { AT: 'atreides', HK: 'harkonnen', OR: 'ordos' };

/** How far into the pieces of a house, by their own phase, a phase of the campaign reaches */
const REACH: Record<number, number> = { 0: 0, 1: 1, 2: 3, 3: 5, 10: 2, 11: 4, 12: 12, 13: 7, 14: 14, 15: 15 };

/** The pieces that may be heard, the one the battle begins with first. Null for `phase`: a skirmish. `pick` chooses one of n. */
export function battleTracks(all: readonly MusicTrack[], house: string, phase: number | null, pick: (n: number) => number): MusicTrack[] {
  const own = HOUSES[house];
  const reach = phase === null ? Infinity : REACH[phase] ?? 0;
  const tracks = all.filter(track => own && track.name.startsWith(own) && track.phase >= 0 && track.phase <= reach).sort((a, b) => a.phase - b.phase);
  // From the first one on the order stays the original's
  const newest = tracks.findIndex(track => track.phase === reach);
  const first = newest >= 0 ? newest : pick(tracks.length);
  return [...tracks.slice(first), ...tracks.slice(0, first)];
}
