import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { worldOf } from '../../src/config/Worlds';

const maps = new URL('../../assets/maps/', import.meta.url);

it('the maps without spice are those of the other worlds', () => {
  const wrong = readdirSync(maps).filter(file => file.endsWith('.bin')).filter(file => {
    const bytes = readFileSync(new URL(file, maps)), tiles = bytes.readUInt16LE(0) * bytes.readUInt16LE(2);
    const hasSpice = bytes.subarray(12 + tiles, 12 + 2 * tiles).some(tile => tile & 128);
    return worldOf(file.slice(0, -4)).isDesert !== hasSpice;
  });
  expect(wrong).toEqual([]);
});
