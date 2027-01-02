/// <reference types="@webgpu/types" />
import { IN, type Net } from './net';
import type { Maker, Processor } from './processor';

/** So long the card works for us at a time, in milliseconds, and then so many times as long for the game. */
const SLICE = 3, REST = 2;
/** Multiplications in the first slice, before the card's speed is known: a weak card has them in 2 ms. */
const FIRST = 5e7;
/** Rows of a picture at once: more would need more memory than every card gives. */
const ROWS = 256;
/** An uniform buffer may be looked into at every so many bytes. */
const ALIGNED = 256;

interface Step { pipeline: GPUComputePipeline; numbers: GPUBuffer; cost: number }
/** Some rows of one layer */
interface Slice { layer: number; row: number; rows: number }

/** The net on the graphics card (WebGPU), in slices so short that the game's pictures come in time. */
export class Card implements Maker {
  /** Multiplications in a millisecond */
  private speed = FIRST / SLICE;
  private known: { points: number; buffers: GPUBuffer[] } | null = null;
  /** How long the longest slice took, in milliseconds, what the card did for others before it included. */
  longest = 0;

  private constructor(private readonly device: GPUDevice, private readonly net: Net, private readonly steps: Step[], private readonly processor: Processor) {}

  /** Null where there is no real card: a program that plays one is slower than we are. */
  static async open(net: Net, processor: Processor, isProgramTaken = false): Promise<Card | null> {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter || adapter.info.isFallbackAdapter && !isProgramTaken) return null;
    const device = await adapter.requestDevice();
    const types: GPUBufferBindingLayout[] = [{ type: 'read-only-storage' }, { type: 'storage' }, { type: 'read-only-storage' }, { type: 'uniform', hasDynamicOffset: true }];
    const places = device.createBindGroupLayout({ entries: types.map((buffer, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer })) });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [places] });
    const steps = await Promise.all(net.layers.map(async (layer, nth): Promise<Step> => {
      const { field, shifts, slopes, from, to } = layer, parts = [field, shifts, ...slopes ? [slopes] : []];
      const numbers = device.createBuffer({ size: parts.reduce((sum, part) => sum + part.byteLength, 0), usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
      const all = new Float32Array(numbers.getMappedRange());
      let at = 0;
      for (const part of parts) { all.set(part, at); at += part.length; }
      numbers.unmap();
      const module = device.createShaderModule({ label: `layer ${nth}`, code: program(from / 4, to / 4, slopes !== null) });
      const pipeline = await device.createComputePipelineAsync({ layout, compute: { module, entryPoint: 'main' } });
      return { pipeline, numbers, cost: from * to * 9 };
    }));
    return new Card(device, net, steps, processor);
  }

  async make(rimmed: Float32Array, width: number, height: number): Promise<Float32Array> {
    const rim = this.net.layers.length, across = width + 2 * rim, last = this.net.layers[rim - 1].to;
    const made = new Float32Array(width * height * last);
    for (let top = 0; top < height; top += ROWS) {
      const rows = Math.min(ROWS, height - top);
      const part = rimmed.subarray(top * across * IN, (top + rows + 2 * rim) * across * IN);
      made.set(await this.piece(part, across, rows + 2 * rim, width * rows * last), top * width * last);
    }
    return this.processor.spread(made, rimmed, width, height);
  }

  /** Two buffers that the layers fill in turn, one to ask for what came out, and one for what each slice is. */
  private buffers(points: number): GPUBuffer[] {
    if (this.known && this.known.points >= points) return this.known.buffers;
    for (const buffer of this.known?.buffers ?? []) buffer.destroy();
    const size = points * Math.max(this.net.channels, this.net.layers[this.net.layers.length - 1].to) * 4;
    const { STORAGE, COPY_DST, COPY_SRC, MAP_READ, UNIFORM } = GPUBufferUsage;
    const make = (bytes: number, usage: number): GPUBuffer => this.device.createBuffer({ size: bytes, usage });
    const buffers = [make(size, STORAGE | COPY_DST | COPY_SRC), make(size, STORAGE | COPY_SRC), make(size, MAP_READ | COPY_DST), make(ALIGNED * 64, UNIFORM | COPY_DST)];
    this.known = { points, buffers };
    return buffers;
  }

  private async piece(part: Float32Array, across: number, down: number, length: number): Promise<Float32Array> {
    const { device, steps, net } = this;
    const [even, odd, answer, jobs] = this.buffers(across * down);
    device.queue.writeBuffer(even, 0, part as Float32Array<ArrayBuffer>);
    const binds = steps.map(({ pipeline, numbers }, nth) => device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [nth % 2 ? odd : even, nth % 2 ? even : odd, numbers, jobs].map((buffer, binding) => ({ binding, resource: buffer === jobs ? { buffer, size: 16 } : { buffer } })),
    }));
    for (let layer = 0, row = 0; layer < steps.length;) {
      const slices: Slice[] = [];
      let left = this.speed * SLICE;
      while (layer < steps.length && slices.length < 64) {
        const all = down - 2 * (layer + 1), cost = (across - 2 * (layer + 1)) * steps[layer].cost;
        const room = Math.floor(left / cost / 8) * 8;
        if (room <= 0 && slices.length) break;
        const rows = Math.min(all - row, Math.max(8, room));
        slices.push({ layer, row, rows });
        row += rows;
        left -= rows * cost;
        if (row === all) { layer++; row = 0; }
      }
      const isLast = layer === steps.length;
      const told = new Uint32Array(slices.length * ALIGNED / 4);
      slices.forEach((slice, i) => told.set([across - 2 * slice.layer, slice.row, slice.rows], i * ALIGNED / 4));
      device.queue.writeBuffer(jobs, 0, told);
      const orders = device.createCommandEncoder(), pass = orders.beginComputePass();
      slices.forEach((slice, i) => {
        pass.setPipeline(steps[slice.layer].pipeline);
        pass.setBindGroup(0, binds[slice.layer], [i * ALIGNED]);
        pass.dispatchWorkgroups(Math.ceil((across - 2 * (slice.layer + 1)) / 8), Math.ceil(slice.rows / 8));
      });
      pass.end();
      if (isLast) orders.copyBufferToBuffer(net.layers.length % 2 ? odd : even, 0, answer, 0, length * 4);
      const begin = performance.now();
      device.queue.submit([orders.finish()]);
      await device.queue.onSubmittedWorkDone();
      const took = performance.now() - begin;
      this.longest = Math.max(this.longest, took);
      const work = slices.reduce((sum, slice) => sum + slice.rows * (across - 2 * (slice.layer + 1)) * steps[slice.layer].cost, 0);
      // The game's own pictures may have been before us in the card's queue: what was quickest lately is nearest to the truth
      this.speed = Math.min(Math.max(work / Math.max(took, 0.1), this.speed * 0.9), this.speed * 2);
      await new Promise(resolve => setTimeout(resolve, took * REST));
    }
    await answer.mapAsync(GPUMapMode.READ, 0, length * 4);
    const made = new Float32Array(answer.getMappedRange(0, length * 4).slice(0));
    answer.unmap();
    return made;
  }
}

/** One layer: eight by eight points at a time, `from` and `to` in fours of numbers. */
function program(from: number, to: number, hasSlopes: boolean): string {
  const outs = Array.from({ length: to }, (_, i) => i);
  const fields = from * 4 * 9 * to;
  // The field lies in sixteens of the numbers that come out: net.ts
  const place = (out: number, part: number): string => `(${Math.floor(out / 4) * 9 * from * 4}u + (k * ${from * 4}u + i * 4u + ${part}u)) * 4u + ${out % 4}u`;
  return `
struct Job { across: u32, row: u32, rows: u32 }
@group(0) @binding(0) var<storage, read> before: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> after: array<vec4f>;
@group(0) @binding(2) var<storage, read> numbers: array<vec4f>;
@group(0) @binding(3) var<uniform> job: Job;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let width = job.across - 2u;
  if (id.x >= width || id.y >= job.rows) { return; }
  let y = id.y + job.row;
  ${outs.map(o => `var s${o} = numbers[${fields + o}u];`).join(' ')}
  for (var k = 0u; k < 9u; k++) {
    let at = ((y + k / 3u) * job.across + id.x + k % 3u) * ${from}u;
    for (var i = 0u; i < ${from}u; i++) {
      let v = before[at + i];
      ${outs.map(o => `s${o} += mat4x4f(${[0, 1, 2, 3].map(part => `numbers[${place(o, part)}]`).join(', ')}) * v;`).join('\n      ')}
    }
  }
  let to = (y * width + id.x) * ${to}u;
  ${outs.map(o => `after[to + ${o}u] = ${hasSlopes ? `max(s${o}, vec4f()) + min(s${o}, vec4f()) * numbers[${fields + to + o}u]` : `s${o}`};`).join('\n  ')}
}`;
}
