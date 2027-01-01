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
  names ??= fetch('/assets/models/original.json')
    .then(answer => {
      if (!answer.ok) throw new Error(`The list of original files is missing (HTTP ${answer.status}). Run: npm run manifest`);
      return answer.json() as Promise<string[]>;
    })
    .then(list => {
      const map = new Map<string, string>();
      for (const name of list) {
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

async function bytes(path: string): Promise<Uint8Array | null> {
  const answer = await fetch(ROOT + path.split('/').map(encodeURIComponent).join('/'));
  return answer.ok ? new Uint8Array(await answer.arrayBuffer()) : null;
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
  let open: number[] = [];
  for (let i = 0; i < width * height; i++) if (pixels[i * 4 + 3] === 0) open.push(i);
  if (!open.length || open.length === width * height) return;
  const filled = new Uint8Array(width * height).fill(1);
  for (const i of open) filled[i] = 0;
  for (let ring = 0; ring < 4 && open.length; ring++) {
    const done: number[] = [];
    for (const i of open) {
      const x = i % width, y = (i - x) / width;
      let r = 0, g = 0, b = 0, n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const j = ((y + dy + height) % height) * width + (x + dx + width) % width;
        if (!filled[j]) continue;
        r += pixels[j * 4]; g += pixels[j * 4 + 1]; b += pixels[j * 4 + 2]; n++;
      }
      if (!n) continue;
      pixels[i * 4] = r / n; pixels[i * 4 + 1] = g / n; pixels[i * 4 + 2] = b / n;
      done.push(i);
    }
    for (const i of done) filled[i] = 1;
    open = open.filter(i => !filled[i]);
  }
}

/** A file of a map. The folders are called "#T1 GM Harkonnen Jump Point S LOD2", and the list names one file of each. */
export async function openMapFile(mapId: string, file: string): Promise<Uint8Array | null> {
  const all = await listed();
  const start = `maps0001/#${mapId.toLowerCase()}`;
  for (const [small, path] of all) {
    if (small.startsWith(start) && /[ _]/.test(small[start.length])) return bytes(path.slice(0, path.lastIndexOf('/') + 1) + file);
  }
  return null;
}
