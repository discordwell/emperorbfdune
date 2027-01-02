import * as THREE from 'three';
import { isOriginal, look, onLook } from '../Look';
import type { LargerNews, LargerOrder } from './larger.worker';

/**
 * Larger pictures in the place of a model's small ones, made from the player's own file. A model is drawn with what it has: the
 * small picture at once, and the larger one from the moment it has come, going over within a quarter of a second. Nobody waits.
 *
 * They lie in an array of their own beside that of the small ones, packed (BC7) where the card can read that. A table says for each small picture in which
 * layer its larger one lies and how much of it is shown.
 */

/** A picture about four times as wide and high, painted as Shelf.ts paints the small one: alpha is cover, or cover and house colour. Its address, or its points. */
export type Large = { address: string; hasAlpha: boolean } | { width: number; height: number; pixels: Uint8Array };
/** Null where there is none. `by`: how many times as wide and high this card wants it. */
export type FindLarge = (name: string, by: 2 | 4) => Promise<Large | null>;

export interface LargerUniforms { larger: THREE.IUniform<THREE.Texture>; largerPlaces: THREE.IUniform<THREE.DataTexture>; [name: string]: THREE.IUniform }

/** So many names a table has room for. */
const PLACES = 1024;
const BY = 4 as const, BY_UNPACKED = 2 as const, FIRST_ROOM = 8;
/** Larger than this no picture becomes: beyond it only the nearest view would show a difference. */
const LARGEST = 1024;
const SECONDS = 0.25;

interface Kind { format: number; isPacked: boolean; by: 2 | 4 }
let kind: Kind | null = null;

/** How this card takes them. Unpacked they need four times the room, so a card that cannot read BC7, as in most phones, gets them half as large. */
function kindOf(renderer: THREE.WebGLRenderer): Kind {
  if (kind) return kind;
  const gl = renderer.getContext(), bptc = gl.getExtension('EXT_texture_compression_bptc'), named = gl.getExtension('WEBGL_debug_renderer_info');
  // Where the processor draws in place of a card, BC7 in an array brings Chromium's drawing process down every other time (SwiftShader, 2027-01-01)
  const isSoftware = /swiftshader|llvmpipe|software/i.test(String(named ? gl.getParameter(named.UNMASKED_RENDERER_WEBGL) : ''));
  return kind = bptc && !isSoftware ? { format: bptc.COMPRESSED_RGBA_BPTC_UNORM_EXT, isPacked: true, by: BY } : { format: WebGL2RenderingContext.RGBA8, isPacked: false, by: isSoftware ? BY : BY_UNPACKED };
}

const nothing = new THREE.DataArrayTexture(new Uint8Array(4), 1, 1, 1);
nothing.needsUpdate = true;
const tableOf = (numbers: Float32Array<ArrayBuffer>): THREE.DataTexture => {
  const table = new THREE.DataTexture(numbers, PLACES, 1, THREE.RGFormat, THREE.FloatType);
  table.needsUpdate = true;
  return table;
};
export const noLarger: LargerUniforms = { larger: { value: nothing }, largerPlaces: { value: tableOf(new Float32Array(PLACES * 2)) } };

export const LARGER_VERTEX_GLSL = /* glsl */ `
  uniform highp sampler2D largerPlaces;
  flat varying vec2 vLarger;
  void findLarger(float layer) { vLarger = better > 0.5 ? texelFetch(largerPlaces, ivec2(int(layer + 0.5), 0), 0).xy : vec2(0.0); }
`;

/** pictureAt: as texture(), with the larger picture over the small one as far as it is there and wanted. */
export const LARGER_GLSL = /* glsl */ `
  uniform sampler2DArray larger;
  flat varying vec2 vLarger;
  vec4 pictureAt(sampler2DArray small, vec3 at) {
    if (better < 0.5) return texture(small, at);
    // In the better look a picture is taken 0.4 of a level finer than the card would
    float share = vLarger.y;
    vec2 dx = dFdx(at.xy) * 0.758, dy = dFdy(at.xy) * 0.758;
    if (share <= 0.0) return textureGrad(small, at, dx, dy);
    vec4 fine = textureGrad(larger, vec3(at.xy, vLarger.x), dx, dy);
    return share >= 1.0 ? fine : mix(textureGrad(small, at, dx, dy), fine, share);
  }
`;

let find: FindLarge | null = null;
const shelves = new Set<LargerPictures>();
/** Where larger pictures come from. What was wanted before is asked for now. */
export function setLargeSource(source: FindLarge | null): void {
  find = source;
  for (const shelf of shelves) shelf.ask();
}
// Who keeps the original look needs none
onLook(() => { for (const shelf of shelves) shelf.ask(); });

/** What has come and is not on the card yet. It goes there one by one, before a picture is drawn and never while one is. */
let arrived: { shelf: LargerPictures; place: number; packed: Uint8Array[] }[] = [];

/** Brings the next picture to the card and lets those that are there appear softly; called before each picture. */
export function showLarger(seconds: number): void {
  const next = arrived.shift();
  next?.shelf.put(next.place, next.packed);
  for (const shelf of shelves) shelf.appear(seconds);
}

export class LargerPictures {
  /** Of each small picture the layer of its larger one, and how much of that is shown. */
  private readonly table = new Float32Array(PLACES * 2);
  readonly uniforms: LargerUniforms = { larger: { value: nothing }, largerPlaces: { value: tableOf(this.table) } };
  private readonly wanted = new Map<string, number>();
  private readonly asked = new Set<string>();
  /** The layers in use, by the place of the small picture. */
  private readonly layers = new Map<number, number>();
  private readonly rising = new Set<number>();
  private size = 0;
  /** Down to 4 points, the smallest block */
  private levels = 0;
  private room = 0;
  private texture: THREE.Texture | null = null;

  constructor(private readonly small: number, private readonly rendererNow: () => THREE.WebGLRenderer | null) {
    shelves.add(this);
  }

  want(name: string, place: number): void {
    if (place >= PLACES) return;
    this.wanted.set(name, place);
    this.ask();
  }

  ask(): void {
    const renderer = this.rendererNow();
    if (!find || !renderer || isOriginal()) return;
    const { by, isPacked } = kindOf(renderer);
    this.size = Math.min(LARGEST, this.small * by);
    this.levels = Math.log2(this.size) - 1;
    if (this.size < 16 || !Number.isInteger(this.levels)) return;
    for (const [name, place] of this.wanted) {
      if (this.asked.has(name)) continue;
      this.asked.add(name);
      void find(name, by).then(large => large && pack(large, { size: this.size, levels: this.levels, isPacked })).then(packed => { if (packed) arrived.push({ shelf: this, place, packed }); }).catch(error => console.warn(`No larger picture of ${name}:`, error));
    }
  }

  /** After the browser has lost the graphics card and got it back. */
  refill(): void {
    arrived = arrived.filter(({ shelf }) => shelf !== this);
    this.texture = null;
    this.room = 0;
    this.layers.clear();
    this.rising.clear();
    this.asked.clear();
    this.table.fill(0);
    this.uniforms.largerPlaces.value.needsUpdate = true;
    this.uniforms.larger.value = nothing;
    this.ask();
  }

  put(place: number, packed: Uint8Array[]): void {
    const renderer = this.rendererNow();
    if (!renderer) return;
    const gl = renderer.getContext() as WebGL2RenderingContext, { format, isPacked } = kindOf(renderer);
    const layer = this.layers.get(place) ?? this.layers.size;
    if (layer >= this.room) {
      // The array is made anew and empty, and this one comes again with the others
      if (this.room) this.asked.delete([...this.wanted].find(([, at]) => at === place)![0]);
      this.grow(renderer, gl, format);
      if (layer > 0) return;
    }
    this.layers.set(place, layer);
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, onCard(renderer, this.texture!));
    for (const [name, value] of [[gl.UNPACK_FLIP_Y_WEBGL, false], [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false], [gl.UNPACK_ALIGNMENT, 4]] as const) gl.pixelStorei(name, value);
    packed.forEach((data, level) => {
      const size = this.size >> level;
      if (isPacked) gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, size, size, 1, format, data);
      else gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, size, size, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
    });
    const { table } = this;
    table[place * 2] = layer;
    this.rising.add(place);
  }

  /** What is on the card cannot be copied there while it is packed, so the pictures of a full array are asked for once more. */
  private grow(renderer: THREE.WebGLRenderer, gl: WebGL2RenderingContext, format: number): void {
    const before = [...this.layers.keys()];
    this.texture?.dispose();
    // For all that are wanted by now and some more: whenever it grows, everything in it has to be brought again
    this.room = Math.ceil(Math.max(FIRST_ROOM, this.wanted.size * 1.15, this.room * 1.25) / 4) * 4;
    const texture = new THREE.Texture(), made = gl.createTexture();
    renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, made);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, this.levels, format, this.size, this.size, this.room);
    for (const [name, value] of [[gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR]]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, name, value);
    const slant = gl.getExtension('EXT_texture_filter_anisotropic');
    if (slant) gl.texParameterf(gl.TEXTURE_2D_ARRAY, slant.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, renderer.capabilities.getMaxAnisotropy()));
    // three.js binds what it finds here and uploads nothing, since this texture never changes its version
    Object.assign(renderer.properties.get(texture) as object, { __webglTexture: made, __webglInit: true });
    texture.addEventListener('dispose', () => gl.deleteTexture(made));
    this.texture = texture;
    this.uniforms.larger.value = texture;
    const { table } = this;
    for (const place of before) table[place * 2 + 1] = 0;
    this.uniforms.largerPlaces.value.needsUpdate = true;
    this.layers.clear();
    this.rising.clear();
    for (const [name, place] of this.wanted) if (before.includes(place)) this.asked.delete(name);
    queueMicrotask(() => this.ask());
  }

  appear(seconds: number): void {
    if (!this.rising.size) return;
    const { table } = this;
    for (const place of this.rising) {
      const at = place * 2 + 1;
      table[at] = look.better.value > 0 ? Math.min(1, table[at] + seconds / SECONDS) : 1;
      if (table[at] === 1) this.rising.delete(place);
    }
    this.uniforms.largerPlaces.value.needsUpdate = true;
  }
}

const onCard = (renderer: THREE.WebGLRenderer, texture: THREE.Texture): WebGLTexture => (renderer.properties.get(texture) as { __webglTexture: WebGLTexture }).__webglTexture;

/** At most so many workers open and pack pictures, and leave the rest of the machine to the game. */
const HANDS = 2;
const hands: Worker[] = [];
const answers = new Map<number, (levels: Uint8Array[] | null) => void>();
let orders = 0;

function pack(large: Large, how: { size: number; levels: number; isPacked: boolean }): Promise<Uint8Array[] | null> {
  const id = ++orders;
  if (hands.length < HANDS) {
    const hand = new Worker('/dist/larger.worker.js');
    hand.onmessage = ({ data }: MessageEvent<LargerNews>) => { answers.get(data.id)?.(data.levels); answers.delete(data.id); };
    hands.push(hand);
  }
  return new Promise(resolve => {
    answers.set(id, resolve);
    hands[id % hands.length].postMessage({ id, ...how, ...large } satisfies LargerOrder);
  });
}
