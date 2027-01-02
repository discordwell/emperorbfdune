import { expect } from 'vitest';
import { it } from '../withGame';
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

it('a Harkonnen on Hard saves for Devastators once it has a starport, instead of spending every Solaris on cheaper units', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M22', seed: 3, players: [{ prefix: 'HK', difficulty: 'hard' }, { prefix: 'AT', difficulty: 'easy' }] });
  const [yard] = code.buildings(ctx, 'HKConYard'), world = ctx.game.getWorld();
  for (const type of ['HKHanger', 'HKStarport']) {
    const site = ctx.buildingGrid.findSite(ctx.gameRules.buildings.get(type)!, code.Position.x[yard], code.Position.z[yard], 1)!;
    ctx.spawnBuilding(world, type, 1, site.x, site.z);
    ctx.buildingGrid.update(world);
  }
  ctx.aiPlayers[1].update = () => {};
  ctx.harvestSystem.update = () => {};
  ctx.harvestSystem.spendSolaris(1, ctx.harvestSystem.getSolaris(1));
  // 3000 a minute, never much at once
  for (let i = 0; i < 1500 * 6; i++) { if (i % 25 === 0) ctx.harvestSystem.addSolaris(1, 50); code.step(ctx); }
  expect(code.units(ctx, 'HKDevastator').length).toBeGreaterThan(0);
}, 120_000);

it('a besieged Harkonnen with money and one factory builds another, away from the enemies', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M15', seed: 5, person: 'AT', players: [{ prefix: 'HK', difficulty: 'hard' }] });
  for (let i = 0; i < 300; i++) code.step(ctx);
  const { mind } = ctx.aiPlayers[0] as any, { home } = mind.army, doors = () => code.buildings(ctx, 'HKFactory').length + code.buildings(ctx, 'HKBarracks').length, before = doors();
  const tanks = [0, 1, 2, 3].map(i => ctx.spawnUnit(ctx.game.getWorld(), 'ATMinotaurus', 0, home.x + 26 + (i % 2) * 6, home.z + 18 + (i >> 1) * 6));
  ctx.harvestSystem.addSolaris(1, 15000);
  for (let i = 0; i < 1500 * 2.5; i++) {
    for (const eid of [...tanks, ...mind.roster.buildings.map((b: any) => b.eid)]) code.Health.current[eid] = code.Health.max[eid];
    code.step(ctx);
  }
  expect(mind.army.inDanger).toBe(true);
  expect(doors()).toBeGreaterThan(before);
}, 120_000);
