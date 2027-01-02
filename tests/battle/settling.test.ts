/** Where an MCV goes that is told to unpack where there is no room. */
import { beforeAll, expect } from 'vitest';
import { it } from '../withGame';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');
let code: typeof import('../../tools/battle/placing');
beforeAll(async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  code = await loadBattleCode(resolve(root, 'tools/battle/placing.ts'));
}, 60_000);

// "No room: build an MCV for other rock". The player built two, and both unpacked in the base that was full
it('a second yard brings ground for the largest building that the base did not reach', async () => {
  const ctx = await code.createBattle(root, { map: 'M42', person: 'HK', players: [{ prefix: 'AT', difficulty: 'easy' }], seed: 3, start: 'empty', credits: 0 });
  const world = ctx.game.getWorld(), { buildingGrid: grid } = ctx, starport = ctx.gameRules.buildings.get('HKStarport')!;
  const yards = (): number[] => [...code.buildingQuery(world)].filter(eid => code.Owner.playerId[eid] === 0 && code.Health.current[eid] > 0 && ctx.commands.isYard(eid));
  code.step(ctx);
  const at = grid.findSite(ctx.gameRules.buildings.get('HKConYard')!, 37, 150, null)!;
  ctx.spawnBuilding(world, 'HKConYard', 0, at.x, at.z);
  // A base that has grown along the whole rock
  for (let z = 78; z < 190; z += 18) { const spot = grid.findSite(ctx.gameRules.buildings.get('HKSmWindtrap')!, 24, z, null, 6); if (spot) ctx.spawnBuilding(world, 'HKSmWindtrap', 0, spot.x, spot.z); grid.update(world); }
  // On the sand beside it
  const mcv = ctx.spawnUnit(world, 'MCV', 0, 52, 150);
  grid.update(world);
  const before = new Set<number>();
  for (let i = 0; i < ctx.terrain.getMapWidth() * ctx.terrain.getMapHeight(); i++) if (grid.isNearOwn(starport, i % ctx.terrain.getMapWidth(), Math.floor(i / ctx.terrain.getMapWidth()), 0)) before.add(i);
  ctx.orders.give({ type: 'action', eids: [mcv] });
  for (let i = 0; i < 90 * 25 && yards().length < 2; i++) code.step(ctx);
  expect(yards()).toHaveLength(2);
  const w = ctx.terrain.getMapWidth();
  let gained = 0;
  for (let i = 0; i < w * ctx.terrain.getMapHeight(); i++) if (!before.has(i) && grid.fits(starport, i % w, Math.floor(i / w)) && grid.isNearOwn(starport, i % w, Math.floor(i / w), 0)) gained++;
  expect(gained).toBeGreaterThan(0);
}, 60_000);
