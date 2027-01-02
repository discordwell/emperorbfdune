/**
 * What pictures the game has, where each is seen and how large, for tools/sharp/enlarge.py.
 *
 *   npx tsx tools/sharp/list.ts OUT [EXTRACTED]
 *
 * OUT/small/NAME.png: each picture as the engine reads it. OUT/list.json: for each its size, the models and maps that wear it,
 * whether it goes on at its other side there, and how many pixels of a screen of 1080 lines one of its points takes at the usual
 * distance. Nothing that comes out goes into the repository.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readTga } from '../../src/import/formats/tga';
import { writePng } from '../../src/import/formats/png';
import { readXbf, type XbfNode } from '../../src/import/formats/xbf';

/** Lines of the screen that one unit of the models takes at the usual distance: SceneManager.setLens, USUAL_DISTANCE, MODEL_SCALE. */
const PER_UNIT = 1080 / (2 * 80.6 * Math.tan(Math.PI / 8) * 0.75) * (2 / 32);

export interface Listed {
  width: number;
  height: number;
  /** Folder/file without its ending, at most twelve. */
  models: string[];
  count: number;
  maps: number;
  /** Across, down */
  tiles: [boolean, boolean];
  /** Of the screen for a point of the picture, the middle value by area; 0 if no model wears it. */
  pixels: number;
}

const [out, extracted = 'extracted'] = process.argv.slice(2);
if (!out) { console.error('npx tsx tools/sharp/list.ts OUT [EXTRACTED]'); process.exit(1); }
const root = join(extracted, '3DDATA0001');
/** Not a Buffer, whose slices share its memory. */
const read = (path: string): Uint8Array => new Uint8Array(readFileSync(path));
const keyOf = (name: string): string => name.toLowerCase().replace(/\.tga$/, '');
const namesOf = (data: Uint8Array): string[] => Buffer.from(data).toString('latin1').split(/\x00\x00|\x00\x02/).map(name => name.replace(/[\x00-\x1f]/g, '')).filter(Boolean);

const list = new Map<string, Listed>();
const densities = new Map<string, [number, number][]>();
mkdirSync(join(out, 'small'), { recursive: true });
for (const file of readdirSync(join(root, 'Textures'))) {
  if (!/\.tga$/i.test(file)) continue;
  const picture = readTga(read(join(root, 'Textures', file)));
  writeFileSync(join(out, 'small', `${keyOf(file)}.png`), writePng(picture));
  list.set(keyOf(file), { width: picture.width, height: picture.height, models: [], count: 0, maps: 0, tiles: [false, false], pixels: 0 });
}

function look(path: string, isMap: boolean): void {
  const xbf = readXbf(read(path)), names = namesOf(xbf.textureData).map(keyOf), seen = new Set<string>();
  const walk = (node: XbfNode, scale: number): void => {
    const size = scale * Math.cbrt(Math.abs(determinant(node.matrix))) || scale;
    for (let i = 0; i < node.faceCount; i++) {
      const name = names[node.faces[i * 5 + 3]], entry = name === undefined ? undefined : list.get(name);
      if (!entry) continue;
      seen.add(name);
      const uv = node.uvs.subarray(i * 6, i * 6 + 6), corners = [0, 1, 2].map(k => node.faces[i * 5 + k] * 6);
      for (const side of [0, 1] as const) {
        const along = [uv[side], uv[side + 2], uv[side + 4]];
        if (Math.max(...along) - Math.min(...along) > 1.05 || Math.max(...along) > 1.05 || Math.min(...along) < -0.05) entry.tiles[side] = true;
      }
      const [a, b, c] = corners.map(at => node.vertices.subarray(at, at + 3));
      if (c.length < 3) continue;
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) * size * size;
      const points = Math.abs((uv[2] - uv[0]) * (uv[5] - uv[1]) - (uv[4] - uv[0]) * (uv[3] - uv[1])) * entry.width * entry.height;
      if (!isMap && area > 0 && points > 0) densities.set(name, [...densities.get(name) ?? [], [Math.sqrt(area / points) * PER_UNIT, area]]);
    }
    for (const child of node.children) walk(child, size);
  };
  for (const node of xbf.nodes) walk(node, 1);
  for (const name of seen) {
    const entry = list.get(name)!;
    if (isMap) entry.maps++;
    else if (++entry.count <= 12) entry.models.push(path.slice(root.length + 1).replace(/\.xbf$/i, ''));
  }
}

function determinant(m: Float64Array): number {
  return m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]);
}

for (const folder of readdirSync(root, { withFileTypes: true })) if (folder.isDirectory() && folder.name !== 'Textures') {
  for (const file of readdirSync(join(root, folder.name), { recursive: true }) as string[]) if (/\.xbf$/i.test(file)) look(join(root, folder.name, file), false);
}
for (const folder of readdirSync(join(extracted, 'MAPS0001'))) for (const file of ['test.xbf', 'test.xbF', 'test.XBF']) {
  try { look(join(extracted, 'MAPS0001', folder, file), true); break; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error; }
}
for (const [name, each] of densities) {
  each.sort((a, b) => a[0] - b[0]);
  const half = each.reduce((sum, [, area]) => sum + area, 0) / 2;
  let sum = 0;
  list.get(name)!.pixels = +(each.find(([, area]) => (sum += area) >= half)?.[0] ?? 0).toFixed(2);
}
writeFileSync(join(out, 'list.json'), JSON.stringify(Object.fromEntries([...list].sort(([a], [b]) => a.localeCompare(b))), null, 1));
console.log(`${list.size} pictures, ${densities.size} on models, ${[...list.values()].filter(({ maps }) => maps).length} on maps`);
