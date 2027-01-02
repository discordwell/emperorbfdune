import { expect } from 'vitest';
import { it } from '../withGame';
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
  for (let i = 0; i < 16500 && !hit; i++) {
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

it('two guns that go on shelling the enemy base do not keep the rest of the army at home', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M22', seed: 2, person: 'AT', players: [{ prefix: 'OR', difficulty: 'normal' }] });
  const [home] = code.buildings(ctx, 'ORConYard'), [yard] = code.buildings(ctx, 'ATConYard'), { Position, Health } = code, world = ctx.game.getWorld();
  const [ai] = ctx.aiPlayers, waves: number[] = [];
  const near = (eid: number, n: number) => [Position.x[eid] + 22 + (n % 6) * 4, Position.z[eid] + 10 + Math.floor(n / 6) * 4] as const;
  for (let i = 0; i < 30; i++) ctx.spawnUnit(world, 'ORLaserTank', 1, ...near(home, i));
  const guns = [0, 1].map(i => ctx.spawnUnit(world, 'ORKobra', 1, ...near(yard, i)));
  for (let i = 0; i < 50; i++) code.step(ctx);
  (ai as any).mind.army.strikeAt(guns, { x: Position.x[yard], z: Position.z[yard], eid: yard });
  ai.onNote = note => { if (note.kind === 'attack') waves.push(note.units!); };
  for (let i = 0; i < 1500 * 14 && waves.length === 0; i++) {
    code.step(ctx);
    for (const eid of [...guns, yard]) Health.current[eid] = Health.max[eid];
  }
  expect(waves.length).toBeGreaterThan(0);
}, 180_000);

it('raiders whose harvester was carried off turn to another one or go home at once', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/income') = await loadBattleCode(resolve(root, 'tools/battle/income.ts'));
  const ctx = await code.createBattle(root, { map: 'M18', seed: 5, person: 'AT', players: [{ prefix: 'OR', difficulty: 'normal' }] });
  const { Position, Health } = code, world = ctx.game.getWorld();
  for (let i = 0; i < 600; i++) code.step(ctx);
  const { army } = (ctx.aiPlayers[0] as any).mind, way = army.ways.to(army.enemyPlace()), at = way[way.length >> 1];
  const harvester = ctx.spawnUnit(world, 'Harvester', 0, at.x, at.z);
  const scouts = [-2, -1, 0, 1, 2].map(i => ctx.spawnUnit(world, 'ORDustScout', 1, at.x + 12, at.z + i * 4));
  army.send('raid', scouts, [], at, harvester, 'side', ctx.game.getTickCount());
  for (let i = 0; i < 100; i++) code.step(ctx);
  expect(Health.current[harvester]).toBeLessThan(Health.max[harvester]);
  const from = scouts.map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
  // A carryall flies home with it
  ctx.movement.setCarried(harvester, true);
  for (let i = 0; i < 200; i++) {
    Position.x[harvester] += 0.5;
    code.step(ctx);
  }
  const gone = scouts.map((eid, i) => Math.hypot(Position.x[eid] - from[i].x, Position.z[eid] - from[i].z));
  expect(Math.min(...gone)).toBeGreaterThan(20);
}, 60_000);
