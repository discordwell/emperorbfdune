import { expect, it } from 'vitest';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');

it('an army that finds nobody where it expected the enemy goes on to the other places where he may have begun', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M22', seed: 2, person: 'AT', players: [{ prefix: 'HK', difficulty: 'normal' }] });
  const [home] = code.buildings(ctx, 'HKConYard'), base = new Set(['ATConYard', 'ATRefinery', 'ATBarracks', 'ATFactory', 'ATSmWindtrap'].flatMap(type => code.buildings(ctx, type)));
  ctx.harvestSystem.getSolaris = () => 0;
  for (let i = 0; i < 10; i++) ctx.spawnUnit(ctx.game.getWorld(), 'HKBuzzsaw', 1, code.Position.x[home] + 20 + i * 3, code.Position.z[home] + 20);
  ctx.aiPlayers[0].setBehaviour('aggressive');
  let hit = false;
  code.EventBus.on('combat:hit', ({ entityId }) => { if (base.has(entityId)) hit = true; });
  for (let i = 0; i < 6000 && !hit; i++) code.step(ctx);
  expect(hit).toBe(true);
}, 180_000);

it('an army does not stand under a carryall that it cannot shoot down, but goes on looking for the enemy', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M22', seed: 2, person: 'AT', players: [{ prefix: 'HK', difficulty: 'normal' }] });
  const [home] = code.buildings(ctx, 'HKConYard'), base = new Set(['ATConYard', 'ATRefinery', 'ATBarracks', 'ATFactory', 'ATSmWindtrap'].flatMap(type => code.buildings(ctx, type)));
  ctx.harvestSystem.getSolaris = () => 0;
  for (let i = 0; i < 10; i++) ctx.spawnUnit(ctx.game.getWorld(), 'HKAssault', 1, code.Position.x[home] + 20 + i * 3, code.Position.z[home] + 20);
  const { x, z } = ctx.mapMetadata!.spawnPoints[3]; // where it looks first
  const carryalls = [0, 1, 2].map(i => ctx.spawnUnit(ctx.game.getWorld(), 'Carryall', 0, x * 2 + i * 6, z * 2));
  ctx.aiPlayers[0].setBehaviour('aggressive');
  let hit = false;
  code.EventBus.on('combat:hit', ({ entityId }) => { if (base.has(entityId)) hit = true; });
  for (let i = 0; i < 9000 && !hit; i++) {
    code.step(ctx);
    // They stay there, and the two men among the tanks who could shoot them down do not manage it
    carryalls.forEach((eid, n) => { code.Position.x[eid] = x * 2 + n * 6; code.Position.z[eid] = z * 2; code.Health.current[eid] = code.Health.max[eid]; });
  }
  expect(hit).toBe(true);
}, 180_000);

it('an army that waits goes for the guns that shell it from further off than it shoots', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const { Field }: typeof import('../../tools/battle/armies') = await loadBattleCode(resolve(root, 'tools/battle/armies.ts'));
  const field = await Field.open(root);
  const won = [1, 2, 3, 4].filter(seed => field.fight({
    a: { army: [['ORChemical', 38], ['ORMortar', 31]], does: 'hold' }, b: { army: [['HKAssault', 3], ['HKInkVine', 2]], does: 'lead' },
    ground: 'rock', seed, swapped: false, second: false, seconds: 180, scouts: 1,
  }).winner === 'a');
  expect(won.length).toBeGreaterThanOrEqual(3);
}, 120_000);

it('an army in the middle of a fight does not turn its back', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const { Field }: typeof import('../../tools/battle/armies') = await loadBattleCode(resolve(root, 'tools/battle/armies.ts'));
  const field = await Field.open(root);
  const leads = [1, 2, 3, 4, 5, 6, 7, 8].map(seed => field.fight({
    a: { army: [['ORAATrooper', 7], ['ORAPC', 1], ['ORChemical', 26], ['ORDustScout', 2], ['ORLaserTank', 2]], does: 'player' },
    b: { army: [['ATInfantry', 11], ['ATKindjal', 4], ['ATMinotaurus', 2], ['ATMongoose', 1], ['ATTrike', 1]], does: 'lead' },
    ground: seed % 2 ? 'rock' : 'sand', seed, swapped: seed % 4 > 1, second: false, seconds: 150, scouts: 1,
  }).left).map(({ a, b }) => a - b);
  expect(leads.reduce((sum, lead) => sum + lead, 0) / leads.length).toBeGreaterThan(-0.3);
}, 120_000);
