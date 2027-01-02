import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

// In a melee of 5,000 the engine in Rust had no room left after 40 seconds, when the battle was written down: nearly everybody had a goal of his own
it.skipIf(!existsSync(resolve(root, 'extracted')))('the engine has room for a save when thousands of goals wait for their ways', async () => {
  const code = await loadBattleCode(resolve(root, 'tools/battle/person.ts')) as typeof import('../../tools/battle/person');
  const ctx = await code.openBattle(root, { map: 'M29', person: 'AT', seed: 1, players: [{ prefix: 'HK', difficulty: 'easy' }] });
  const world = ctx.game.getWorld(), { movement, terrain } = ctx, open: { x: number; z: number }[] = [];
  for (let z = 5; z < terrain.getMapHeight() * 2 - 5; z += 3) for (let x = 5; x < terrain.getMapWidth() * 2 - 5; x += 3) if (!movement.isBlocked(x, z)) open.push({ x, z });
  const place = (i: number) => open[i % open.length];
  const eids = Array.from({ length: 9000 }, (_, i) => ctx.spawnUnit(world, ['ATInfantry', 'ATTrike', 'ORLaserTank'][i % 3], 0, place(i * 5).x, place(i * 5).z));
  // A way is worked out some steps after it was asked for: meanwhile the next goals come
  for (let step = 0; step < 18; step++) {
    eids.forEach((eid, i) => movement.orderMove([eid], place(i * 7 + step * 2503).x, place(i * 7 + step * 2503).z));
    code.step(ctx);
  }
  expect(code.captureBattle(ctx).orders).toEqual([]);
}, 60_000);
