// What a web server may hold for its owner, behind a password. The program that answers there is not part of this repository.
// The page knows no more of it than this:
//
//   GET /own/           404 or a page: nothing here. 401: something, and it is locked. 204, 403 or 200: open
//   POST /own/unlock    the word as it is. 204: right, and the browser has a cookie from then on. 403: wrong. 429: too often
//   GET /own/music/list.json, /own/game/list.json    what there is: ServerFile. tools/own-folder.ts makes both folders
//   GET /own/FILE       one of these files, also in parts

import type { Source } from './formats/gamefile';

export const OWN_SERVER = '/own/';

export type ServerState = 'none' | 'locked' | 'open';

export interface ServerFile {
  /** As the game calls it. */
  name: string;
  title: string;
  /** Where it lies under /own/. */
  file: string;
  /** In bytes. Music has none. */
  size?: number;
}

const isPage = (response: Response): boolean => response.headers.get('Content-Type')?.includes('html') ?? false;

export async function askServer(): Promise<ServerState> {
  const response = await fetch(OWN_SERVER, { cache: 'no-store' }).catch(() => null);
  if (response?.status === 401) return 'locked';
  if (response?.status === 204 || response?.status === 403) return 'open';
  return response?.status === 200 && !isPage(response) ? 'open' : 'none';
}

export type Unlocked = 'open' | 'wrong' | 'too often' | 'no answer';

export async function unlock(word: string): Promise<Unlocked> {
  const response = await fetch(`${OWN_SERVER}unlock`, { method: 'POST', body: word }).catch(() => null);
  switch (response?.status) {
    case 204: return 'open';
    case 403: return 'wrong';
    case 429: return 'too often';
    default: return 'no answer';
  }
}

/** Empty where the server has nothing of this kind. */
export async function listServer(kind: 'music' | 'game'): Promise<ServerFile[]> {
  const response = await fetch(`${OWN_SERVER}${kind}/list.json`, { cache: 'no-cache' }).catch(() => null);
  return response?.ok && !isPage(response) ? await response.json() as ServerFile[] : [];
}

export const serverAddress = (file: string): string => OWN_SERVER + file.split('/').map(encodeURIComponent).join('/');

/** The server has closed the door, or has not got the file any more. To ask again is of no use. */
export class Refused extends Error {}

/** A file, or a part of one, that is still on the server. It is fetched when it is read. */
export class FileOnServer implements Source {
  constructor(private readonly address: string, private readonly start: number, private readonly end: number, private readonly priority: RequestPriority = 'auto') {}

  get size(): number { return this.end - this.start; }

  slice(start = 0, end = this.size): FileOnServer {
    return new FileOnServer(this.address, this.start + Math.min(start, this.size), this.start + Math.min(end, this.size), this.priority);
  }

  async arrayBuffer(): Promise<ArrayBuffer> {
    if (this.size === 0) return new ArrayBuffer(0);
    const response = await fetch(this.address, { headers: { Range: `bytes=${this.start}-${this.end - 1}` }, priority: this.priority });
    if (response.status >= 400 && response.status < 500) throw new Refused(`${this.address}: ${response.status}`);
    if (response.status !== 206) throw new Error(`${this.address}: ${response.status} in place of a part`);
    return response.arrayBuffer();
  }
}
