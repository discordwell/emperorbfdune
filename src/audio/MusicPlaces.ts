/** Where the original's music can come from. The player's own copy goes before the server's own files; where neither has a piece there is silence. */
import { isServerOpen } from '../import/ownCopy';
import { listServer, serverAddress } from '../import/ownServer';
import type { MusicTrack } from './SoundTables';

const OWN_PATH = '/assets/audio/music/';

export type PlaceOfMusic = 'own' | 'server';
export interface MusicPlace { from: PlaceOfMusic; address: string }

export class MusicPlaces {
  /** Addresses on the server, by the name of a piece or of its file in small letters. */
  private onServer = new Map<string, string>();

  async lookAgain(): Promise<void> {
    if (this.onServer.size > 0 || !isServerOpen()) return;
    this.onServer = new Map((await listServer('music')).map(({ name, file }) => [name.toLowerCase(), serverAddress(file)]));
  }

  of({ name, file }: MusicTrack): MusicPlace[] {
    const address = this.onServer.get(name) ?? this.onServer.get(file);
    return [{ from: 'own', address: `${OWN_PATH}${encodeURIComponent(file)}.mp3` }, ...(address ? [{ from: 'server', address } as const] : [])];
  }
}
