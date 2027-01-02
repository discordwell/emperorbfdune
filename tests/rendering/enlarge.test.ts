import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Picture } from '../../src/import/formats/tga';
import { enlarged } from '../../src/rendering/enlarge/enlarged';
import { enlarge, type Hands, type Times } from '../../src/rendering/enlarge/layers';
import { readNet } from '../../src/rendering/enlarge/net';
import { Processor } from '../../src/rendering/enlarge/processor';

const file = (name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(new URL(`../../src/rendering/enlarge/${name}`, import.meta.url)));

async function hands(): Promise<Hands> {
  const net = readNet(file('small.net')), processor = await Processor.open(net, file('kernels.wasm'));
  return { net, processor, maker: processor };
}

function drawn(width: number, height: number, point: (x: number, y: number) => [number, number, number, number]): Picture {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set(point(x, y), (y * width + x) * 4);
  return { width, height, pixels };
}

/** The mean of the new points that an old one has become. */
function madeSmall({ width, height, pixels }: Picture, by: Times): number[] {
  const across = width / by, out = new Array<number>(across * height / by * 4).fill(0);
  for (let i = 0; i < pixels.length; i++) {
    const point = i >> 2, x = point % width, y = (point - x) / width;
    out[(Math.floor(y / by) * across + Math.floor(x / by)) * 4 + i % 4] += pixels[i] / by / by;
  }
  return out;
}

/** A plate with rivets, a dark slit and a slanting edge; wider than high */
const plate = drawn(40, 24, (x, y) => {
  const light = x % 8 === 2 && y % 8 === 2 ? 220 : x > 12 && x < 30 && y === 12 ? 20 : x + y < 20 ? 150 : 90;
  return [light, light * 0.9, light * 0.7, 255];
});

describe('a picture made larger', () => {
  it.each([2, 4] as const)('%i times as wide and high is, made small again, the picture that it was', async by => {
    const large = await enlarge(await hands(), 'plate', plate, by);
    expect([large.width, large.height]).toEqual([40 * by, 24 * by]);
    const back = madeSmall(large, by), away = back.map((v, i) => Math.abs(v - plate.pixels[i]));
    expect(away.reduce((a, b) => a + b) / away.length).toBeLessThan(1);
    expect(Math.max(...away)).toBeLessThan(16);
  });

  it('keeps holes, paint and the strength of the house colour apart', async () => {
    const sheet = drawn(32, 32, (x, y) => x < 10 ? [255, 0, 255, 0] : y < 16 ? [0, 0, 200, 255] : [140, 120, 90, 255]);
    const { pixels } = await enlarge(await hands(), '=sheet', sheet, 4);
    const at = (x: number, y: number): number[] => [...pixels.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4)];
    expect(at(18, 64)[3]).toBe(0);
    const [r, g, b, house] = at(84, 32);
    expect(Math.max(r, g, b)).toBeLessThan(6);
    expect(Math.abs(house - (128 + 100))).toBeLessThan(6);
    const paint = at(84, 96);
    [140, 120, 90, 128].forEach((v, k) => expect(Math.abs(paint[k] - v)).toBeLessThan(6));
    // Nothing of the key colour shines at the edge of the hole
    for (let y = 72; y < 120; y++) for (let x = 44; x < 128; x++) expect(at(x, y)[2]).toBeLessThan(at(x, y)[0]);
  });

  it('is none where the machine has no workers', async () => {
    expect(await enlarged('plate', plate, 4)).toBeNull();
  });
});
