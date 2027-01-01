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

// The civil war of the Harkonnen: the script paints the player blue and all sides of his brother red. The brother's came in six colours
it('leaves the sides of a script red when it has painted the player too', () => {
  setSideColors(['HK', 'HK'], new Map([[0, 0], [1, 1], [3, 1], [5, 1]]));
  expect([0, 1, 3, 5].map(sideColor)).toEqual(['#0085e2', '#af2416', '#af2416', '#af2416']);
});
