import { expect, it } from 'vitest';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');

it('a computer player without a refinery and without money sells what it can spare and buys a new one', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M22', seed: 3, players: [{ prefix: 'AT', difficulty: 'normal' }, { prefix: 'HK', difficulty: 'easy' }] });
  const count = (name: string) => code.buildings(ctx, name).length;
  for (const name of ['ATStarport', 'ATHanger', 'ATFactory', 'ATFactory']) code.place(ctx, name);
  for (let i = 0; i < 300; i++) code.step(ctx);
  expect(count('ATRefinery')).toBeGreaterThan(0);

  for (const eid of code.buildings(ctx, 'ATRefinery')) ctx.sellBuilding(eid);
  ctx.harvestSystem.spendSolaris(1, ctx.harvestSystem.getSolaris(1));
  for (let i = 0; i < 4500 && count('ATRefinery') === 0; i++) code.step(ctx);
  expect(count('ATRefinery')).toBe(1);
  expect(count('ATStarport')).toBe(0);
}, 120_000);
