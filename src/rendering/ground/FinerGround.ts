import { brightnessOf, meanColor, natureOf, readNature, type Nature } from './Nature';

/**
 * What the better looks have to know of a ground: what each of its pictures shows at each of its points, and where a floor goes on. It is
 * found in a worker (finer.worker.ts), while the ground is drawn already.
 */
export interface PlainGround {
  /** Of each picture */
  names: readonly string[];
  /** One picture after the other, four numbers a point */
  pixels: Uint8Array;
  /** Points along each side */
  size: number;
  /** Three numbers of each corner, three corners of each triangle, and the number of the picture of each corner; null where the shader mixes the pictures itself */
  corners: { position: Float32Array; layer: Float32Array } | null;
}

type Tone = [number, number, number];
export interface FinerGround {
  /** For the shader: see readNature. `size`: points along each side, half as many as the pictures have */
  natures: Uint8Array<ArrayBuffer>;
  size: number;
  /** Of each corner what the shader has in vKind */
  kind: Float32Array | null;
  /** The mean colours of the map's own sand and rock, 0 to 255, or null on a world without */
  means: { sand: Tone; rock: Tone } | null;
}

export function finerGround({ names, pixels, size, corners }: PlainGround): FinerGround {
  const natures = names.map(natureOf), whole = size * size * 4, half = whole / 4, out = new Uint8Array(half * names.length);
  const layerOf = (layer: number): Uint8Array => pixels.subarray(layer * whole, (layer + 1) * whole);
  const sand = names.findIndex(name => /^systembigsand$/i.test(name)), rock = names.findIndex(name => /^systembigrock$/i.test(name));
  const means = sand < 0 || rock < 0 ? null : { sand: meanColor(layerOf(sand)), rock: meanColor(layerOf(rock)) };
  const tones = means && { sand: brightnessOf(means.sand, 0), rock: brightnessOf(means.rock, 0) };
  natures.forEach((nature, layer) => out.set(readNature(layerOf(layer), size, nature, tones), layer * half));
  return { natures: out, size: size / 2, means, kind: corners && kindsOf(corners.position, at => natures[corners.layer[at]]) };
}

/**
 * For each corner of a triangle what the shader has in vKind. A floor that goes on is one where all triangles that meet in a point show the
 * same picture; where it ends its picture has to lie as it does, for the next one goes on with it.
 */
export function kindsOf(position: Float32Array, natureAt: (corner: number) => Nature): Float32Array {
  const count = position.length / 3, met = new Map<number, Nature | null>(), kinds = new Float32Array(count * 2);
  /** A number for the place of a corner, the same for all that meet there */
  const placeOf = (at: number): number => (Math.round(position[at * 3] * 16) * 16384 + Math.round(position[at * 3 + 2] * 16)) * 16384 + Math.round(position[at * 3 + 1] * 16);
  for (let at = 0; at < count; at++) {
    const place = placeOf(at), nature = natureAt(at), before = met.get(place);
    if (before === undefined) met.set(place, nature); else if (before !== nature) met.set(place, null);
  }
  for (let at = 0; at < count; at++) {
    const nature = natureAt(at), isNatural = nature.sand + nature.stone + nature.soft > 0;
    kinds[at * 2] = nature.hasEdge ? -1 : Number(nature.isPlain && met.get(placeOf(at)) === nature);
    kinds[at * 2 + 1] = isNatural ? nature.soft : -1;
  }
  return kinds;
}
