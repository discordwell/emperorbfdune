import { enlarged } from '../enlarge/enlarged';
import type { FindLarge } from './Larger';
import { openPicture } from './OriginalFiles';
import { findOwnSet } from './ownSet';
import { clearBlack } from './Shelf';

/** Made in this browser out of the player's own file, and kept here for the next battle. */
const madeHere: FindLarge = async (name, by) => {
  const picture = await openPicture(name);
  if (!picture) return null;
  return enlarged(name, name.includes('@') && !name.includes('=') ? { ...picture, pixels: clearBlack(picture) } : picture, by);
};

/** Who has the word of a server gets what its owner has made there with more time; for all others, and for what is not in that set, this browser does it. */
export async function findLargerPictures(): Promise<FindLarge> {
  const own = await findOwnSet();
  return async (name, by) => await own?.(name, by) ?? madeHere(name, by);
}
