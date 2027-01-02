import { describe, expect, it } from 'vitest';
import { kindsOf } from '../../src/rendering/ground/FinerGround';
import { paintGrain } from '../../src/rendering/ground/paintGrain';
import { natureOf, readNature } from '../../src/rendering/ground/Nature';

describe('the grain of the ground', () => {
  const size = 128, data = paintGrain(size), layers = data.length / (size * size * 4);
  const at = (layer: number, x: number, y: number, channel: number): number => data[((layer * size + y) * size + x) * 4 + channel];

  it('is a half on average, or a map would be brighter or darker with it', () => {
    for (let layer = 0; layer < layers; layer++) for (let channel = 0; channel < 4; channel++) {
      let sum = 0;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) sum += at(layer, x, y, channel);
      expect(Math.abs(sum / (size * size) - 127.5), `${layer} ${channel}`).toBeLessThan(1.5);
    }
  });

  it('goes on at its other side without a seam', () => {
    const last = size - 1, step = (x0: number, x1: number, layer: number, channel: number): number => {
      let sum = 0;
      for (let i = 0; i < size; i++) sum += Math.abs(at(layer, x0, i, channel) - at(layer, x1, i, channel)) + Math.abs(at(layer, i, x0, channel) - at(layer, i, x1, channel));
      return sum;
    };
    for (let layer = 0; layer < layers; layer++) for (let channel = 0; channel < 4; channel++) {
      const inside = [20, 41, 77, 100].map(x => step(x, x + 1, layer, channel));
      expect(step(last, 0, layer, channel), `${layer} ${channel}`).toBeLessThan(Math.max(...inside) * 1.6);
    }
  });
});

describe('what a picture of the ground shows', () => {
  it('is sand where a cliff runs out into it, and rock above', () => {
    const size = 8, pixels = new Uint8Array(size * size * 4).fill(255);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) pixels.set(y < 4 ? [150, 80, 60] : [250, 195, 145], (y * size + x) * 4);
    const nature = readNature(pixels, size, natureOf('browncliff'), { sand: 206, rock: 99 });
    expect([...nature.subarray(0, 2)]).toEqual([0, 255]);
    expect([...nature.subarray(3 * 4 * 4, 3 * 4 * 4 + 2)]).toEqual([255, 0]);
  });

  it('gets no grain where people built it or water stands', () => {
    for (const name of ['sea', 'HighLinersystembigrock', 'panels', 'blackmapedge', 'fortresswall']) expect(natureOf(name), name).toMatchObject({ sand: 0, stone: 0, soft: 0 });
  });
});

it('lets a floor lie as its makers laid it where another picture goes on with it', () => {
  const rock = natureOf('systembigRock'), cliff = natureOf('browncliff');
  const position = Float32Array.of(0, 0, 0, 2, 0, 0, 0, 0, 2, 2, 0, 0, 2, 0, 2, 4, 0, 0);
  const kinds = kindsOf(position, at => at < 3 ? rock : cliff);
  expect([0, 1, 2].map(at => kinds[at * 2])).toEqual([1, 0, 1]);
});
