// Writes glTF 2.0 with its numbers behind it in one file (.glb).

import { viewOf } from './gamefile';

export const FLOAT = 5126;
export const VERTICES = 34962;
export const INDICES = 34963;

/** For each number of a vertex the smallest and the largest. */
function bounds(values: Float32Array, size: number): { min: number[]; max: number[] } {
  const min = new Array<number>(size).fill(Infinity);
  const max = new Array<number>(size).fill(-Infinity);
  for (let i = 0; i < values.length; i++) {
    const j = i % size;
    if (values[i] < min[j]) min[j] = values[i];
    if (values[i] > max[j]) max[j] = values[i];
  }
  return { min, max };
}

const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export class GlbWriter {
  readonly bufferViews: object[] = [];
  readonly accessors: object[] = [];
  private readonly pieces: { at: number; bytes: Uint8Array }[] = [];
  private length = 0;

  view(bytes: Uint8Array, target?: number): number {
    this.pieces.push({ at: this.length, bytes });
    this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length, target });
    this.length = (this.length + bytes.length + 3) & ~3;
    return this.bufferViews.length - 1;
  }

  floats(values: Float32Array, type: keyof typeof SIZES, { target, hasBounds = false }: { target?: number; hasBounds?: boolean } = {}): number {
    const bufferView = this.view(new Uint8Array(values.buffer, values.byteOffset, values.byteLength), target);
    this.accessors.push({ bufferView, componentType: FLOAT, count: values.length / SIZES[type], type, ...(hasBounds && bounds(values, SIZES[type])) });
    return this.accessors.length - 1;
  }

  indices(values: number[]): number {
    const isWide = values.some(value => value > 65535);
    const packed = isWide ? new Uint32Array(values) : new Uint16Array(values);
    const bufferView = this.view(new Uint8Array(packed.buffer), INDICES);
    this.accessors.push({ bufferView, componentType: isWide ? 5125 : 5123, count: values.length, type: 'SCALAR' });
    return this.accessors.length - 1;
  }

  finish(gltf: object): Uint8Array {
    const { bufferViews, accessors } = this;
    // An empty list is an error in glTF.
    const full = Object.fromEntries(Object.entries({ ...gltf, bufferViews, accessors, buffers: this.length ? [{ byteLength: this.length }] : [] })
      .filter(([, value]) => !Array.isArray(value) || value.length > 0));
    const text = new TextEncoder().encode(JSON.stringify(full));
    const textLength = (text.length + 3) & ~3;
    const file = new Uint8Array(20 + textLength + (this.length ? 8 + this.length : 0));
    const view = viewOf(file);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, file.length, true);
    view.setUint32(12, textLength, true);
    view.setUint32(16, 0x4e4f534a, true);
    file.fill(32, 20, 20 + textLength);
    file.set(text, 20);
    if (this.length) {
      const start = 20 + textLength;
      view.setUint32(start, this.length, true);
      view.setUint32(start + 4, 0x004e4942, true);
      for (const { at, bytes } of this.pieces) file.set(bytes, start + 8 + at);
    }
    return file;
  }
}
