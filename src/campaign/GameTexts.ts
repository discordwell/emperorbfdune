import { openText } from '../import/files';

/** The texts of the game, read from its own files in the player's copy: sections, and in them rows of a key and a text. */
const FOLDER = '/extracted/STRINGS0001/';
/** In the order in which the game reads them: mission scripts and briefings count the rows of a section over all files. */
export const TEXT_FILES = [
  'Atreides Mission Text Strings.txt', 'E_Output_Extra_Text_Pickups.txt', 'E_Output_Pickup.txt', 'E_Output_Text_Pickup.txt',
  'Harkonnen mission text strings.txt', 'Ordos mission text strings.txt', 'Text strings.txt', 'UISPOKEN.TXT',
];

export interface TextRow { key: string; text: string }

let rows = new Map<string, TextRow[]>();
let byKey = new Map<string, Map<string, string>>();
let loading: Promise<void> | null = null;

export function loadGameTexts(): Promise<void> {
  loading ??= Promise.all(TEXT_FILES.map(async file => {
    const text = await openText(FOLDER + file, 'utf-16le');
    if (text === null) throw new Error(`The texts of the game are missing: ${file}`);
    return text;
  })).then(useGameTexts);
  return loading;
}

/** The contents of the files, in the order of TEXT_FILES. */
export function useGameTexts(files: readonly string[]): void {
  rows = new Map();
  for (const file of files) readFile(file);
  byKey = new Map([...rows].map(([section, list]) => [section, new Map(list.map(({ key, text }) => [key.toLowerCase(), text]))]));
}

/** All rows of a section, in the order in which the game counts them. */
export const textRows = (section: string): readonly TextRow[] => rows.get(section) ?? [];

/** Of two rows with one key the later one counts. Capitals do not: rules.txt writes some names with others. */
export const gameText = (section: string, key: string): string | undefined => byKey.get(section)?.get(key.toLowerCase());

function readFile(content: string): void {
  let section: string | null = null;
  // A text in braces may run over several lines
  for (const line of content.replace(/^\uFEFF/, '').replace(/\{[^{}]*\}/g, text => text.replace(/\s+/g, ' ')).split(/[\r\n]+/)) {
    const bare = line.trim();
    if (!bare || bare.startsWith(';')) continue;
    if (bare.startsWith('[END]')) section = null;
    else if (section === null) section = bare.split('\t')[0];
    else {
      const text = /\{(.*)\}/.exec(line)?.[1].trim().replace(/ +([.,!?])(?= |$)/g, '$1');
      if (text === undefined) continue;
      const list = rows.get(section) ?? [];
      rows.set(section, list);
      list.push({ key: line.split('\t')[0].trim(), text });
    }
  }
}
