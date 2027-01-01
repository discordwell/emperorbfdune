/**
 * Which films tell the story, in the original's order (UI0001/MOVIES.TXT). Names as on the discs, without the language
 * letter. That table calls "a" and "b" of the last Harkonnen films by the wrong brother: everywhere "a" is Gunseng.
 */
import type { House } from './Arrakis';

/** Which brother rules House Harkonnen: 'a' until the player takes Copec's side. */
export type Baron = 'a' | 'b';

const BEFORE_PHASE: Record<House, Record<number, string[]>> = {
  AT: { 0: ['A00_F00'], 1: ['A01_F00', 'A01_F02'], 10: ['A02_F00'], 2: ['A03_F00'], 11: ['A03_F01', 'A04_F00'], 3: ['A04_F01', 'A05_F00'] },
  HK: { 0: ['H01_F00'], 1: ['H02_F00', 'H02_F01'], 10: ['H03_F00'], 2: ['H03_F01', 'H04_F00'], 11: ['H05_F00'] },
  OR: { 0: ['O00_F00'], 1: ['O02_F00', 'O02_F01'], 10: ['O03_F00'], 2: ['O04_F00'], 11: ['O05_F00'], 3: ['O06_F00'] },
};

/** Harkonnen films from the choice between the brothers on */
const AFTER_CHOICE: Record<Baron, string[]> = {
  a: ['H05_F01', 'H06_F00', 'H06_F02'],
  b: ['H05_F02', 'H06_F01', 'H06_F02'],
};

const HOMEWORLD: Record<string, { attack: string[]; taken: string[] }> = {
  'AT>HK': { attack: ['A06_F00'], taken: ['A06_F01', 'A08_F00'] },
  'AT>OR': { attack: ['A07_F00'], taken: ['A07_F01', 'A08_F00'] },
  'OR>AT': { attack: ['O09_F00'], taken: ['O10_F00', 'O11_F00'] },
  'OR>HK': { attack: ['O07_F00'], taken: ['O08_F00', 'O11_F00'] },
  'HK>OR:a': { attack: ['H09_F02'], taken: ['H10_F01', 'H11_F00', 'H11_F02'] },
  'HK>OR:b': { attack: ['H09_F01'], taken: ['H10_F00', 'H11_F00', 'H11_F01'] },
  'HK>AT:a': { attack: ['H07_F02'], taken: ['H08_F01', 'H11_F00', 'H11_F02'] },
  'HK>AT:b': { attack: ['H07_F01'], taken: ['H08_F00', 'H11_F00', 'H11_F01'] },
};

export const INTRO_FILMS = ['LEGALS', 'I00_F00', 'I00_F01', 'I00_F02'];
/** The original's list has Ordos and Harkonnen the wrong way round and its program turns them back. */
export const HOUSE_FILM: Record<House, string> = { AT: 'I00_F03', HK: 'I00_F04', OR: 'I00_F05' };
export const WARNING_FILM: Record<House, string> = { AT: 'A09_F00', OR: 'O14_F00', HK: 'H13_F00' };
export const LOST_FILM: Record<House, string> = { AT: 'A10_F00', OR: 'O15_F00', HK: 'H14_F00' };
export const LAST_BATTLE_LOST_FILM: Record<House, string> = { AT: 'A08_F03', OR: 'O13_F00', HK: 'H12_F04' };

/** The films before a phase begins; `target` is the house whose homeworld is attacked in phases 12 and 13. */
export function filmsBeforePhase(house: House, phase: number, baron: Baron, target: House | null): string[] {
  if (phase === 12 || phase === 13) {
    const films = HOMEWORLD[`${house}>${target}${house === 'HK' ? `:${baron}` : ''}`];
    return films ? (phase === 12 ? films.attack : films.taken) : [];
  }
  if (house === 'HK' && phase === 3) return AFTER_CHOICE[baron];
  return BEFORE_PHASE[house][phase] ?? [];
}

export function filmsOfVictory(house: House, baron: Baron): string[] {
  switch (house) {
    case 'AT': return ['A08_F01', 'A08_F02', 'CREDITS'];
    case 'OR': return ['O12_F02', 'O12_F00', 'CREDITS'];
    case 'HK': return ['H12_F00', baron === 'a' ? 'H12_F02' : 'H12_F01', 'H12_F03', 'CREDITS'];
  }
}

/** Films that exist once for each brother, with the same title */
export const FILM_BARON: Record<string, string> = {
  H07_F01: 'Copec', H08_F00: 'Copec', H09_F01: 'Copec', H10_F00: 'Copec', H11_F01: 'Copec', H12_F01: 'Copec',
  H07_F02: 'Gunseng', H08_F01: 'Gunseng', H09_F02: 'Gunseng', H10_F01: 'Gunseng', H11_F02: 'Gunseng', H12_F02: 'Gunseng',
};

/** Shelves of the film menu, each in the order of the story */
export const FILM_SHELVES: { name: string; house?: House; holds: (id: string) => boolean }[] = [
  { name: 'Prologue', holds: id => /^I00_F0[0-2]$/.test(id) },
  { name: 'Atreides', house: 'AT', holds: id => id === HOUSE_FILM.AT || id.startsWith('A') },
  { name: 'Harkonnen', house: 'HK', holds: id => id === HOUSE_FILM.HK || id.startsWith('H') },
  { name: 'Ordos', house: 'OR', holds: id => id === HOUSE_FILM.OR || id.startsWith('O') },
  { name: 'More', holds: id => !/^[AHIO]\d\d_/.test(id) },
];
