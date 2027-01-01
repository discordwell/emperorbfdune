import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

/** Groups of one kind each, of an army that goes through map M25 on one attack order: the farthest that the middles of two of them get apart, and of each from the goal at the end, in tiles. */
async function march(groups: [type: string, count: number, tx: number, tz: number][]) {
  const { createBattle, step, ecs: { Position } } = await loadBattleCode(resolve(root, 'tools/battle/orders-code.ts')) as typeof import('../../tools/battle/orders-code');
  const ctx = await createBattle(root, { map: 'M25', players: [{ prefix: 'HK', difficulty: 'normal' }, { prefix: 'OR', difficulty: 'normal' }], seed: 31, start: 'empty' });
  ctx.sandwormSystem.update = ctx.sandstorm.update = () => {};
  const units = groups.map(([type, count, tx, tz]) => Array.from({ length: count }, (_, i) => ctx.spawnUnit(ctx.game.getWorld(), type, 1, (tx + (i % 4) * 2.5) * 2, (tz + (i >> 2) * 2.5) * 2)));
  ctx.orders.give({ type: 'attackMove', eids: units.flat(), x: 244, z: 260 }, 1);
  const middle = (group: number[]) => [Position.x, Position.z].map(at => group.reduce((sum, eid) => sum + at[eid], 0) / group.length / 2);
  let apart = 0;
  for (let i = 0; i < 2500; i++) {
    step(ctx);
    const all = units.map(middle);
    for (const a of all) for (const b of all) apart = Math.max(apart, Math.hypot(a[0] - b[0], a[1] - b[1]));
  }
  return { apart, off: units.map(middle).map(([x, z]) => Math.hypot(x - 122, z - 130)) };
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
});
