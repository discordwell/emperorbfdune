import { askServer, serverAddress } from '../../import/ownServer';
import type { FindLarge } from './Larger';

/**
 * Larger pictures that the owner of a server has made from his own discs (tools/sharp), behind his password: sharp/index.json
 * beside the game's files. Where the door is closed or there is no such set, everybody has what this browser makes by itself.
 */
interface OwnSet { /** By the name of the original picture in small letters: its file, and whether alpha lies below the colour. */ pictures: Record<string, { file: string; hasAlpha: boolean }> }

const isSet = (set: unknown): set is OwnSet => typeof (set as OwnSet | null)?.pictures === 'object';

export async function findOwnSet(): Promise<FindLarge | null> {
  if (await askServer() !== 'open') return null;
  const answer = await fetch(serverAddress('sharp/index.json'), { cache: 'no-cache' }).catch(() => null);
  if (!answer?.ok || !answer.headers.get('Content-Type')?.includes('json')) return null;
  const set: unknown = await answer.json().catch(() => null);
  if (!isSet(set)) return null;
  return async name => {
    const picture = set.pictures[name.toLowerCase().replace(/\.tga$/, '')];
    return picture ? { address: serverAddress(`sharp/${picture.file}`), hasAlpha: picture.hasAlpha } : null;
  };
}
