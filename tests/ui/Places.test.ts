import { describe, expect, it } from 'vitest';
import { whereIs } from '../../src/ui/Places';
import { isSpiceKnown } from '../../src/ui/Standing';

describe('where something happens, in words', () => {
  const size = { width: 200, depth: 200 };
  it('is the base when it is near one of our buildings, else a part of the map as the view begins', () => {
    expect(whereIs({ x: 60, z: 50 }, size, [{ x: 50, z: 50 }])).toBe('at your base');
    expect(whereIs({ x: 20, z: 180 }, size, [])).toBe('east');
    expect(whereIs({ x: 100, z: 10 }, size, [])).toBe('south-west');
    expect(whereIs({ x: 105, z: 95 }, size, [])).toBe('middle of the map');
    expect(whereIs({ x: 190, z: 90 }, size, [])).toBe('north-west');
  });
});

/** On a map without spice the idle Harvester was to be "sent to spice" for the whole battle. */
describe('the advice to send a Harvester to spice', () => {
  const terrain = (spice: [number, number][]) => ({ getMapWidth: () => 4, getMapHeight: () => 3, getSpice: (tx: number, tz: number) => Number(spice.some(([x, z]) => x === tx && z === tz)) });
  const fog = { isTileExplored: (tx: number) => tx < 2 };
  it('is given only when the player has seen some', () => {
    expect(isSpiceKnown(terrain([]), fog)).toBe(false);
    expect(isSpiceKnown(terrain([[3, 1]]), fog)).toBe(false);
    expect(isSpiceKnown(terrain([[3, 1], [1, 2]]), fog)).toBe(true);
  });
});
