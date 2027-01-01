import { expect, it } from 'vitest';
import { setSideColors, sideColor } from '../../src/rendering/SideColors';

// In the last battle of the Harkonnen an enemy was as red as the player, on the field and on the radar
it('gives no side of a script the colour of the player', () => {
  setSideColors(['HK', 'AT'], new Map([[2, 9], [3, 5], [4, 1]]));
  const [you, ...others] = [0, 1, 2, 3, 4].map(sideColor);
  expect(you).toBe('#af2416');
  for (const other of others) expect(['#af2416', '#ff0000']).not.toContain(other);
  setSideColors(['OR', 'AT'], new Map([[2, 9]]));
  expect(sideColor(2)).toBe('#ff0000');
});
