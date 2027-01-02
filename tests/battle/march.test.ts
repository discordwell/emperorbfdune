import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

type Groups = [type: string, count: number, tx: number, tz: number][];

/** A map with groups of one kind each. */
async function muster(groups: Groups, map = 'M25') {
  const { createBattle, step, ecs: { Position, Health } } = await loadBattleCode(resolve(root, 'tools/battle/orders-code.ts')) as typeof import('../../tools/battle/orders-code');
  const ctx = await createBattle(root, { map, players: [{ prefix: 'HK', difficulty: 'normal' }, { prefix: 'OR', difficulty: 'normal' }], seed: 31, start: 'empty' });
  ctx.sandwormSystem.update = ctx.sandstorm.update = () => {};
  const units = groups.map(([type, count, tx, tz]) => Array.from({ length: count }, (_, i) => ctx.spawnUnit(ctx.game.getWorld(), type, 1, (tx + (i % 4) * 2.5) * 2, (tz + (i >> 2) * 2.5) * 2)));
  const middles = () => units.map(group => [Position.x, Position.z].map(at => group.reduce((sum, eid) => sum + at[eid], 0) / group.length / 2));
  return { ctx, units, middles, Health, run: () => step(ctx) };
}

/** An army that goes through the map on one attack order: the farthest that the middles of two of its groups get apart, and of each from the goal at the end, in tiles. */
async function march(groups: Groups) {
  const { ctx, units, middles, run } = await muster(groups);
  ctx.orders.give({ type: 'attackMove', eids: units.flat(), x: 244, z: 260 }, 1);
  let apart = 0;
  for (let i = 0; i < 2500; i++) {
    run();
    const all = middles();
    for (const a of all) for (const b of all) apart = Math.max(apart, Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  return { apart, off: middles().map(([x, z]) => Math.hypot(x - 122, z - 130)) };
}

/** The first group is some seconds ahead when one order sends all of them at a yard: after how many seconds each comes near it. */
async function arrivals(order: 'attackMove' | 'attack', ahead: number, groups: Groups) {
  const { ctx, units, middles, Health, run } = await muster(groups), goal = { x: 244, z: 260 };
  const yard = ctx.spawnBuilding(ctx.game.getWorld(), 'HKConYard', 2, goal.x, goal.z);
  Health.current[yard] = Health.max[yard] = 1e7;
  ctx.orders.give({ type: 'move', eids: units[0], ...goal }, 1);
  for (let i = 0; i < ahead * 25; i++) run();
  ctx.orders.give(order === 'attack' ? { type: 'attack', eids: units.flat(), target: yard } : { type: 'attackMove', eids: units.flat(), ...goal }, 1);
  const near = units.map(() => 0);
  for (let i = 1; i < 3000 && near.includes(0); i++) {
    run();
    middles().forEach(([x, z], k) => { if (near[k] === 0 && Math.hypot(x - 122, z - 130) < 35) near[k] = i / 25; });
  }
  return near;
}

describe.skipIf(!existsSync(resolve(root, 'extracted')))('An army that gets one attack order', () => {
  it('takes one way, also when the shortest way of each half is another one', async () => {
    const { apart, off } = await march([['HKLightInf', 16, 42, 16], ['HKAssault', 8, 30, 20]]);
    expect(apart).toBeLessThan(20);
    expect(Math.max(...off)).toBeLessThan(18);
  }, 60_000);

  it('goes as slowly as its slowest men', async () => {
    const { apart, off } = await march([['ORChemical', 16, 42, 16], ['ORLaserTank', 8, 30, 20], ['ORAATrooper', 5, 36, 12]]);
    expect(apart).toBeLessThan(30);
    expect(Math.max(...off)).toBeLessThan(18);
  }, 60_000);

  it('waits before a whirlwind that stands in the only gap, and goes on when it has passed', async () => {
    const { createBattle, step, ecs: { Position, Health } } = await loadBattleCode(resolve(root, 'tools/battle/orders-code.ts')) as typeof import('../../tools/battle/orders-code');
    let lost = 0, late = 0;
    for (const heading of [1, 2, 4, 6]) {
      const ctx = await createBattle(root, { map: 'M25', players: [{ prefix: 'OR', difficulty: 'normal' }, { prefix: 'AT', difficulty: 'normal' }], seed: heading, start: 'empty' });
      ctx.sandwormSystem.update = () => {};
      const army = Array.from({ length: 60 }, (_, i) => ctx.spawnUnit(ctx.game.getWorld(), i % 4 < 3 ? 'ORChemical' : 'ORDeviator', 0, 62 + (i % 8) * 3, 140 + Math.floor(i / 8) * 3));
      const storm = { x: 100, z: 175, heading, ticksLeft: 1500, brews: 0, touched: new Set() };
      Object.assign(ctx.sandstorm, { storm });
      ctx.orders.give({ type: 'attackMove', eids: army, x: 150, z: 205 }, 0);
      for (let i = 0; i < 2500; i++) {
        step(ctx);
        if (i < 600) Object.assign(storm, { x: 100, z: 175 });
      }
      lost += army.filter(eid => Health.current[eid] <= 0).length;
      late += army.filter(eid => Health.current[eid] > 0 && Math.hypot(Position.x[eid] - 150, Position.z[eid] - 205) > 44).length;
    }
    // Before they waited, 30 of 240 went into it
    expect(lost).toBeLessThan(10);
    expect(late).toBe(0);
  }, 120_000);

  it.each(['attackMove', 'attack'] as const)('arrives together although its big guns start far behind (%s)', async order => {
    const near = await arrivals(order, 8, [['ORLaserTank', 6, 42, 16], ['ORKobra', 3, 30, 20]]);
    expect(Math.min(...near)).toBeGreaterThan(0);
    expect(Math.max(...near) - Math.min(...near)).toBeLessThan(10);
  }, 60_000);

  it('does not wait before the enemy for men who have just left home', async () => {
    const [tanks, men] = await arrivals('attackMove', 65, [['HKAssault', 6, 42, 16], ['HKLightInf', 6, 30, 20]]);
    expect(tanks).toBeGreaterThan(0);
    expect(tanks).toBeLessThan(20);
    expect(men).toBeGreaterThan(tanks + 20);
  }, 60_000);

  it.each(['attackMove', 'attack'] as const)('has all its Kobras fire at a yard, also when the nearest way is full of those that are set up (%s)', async order => {
    const { ctx, units: [kobras], Health, run } = await muster([['ORKobra', 8, 20, 98]], 'M18'), { combatSystem: combat } = ctx;
    const yard = ctx.spawnBuilding(ctx.game.getWorld(), 'HKConYard', 2, 66, 150);
    Health.current[yard] = Health.max[yard] = 1e7;
    combat.sight.remember(1, yard);
    ctx.aiPlayers.length = 0;
    ctx.orders.give(order === 'attack' ? { type: 'attack', eids: kobras, target: yard } : { type: 'attackMove', eids: kobras, x: 66, z: 150 }, 1);
    for (let i = 0; i < 2000; i++) run();
    const late = new Set(kobras);
    for (let i = 0; i < 250; i++) { run(); for (const eid of kobras) if (combat.hasFiredThisTick(eid)) late.delete(eid); }
    expect([...late]).toEqual([]);
  }, 60_000);
});
