import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canPlay, stateOf } from '../../src/import/recognise';
import { forget, Keeper, look } from '../../src/import/storage';

/**
 * A player closed the page while the first disc was being copied: the next visit began a game with half of its files,
 * and the battle never came. Another left it during the third disc: 30 of its 31 films were missing from the list, and
 * the page said that all was there. The browser is played here by its storage and by what the service worker hears.
 */

class Folder {
  readonly content = new Map<string, Uint8Array<ArrayBuffer> | Folder>();
  /** How often the browser still refuses, because a worker that was ended holds a file. */
  refusals = 0;

  async removeEntry(name: string): Promise<void> {
    if (this.refusals-- > 0) throw new DOMException(name, 'NoModificationAllowedError');
    this.content.delete(name);
  }

  async getDirectoryHandle(name: string, { create = false } = {}): Promise<Folder> {
    if (create && !this.content.has(name)) this.content.set(name, new Folder());
    return this.content.get(name) as Folder ?? Promise.reject(new DOMException(name, 'NotFoundError'));
  }

  async getFileHandle(name: string, { create = false } = {}) {
    if (create && !this.content.has(name)) this.content.set(name, new Uint8Array());
    if (!this.content.has(name)) throw new DOMException(name, 'NotFoundError');
    const bytes = () => this.content.get(name) as Uint8Array<ArrayBuffer>;
    const resize = (size: number) => { const next = new Uint8Array(size); next.set(bytes().subarray(0, size)); this.content.set(name, next); };
    return {
      getFile: async () => new File([bytes()], name),
      createSyncAccessHandle: async () => ({
        truncate: resize,
        write: (piece: Uint8Array, { at }: { at: number }) => { if (at + piece.length > bytes().length) resize(at + piece.length); bytes().set(piece, at); return piece.length; },
        flush: () => {}, close: () => {},
      }),
    };
  }
}

const ARCHIVES = ['3DDATA0001', 'AI0001', 'CAMPAIGN0001', 'MAPS0001', 'MISSIONS0001', 'MODEL0001', 'STRINGS0001', 'UI0001'].flatMap(name => [`${name}.RFH`, `${name}.RFD`]);
const FILMS = ['H01_F00E.BIK', 'H02_F00E.BIK', 'H03_F00E.BIK'];
const disc = (names: string[]): Map<string, Blob> => new Map(names.map(name => [name, new Blob([name])]));
const DISC_1 = disc(ARCHIVES), DISC_3 = disc(['DIALOG-HK.BAG', 'MUSIC-HK.BAG', ...FILMS]);

/** The browser ends in the middle of the file with this number, or not at all. */
async function copy(given: Map<string, Blob>, endsIn = Infinity): Promise<void> {
  const keeper = await Keeper.open();
  let count = 0;
  for (const [name, content] of await keeper.expect(given)) {
    if (++count < endsIn) await keeper.copy(name, content, () => {});
    else return keeper.copy(name, content.slice(0, 3), () => {});
  }
}

/** Asks the service worker as a page does. Null where it leaves the answer to the server, which has no game here. */
type Ask = (path: string) => Promise<unknown>;
async function serviceWorker(): Promise<Ask> {
  const hears = new Map<string, (event: unknown) => void>();
  vi.resetModules();
  vi.stubGlobal('self', { addEventListener: (name: string, run: (event: unknown) => void) => hears.set(name, run), location: { origin: 'http://game' } });
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  await import('../../src/import/sw');
  return async path => {
    let answer!: Promise<Response>;
    hears.get('fetch')!({ request: new Request(`http://game${path}`), respondWith: (given: Promise<Response>) => { answer = given; } });
    const response = await answer;
    return response.ok ? response.json() : null;
  };
}
const SIGN = '/assets/models/original.json', FILM_LIST = '/assets/models/films.json';

describe('Copying that was broken off', () => {
  let root: Folder;
  beforeEach(() => {
    root = new Folder();
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
  });

  it.each([1, 2, 9, ARCHIVES.length])('in file %i of the game: there is no game until the rest has come', async endsIn => {
    const ask = await serviceWorker();
    await copy(DISC_1, endsIn);
    expect(canPlay(await look())).toBe(false);
    expect(stateOf('game', await look())).toBe('incomplete');
    expect(await ask(FILM_LIST)).toBeNull();

    await copy(DISC_1);
    expect(canPlay(await look())).toBe(true);
  });

  it('in the third disc: it says so, and the game runs', async () => {
    await copy(DISC_1);
    await copy(DISC_3, 4);
    const kept = await look();
    expect(stateOf('HK', kept)).toBe('incomplete');
    expect(canPlay(kept)).toBe(true);
  });

  it('without a word to the service worker: the next page finds every film that is there', async () => {
    await copy(DISC_1);
    const ask = await serviceWorker();
    await ask(SIGN);
    expect(await ask(FILM_LIST)).toEqual([]);
    await copy(DISC_3);
    await ask(SIGN); // with this every page begins
    expect(await ask(FILM_LIST)).toHaveLength(FILMS.length);
  });

  it('by the player who removes the files: nothing of them stays', async () => {
    await copy(DISC_1, 5);
    root.refusals = 2;
    await forget();
    expect(root.content.size).toBe(0);
    await forget(); // with nothing there
  });
});
