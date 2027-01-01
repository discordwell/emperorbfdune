import { beforeEach, describe, expect, it } from 'vitest';
import { Finds } from '../../src/rendering/battle/Finds';
import type { PlayOptions } from '../../src/rendering/Effects';

/** What the player sees of a pool: the fires that burn, and how wide the stain lies. */
let fires: Set<object>, widths: number[], finds: Finds;

beforeEach(() => {
  fires = new Set();
  widths = [];
  const effects = {
    play: (_file: string, _x: number, _y: number, _z: number, { isQuiet }: PlayOptions) => {
      const playing = { performer: null, stop: () => { fires.delete(playing); } };
      if (!isQuiet) fires.add(playing);
      return playing;
    },
    flash: () => {},
  };
  const marks = { lay: (_stain: number, _x: number, _z: number, width: number) => { widths.push(width); return () => {}; } };
  finds = new Finds({} as never, effects as never, marks as never, {} as never, () => 0);
});

describe('Ink vine on the ground', () => {
  it('is poison and no fire until something sets it alight, and then it burns until it is gone', () => {
    finds.addStain(10, 10, 'inkvine', 3, 40);
    expect(fires.size).toBe(0);
    finds.ignite(10, 10);
    expect(fires.size).toBe(1);
    finds.removeStain(10, 10);
    expect(fires.size).toBe(0);
  });

  it('lies as wide as it hurts', () => {
    finds.addStain(10, 10, 'inkvine', 3, 40);
    expect(widths[0]).toBeGreaterThanOrEqual(6);
    expect(widths[0]).toBeLessThan(7);
  });
});
