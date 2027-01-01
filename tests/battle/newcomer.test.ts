import { expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

/** Who followed the line for beginners had 12,755 lying idle with one Factory, and lost his army to an easy enemy. */
it.skipIf(!existsSync(resolve(root, 'extracted')))('the line for beginners turns the money into factories and an army', async () => {
  const { createBattle, step, Newcomer } = await loadBattleCode(resolve(root, 'tools/battle/newcomer.ts'));
  const ctx = await createBattle(root, { map: 'M25', seed: 1, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }], unitCap: 50 });
  const person = new Newcomer(ctx), pace = 150, minutes = 7;
  for (let tick = 1; tick < minutes * 1500; tick++) {
    if (tick % 5 === 0) person.look();
    if (tick % pace === 0) person.act();
    step(ctx);
  }
  expect(ctx.productionSystem.getPlayerBuildings(0).get('ATFactory')).toBeGreaterThan(1);
  expect(ctx.harvestSystem.getSolaris(0)).toBeLessThan(5000);
  expect(ctx.gameStats.unitsBuilt[0]).toBeGreaterThan(30);
}, 120_000);
