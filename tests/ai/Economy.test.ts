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

/** Four of them on Normal kept two to nine fighters each for 26 minutes beside 55,000 solaris, and nobody lost: those limits are there so that a person can win. */
it('computers on Normal who fight only each other spend what they earn on their armies', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M15', seed: 5, players: [{ prefix: 'AT', difficulty: 'normal' }, { prefix: 'HK', difficulty: 'normal' }] });
  for (let i = 0; i < 1500 * 8; i++) code.step(ctx);
  for (const player of [1, 2]) expect(ctx.harvestSystem.getSolaris(player)).toBeLessThan(5000);
  expect(ctx.gameStats.unitsBuilt[1] + ctx.gameStats.unitsBuilt[2]).toBeGreaterThan(60);
}, 120_000);

it.each([['poor', 0], ['rich', 9000]] as const)('a %s Harkonnen on Normal who has seen only Minotaurus buys tanks, and no men who fall before them', async (_name, gift) => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M25', seed: 52, person: 'AT', players: [{ prefix: 'HK', difficulty: 'normal' }] }), { mind } = ctx.aiPlayers[0] as any;
  const run = (steps: number, each: () => void) => { for (let i = 0; i < steps; i++) { each(); code.step(ctx); } };
  run(3 * 1500, () => {});
  const ordered: string[] = [], start = ctx.productionSystem.startProduction.bind(ctx.productionSystem), { mind: now } = ctx.aiPlayers[0] as any, kind = (mind ?? now).book.named('ATMinotaurus');
  ctx.productionSystem.startProduction = (...args) => { const done = start(...args); if (done && !args[2]) ordered.push(args[1]); return done; };
  ctx.harvestSystem.addSolaris(1, gift);
  now.director.likes = {}; now.director.drop(); // for his errands he buys flame throwers all the same
  for (const eid of now.roster.fighters) code.Health.current[eid] = 0; // else he has enough of them
  run(3 * 1500, () => { for (let i = 0; i < 6; i++) now.sight.enemies.set(-1 - i, { eid: -1 - i, owner: 0, kind, health: kind.health, x: 4, z: 4, step: now.sight.step }); });
  expect(ordered.filter(name => /LightInf|Trooper|Flamer$/.test(name))).toEqual([]);
  expect(ordered.filter(name => /Assault|Buzzsaw|InkVine|Missile|Devastator/.test(name)).length).toBeGreaterThanOrEqual(3);
}, 120_000);

it('a computer player on Normal has a turret by minute 4', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  for (const prefix of ['AT', 'HK', 'OR']) {
    const ctx = await code.createBattle(root, { map: 'M25', seed: 52, person: 'AT', players: [{ prefix, difficulty: 'normal' }] });
    for (let i = 0; i < 4 * 1500; i++) code.step(ctx);
    expect((ctx.aiPlayers[0] as any).mind.roster.buildings.filter((b: any) => b.kind.armed).length, prefix).toBeGreaterThan(0);
  }
}, 120_000);

it('on Normal a computer player has a second base by minute 9 and does not sit on his money, also when nobody disturbs him', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M25', seed: 111, person: 'AT', players: [{ prefix: 'HK', difficulty: 'normal' }], unitCap: 50 }), lying: number[] = [];
  let settled = Infinity;
  for (let i = 1; i <= 1500 * 11; i++) {
    code.step(ctx);
    if (code.buildings(ctx, 'HKConYard').length > 1) settled = Math.min(settled, i / 1500);
    if (i % 1500 === 0) lying.push(ctx.harvestSystem.getSolaris(1));
  }
  expect(settled).toBeLessThan(9);
  expect(Math.max(...lying.slice(3)), lying.map(Math.round).join(' ')).toBeLessThan(8000); // it was 20,000
}, 120_000);

it('on Hard harvesters and carryalls leave two thirds of his fifty units to the army', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M25', seed: 1, person: 'AT', players: [{ prefix: 'HK', difficulty: 'hard' }], unitCap: 50 });
  for (let i = 1; i <= 1500 * 12; i++) code.step(ctx);
  expect(code.units(ctx, 'Harvester').length + code.units(ctx, 'Carryall').length).toBeLessThan(20); // it was 26
}, 120_000);
