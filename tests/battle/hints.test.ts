import { expect, it } from 'vitest';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..');

// Three times a second the line for beginners asked who shoots at the army unanswered, and for that sorted a thousand enemies by their way to a
// thousand men, measured anew in every comparison: each time the picture stood still for 20 to 100 ms
it('the line for beginners is quick to say what to do in a fight of thousands', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const { createBattle, step, melee, Newcomer }: typeof import('../../tools/battle/hints') = await loadBattleCode(resolve(root, 'tools/battle/hints.ts'));
  const ctx = await createBattle(root, { map: 'M29', seed: 1, unitCap: 1000, person: 'AT', players: [{ prefix: 'HK', difficulty: 'hard' }] });
  const newcomer = new Newcomer(ctx), goOn = melee(ctx, 2000);
  for (let i = 0; i < 120; i++) { goOn(); step(ctx); }
  newcomer.look();
  const time = (work: () => void): number => Math.min(...Array.from({ length: 5 }, () => { const { user } = process.threadCpuUsage(); work(); return process.threadCpuUsage().user - user; }));
  // Machines differ: the measure is to look once at each of a thousand men for each of a thousand enemies
  const places = Array.from({ length: 1000 }, (_, i) => ({ x: i * 0.37 % 90, z: i * 0.73 % 90 }));
  let sum = 0;
  const once = time(() => { for (const a of places) for (const b of places) sum += Math.hypot(a.x - b.x, a.z - b.z); });
  expect(sum).toBeGreaterThan(0);
  expect(newcomer['advise']()?.text).toBeTruthy();
  expect(time(() => newcomer['advise']())).toBeLessThan(once * 2);
}, 120_000);
