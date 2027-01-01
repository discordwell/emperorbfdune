// The player's files in the browser: one folder of its private storage (OPFS), and in it a list of what he gave.

const FOLDER = 'game';
const LIST = 'list.json';

/** What of the player's files lies in this browser. */
export interface Kept {
  /** The files that are whole, by their names. */
  files: ReadonlyMap<string, File>;
  /** What he gave besides and is not whole: it is being copied, or the copying was broken off. */
  lacking: ReadonlySet<string>;
}

/** The size of each file that the player gave, by its name. It is written before the copying begins. */
type GivenList = Record<string, number>;

const openFolder = async (create: boolean): Promise<FileSystemDirectoryHandle> => (await navigator.storage.getDirectory()).getDirectoryHandle(FOLDER, { create });

/** A private window has the storage and refuses to open it. */
export const canStore = async (): Promise<boolean> => navigator.storage?.getDirectory ? navigator.storage.getDirectory().then(() => true, () => false) : false;

async function readList(): Promise<GivenList> {
  try {
    const file = await (await (await openFolder(false)).getFileHandle(LIST)).getFile();
    return JSON.parse(await file.text()) as GivenList;
  } catch {
    return {}; // nothing kept yet, or a browser that keeps nothing in this window
  }
}

/** Looks at the files themselves. Whoever wants to know what is there asks here: the page, the menu, the films and the service worker. */
export async function look(): Promise<Kept> {
  const given = Object.entries(await readList());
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
  truncate(size: number): void;
  write(content: Uint8Array, options: { at: number }): number;
  flush(): void;
  close(): void;
}

const STEP = 8 << 20;

/** Copies into the storage. For one worker at a time. */
export class Keeper {
  private constructor(private readonly folder: FileSystemDirectoryHandle) {}

  static async open(): Promise<Keeper> {
    return new Keeper(await openFolder(true));
  }

  /** From here on these files count as given. Those that are not whole yet come back, to be copied. */
  async expect(given: ReadonlyMap<string, Blob>): Promise<Map<string, Blob>> {
    const list = { ...await readList(), ...Object.fromEntries([...given].map(([name, { size }]) => [name, size])) };
    const content = new TextEncoder().encode(JSON.stringify(list));
    const file = await this.openFile(LIST);
    // In one piece and never empty: the browser may end at any time, and without the list nothing is there
    file.write(content, { at: 0 });
    file.truncate(content.length);
    file.flush();
    file.close();
    const { files } = await look();
    return new Map([...given].filter(([name]) => !files.has(name)));
  }

  /** The last piece makes the file as long as the list says, and so whole. */
  async copy(name: string, content: Blob, onProgress: (bytes: number) => void): Promise<void> {
    const file = await this.openFile(name);
    try {
      file.truncate(0);
      for (let at = 0; at < content.size; at += STEP) {
        const piece = new Uint8Array(await content.slice(at, at + STEP).arrayBuffer());
        if (file.write(piece, { at }) !== piece.length) throw new DOMException('There is no more room.', 'QuotaExceededError');
        onProgress(piece.length);
      }
      file.flush();
    } catch (error) {
      file.truncate(0);
      throw error;
    } finally {
      file.close();
    }
  }

  private async openFile(name: string): Promise<SyncHandle> {
    const handle = await this.folder.getFileHandle(name, { create: true }) as FileSystemFileHandle & { createSyncAccessHandle(): Promise<SyncHandle> };
    return handle.createSyncAccessHandle();
  }
}
