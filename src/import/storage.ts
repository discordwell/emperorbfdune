// The player's files in the browser: one folder of its private storage (OPFS), and in it a list of what he gave and one
// of what a server has for him (ownServer.ts).

import type { Source } from './formats/gamefile';
import { askServer, FileOnServer, serverAddress } from './ownServer';

const FOLDER = 'game';
const LIST = 'list.json';
const SERVER_LIST = 'server.json';

/** What of the player's files lies in this browser. */
export interface Kept {
  /** The files that are whole, by their names. */
  files: ReadonlyMap<string, File>;
  /** What he gave besides and is not whole: it is being copied, or the copying was broken off. */
  lacking: ReadonlySet<string>;
  /** Those among them that can be read from the server until they are here. */
  away: ReadonlyMap<string, FileOnServer>;
}

/** The size of each file that the player gave, by its name. It is written before the copying begins. */
type GivenList = Record<string, number>;

/** What the server has: the size of a file and where it lies under /own/, by its name here. */
type ServerList = Record<string, { size: number; file: string }>;

const openFolder = async (create: boolean): Promise<FileSystemDirectoryHandle> => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });

/** A private window has the storage and refuses to open it. */
export const canStore = async (): Promise<boolean> => navigator.storage?.getDirectory ? navigator.storage.getDirectory().then(() => true, () => false) : false;

async function readList<T extends GivenList | ServerList>(name: string): Promise<T> {
  try {
    const file = await (await (await openFolder(false)).getFileHandle(name)).getFile();
    return JSON.parse(await file.text()) as T;
  } catch {
    return {} as T; // nothing kept yet, or a browser that keeps nothing in this window
  }
}

/** Looks at the files themselves. Whoever wants to know what is there asks here: the page, the menu, the films and the service worker. */
export async function look(): Promise<Kept> {
  const { files, lacking } = await lookHere();
  const away = new Map<string, FileOnServer>();
  if (lacking.size === 0) return { files, lacking, away };
  const [given, onServer] = await Promise.all([readList<GivenList>(LIST), readList<ServerList>(SERVER_LIST)]);
  for (const name of lacking) {
    const found = onServer[name];
    // Another edition of the discs has other sizes, and its pieces do not go with these
    if (found && found.size === given[name]) away.set(name, new FileOnServer(serverAddress(found.file), 0, found.size));
  }
  if (away.size > 0 && await askServer() !== 'open') away.clear();
  return { files, lacking, away };
}

async function lookHere(): Promise<Pick<Kept, 'files' | 'lacking'>> {
  const given = Object.entries(await readList<GivenList>(LIST));
  const files = new Map<string, File>(), lacking = new Set<string>();
  if (given.length === 0) return { files, lacking };
  const folder = await openFolder(false);
  await Promise.all(given.map(async ([name, size]) => {
    const file = await folder.getFileHandle(name).then(handle => handle.getFile()).catch(() => null);
    if (file?.size === size) files.set(name, file);
    else lacking.add(name);
  }));
  return { files, lacking };
}

/** A worker that has just been ended in the middle of a file holds on to it for a moment, and the browser refuses. */
export async function forget(): Promise<void> {
  const root = await navigator.storage.getDirectory();
  for (let triesLeft = 50; ; triesLeft--) {
    try {
      return await root.removeEntry(FOLDER, { recursive: true });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return;
      if (triesLeft === 0) throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
}

/** Only in a worker. */
interface SyncHandle {
  getSize(): number;
  truncate(size: number): void;
  write(content: Uint8Array, options: { at: number }): number;
  flush(): void;
  close(): void;
}

const STEP = 4 << 20;

/** Copies into the storage. For one worker at a time. */
export class Keeper {
  private constructor(private readonly folder: FileSystemDirectoryHandle) {}

  static async open(): Promise<Keeper> {
    return new Keeper(await openFolder(true));
  }

  /** From here on these files count as given. Those that are not whole yet come back, to be copied. */
  async expect<T extends { size: number }>(given: ReadonlyMap<string, T>): Promise<Map<string, T>> {
    await this.write(LIST, { ...await readList<GivenList>(LIST), ...Object.fromEntries([...given].map(([name, { size }]) => [name, size])) });
    const { files } = await lookHere();
    return new Map([...given].filter(([name]) => !files.has(name)));
  }

  /** The same for what the server has. What is whole already stays as it is, also from discs of another edition. */
  async expectFromServer(given: ServerList): Promise<Map<string, ServerList[string]>> {
    const { files } = await lookHere();
    const wanted = Object.entries(given).filter(([name]) => !files.has(name));
    // This list first: what stands only in the other one counts as broken off
    await this.write(SERVER_LIST, Object.fromEntries(wanted));
    return this.expect(new Map(wanted));
  }

  /**
   * The last piece makes the file as long as the list says, and so whole. `goesOn`: what is there of it already stays.
   * `onProgress` is told how far it is, and may throw to end the copying.
   */
  async copy(name: string, content: Source, onProgress: (bytes: number) => void, goesOn = false): Promise<void> {
    const file = await this.openFile(name);
    let isFull = false;
    try {
      let at = goesOn ? Math.min(file.getSize(), content.size) : 0;
      file.truncate(at);
      if (at > 0) onProgress(at);
      while (at < content.size) {
        const piece = new Uint8Array(await content.slice(at, at + STEP).arrayBuffer());
        isFull = true;
        if (file.write(piece, { at }) !== piece.length) throw new DOMException('There is no more room.', 'QuotaExceededError');
        isFull = false;
        onProgress(at += piece.length);
      }
      file.flush();
    } catch (error) {
      // Half a file that cannot grow only takes the room
      if (isFull || !goesOn) file.truncate(0);
      throw error;
    } finally {
      file.close();
    }
  }

  /** In one piece and never empty: the browser may end at any time, and without the list nothing is there. */
  private async write(name: string, list: GivenList | ServerList): Promise<void> {
    const content = new TextEncoder().encode(JSON.stringify(list));
    const file = await this.openFile(name);
    file.write(content, { at: 0 });
    file.truncate(content.length);
    file.flush();
    file.close();
  }

  private async openFile(name: string): Promise<SyncHandle> {
    const handle = await this.folder.getFileHandle(name, { create: true }) as FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncHandle> };
    return handle.createSyncAccessHandle();
  }
}
