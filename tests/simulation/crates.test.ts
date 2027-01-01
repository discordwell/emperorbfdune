import { expect, it } from 'vitest';
import { placeForCrate } from '../../src/simulation/Crates';

/** Crates fell onto cliffs too, where nobody reaches them; three of those, and no other ever came. */
it('a crate comes down where a vehicle can go', () => {
  const ground = (tx: number): boolean => tx >= 30 && tx < 50;
  const terrain = { getMapWidth: () => 100, getMapHeight: () => 100, isPassableVehicle: ground };
  for (let i = 0; i < 50; i++) expect(ground(Math.floor(placeForCrate(terrain)!.x / 2))).toBe(true);
  expect(placeForCrate({ ...terrain, isPassableVehicle: () => false })).toBeNull();
});
