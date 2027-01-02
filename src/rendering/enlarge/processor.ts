import { BY, IN, type Net } from './net';

/** Who runs the net: the graphics card (card.ts) or the processor. */
export interface Maker {
  /**
   * `rimmed`: the picture with as many points around it as the net has layers, 4 numbers each. Answers three colours one after
   * the other, 4 times as wide and high, each number from 0 to 1. The answer is good until the next call.
   */
  make(rimmed: Float32Array, width: number, height: number): Promise<Float32Array>;
}

interface Kernels {
  heap(): number;
  net(numbers: number, channels: number, layers: number, from: number, width: number, height: number, room: number, out: number): void;
  spread(made: number, small: number, width: number, out: number, row: number, plane: number): void;
  hold(large: number, small: number, width: number, height: number, tilesAcross: number, tilesDown: number, room: number): void;
}

/** The net and what comes after it on the processor, in WebAssembly with SIMD (kernels.c). */
export class Processor implements Maker {
  /** Where the net's numbers begin, and where the rest of the memory. */
  private readonly numbers: number;
  private readonly start: number;

  private constructor(private readonly net: Net, private readonly memory: WebAssembly.Memory, private readonly kernels: Kernels) {
    const numbers = net.layers.flatMap(layer => [layer.field, layer.shifts, ...layer.slopes ? [layer.slopes] : []]);
    this.numbers = kernels.heap() + 15 & ~15;
    this.start = this.numbers + numbers.reduce((sum, part) => sum + part.byteLength, 0);
    this.need(this.start);
    let at = this.numbers;
    for (const part of numbers) { new Float32Array(memory.buffer, at).set(part); at += part.byteLength; }
  }

  /** Fails where the browser has no SIMD. */
  static async open(net: Net, program: BufferSource): Promise<Processor> {
    const memory = new WebAssembly.Memory({ initial: 16 });
    const { instance } = await WebAssembly.instantiate(program, { env: { memory } });
    return new Processor(net, memory, instance.exports as unknown as Kernels);
  }

  private need(bytes: number): void {
    const more = bytes - this.memory.buffer.byteLength;
    if (more > 0) this.memory.grow(Math.ceil(more / 65536));
  }

  /** Room for so many numbers each, one behind the other. */
  private rooms<const T extends readonly number[]>(lengths: T): { [K in keyof T]: Float32Array<ArrayBuffer> } {
    this.need(this.start + lengths.reduce((sum, length) => sum + length, 0) * 4);
    let at = this.start;
    return lengths.map(length => {
      const room = new Float32Array(this.memory.buffer as ArrayBuffer, at, length);
      at += length * 4;
      return room;
    }) as { [K in keyof T]: Float32Array<ArrayBuffer> };
  }

  make(rimmed: Float32Array, width: number, height: number): Promise<Float32Array> {
    const { channels, layers: { length: layers } } = this.net;
    const room = (width + 2 * layers) * Math.max(channels * 3 * layers, 3 * BY * BY);
    const [out, from, rows] = this.rooms([width * height * BY * BY * 3, rimmed.length, room]);
    from.set(rimmed);
    this.kernels.net(this.numbers, channels, layers, from.byteOffset, width, height, rows.byteOffset, out.byteOffset);
    return Promise.resolve(out);
  }

  /** What the last layer says on the graphics card becomes the large picture here. `made`: 48 numbers a point. */
  spread(made: Float32Array, rimmed: Float32Array, width: number, height: number): Float32Array {
    const layers = this.net.layers.length, plane = width * height * BY * BY;
    const [out, from, rows] = this.rooms([plane * 3, rimmed.length, made.length]);
    from.set(rimmed);
    rows.set(made);
    for (let y = 0; y < height; y++) {
      const small = from.byteOffset + ((y + layers) * (width + 2 * layers) + layers) * IN * 4;
      this.kernels.spread(rows.byteOffset + y * width * 3 * BY * BY * 4, small, width, out.byteOffset, y, plane);
    }
    return out;
  }

  /** Holds one large colour to the small one: kernels.c says how. */
  hold(large: Float32Array, small: Float32Array, width: number, height: number, [across, down]: readonly [boolean, boolean]): Float32Array {
    const [to, from, room] = this.rooms([large.length, small.length, small.length * 5]);
    to.set(large);
    from.set(small);
    this.kernels.hold(to.byteOffset, from.byteOffset, width, height, Number(across), Number(down), room.byteOffset);
    return to;
  }
}
