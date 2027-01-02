import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { openFile } from '../import/files';
import { layWash, readWash, readWashAt, washParts } from '../import/formats/wash';
import { fillHoles, openMapFile, openPicture } from './original/OriginalFiles';
import { handOver, pictureArray, takesDxt } from './original/Shelf';
import type { MapLighting } from '../config/MapLoader';
import { worldOf } from '../config/Worlds';
import { later, pause } from '../utils/Later';
import { askFiner } from './finerAsked';
import type { FinerGround, PlainGround } from './ground/FinerGround';
import { form, GroundForm } from './ground/Form';
import { fragmentShader, PICTURE_SIZE, vertexShader } from './ground/GroundShader';
import { grain, loadGrain } from './ground/Grain';
import { isOriginal, look } from './Look';
import { Sight } from './Sight';
import { drawnMesh, shadeOf, SHADE, type Cover } from './drawnMesh';
import type { DrawnGround } from './drawnShape';
import { setGroundColor, setMapLight, setSoil, surroundings, toSun, usualSun } from './Surroundings';

/**
 * The ground of a map in one draw call: the original mesh with its small pictures, over them the large one that the makers
 * painted for the whole map (test.CPT), all in the light and shade that they baked for it (texture.dat), then spice, the
 * shadow of the models and the shroud. The original does the same: mix(tile, painted, its alpha) * (ambient + sun * light).
 */
/** Points of the painted picture and of the baked light on a tile */
const PER_TILE = 8;
const LIGHT_WIDTH = 2048;
/** So much spice covers the sand altogether. At the start of a battle 1.2 lie on a tile. */
const THICKEST = 1.5;
/** What a drawn map is made of: sand, rock, the wall of a cliff, stones and the dust bowl, in the order in which the shader takes them */
const DRAWN_PICTURES = ['systembigsand', 'systembigrock', 'smooth', 'infrock2', 'dustbowl'];
/** Every drawn map lies in the light of an afternoon. */
const DAY: MapLighting = { sunDirection: [1, 1.5, 0.9], ambientColor: [76, 68, 62], sunColor: [240, 180, 130], groundColor: [60, 48, 38], skyColor: [226, 154, 98] };

type Corners = Pick<THREE.BufferAttribute, 'array' | 'count'>;

/** A triangle that leans so far is a slope and not a floor: 1 minus the height of its normal. */
const LEANS = 0.03;
/** World units: where pieces of the makers' ground meet, one point is up to four that lie this near to each other */
const SAME = 0.15;

/**
 * For each corner of a triangle what the shader has in vCliff. All triangles that meet in a point have the same there, or one
 * sees their edges: none where the slope goes on as something else, as beside a ramp, and the mean of what each is of the cliff.
 */
export function cliffsOf({ array: places, count }: Corners, { array: normals }: Corners, isCliff: (corner: number) => boolean): Float32Array {
  interface Point { x: number; y: number; z: number; uppers: number; count: number; isCliff: boolean; normal: [number, number, number]; /** Another one in the same cell */ next: Point | null }
  const cliffs = new Float32Array(count * 3), cells = new Map<number, Point>();
  const cellAt = (x: number, y: number, z: number): number => (Math.floor(x) * 2048 + Math.floor(z)) * 2048 + Math.floor(y);
  const pointAt = (corner: number): Point | undefined => {
    const x = places[corner * 3], y = places[corner * 3 + 1], z = places[corner * 3 + 2];
    for (let i = Math.floor(x - SAME); i <= x + SAME; i++) for (let j = Math.floor(y - SAME); j <= y + SAME; j++) for (let k = Math.floor(z - SAME); k <= z + SAME; k++) {
      for (let point = cells.get(cellAt(i, j, k)) ?? null; point; point = point.next) {
        if (Math.abs(point.x - x) < SAME && Math.abs(point.y - y) < SAME && Math.abs(point.z - z) < SAME) return point;
      }
    }
    return undefined;
  };
  const newPoint = (corner: number): Point => {
    const x = places[corner * 3], y = places[corner * 3 + 1], z = places[corner * 3 + 2], cell = cellAt(x, y, z);
    const point: Point = { x, y, z, uppers: 0, count: 0, isCliff: true, normal: [0, 0, 0], next: null };
    let last = cells.get(cell);
    if (!last) { cells.set(cell, point); return point; }
    while (last.next) last = last.next;
    return last.next = point;
  };
  for (let i = 0; i < count; i += 3) if (isCliff(i)) {
    let height = 0, over = 0;
    for (let at = i; at < i + 3; at++) height += places[at * 3 + 1];
    for (let at = i; at < i + 3; at++) over += (places[at * 3 + 1] - height / 3) * normals[at * 3 + 1];
    for (let at = i; at < i + 3; at++) {
      const point = pointAt(at) ?? newPoint(at);
      // Where a cliff is flatter above than below it bends over from the plateau, else it runs out into the ground at its foot
      if (over > 0) point.uppers++;
      for (let k = 0; k < 3; k++) point.normal[k] += normals[at * 3 + k];
      point.count++;
    }
  }
  if (cells.size === 0) return cliffs;
  for (let i = 0; i < count; i += 3) if (!isCliff(i) && leans(places, i * 3)) {
    for (let at = i; at < i + 3; at++) { const point = pointAt(at); if (point) point.isCliff = false; }
  }
  for (let at = 0; at < count; at++) if (isCliff(at)) {
    const { isCliff: isWhole, uppers, count: met, normal } = pointAt(at)!;
    cliffs[at * 3] = Number(isWhole);
    cliffs[at * 3 + 1] = uppers / met;
    cliffs[at * 3 + 2] = 1 - normal[1] / (Math.hypot(...normal) || 1);
  }
  return cliffs;
}

/** Is the triangle whose corners begin here a slope? */
function leans(places: ArrayLike<number>, at: number): boolean {
  const ax = places[at] - places[at + 3], ay = places[at + 1] - places[at + 4], az = places[at + 2] - places[at + 5];
  const cx = places[at + 6] - places[at + 3], cy = places[at + 7] - places[at + 4], cz = places[at + 8] - places[at + 5];
  const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax, size = x * x + y * y + z * z;
  return 1 - (size > 0 ? Math.abs(y / Math.sqrt(size)) : 0) > LEANS;
}

/** Side of a plot in world units. Only the plots in sight are drawn. */
const PLOT = 16;
/** A piece of the ground: its triangles lie one after the other. */
interface Plot { start: number; count: number; middle: THREE.Vector3; radius: number; box: THREE.Box3; /** Nobody has ever seen anything of it: it would be painted black on black. */ isDark: boolean }

/** What one picture covers in the file: three corners for each triangle, by their numbers in the lists */
interface Piece { position: ArrayLike<number>; normal: ArrayLike<number>; uv: ArrayLike<number>; index: ArrayLike<number>; swing: number }

/**
 * All corners of all triangles in one geometry, with what the shader has in vCell and the number of the piece as `layer`. The triangles
 * of each plot lie together, row after row, so that those in sight make a few long pieces.
 */
function inPlots(pieces: readonly Piece[]): { geometry: THREE.BufferGeometry; plots: Plot[] } {
  const triangles = pieces.reduce((sum, { index }) => sum + index.length / 3, 0), columns = new Uint16Array(triangles), rows = new Uint16Array(triangles);
  let across = 1, down = 1, n = 0;
  for (const { position, index } of pieces) for (let i = 0; i < index.length; i += 3, n++) {
    const a = index[i] * 3, b = index[i + 1] * 3, c = index[i + 2] * 3;
    const x = columns[n] = Math.max(0, Math.floor((position[a] + position[b] + position[c]) / 3 / PLOT));
    const z = rows[n] = Math.max(0, Math.floor((position[a + 2] + position[b + 2] + position[c + 2]) / 3 / PLOT));
    if (x >= across) across = x + 1;
    if (z >= down) down = z + 1;
  }
  const plots: Plot[] = Array.from({ length: across * down }, () => ({ start: 0, count: 0, middle: new THREE.Vector3(), radius: 0, box: new THREE.Box3(), isDark: false }));
  for (n = 0; n < triangles; n++) plots[rows[n] * across + columns[n]].count += 3;
  const next = new Uint32Array(plots.length);
  for (let i = 1; i < plots.length; i++) next[i] = plots[i].start = plots[i - 1].start + plots[i - 1].count;

  const corners = triangles * 3, places = new Float32Array(corners * 3), normals = new Float32Array(corners * 3), uvs = new Float32Array(corners * 2), cells = new Float32Array(corners * 3), layers = new Float32Array(corners);
  n = 0;
  pieces.forEach(({ position, normal, uv, index, swing }, layer) => {
    for (let i = 0; i < index.length; i += 3, n++) {
      const plot = rows[n] * across + columns[n], { min, max } = plots[plot].box, to = next[plot];
      next[plot] += 3;
      let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
      for (let k = 0; k < 3; k++) {
        const from = index[i + k], at = (to + k) * 3, x = places[at] = position[from * 3], y = places[at + 1] = position[from * 3 + 1], z = places[at + 2] = position[from * 3 + 2];
        if (x < min.x) min.x = x; if (x > max.x) max.x = x;
        if (y < min.y) min.y = y; if (y > max.y) max.y = y;
        if (z < min.z) min.z = z; if (z > max.z) max.z = z;
        for (let side = 0; side < 3; side++) normals[at + side] = normal[from * 3 + side];
        const u = uvs[(to + k) * 2] = uv[from * 2], v = uvs[(to + k) * 2 + 1] = uv[from * 2 + 1];
        if (u < u0) u0 = u; if (u > u1) u1 = u;
        if (v < v0) v0 = v; if (v > v1) v1 = v;
        layers[to + k] = layer;
      }
      const x = Math.floor(u0 + 0.01), y = Math.floor(v0 + 0.01), is = swing || Number(u1 <= x + 1.01 && v1 <= y + 1.01);
      for (let at = to * 3; at < to * 3 + 9; at += 3) { cells[at] = x; cells[at + 1] = y; cells[at + 2] = is; }
    }
  });

  const geometry = new THREE.BufferGeometry(), all = new THREE.Box3();
  for (const [name, array, size] of [['position', places, 3], ['normal', normals, 3], ['uv', uvs, 2], ['cell', cells, 3], ['layer', layers, 1]] as const) geometry.setAttribute(name, new THREE.BufferAttribute(array, size));
  const filled = plots.filter(({ count }) => count > 0);
  for (const plot of filled) {
    plot.box.getCenter(plot.middle);
    plot.radius = plot.box.min.distanceTo(plot.box.max) / 2;
    all.union(plot.box);
  }
  geometry.boundingSphere = all.getBoundingSphere(new THREE.Sphere());
  return { geometry, plots: filled };
}

/** The graphics card has the numbers now. */
function forget(this: { array: unknown }): void { this.array = null; }

/** The mean colour of the ground that one can stand on, without light and then as much of it as the sun meets. */
function colorsOf(geometry: THREE.BufferGeometry, pictures: Uint8Array, wash: Uint8Array, light: Uint8Array, width: number, height: number): [THREE.Color, THREE.Color] {
  const { position, normal, layer } = geometry.attributes, size = PICTURE_SIZE * PICTURE_SIZE * 4;
  const means = Array.from({ length: pictures.length / size }, (_, i) => {
    const sum = [0, 0, 0];
    for (let at = i * size; at < (i + 1) * size; at += 52) for (let k = 0; k < 3; k++) sum[k] += pictures[at + k];
    return sum.map(each => each / (size / 52));
  });
  const all = [0, 0, 0], sunny = [0, 0, 0], paint = new Uint8Array(4), places = position.array, normals = normal.array, layers = layer.array;
  let count = 0;
  for (let i = 0; i < position.count; i += 3) {
    const mean = means[layers[i]];
    // Not the walls, nor the black of an abyss
    if (normals[i * 3 + 1] < 0.9 || mean[0] + mean[1] + mean[2] < 24) continue;
    const x = Math.floor(places[i * 3] / 2 * PER_TILE), y = Math.floor(places[i * 3 + 2] / 2 * PER_TILE);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    readWashAt(wash, width, x, y, paint);
    const cover = paint[3] / 255, lit = 1 - light[y * width + x] / 255;
    for (let k = 0; k < 3; k++) {
      const color = (mean[k] + (paint[k] - mean[k]) * cover) / 255;
      all[k] += color;
      sunny[k] += color * lit;
    }
    count++;
  }
  const color = (sum: number[]): THREE.Color => new THREE.Color().fromArray(sum.map(each => each / Math.max(1, count)));
  return [color(all), color(sunny)];
}

/** One picture for the whole map */
function overTheMap(data: Uint8Array<ArrayBuffer>, width: number, height: number, format: THREE.PixelFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, height, format);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  handOver(texture);
  return texture;
}

/** One picture for each layer, that tile */
function layered(data: Uint8Array<ArrayBuffer>, size: number, anisotropy: number): THREE.DataArrayTexture {
  const texture = new THREE.DataArrayTexture(data, size, size, data.length / (size * size * 4));
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  handOver(texture);
  return texture;
}

/** The painted picture as it is on the disc. It has eight points on a tile and never lies so far away that it would need smaller copies. */
function compressed(blocks: Uint8Array<ArrayBuffer>, width: number, height: number): THREE.CompressedTexture {
  const texture = new THREE.CompressedTexture([{ data: blocks, width, height }], width, height, THREE.RGBA_S3TC_DXT3_Format);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.onUpdate = () => { texture.mipmaps = []; };
  texture.needsUpdate = true;
  return texture;
}

/** What the makers painted over the whole map: in DXT3, the light that they baked, and the mean colours that models take from the ground */
interface Paint { wash: Uint8Array<ArrayBuffer>; light: Uint8Array<ArrayBuffer>; colors: [THREE.Color, THREE.Color] }
/** The ground of a map, ready for the graphics card */
interface MadeGround { geometry: THREE.BufferGeometry; plots: Plot[]; pictures: THREE.DataArrayTexture; paint: Paint | null; /** What the better looks have to know of it: no picture waits for that, and in the original look nobody asks */ finer: Promise<FinerGround | null> | null }

/** Of the battle that is likely to come next */
let ahead: { mapId: string; ground: Promise<MadeGround> } | null = null;

/** Makes the ground of this map ready before the battle begins. Only the last one is kept. `breathe`: between two pieces of the work, where a picture is not to be held up. */
export function expectGround(mapId: string, width: number, depth: number, breathe?: () => Promise<void>): Promise<void> {
  if (ahead?.mapId !== mapId) {
    const now = ahead = { mapId, ground: makeGround(mapId, width, depth, breathe) };
    // Whoever needs it then tries again
    now.ground.catch(() => { if (ahead === now) ahead = null; });
  }
  return ahead!.ground.then(() => {}, () => {});
}

async function makeGround(mapId: string, width: number, depth: number, breathe = async (): Promise<void> => {}, isFiner = !isOriginal()): Promise<MadeGround> {
  const [gltf, wash, shade] = await Promise.all([
    openFile(`/assets/maps/terrain/${mapId}.terrain.glb`).then(file => {
      if (!file) throw new Error(`No ground for map ${mapId}`);
      return new GLTFLoader().parseAsync(file.buffer, '');
    }),
    openMapFile(mapId, 'test.CPT', washParts(width * PER_TILE, depth * PER_TILE)),
    openMapFile(mapId, 'texture.dat', [[0, LIGHT_WIDTH * depth * PER_TILE]]),
  ]);
  const pieces: Piece[] = [], images: CanvasImageSource[] = [], cliffs: boolean[] = [], names: string[] = [];
  gltf.scene.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return;
    const { name, map } = node.material as THREE.MeshStandardMaterial, image = map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
    if (!image) return;
    const { attributes: { position, normal, uv }, index } = node.geometry as THREE.BufferGeometry;
    pieces.push({
      position: position.array, normal: normal.array, uv: uv.array, index: index?.array ?? Uint32Array.from({ length: position.count }, (_, i) => i),
      swing: /^sea/i.test(name) ? -2 : /^dustbowl$/i.test(name) ? -1 : 0,
    });
    cliffs.push(/cliff/i.test(name) && !/ramp/i.test(name));
    images.push(image);
    names.push(name);
  });
  const { geometry, plots } = inPlots(pieces), { position, normal, layer } = geometry.attributes as Record<string, THREE.BufferAttribute>;
  await breathe();

  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PICTURE_SIZE;
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  const data = new Uint8Array(PICTURE_SIZE * PICTURE_SIZE * 4 * images.length);
  images.forEach((image, layer) => {
    pen.clearRect(0, 0, PICTURE_SIZE, PICTURE_SIZE);
    pen.drawImage(image, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
    const pixels = new Uint8Array(pen.getImageData(0, 0, PICTURE_SIZE, PICTURE_SIZE).data);
    fillHoles(pixels, PICTURE_SIZE, PICTURE_SIZE);
    data.set(pixels, layer * pixels.length);
  });
  const pictures = layered(data, PICTURE_SIZE, 8);

  await breathe();
  geometry.setAttribute('cliff', new THREE.BufferAttribute(cliffsOf(position, normal, at => cliffs[layer.array[at]]), 3));
  await breathe();
  // The geometry forgets these lists when the graphics card has them, so they are held here. The worker begins after the first picture: until then it would take a processor from the rules
  const plain: PlainGround = { names, pixels: data, size: PICTURE_SIZE, corners: { position: position.array as Float32Array, layer: layer.array as Float32Array } };
  const finer = !isFiner ? null : new Promise<FinerGround | null>(done => later(() => void askFiner('ground', plain).then(done)));
  await breathe();
  const paint = wash && shade && paintOf(wash, shade, width * PER_TILE, depth * PER_TILE, geometry, data);
  // three.js sets everything up and draws nothing; `drawPlots` does
  geometry.setDrawRange(0, 0);
  for (const attribute of Object.values(geometry.attributes)) (attribute as THREE.BufferAttribute).onUpload(forget);
  return { geometry, plots, pictures, paint, finer };
}

function paintOf(file: Uint8Array, shade: Uint8Array, width: number, height: number, geometry: THREE.BufferGeometry, pictures: Uint8Array): Paint {
  const wash = layWash(file, width, height), light = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) light.set(shade.subarray(row * LIGHT_WIDTH, row * LIGHT_WIDTH + width), row * width);
  return { wash, light, colors: colorsOf(geometry, pictures, wash, light, width, height) };
}

/** Seconds in which the finer grain of the better looks comes, when it is ready */
const COMES = 0.5;

export class Ground {
  /** There from the beginning, so that the graphics card can translate its program while the map is still coming */
  private readonly mesh: THREE.Mesh;
  private spice: THREE.DataTexture | null = null;
  /** None in the editor, where new ground is drawn whole */
  private plots: readonly Plot[] = [];
  private readonly sight = new Sight();
  private shroud: THREE.Texture | null = null;
  private shroudVersion = -1;
  private readonly uniforms = {
    ...surroundings,
    pictures: { value: null as THREE.Texture | null },
    /** What each picture shows at each of its points, and the detail that the better looks give to it */
    natures: { value: null as THREE.Texture | null },
    sandOverRock: { value: new THREE.Vector3() },
    grain,
    ...form,
    /** Snow lies in drifts, and grass in cushions. */
    isSnowy: { value: false },
    detailed: look.fine,
    /** 0 until the natures of this ground and the grain are there, and then up to 1 */
    known: { value: 0 },
    usualSun,
    painted: { value: null as THREE.Texture | null },
    bakedShade: { value: null as THREE.Texture | null },
    /** It has a painted picture and baked light. */
    isOriginal: { value: false },
    /** A player's own map, for which the shader mixes the pictures itself */
    isDrawn: { value: false },
    spice: { value: null as THREE.Texture | null },
    spicePicture: { value: null as THREE.Texture | null },
    glint: { value: 0 },
  };

  private readonly form = new GroundForm(this.uniforms.natures, this.uniforms.isDrawn, (renderer, { attributes: { position }, drawRange }) => {
    // See drawPlots; a drawn map is drawn whole anyhow
    if (drawRange.count === 0) { const gl = renderer.getContext(); gl.drawArrays(gl.TRIANGLES, 0, position.count); }
  });
  private hasNatures = false;

  /** How it was loaded. What the graphics card has is not kept here. */
  private again: (() => Promise<void>) | null = null;

  constructor(private readonly scene: THREE.Scene) {
    const mesh = this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide }));
    mesh.name = 'ground';
    mesh.visible = false;
    mesh.onAfterRender = (renderer, _scene, camera) => this.drawPlots(renderer, camera);
    mesh.frustumCulled = false;
    // After the models: it is the dearest thing in the picture for the card, and what they hide of it is then not painted
    mesh.renderOrder = 3;
    scene.add(mesh);
  }

  /** After the browser has lost the graphics card and got it back. */
  async refill(): Promise<void> {
    if (!this.again) return;
    this.mesh.visible = false;
    this.form.forget();
    await this.again();
    this.mesh.visible = true;
  }

  async load(mapId: string, width: number, depth: number): Promise<void> {
    this.again = () => this.load(mapId, width, depth);
    surroundings.mapSize.value.set(width * 2, depth * 2);
    setSoil(worldOf(mapId).soil);
    this.uniforms.isSnowy.value = worldOf(mapId).name === 'Draconis';
    const coming = ahead?.mapId === mapId ? ahead.ground : makeGround(mapId, width, depth);
    ahead = null;
    const [{ geometry, plots, pictures, paint, finer }] = await Promise.all([coming, this.loadSpicePicture()]);
    if (paint) this.paint(paint, width * PER_TILE, depth * PER_TILE);
    this.plots = plots;
    this.shroud = null;
    this.show(geometry, pictures);
    // Who changes to a better look in the middle of a battle: the corners are on the card alone by then
    this.find = async () => finer ?? (await makeGround(mapId, width, depth, pause, true)).finer;
  }

  /** Finds out what the better looks have to know of the ground that lies there; null when that is under way or done. */
  private find: (() => Promise<FinerGround | null>) | null = null;

  /** The worker has found what the better looks have to know of the ground with these pictures. */
  private refine(pictures: THREE.Texture | null, found: FinerGround | null): void {
    const { uniforms, mesh: { geometry } } = this;
    // Another one may lie there by now
    if (!found || uniforms.pictures.value !== pictures) return;
    const { natures, size, kind, means } = found;
    if (kind) { const kinds = new THREE.BufferAttribute(kind, 2); kinds.onUpload(forget); geometry.setAttribute('kind', kinds); }
    uniforms.natures.value?.dispose();
    uniforms.natures.value = layered(natures, size, 2);
    // None where there is no sand: the map before may have had some
    uniforms.sandOverRock.value.fromArray(means ? means.sand.map((value, k) => (value - means.rock[k]) / 255) : [0, 0, 0]);
    form.sandTone.value.set(...(means?.sand ?? [0, 0, 0] as const), means ? 255 : 0).divideScalar(255);
    form.rockTone.value.set(...(means?.rock ?? [0, 0, 0] as const), means ? 255 : 0).divideScalar(255);
    this.hasNatures = true;
  }

  /** Before a picture: a little of what the better looks still lack. */
  prepare(renderer: THREE.WebGLRenderer, seconds: number): void {
    if (!this.isTranslating) { this.isTranslating = true; later(() => void this.form.translate(renderer)); }
    if (isOriginal()) return;
    void loadGrain();
    const { known } = this.uniforms;
    if (this.find) {
      const { find, uniforms: { pictures: { value: pictures } } } = this;
      this.find = null;
      void find().then(found => this.refine(pictures, found));
    }
    if (!this.hasNatures || !grain.value) return;
    known.value = Math.min(1, known.value + seconds / COMES);
    if (look.relief.value > 0) this.form.step(renderer, this.mesh.geometry, seconds);
  }

  /** The shaders that paint its form are under way: ready when somebody changes to the look that has one. */
  private isTranslating = false;

  /** Those that this camera sees. */
  private drawPlots(renderer: THREE.WebGLRenderer, camera: THREE.Camera): void {
    const { plots, sight } = this, gl = renderer.getContext();
    sight.look(camera);
    this.lookForDark();
    let start = 0, count = 0;
    for (const plot of plots) {
      const { middle, radius, isDark } = plot;
      if (isDark || !sight.has(middle.x, middle.y, middle.z, radius)) continue;
      if (plot.start !== start + count) { if (count) gl.drawArrays(gl.TRIANGLES, start, count); start = plot.start; count = 0; }
      count += plot.count;
    }
    if (count) gl.drawArrays(gl.TRIANGLES, start, count);
  }

  /** After each change of the shroud: which plots lie under it whole. */
  private lookForDark(): void {
    const { shroud: { value: shroud }, shroudSize: { value: size } } = surroundings, { data, width, height } = shroud.image as { data: Uint8Array; width: number; height: number };
    if (shroud === this.shroud && shroud.version === this.shroudVersion) return;
    this.shroud = shroud;
    this.shroudVersion = shroud.version;
    const isWhole = data.length === width * height;
    for (const plot of this.plots) {
      // The card mixes each cell with those beside it
      const x0 = Math.max(0, Math.floor(plot.box.min.x / size.x * width) - 1), x1 = Math.min(width - 1, Math.floor(plot.box.max.x / size.x * width) + 1);
      const z0 = Math.max(0, Math.floor(plot.box.min.z / size.y * height) - 1), z1 = Math.min(height - 1, Math.floor(plot.box.max.z / size.y * height) + 1);
      plot.isDark = isWhole;
      for (let z = z0; plot.isDark && z <= z1; z++) for (let x = x0; x <= x1; x++) if (data[z * width + x]) { plot.isDark = false; break; }
    }
  }

  private paint({ wash, light, colors }: Paint, width: number, height: number): void {
    setGroundColor(colors);
    const { painted, bakedShade, isOriginal, isDrawn } = this.uniforms;
    painted.value?.dispose();
    painted.value = takesDxt() ? compressed(wash, width, height) : overTheMap(readWash(wash, width, height), width, height, THREE.RGBAFormat);
    bakedShade.value?.dispose();
    bakedShade.value = overTheMap(light, width, height, THREE.RedFormat);
    isOriginal.value = true;
    isDrawn.value = false;
  }

  private async loadSpicePicture(): Promise<void> {
    if (this.uniforms.spicePicture.value) return;
    const picture = await openPicture('spicetga_32');
    const texture = new THREE.DataTexture(new Uint8Array(picture?.pixels ?? [190, 70, 5, 8]), picture?.width ?? 1, picture?.height ?? 1);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    this.uniforms.spicePicture.value = texture;
  }

  /** The ground of a map that a player has drawn. */
  async lay(ground: DrawnGround, shape: Float32Array, coverOf: (tile: number) => Cover): Promise<void> {
    const { width, height } = ground, { pictures, bakedShade, isOriginal, isDrawn } = this.uniforms;
    ahead = null;
    this.again = () => {
      pictures.value?.dispose();
      pictures.value = null;
      return this.lay(ground, shape, coverOf);
    };
    await this.loadSpicePicture();
    const isLike = isDrawn.value && pictures.value !== null, drawn = isLike ? pictures.value! : pictureArray(DRAWN_PICTURES, await Promise.all(DRAWN_PICTURES.map(openPicture)));
    surroundings.mapSize.value.set(width * 2, height * 2);
    setMapLight(DAY);
    this.plots = [];
    setGroundColor(null);
    bakedShade.value?.dispose();
    bakedShade.value = overTheMap(shadeOf(ground, shape, toSun(DAY)), width * SHADE, height * SHADE, THREE.RedFormat);
    isOriginal.value = false;
    isDrawn.value = true;
    const geometry = drawnMesh(ground, shape, coverOf);
    this.show(geometry, drawn, isLike);
    if (isLike) return;
    const { data, width: size } = (drawn as THREE.DataArrayTexture).image;
    this.find = () => askFiner('ground', { names: DRAWN_PICTURES, pixels: data as Uint8Array, size, corners: null });
  }

  /** `isLike`: the ground before with a stroke more */
  private show(geometry: THREE.BufferGeometry, pictures: THREE.Texture, isLike = false): void {
    this.form.forgetLand(isLike);
    if (!isLike) { this.hasNatures = false; this.uniforms.known.value = 0; }
    if (this.uniforms.pictures.value !== pictures) this.uniforms.pictures.value?.dispose();
    this.uniforms.pictures.value = pictures;
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
    this.mesh.visible = true;
  }

  /** amounts: spice on each tile, as the rules count it. */
  setSpice(amounts: Float32Array, width: number, depth: number): void {
    if (!this.spice || this.spice.image.width !== width || this.spice.image.height !== depth) {
      this.spice?.dispose();
      this.spice = new THREE.DataTexture(new Uint8Array(width * depth), width, depth, THREE.RedFormat);
      this.spice.magFilter = this.spice.minFilter = THREE.LinearFilter;
      this.spice.unpackAlignment = 1;
      this.uniforms.spice.value = this.spice;
    }
    // Each tile shares with its eight neighbours, so that a field has no corners
    const data = this.spice.image.data as Uint8Array;
    for (let z = 0, i = 0; z < depth; z++) {
      const up = z > 0 ? -width : 0, down = z < depth - 1 ? width : 0;
      for (let x = 0; x < width; x++, i++) {
        const left = x > 0 ? -1 : 0, right = x < width - 1 ? 1 : 0;
        const sum = amounts[i] * 4 + (amounts[i + up] + amounts[i + down] + amounts[i + left] + amounts[i + right]) * 2
          + amounts[i + up + left] + amounts[i + up + right] + amounts[i + down + left] + amounts[i + down + right];
        data[i] = Math.min(1, sum / 16 / THICKEST) * 255;
      }
    }
    this.spice.needsUpdate = true;
  }

  /** The spice glitters. */
  setTime(seconds: number): void { this.uniforms.glint.value = seconds; }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    for (const uniform of [this.uniforms.pictures, this.uniforms.natures, this.uniforms.painted, this.uniforms.bakedShade, this.uniforms.spice, this.uniforms.spicePicture]) {
      uniform.value?.dispose();
      uniform.value = null;
    }
    this.spice = null;
    this.form.dispose();
  }
}
