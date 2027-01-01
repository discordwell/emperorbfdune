// What the player gave, and what of the game it is: images of the discs, the discs themselves, or the folder of an installed game.

import { bagListLength, readBagList } from './formats/bag';
import { readCab } from './formats/cab';
import { baseName, type GameFile } from './formats/gamefile';
import { readIso } from './formats/iso';
import { readRfh } from './formats/rfh';
import type { Kept } from './storage';

/** 3DDATA0002 is left out: nothing reads it. */
const ARCHIVES = ['3DDATA0001', 'AI0001', 'CAMPAIGN0001', 'MAPS0001', 'MISSIONS0001', 'MODEL0001', 'STRINGS0001', 'UI0001'];
const FILMS = 'MOVIES0001';
const IS_IMAGE = /\.(iso|bin|img|mdf|cdr|nrg)$/i;
const IS_CABINET = /(^|\/)game\d*\.cab$/i;

/** What the mentat of a house says, about a thousand lines, and its songs. A line of another mentat is on a disc now and then. */
const HOUSE_SIGNS = { AT: /^(KK-|\(?AT)/, HK: /^(YK-|\(?HK)/, OR: /^(RA-|\(?OR)/ };
/** The first disc has two songs of each house. */
const FEW = 5;

export type PartId = 'game' | 'sound' | 'opening' | 'AT' | 'HK' | 'OR';
export interface Part {
  id: PartId;
  title: string;
  /** Where a player finds it. */
  disc: number;
  /** Whether files of these names make the part. */
  isMadeOf(names: Names): boolean;
  owns(name: string): boolean;
}

interface Names { has(name: string): boolean; keys(): Iterable<string> }

const has = (names: Names, sign: RegExp): boolean => [...names.keys()].some(name => sign.test(name));

const house = (id: 'AT' | 'HK' | 'OR', title: string, disc: number): Part => {
  const film = new RegExp(`^${id[0]}\\d.*\\.BIK$`);
  const bag = new RegExp(`-${id}\\.BAG$`);
  return {
    id, title, disc,
    isMadeOf: names => has(names, film) && names.has(`DIALOG-${id}.BAG`) && names.has(`MUSIC-${id}.BAG`),
    owns: name => film.test(name) || bag.test(name),
  };
};

const ARCHIVE_FILES = ARCHIVES.flatMap(name => [`${name}.RFH`, `${name}.RFD`]);
const SOUNDS = ['AUDIO.BAG', 'DIALOG.BAG', 'MUSIC.BAG'];
/** The game's lists of what is heard when. */
const IS_SOUND_LIST = /(^|\/)(Sfx|Sounds|Dialog|Music)\/\w+\.txt$/i;
const SOUND_LISTS = ['SFX.TXT', 'SOUNDS.TXT', 'UI_COMP.TXT', 'MUSIC.TXT'];

/** In the order in which they are kept. The game can be played as soon as the first one is there. */
export const PARTS: Part[] = [
  { id: 'game', title: 'Game', disc: 1, isMadeOf: names => ARCHIVE_FILES.every(name => names.has(name)), owns: name => /\.RF[HD]$/.test(name) },
  { id: 'sound', title: 'Sound', disc: 1, isMadeOf: names => [...SOUNDS, ...SOUND_LISTS].every(name => names.has(name)), owns: name => SOUNDS.includes(name) || name.endsWith('.TXT') },
  { id: 'opening', title: 'Opening films', disc: 1, isMadeOf: names => has(names, /^I00_.*\.BIK$/), owns: name => /^[^AHO]\w*\.BIK$/.test(name) },
  house('AT', 'Atreides: films, music, speech', 2),
  house('HK', 'Harkonnen: films, music, speech', 3),
  house('OR', 'Ordos: films, music, speech', 4),
];

/** `away`: on the server, and read from there. */
export type PartState = 'there' | 'away' | 'incomplete' | 'missing';

/** A part is there when all of it is that the player's disc had. */
export function stateOf(id: PartId, { files, lacking, away }: Kept): PartState {
  const { isMadeOf, owns } = PARTS.find(part => part.id === id)!;
  const isLacking = [...lacking].some(owns);
  if (!isLacking && isMadeOf(files)) return 'there';
  if (![...lacking].some(name => owns(name) && !away.has(name)) && isMadeOf(new Set([...files.keys(), ...away.keys()]))) return 'away';
  return isLacking || [...files.keys()].some(owns) ? 'incomplete' : 'missing';
}

/** All of the part can be read, here or from the server. */
export const isReadable = (id: PartId, kept: Kept): boolean => ['there', 'away'].includes(stateOf(id, kept));

/** Less than this is no game: some of it would be found and the rest not. */
export const canPlay = (kept: Kept): boolean => isReadable('game', kept);

/** What a game that runs should have and has not: a part whose copying was broken off, or the sound. Films and the discs of the houses are up to the player. */
export function whatIsMissing(kept: Kept): string | null {
  const part = PARTS.find(({ id }) => {
    const state = stateOf(id, kept);
    return state === 'incomplete' || (id === 'sound' && state === 'missing');
  });
  return part ? `${part.title.split(':')[0]} incomplete` : null;
}

/** The files to keep, by the names under which assets.ts looks for them. */
export async function recognise(given: GameFile[]): Promise<Map<string, Blob>> {
  const found = new Map<string, Blob>();
  const files = await unwrap(given);
  const byPath = new Map(files.map(file => [file.path.toUpperCase(), file.blob]));
  for (const { path, blob } of files) {
    const name = baseName(path).toUpperCase();
    const stem = name.replace(/\.\w+$/, '');
    if (name.endsWith('.BIK')) found.set(name, blob);
    else if (name.endsWith('.BAG')) await addBag(found, stem, blob);
    else if (IS_SOUND_LIST.test(path)) found.set(name, blob);
    else if (/\.RF[HD]$/.test(name) && ARCHIVES.includes(stem)) found.set(name, blob);
    else if (name === `${FILMS}.RFH`) {
      const data = byPath.get(path.toUpperCase().replace(/RFH$/, 'RFD'));
      if (!data) continue;
      for (const film of readRfh(new Uint8Array(await blob.arrayBuffer()))) {
        if (!film.isPacked) found.set(baseName(film.name).toUpperCase(), data.slice(film.offset, film.offset + film.length));
      }
    }
  }
  return found;
}

/** The files, and those in disc images and cabinets among them. */
async function unwrap(files: GameFile[]): Promise<GameFile[]> {
  const all = await Promise.all(files.map(async (file): Promise<GameFile[]> => {
    if (IS_CABINET.test(file.path)) return inside(file, readCab(new Uint8Array(await file.blob.arrayBuffer())));
    if (!IS_IMAGE.test(file.path)) return [file];
    const content = await readIso(file.blob);
    return content ? inside(file, await unwrap(content)) : [];
  }));
  return all.flat();
}

const inside = (box: GameFile, files: GameFile[]): GameFile[] => files.map(({ path, blob }) => ({ path: `${box.path}/${path}`, blob }));

/** AUDIO.BAG is on the first disc alone. Of DIALOG.BAG and MUSIC.BAG each disc has its own under the same name. */
async function addBag(found: Map<string, Blob>, kind: string, blob: Blob): Promise<void> {
  if (!SOUNDS.includes(`${kind}.BAG`)) return;
  if (kind === 'AUDIO') return void found.set('AUDIO.BAG', blob);
  const length = bagListLength(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
  if (length === null) return;
  const names = readBagList(new Uint8Array(await blob.slice(0, length).arrayBuffer())).map(({ name }) => name);
  const [owner, count] = Object.entries(HOUSE_SIGNS)
    .map(([house, sign]) => [house, names.filter(name => sign.test(name)).length] as const)
    .reduce((best, other) => other[1] > best[1] ? other : best);
  found.set(count > FEW ? `${kind}-${owner}.BAG` : `${kind}.BAG`, blob);
}
