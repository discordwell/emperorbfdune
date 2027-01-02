import * as THREE from 'three';
import type { Picture } from '../../import/formats/tga';
import { isOriginal, onLook } from '../Look';
import { openPicture, pictureSize } from './OriginalFiles';
import { resize } from './resize';
import { LargerPictures, type LargerUniforms } from './Larger';

/**
 * The pictures of all models, on the graphics card only. Most models share their pictures with others, so those of one
 * size lie together in one array of layers, each picture once. The page itself keeps nothing but their names.
 */
export type ArrayUniform = THREE.IUniform<THREE.DataArrayTexture>;

let renderer: THREE.WebGLRenderer | null = null;
/** An array that gets more room is copied on the graphics card, and for that one must know it. */
export function setShelfRenderer(drawing: THREE.WebGLRenderer): void { renderer = drawing; }

/** Whether pictures in DXT3 can stay as they are, a quarter of the size. Phones mostly cannot. */
export const takesDxt = (): boolean => renderer?.extensions.has('WEBGL_compressed_texture_s3tc') ?? false;

/** The page forgets the numbers of this texture as soon as the graphics card has them. */
export function handOver(texture: THREE.DataTexture | THREE.DataArrayTexture): void {
  texture.onUpdate = () => {
    (texture.image as { data: unknown }).data = null;
    texture.source.dataReady = false;
  };
}

/** An array of pictures that is filled one by one. What is on the card is not kept here. */
export class LayeredPictures {
  /** Changes when the array gets more room. */
  readonly uniform: ArrayUniform;
  private waiting = new Map<number, Uint8Array>();

  /** `onCard`: after the graphics card has got something new. */
  constructor(readonly size: number, public depth: number, private readonly look: (texture: THREE.DataArrayTexture) => void, private readonly onCard?: (texture: THREE.DataArrayTexture) => void) {
    this.uniform = { value: this.make(depth) };
  }

  private make(depth: number): THREE.DataArrayTexture {
    const texture = new THREE.DataArrayTexture(null, this.size, this.size, depth);
    const bytes = this.size * this.size * 4;
    // three.js asks this for the layers that are new, and only for those.
    (texture.image as { data: unknown }).data = { BYTES_PER_ELEMENT: 1, subarray: (start: number) => this.waiting.get(start / bytes) };
    texture.source.dataReady = false;
    texture.onUpdate = () => { this.waiting.clear(); texture.source.dataReady = false; this.onCard?.(texture); };
    texture.needsUpdate = true;
    this.look(texture);
    return texture;
  }

  put(layer: number, pixels: Uint8Array): void {
    if (layer >= this.depth) this.grow(Math.ceil(layer * 1.35 / 4) * 4);
    const texture = this.uniform.value;
    this.waiting.set(layer, pixels);
    texture.addLayerUpdate(layer);
    texture.source.dataReady = true;
    texture.needsUpdate = true;
  }

  private grow(depth: number): void {
    const old = this.uniform.value, more = this.make(depth);
    for (const layer of this.waiting.keys()) more.addLayerUpdate(layer);
    more.source.dataReady = this.waiting.size > 0;
    if (renderer) copyLayers(renderer, old, more, Array.from({ length: this.depth }, (_, layer) => layer).filter(layer => !this.waiting.has(layer)));
    old.onUpdate = () => {};
    old.dispose();
    this.depth = depth;
    this.uniform.value = more;
  }
}

const placeOnCard = (renderer: THREE.WebGLRenderer, texture: THREE.Texture): WebGLTexture | undefined => (renderer.properties.get(texture) as { __webglTexture?: WebGLTexture }).__webglTexture;

function copyLayers(renderer: THREE.WebGLRenderer, from: THREE.DataArrayTexture, to: THREE.DataArrayTexture, layers: number[]): void {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const source = placeOnCard(renderer, from);
  renderer.initTexture(to);
  const target = placeOnCard(renderer, to);
  if (!source || !target) return;
  const { width, height } = to.image;
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(null);
  const frame = gl.createFramebuffer();
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frame);
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, target);
  for (const layer of layers) {
    gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, source, 0, layer);
    gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, 0, 0, width, height);
  }
  if (to.generateMipmaps) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.deleteFramebuffer(frame);
  renderer.setRenderTarget(before);
}

function forModels(texture: THREE.DataArrayTexture): void {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = PLAIN_SLANT;
}

/** So many points of a picture at most make one of a wall that is seen at a slant, in the original look and in the better one. */
const PLAIN_SLANT = 4, SHARP_SLANT = 8;

/** Past three.js: for another number there it would begin a new, empty texture, and what was in the old one is not kept here. */
function setSlant(texture: THREE.DataArrayTexture): void {
  const way = renderer?.extensions.get('EXT_texture_filter_anisotropic') as EXT_texture_filter_anisotropic | null | undefined, place = renderer && placeOnCard(renderer, texture);
  if (!renderer || !way || !place) return;
  const gl = renderer.getContext();
  renderer.state.bindTexture((gl as WebGL2RenderingContext).TEXTURE_2D_ARRAY, place);
  gl.texParameterf((gl as WebGL2RenderingContext).TEXTURE_2D_ARRAY, way.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(isOriginal() ? PLAIN_SLANT : SHARP_SLANT, renderer.capabilities.getMaxAnisotropy()));
}

interface Shelf { pictures: LayeredPictures; layers: Map<string, number>; /** Pictures of which some points are missing, as in a fence */ holes: Set<string>; larger: LargerPictures }
/** By the size of the pictures. */
const shelves = new Map<number, Shelf>();
onLook(() => { for (const { pictures } of shelves.values()) setSlant(pictures.uniform.value); });
/** So many pictures have room at once. */
const ROOM = 24;

export interface Shelved { pictures: ArrayUniform; layers: number[]; holes: boolean[]; larger: LargerUniforms }

/** Where these pictures lie, all in one array and as large as the largest of them. */
export async function shelve(names: readonly string[], largest = 256): Promise<Shelved> {
  // Their sizes say on which array they may lie already; what has never been open must be loaded to know.
  const loaded = new Map<string, Picture | null>();
  const load = async (name: string): Promise<void> => { loaded.set(name, await openPicture(name)); };
  await Promise.all(names.filter(name => pictureSize(name) === undefined).map(load));
  const size = Math.min(largest, Math.max(4, ...names.map(name => pictureSize(name) ?? 0)));
  let shelf = shelves.get(size);
  if (!shelf) shelves.set(size, shelf = { pictures: new LayeredPictures(size, ROOM, forModels, setSlant), layers: new Map(), holes: new Set(), larger: new LargerPictures(size, () => renderer) });
  const { pictures, layers, holes, larger } = shelf;
  await Promise.all(names.filter(name => !layers.has(name) && !loaded.has(name)).map(load));
  for (const name of names) {
    if (layers.has(name)) continue;
    const layer = layers.size, painted = paint(name, loaded.get(name) ?? null, size);
    layers.set(name, layer);
    if (hasHoles(painted)) holes.add(name);
    pictures.put(layer, painted);
    if (loaded.get(name)) larger.want(name, layer);
  }
  return { pictures: pictures.uniform, layers: names.map(name => layers.get(name)!), holes: names.map(name => holes.has(name)), larger: larger.uniforms };
}

/** After the browser has lost the graphics card and got it back, all pictures are read again. */
export async function refillShelves(): Promise<void> {
  await Promise.all([...shelves].flatMap(([size, { pictures, layers, larger }]) => (larger.refill(), [...layers]).map(async ([name, layer]) => pictures.put(layer, paint(name, await openPicture(name), size)))));
}

function hasHoles(pixels: Uint8Array): boolean {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 128) return true;
  return false;
}

/** One picture in the size of its array. */
function paint(name: string, picture: Picture | null, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  if (!picture) return out.fill(255);
  resize(name.includes('=') ? splitHouse(picture) : name.includes('@') ? clearBlack(picture) : picture.pixels, picture.width, picture.height, out, size, true);
  return out;
}

/** What is see-through and brings no alpha is so where it is dark. */
export function clearBlack({ pixels }: Picture): Uint8Array {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 255) return pixels;
  const out = new Uint8Array(pixels);
  for (let i = 0; i < out.length; i += 4) {
    const bright = out[i + 3] = Math.max(out[i], out[i + 1], out[i + 2]);
    for (let k = 0; k < 3; k++) out[i + k] *= 255 / Math.max(1, bright);
  }
  return out;
}

/** Puts pictures of several sizes into one array of their own. */
export function pictureArray(names: string[], pictures: (Picture | null)[], largest = 256): THREE.DataArrayTexture {
  const size = Math.min(largest, Math.max(4, ...pictures.map(p => p ? Math.max(p.width, p.height) : 0)));
  const data = new Uint8Array(size * size * 4 * Math.max(1, names.length));
  pictures.forEach((picture, layer) => data.set(paint(names[layer], picture, size), layer * size * size * 4));
  const texture = new THREE.DataArrayTexture(data, size, size, Math.max(1, names.length));
  forModels(texture);
  texture.needsUpdate = true;
  return texture;
}

/** In pictures with the player's colour alpha is 0 for a hole, a half for paint, and up to 1 for the strength of that colour. */
function splitHouse({ pixels }: Picture): Uint8Array {
  const out = new Uint8Array(pixels);
  for (let i = 0; i < out.length; i += 4) {
    if (out[i + 3] < 128) { out[i + 3] = 0; continue; }
    out[i + 3] = 128;
    if (out[i] < 9 && out[i + 1] < 9 && out[i + 2] > 16) { out[i + 3] += out[i + 2] >> 1; out[i] = out[i + 1] = out[i + 2] = 0; }
  }
  return out;
}
