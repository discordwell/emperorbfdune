import { describe, expect, it } from 'vitest';
import { paint } from '../../src/rendering/Sprites';

describe('clouds of smoke', () => {
  // The smoke of a fire is 28 of 255 strong at its border. Forty such clouds over each other had a flat foot, as if cut off
  it('fade to nothing at the border of their picture, also those that bring their own alpha', () => {
    const width = 64, height = 64, pixels = new Uint8Array(width * height * 4).fill(120);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 28;
    const painted = paint({ width, height, pixels }, { isGlow: false, isClear: true, isCover: false, isHouse: false, isSand: false, isSign: false }), size = Math.sqrt(painted.length / 4);
    const alpha = (x: number, y: number): number => painted[(y * size + x) * 4 + 3];
    for (let i = 0; i < size; i++) expect(Math.max(alpha(i, 0), alpha(i, size - 1), alpha(0, i), alpha(size - 1, i))).toBe(0);
    expect(alpha(size / 2, size / 2)).toBeGreaterThan(20);
  });
});
