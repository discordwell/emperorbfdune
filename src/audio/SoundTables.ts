/**
 * Reads the original's own sound tables (Sfx, Dialog and Music *.txt, copied
 * as they are to assets/audio/tables). Names and files are lower case here
 * and on disk: the originals mix cases and web servers care.
 */
export const PRIORITIES = ['lowest', 'low', 'normal', 'high', 'critical'] as const;

export interface SoundEvent {
  name: string;
  files: string[];
  /** 0..1 */
  volume: number;
  /** Most copies of this event at one time. */
  limit: number;
  /** Cells beyond the edge of the view at which it falls silent. */
  range: number;
  /** 0..1, only for global events: never quieter than this. */
  minVolume: number;
  priority: number;
  global: boolean;
  speech: boolean;
  loop: boolean;
  interrupt: boolean;
  /** Percent. */
  pitch: [number, number];
  /** 0..1, largest random drop in volume. */
  volumeDrop: number;
  /** Files at the start and end of `files` that only open or close a loop. */
  attack: number;
  decay: number;
}

export interface MusicTrack {
  name: string;
  file: string;
  title: string;
  volume: number;
  loop: boolean;
  /** -1 menu, map and score; 0 skirmish; 1 to 9 the campaign's order. */
  phase: number;
}

interface Entry { name: string; values: Map<string, string>; files: string[] }

export type ReadTable = (name: string) => Promise<string>;

const LIST_KEYS = new Set(['sounds', 'data']);

/** One table with everything it includes. Defaults: global, then per file. */
async function readEntries(root: string, read: ReadTable): Promise<Entry[]> {
  const entries: Entry[] = [];
  const global = new Map<string, string>();
  const readFile = async (file: string): Promise<void> => {
    let local = new Map<string, string>();
    let values = global;
    let entry: Entry | null = null;
    for (const raw of (await read(file.toLowerCase())).split(/\r?\n/)) {
      const include = /^\s*#include\s+"([^"]+)"/.exec(raw);
      if (include) { await readFile(include[1]); continue; }
      const line = raw.split(';')[0].trim();
      const head = /^\[([^\]]+)\]/.exec(line);
      if (head) {
        const name = head[1].trim().toLowerCase();
        entry = null;
        if (name === 'globaldefaults') values = global;
        else if (name === 'localdefaults') values = local = new Map();
        else if (name === 'sectiondefaults') values = local;
        else {
          values = new Map([...global, ...local]);
          entry = { name, values, files: [] };
          entries.push(entry);
        }
        continue;
      }
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      const key = line.slice(0, eq).trim().toLowerCase();
      const value = line.slice(eq + 1).trim();
      if (LIST_KEYS.has(key)) {
        entry?.files.push(...value.toLowerCase().replace(/["$]/g, '').split(/\s+/).filter(Boolean).map(f => f.replace(/\.wav$/, '')));
      } else {
        values.set(key, value);
      }
    }
  };
  await readFile(root);
  return entries;
}

export async function readSoundEvents(read: ReadTable): Promise<Map<string, SoundEvent>> {
  const events = new Map<string, SoundEvent>();
  for (const { name, values, files } of await readEntries('sfx.txt', read)) {
    if (files.length === 0) continue;
    const num = (key: string, fallback: number): number => {
      const n = parseFloat(values.get(key) ?? '');
      return Number.isFinite(n) ? n : fallback;
    };
    const words = (key: string): string[] => (values.get(key) ?? '').toLowerCase().split(/\s+/);
    const control = words('control');
    const type = words('type');
    const shift = words('fshift').map(Number).filter(Number.isFinite);
    const attack = control.includes('attack') ? num('attack', 1) : 0, decay = control.includes('decay') ? num('decay', 1) : 0;
    const priority = PRIORITIES.indexOf(words('priority')[0] as typeof PRIORITIES[number]);
    events.set(name, {
      name, files,
      volume: num('volume', 80) / 100,
      limit: num('limit', 5),
      range: num('range', 15),
      minVolume: num('minvolume', 40) / 100,
      priority: priority < 0 ? 2 : priority,
      global: type.includes('global'),
      speech: type.includes('dialog'),
      // The start of a carryall has only the end of a loop: it is heard once
      loop: control.includes('loop') && attack + decay < files.length,
      interrupt: control.includes('interrupt'),
      pitch: shift.length === 0 || values.get('fshift') === '' ? [0, 0] : [shift[0], shift[1] ?? shift[0]],
      volumeDrop: num('vshift', 0) / 100,
      attack, decay,
    });
  }
  return events;
}

/** Spoken line (ui-g024) -> file. The final game redirects many of them. */
export async function readDialog(read: ReadTable): Promise<Map<string, string>> {
  const lines = new Map<string, string>();
  for (const { name, files } of await readEntries('ui_comp.txt', read)) {
    if (files.length > 0) lines.set(name, files[files.length - 1]);
  }
  return lines;
}

/** sounds.txt: section -> name of a text -> the lines that are spoken for it, one after the other. All in lower case. */
async function readSpoken(read: ReadTable): Promise<Map<string, Map<string, string[]>>> {
  const sections = new Map<string, Map<string, string[]>>();
  let section: Map<string, string[]> | null = null;
  for (const line of (await read('sounds.txt')).split(/\r?\n/)) {
    const [name, id] = line.trim().toLowerCase().split(/\s+/);
    if (!name || name.startsWith(';')) continue;
    if (name === '[end]') section = null;
    else if (!section) {
      section = sections.get(name) ?? new Map();
      sections.set(name, section);
    } else if (id !== undefined) {
      // The last letter is the language
      section.set(name, [...section.get(name) ?? [], id.replace(/e$/, '')]);
    }
  }
  return sections;
}

/** Message (unitready) -> file, from the game's list of in-game messages. */
export async function readAnnouncements(read: ReadTable): Promise<Map<string, string>> {
  const [dialog, spoken] = await Promise.all([readDialog(read), readSpoken(read)]);
  return new Map([...spoken.get('ingamemessages') ?? []].map(([name, ids]) => {
    const id = ids[ids.length - 1];
    return [name, dialog.get(id) ?? id];
  }));
}

/** Section and key of a text in lower case -> its recordings, spoken one after the other. */
export type Recordings = Map<string, Map<string, string[]>>;

/** What the people of the story say. A few lines were never recorded. */
export async function readRecordings(read: ReadTable): Promise<Recordings> {
  const [entries, spoken] = await Promise.all([readEntries('dialog.txt', read), readSpoken(read)]);
  const files = new Map<string, string>();
  for (const { name, files: [file] } of entries) if (file && !files.has(name)) files.set(name, file);
  return new Map([...spoken].map(([section, texts]) =>
    [section, new Map([...texts].map(([key, ids]) => [key, ids.flatMap(id => files.get(id) ?? [])]))]));
}

export async function readMusic(read: ReadTable): Promise<MusicTrack[]> {
  return (await readEntries('music.txt', read)).filter(e => e.files.length > 0).map(({ name, values, files }) => ({
    name,
    file: files[0],
    title: values.get('title') ?? '',
    volume: Number(values.get('volume') ?? 80) / 100,
    loop: (values.get('loop') ?? '').toLowerCase() === 'yes',
    phase: Number(values.get('phase') ?? 0),
  }));
}
