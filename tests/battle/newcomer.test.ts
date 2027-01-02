import { expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

/** Who followed the line for beginners had 12,755 lying idle with one Factory, and lost his army to an easy enemy. */
it.skipIf(!existsSync(resolve(root, 'extracted')))('the line for beginners turns the money into factories and an army', async () => {
  const { createBattle, step, Newcomer } = await loadBattleCode(resolve(root, 'tools/battle/newcomer.ts'));
  const ctx = await createBattle(root, { map: 'M25', seed: 2, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }], unitCap: 50 });
  const person = new Newcomer(ctx), pace = 150, minutes = 7;
  for (let tick = 1; tick < minutes * 1500; tick++) {
    if (tick % 5 === 0) person.look();
    if (tick % pace === 0) person.act();
    step(ctx);
  }
  expect(ctx.productionSystem.getPlayerBuildings(0).get('ATFactory')).toBeGreaterThan(1);
  expect(ctx.harvestSystem.getSolaris(0)).toBeLessThan(9000); // with fifty units alive there is nothing more to buy
  expect(ctx.gameStats.unitsBuilt[0]).toBeGreaterThan(30);
}, 120_000);

/** While the yard burned it went on as in peace: "train men. 0 of 10 fighters". */
it.skipIf(!existsSync(resolve(root, 'extracted')))('the line for beginners calls everybody when enemies stand in the base', async () => {
  const { createBattle, step, Newcomer, ecs } = await loadBattleCode(resolve(root, 'tools/battle/newcomer.ts'));
  const ctx = await createBattle(root, { map: 'M25', seed: 1, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }], unitCap: 50 });
  const person = new Newcomer(ctx), world = ctx.game.getWorld();
  const go = (ticks: number) => { for (let i = 0; i < ticks; i++) { person.look(); step(ctx); } };
  go(50);
  const yard = [...ecs.buildingQuery(world)].find(eid => ecs.Owner.playerId[eid] === 0 && ctx.commands.isYard(eid))!;
  const x = ecs.Position.x[yard], z = ecs.Position.z[yard];
  for (let i = 0; i < 12; i++) ctx.spawnUnit(world, 'ATInfantry', 0, x + 40 + i, z + 20);
  for (let i = 0; i < 2; i++) ctx.spawnUnit(world, 'HKAssault', 1, x - 14, z + 12 + i * 5);
  go(5);
  person.act();
  expect(person.text).toMatch(/^Enemies in your base/);
  go(1);
  expect(ctx.orders.record.at(-1)?.order.type).toBe('attackMove');
}, 60_000);

/** His army stood in the enemy's base when the enemy struck back: "everybody against them" was all that it said for thirteen minutes, nobody came, and 29,000 lay unused. */
it.skipIf(!existsSync(resolve(root, 'extracted')))('the line for beginners asks for new men at home while the army is in the enemy\'s base', async () => {
  const { createBattle, step, Newcomer, ecs } = await loadBattleCode(resolve(root, 'tools/battle/newcomer.ts'));
  const ctx = await createBattle(root, { map: 'M18', seed: 1, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }], unitCap: 50, credits: 6000 });
  const person = new Newcomer(ctx), world = ctx.game.getWorld();
  for (let i = 0; i < 50; i++) step(ctx);
  const [home, his] = [0, 1].map(player => [...ecs.buildingQuery(world)].find(eid => ecs.Owner.playerId[eid] === player && ctx.commands.isYard(eid))!).map(eid => ({ x: ecs.Position.x[eid], z: ecs.Position.z[eid] }));
  const army = Array.from({ length: 20 }, (_, i) => ctx.spawnUnit(world, 'ATInfantry', 0, his.x + 24 + i % 5 * 2, his.z + 20 + Math.floor(i / 5) * 2));
  for (let i = 0; i < 4; i++) ctx.spawnUnit(world, 'HKAssault', 1, home.x - 14, home.z + 12 + i * 5);
  for (let tick = 0; tick < 500; tick++) { person.look(); if (tick % 100 === 50) person.act(); step(ctx); }
  expect(ctx.productionSystem.getQueue(0, false).length + ctx.gameStats.unitsBuilt[0]).toBeGreaterThan(0);
  expect(ctx.orders.record.some(({ order }: { order: { type: string; eids?: number[] } }) => order.type === 'attackMove' && army.some(eid => order.eids?.includes(eid)))).toBe(false);
}, 60_000);

/** Forty-five never stand near enough to each other: "gather your army" was all that it said for ten minutes, with 50,000 in hand. */
it.skipIf(!existsSync(resolve(root, 'extracted')))('the line for beginners sends a large army off after one gathering', async () => {
  const { createBattle, step, Newcomer, ecs } = await loadBattleCode(resolve(root, 'tools/battle/newcomer.ts'));
  const ctx = await createBattle(root, { map: 'M18', seed: 1, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }], unitCap: 50 });
  const person = new Newcomer(ctx), world = ctx.game.getWorld();
  const yardOf = (player: number) => [...ecs.buildingQuery(world)].find(eid => ecs.Owner.playerId[eid] === player && ctx.commands.isYard(eid))!;
  const [home, his] = [0, 1].map(player => ({ x: ecs.Position.x[yardOf(player)], z: ecs.Position.z[yardOf(player)] }));
  const ground = Array.from({ length: 900 }, (_, i) => ({ x: home.x + (i % 30 - 15) * 5, z: home.z + (Math.floor(i / 30) - 15) * 5 }));
  for (const { x, z } of ground.filter(at => ctx.terrain.isPassableVehicle(Math.floor(at.x / 2), Math.floor(at.z / 2))).slice(0, 45)) ctx.spawnUnit(world, 'ATMongoose', 0, x, z);
  for (let i = 0; i < 14; i++) ctx.spawnUnit(world, 'HKAssault', 1, his.x + (i % 7 - 3) * 5, his.z + 16 + Math.floor(i / 7) * 5);
  const scout = ctx.spawnUnit(world, 'ATScout', 0, his.x + 20, his.z + 20);
  const said: string[] = [];
  for (let tick = 1; tick < 2250; tick++) {
    person.look();
    if (tick === 5) ecs.Health.current[scout] = 0;
    if (tick % 75 === 0) { person.act(); said.push(person.text); }
    step(ctx);
  }
  expect(said.filter(text => /gather your army/.test(text))).toHaveLength(1);
}, 60_000);

/** With the last refinery gone he was told to train men, for the money that a new one waited for. */
it.skipIf(!existsSync(resolve(root, 'extracted')))('the line for beginners sells a building for a new refinery when nothing else brings money', async () => {
  const { createBattle, step, Newcomer, ecs } = await loadBattleCode(resolve(root, 'tools/battle/newcomer.ts'));
  const ctx = await createBattle(root, { map: 'M25', seed: 1, person: 'AT', players: [{ prefix: 'HK', difficulty: 'easy' }], unitCap: 50 });
  const person = new Newcomer(ctx), { harvestSystem: purse } = ctx;
  const go = (presses: number) => { for (let i = 0; i < presses * 100; i++) { if (i % 100 === 0) person.act(); person.look(); step(ctx); } };
  go(20);
  for (const { eid, owner } of [...purse.refineries.all]) if (owner === 0) ecs.Health.current[eid] = 0;
  step(ctx);
  purse.addSolaris(0, 600 - purse.getSolaris(0));
  person.act();
  expect(person.text).toMatch(/^No Refinery, no income\. Press here: sell the/);
  // And not the new one again while it rises
  go(12);
  expect(purse.refineries.all.some(({ owner }) => owner === 0)).toBe(true);
}, 60_000);
