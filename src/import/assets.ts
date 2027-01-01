// Answers the addresses that the game asks for, /assets/... and /extracted/..., from the player's own files. Nothing is converted before it is asked for.
//
// The Python tools write the same files for the developer's way. What a name means here has to be what it means there.

import type { Source } from './formats/gamefile';
import { bagListLength, decodeSound, isMp3, readBagList, type BagEntry } from './formats/bag';
import { writePng } from './formats/png';
import { readRfh, unpackEntry, type ArchiveEntry } from './formats/rfh';
import { convertHeights, convertTerrain } from './formats/terrain';
import { readTga } from './formats/tga';
import { readXbf } from './formats/xbf';

/** The files that the browser keeps or can read from a server, by the names that recognise.ts gives them. */
export type Kept = ReadonlyMap<string, Source>;

export interface Answer { type: string; body: Uint8Array | Source }

interface Archive {
  data: Source;
  /** By the name in small letters. */
  entries: Map<string, ArchiveEntry>;
}

interface Bag {
  data: Source;
  /** By the name that addresses have for it. */
  entries: Map<string, BagEntry>;
}

const MODELS = '3DDATA0001';
const MAPS = 'MAPS0001';
const FILMS = 'MOVIES';
const HOUSES = ['AT', 'HK', 'OR'];
const BAGS: Record<string, string> = { sfx: 'AUDIO', dialog: 'DIALOG', music: 'MUSIC' };

const read = async (blob: Source, start = 0, end = blob.size): Promise<Uint8Array> => new Uint8Array(await blob.slice(start, end).arrayBuffer());
const text = (value: string, type: string): Answer => ({ type, body: new TextEncoder().encode(value) });
const json = (value: unknown): Answer => text(JSON.stringify(value), 'application/json');
const png = (body: Uint8Array): Answer => ({ type: 'image/png', body });
const glb = (body: Uint8Array): Answer => ({ type: 'model/gltf-binary', body });
/** How the sounds are named in addresses. */
const soundName = (name: string): string => name.toLowerCase().replaceAll(' ', '_');

export class OwnAssets {
  private readonly archives = new Map<string, Promise<Archive | null>>();
  private readonly bags = new Map<string, Promise<Bag | null>>();

  constructor(private readonly kept: Kept) {}

  /** Null if the player's files hold nothing of this name. */
  async answer(path: string): Promise<Answer | null> {
    const [, kind, folder, ...rest] = path.split('/');
    const name = rest.join('/');
    if (kind === 'extracted') return this.original(folder, name);
    if (kind !== 'assets') return null;
    switch (folder) {
      case 'textures': return this.texture(name);
      case 'models': return this.list(name);
      case 'maps': return rest[0] === 'terrain' && rest[1] ? this.terrain(rest[1]) : null;
      case 'audio': return this.sound(rest[0], rest.slice(1).join('/'));
      default: return null;
    }
  }

  private async originalNames(): Promise<string[]> {
    const names = async (archive: string) => [...(await this.archive(archive))?.entries.values() ?? []].map(entry => entry.name);
    const reliefs = (await names(MAPS)).filter(name => /^#.*\/texture\.dat$/.test(name)).map(name => `${MAPS}/${name}`);
    return [...(await names(MODELS)).filter(name => /\.(xbf|tga)$/i.test(name)), ...reliefs].sort();
  }

  /** As tools/setup-assets.sh lays the unpacked files out: a folder for each archive, and one for each house's disc. */
  private async original(archive: string, name: string): Promise<Answer | null> {
    if (HOUSES.includes(archive)) {
      const [kind, file = ''] = name.split('/');
      return this.soundIn(await this.bag(`${kind}-${archive}.BAG`), file);
    }
    if (archive === FILMS) {
      const film = this.kept.get(name);
      return film ? { type: 'application/octet-stream', body: film } : null;
    }
    const bag = await this.bag(`${archive.toUpperCase()}.BAG`);
    if (bag) return this.soundIn(bag, name);
    const body = await this.entry(archive, name);
    return body && { type: /\.(txt|ini)$/i.test(name) ? 'text/plain' : 'application/octet-stream', body };
  }

  private async texture(name: string): Promise<Answer | null> {
    const tga = await this.entry(MODELS, `Textures/${name.replace(/\.png$/, '').replaceAll('_pct_', '%')}.tga`);
    return tga && png(writePng(readTga(tga)));
  }

  /** The lists that tools/generate-manifest.js writes: what the game may ask for by its original name. */
  private async list(name: string): Promise<Answer | null> {
    if (name === 'original.json') return json(await this.originalNames());
    if (name === 'films.json') return json([...this.kept.keys()].filter(file => file.endsWith('.BIK')).map(file => `/extracted/${FILMS}/${file}`));
    return null;
  }

  private async terrain(name: string): Promise<Answer | null> {
    const [id, , kind] = name.split('.');
    const maps = await this.archive(MAPS);
    // "#M1 GM Name S LOD2/test.xbf", and two of the maps have "_" between the words.
    const mesh = maps && [...maps.entries.values()].find(({ name }) => name.startsWith(`#${id}`) && /[ _]/.test(name[id.length + 1]) && /\/test\.xbf$/i.test(name));
    if (!mesh) return null;
    const folder = mesh.name.slice(0, mesh.name.lastIndexOf('/') + 1);
    const xbf = readXbf(await this.unpack(maps, mesh));
    if (kind === 'heights') {
      const body = convertHeights(xbf);
      return body && { type: 'application/octet-stream', body };
    }
    return glb(await convertTerrain(id, xbf, async texture => {
      const tga = await this.entry(MODELS, `Textures/${texture}`) ?? await this.entry(MAPS, folder + texture);
      return tga && writePng(readTga(tga));
    }));
  }

  /** In the bag of the first disc, or in those of the houses. */
  private async sound(kind: string, name: string): Promise<Answer | null> {
    if (kind === 'tables') {
      const list = this.kept.get(name.toUpperCase());
      return list ? { type: 'text/plain', body: list } : null;
    }
    const bag = BAGS[kind];
    for (const suffix of bag ? ['', ...HOUSES.map(house => `-${house}`)] : []) {
      const found = await this.soundIn(await this.bag(`${bag}${suffix}.BAG`), name);
      if (found) return found;
    }
    return null;
  }

  private async soundIn(bag: Bag | null, name: string): Promise<Answer | null> {
    const entry = bag?.entries.get(soundName(name.replace(/\.\w+$/, '')));
    if (!bag || !entry) return null;
    return { type: isMp3(entry) ? 'audio/mpeg' : 'audio/wav', body: decodeSound(entry, await read(bag.data, entry.offset, entry.offset + entry.length)) };
  }

  private async entry(archive: string, name: string): Promise<Uint8Array | null> {
    const found = await this.archive(archive);
    const entry = found?.entries.get(name.toLowerCase());
    return entry ? this.unpack(found!, entry) : null;
  }

  private async unpack({ data }: Archive, entry: ArchiveEntry): Promise<Uint8Array> {
    return unpackEntry(entry, await read(data, entry.offset, entry.offset + entry.length));
  }

  private archive(name: string): Promise<Archive | null> {
    let found = this.archives.get(name);
    if (!found) this.archives.set(name, found = this.openArchive(name));
    return found;
  }

  private async openArchive(name: string): Promise<Archive | null> {
    const list = this.kept.get(`${name}.RFH`);
    const data = this.kept.get(`${name}.RFD`);
    if (!list || !data) return null;
    return { data, entries: new Map(readRfh(await read(list)).map(entry => [entry.name.toLowerCase(), entry])) };
  }

  private bag(name: string): Promise<Bag | null> {
    let found = this.bags.get(name);
    if (!found) this.bags.set(name, found = openBag(this.kept.get(name)));
    return found;
  }
}

async function openBag(data: Source | undefined): Promise<Bag | null> {
  if (!data) return null;
  const length = bagListLength(await read(data, 0, 16));
  const entries = length === null ? [] : readBagList(await read(data, 0, length));
  return { data, entries: new Map(entries.map(entry => [soundName(entry.name), entry])) };
}
