import { fetchAhead, openFile, openText } from '../../import/files';
import { SIGN } from '../../import/ownCopy';
import { withParts, type Part } from '../../import/pack';
import { readTga, type Picture } from '../../import/formats/tga';
import { readXbf, type Xbf } from '../../import/formats/xbf';

/**
 * The original models (.xbf) and pictures (.tga), read as they are.
 * The game's own names differ in case from the files, so everything is looked up in small letters.
 */
const ROOT = '/extracted/';
const ARCHIVE = '3DDATA0001/';

let names: Promise<Map<string, string>> | null = null;
/** Under way; who asks for one again later reads it again. */
const pictures = new Map<string, Promise<Picture | null>>();
const sizes = new Map<string, number>();

function listed(): Promise<Map<string, string>> {
  names ??= openText(SIGN)
    .then(list => {
      if (list === null) throw new Error('The list of original files is missing. Run: npm run manifest');
      const map = new Map<string, string>();
      for (const name of JSON.parse(list) as string[]) {
        const small = name.toLowerCase();
        map.set(small, name);
        // Models are asked for by their bare name; the folders hold no two alike that differ in more than place.
        const bare = small.slice(small.lastIndexOf('/') + 1);
        if (!map.has(bare)) map.set(bare, name);
      }
      return map;
    });
  return names;
}

const bytes = (path: string): Promise<Uint8Array<ArrayBuffer> | null> => openFile(ROOT + path);

/** Models that will be opened soon, each by the files of which the first that exists is wanted: they come together, and then their pictures. */
export async function fetchModelsAhead(models: readonly (readonly string[])[], picturesOf: (file: Uint8Array) => string[]): Promise<void> {
  const all = await listed();
  const addressOf = (name: string | undefined): string[] => name ? [ROOT + ARCHIVE + name] : [];
  const files = await fetchAhead(models.flatMap(names => addressOf(names.map(name => all.get(name.toLowerCase())).find(Boolean))));
  const keys = files.flatMap(file => file ? picturesOf(file) : []).map(pictureKey).filter(key => !sizes.has(key) && !pictures.has(key));
  await fetchAhead(keys.flatMap(key => addressOf(all.get(key))));
}

/** The first of these files that exists, e.g. ['at_inf_h0.xbf', 'at_inf_m0.xbf']. */
export async function openModel(...wanted: string[]): Promise<Xbf | null> {
  const all = await listed();
  for (const name of wanted) {
    const path = all.get(name.toLowerCase());
    const file = path ? await bytes(ARCHIVE + path) : null;
    if (file) return readXbf(file);
  }
  return null;
}

export async function hasModel(name: string): Promise<boolean> {
  return (await listed()).has(name.toLowerCase());
}

const pictureKey = (name: string): string => `textures/${name.toLowerCase().replace(/\.tga$/, '')}.tga`;

/** The longer side of a picture that was open once; 0 if there is none of this name. */
export const pictureSize = (name: string): number | undefined => sizes.get(pictureKey(name));

/** A picture by its original name, with or without .tga. */
export function openPicture(name: string): Promise<Picture | null> {
  const key = pictureKey(name);
  let picture = pictures.get(key);
  if (!picture) {
    picture = listed().then(async all => {
      const path = all.get(key);
      const file = path ? await bytes(ARCHIVE + path) : null;
      const read = file && readTga(file);
      if (read) fillHoles(read.pixels, read.width, read.height);
      sizes.set(key, read ? Math.max(read.width, read.height) : 0);
      return read;
    }).finally(() => pictures.delete(key));
    pictures.set(key, picture);
  }
  return picture;
}

/** Holes take the colour of what lies round them. Else the key colour or black would shine at their edges. */
export function fillHoles(pixels: Uint8Array, width: number, height: number): void {
  const count = width * height;
  let left = 0;
  for (let i = 3; i < count * 4; i += 4) if (pixels[i] === 0) left++;
  if (left === 0 || left === count) return;
  const open = new Uint32Array(left), isFilled = new Uint8Array(count), done = new Uint32Array(left);
  for (let i = 0, n = 0; i < count; i++) if (pixels[i * 4 + 3] === 0) open[n++] = i; else isFilled[i] = 1;
  for (let ring = 0; ring < 4 && left > 0; ring++) {
    let filled = 0, rest = 0;
    for (let k = 0; k < left; k++) {
      const i = open[k], x = i % width;
      const right = isFilled[x === width - 1 ? i - x : i + 1] ? (x === width - 1 ? i - x : i + 1) * 4 : -1, before = isFilled[x === 0 ? i + width - 1 : i - 1] ? (x === 0 ? i + width - 1 : i - 1) * 4 : -1;
      const under = i + width < count ? i + width : i + width - count, over = i >= width ? i - width : i - width + count;
      const below = isFilled[under] ? under * 4 : -1, above = isFilled[over] ? over * 4 : -1;
      const n = Number(right >= 0) + Number(before >= 0) + Number(below >= 0) + Number(above >= 0);
      if (n === 0) { open[rest++] = i; continue; }
      for (let c = 0; c < 3; c++) {
        pixels[i * 4 + c] = ((right >= 0 ? pixels[right + c] : 0) + (before >= 0 ? pixels[before + c] : 0) + (below >= 0 ? pixels[below + c] : 0) + (above >= 0 ? pixels[above + c] : 0)) / n;
      }
      done[filled++] = i;
    }
    // Only now: the next ring takes its colour from this one
    for (let k = 0; k < filled; k++) isFilled[done[k]] = 1;
    left = rest;
  }
}

/** A file of a map, or some parts of it. The folders are called "#T1 GM Harkonnen Jump Point S LOD2", and the list names one file of each. */
export async function openMapFile(mapId: string, name: string, parts?: readonly Part[]): Promise<Uint8Array<ArrayBuffer> | null> {
  const file = parts ? withParts(name, parts) : name;
  const all = await listed();
  const start = `maps0001/#${mapId.toLowerCase()}`;
  for (const [small, path] of all) {
    if (small.startsWith(start) && /[ _]/.test(small[start.length])) return bytes(path.slice(0, path.lastIndexOf('/') + 1) + file);
  }
  return null;
}
