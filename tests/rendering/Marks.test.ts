import { expect, it, vi } from 'vitest';

vi.mock('../../src/utils/Later', () => ({ later: () => {}, pause: async () => {} }));
import { Marks, Stain } from '../../src/rendering/battle/Marks';

/** How strong the marks are at each place where a corner of a patch lies, by all patches that have one there */
function strengths(marks: Marks): Map<string, number[]> {
  const { position, tint, span } = marks.mesh.geometry.attributes, at = new Map<string, number[]>();
  for (let i = 0; i < marks.mesh.geometry.drawRange.count / 24 * 9; i++) {
    const place = `${position.getX(i).toFixed(2)},${position.getZ(i).toFixed(2)}`;
    at.set(place, [...at.get(place) ?? [], span.getY(i) > 0 ? tint.getW(i) : 0]);
  }
  return at;
}

// Burnt ground ended in a straight line beside a new building: patches were taken away whole, and their neighbours stayed as they were
it('lets a mark fade towards a new building without a seam, and clears the ground under it', () => {
  const marks = new Marks(() => 0, 64);
  marks.lay(Stain.Burnt, 0, 0, 16);
  marks.wipe(8, 0, 6, 6, 4);
  const all = [...strengths(marks)];
  for (const [, there] of all) expect(Math.max(...there) - Math.min(...there)).toBeLessThan(1e-6);
  const strengthAt = (place: string): number => all.find(([name]) => name === place)![1][0];
  expect(strengthAt('6.00,0.00')).toBe(0);
  expect(strengthAt('2.00,0.00')).toBeGreaterThan(0);
  expect(strengthAt('2.00,0.00')).toBeLessThan(1);
  expect(strengthAt('-8.00,0.00')).toBe(1);
});
