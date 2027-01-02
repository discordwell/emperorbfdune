import { expect } from 'vitest';
import { it } from '../withGame';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');

// The line measured to the middle of a man, the poison to the edge of his body: who stood at the rim lost his life without a word
it('the line of poisoned ground names all whom it hurts, and nobody else', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const { createBattle, inPoison, Health, Position }: typeof import('../../tools/battle/standing') = await loadBattleCode(resolve(root, 'tools/battle/standing.ts'));
  const ctx = await createBattle(root, { map: 'M25', players: [{ prefix: 'AT', difficulty: 'easy' }, { prefix: 'HK', difficulty: 'easy' }], seed: 3, start: 'empty', credits: 0 });
  const start = ctx.mapMetadata!.spawnPoints[0], x = start.x * 2, z = start.z * 2;
  const men = Array.from({ length: 24 }, (_, i) => ctx.spawnUnit(ctx.game.getWorld(), 'ATInfantry', 0, x + Math.cos(i * 2.4) * (1 + i * 0.15), z + Math.sin(i * 2.4) * (1 + i * 0.15)));
  ctx.groundSplats.push({ x, z, type: 'inkvine', ticksLeft: 1000, ownerPlayerId: 1 });
  const before = men.map(eid => Health.current[eid]), told = new Set<number>();
  for (let step = 0; step < 12; step++) { for (const eid of inPoison(ctx, men)) told.add(eid); ctx.game.tick(); }
  const hurt = men.filter((eid, i) => Health.current[eid] < before[i]);
  expect(hurt.length).toBeGreaterThan(5);
  expect(hurt.length).toBeLessThan(men.length);
  expect([...told].sort()).toEqual([...hurt].sort());
  expect(hurt.some(eid => Math.hypot(Position.x[eid] - x, Position.z[eid] - z) > 3)).toBe(true);
}, 60_000);
