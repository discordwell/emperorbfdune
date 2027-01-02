import { expect } from 'vitest';
import { it } from '../withGame';
import { resolve } from 'node:path';
import type { AINote } from '../../src/ai/Notes';

const root = resolve(__dirname, '../..'), MINUTE = 1500;

it('on Normal the computer undertakes something small every few minutes, and not always the same', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/steady') = await loadBattleCode(resolve(root, 'tools/battle/steady.ts'));
  const ctx = await code.createBattle(root, { map: 'M18', seed: 1, person: 'AT', players: [{ prefix: 'OR', difficulty: 'normal' }], unitCap: 50 }), person = new code.SteadyPlayer(ctx, 'AT', 10, Infinity, 2);
  const sent: { minute: number; act: string }[] = [];
  ctx.aiPlayers[0].onNote = (note: AINote) => { if (note.act) sent.push({ minute: ctx.game.getTickCount() / MINUTE, act: note.act }); };
  while (ctx.game.getTickCount() < 10 * MINUTE) { person.act(); code.step(ctx); }
  expect(sent[0].minute).toBeLessThan(4);
  expect(sent.length).toBeGreaterThanOrEqual(3);
  expect(new Set(sent.map(({ act }) => act)).size).toBeGreaterThanOrEqual(2);
}, 120_000);

it('a worm whose rider finds no way to any spice any more is let go', async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  const code: typeof import('../../tools/battle/steady') = await loadBattleCode(resolve(root, 'tools/battle/steady.ts'));
  const ctx = await code.createBattle(root, { map: 'M25', seed: 1, person: 'HK', players: [{ prefix: 'AT', difficulty: 'normal', subhouse: 'FR' }] }), { Position } = code.ecs;
  for (let i = 0; i < 100; i++) code.step(ctx);
  const { mind } = ctx.aiPlayers[0] as any, [field] = ctx.mapMetadata!.spiceFields!, rider = ctx.spawnUnit(ctx.game.getWorld(), 'FRADVFremen', 1, field.x * 2, field.z * 2);
  ctx.sandwormSystem.mount(ctx, rider);
  const at = { x: Position.x[rider], z: Position.z[rider] };
  mind.army.lend([rider]);
  mind.director.running.push({ kind: 'worm', units: [rider], stage: 'ride', stageSince: 100, goal: at, target: -1, startWorth: 250, memo: {}, way: [at], leg: 1, ordered: -1, since: 100 });
  mind.ways.costTo = () => Infinity; // his base is lost, and with it the place from where he reckons his ways
  for (let i = 0; i < 250; i++) code.step(ctx);
  expect(ctx.sandwormSystem.getWorms().some(worm => worm.rider === rider)).toBe(false);
}, 60_000);
