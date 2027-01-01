import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

/** tools/battle/same.mjs --saved does the same with many battles, moments and minutes. */
const SKIRMISH = {
  map: 'M29', person: 'OR', seed: 5, credits: 20000,
  players: [{ prefix: 'AT', difficulty: 'easy' as const }, { prefix: 'HK', difficulty: 'hard' as const }, { prefix: 'OR', difficulty: 'normal' as const }],
};

it.skipIf(!existsSync(resolve(root, 'extracted'))).each([
  ['skirmish', SKIRMISH], ['mission', 'ATP1M6FR'],
])('a loaded %s has the whole state of the saved one and goes on step for step the same', async (_kind, battle) => {
  const load = () => loadBattleCode(resolve(root, 'tools/battle/person.ts')) as Promise<typeof import('../../tools/battle/person')>;
  // Two copies of the code, so that nothing outside the save can carry over
  const [a, b] = await Promise.all([load(), load()]);
  const first = await a.openBattle(root, battle);
  const act = a.restlessPerson(first, 5);
  const play = (steps: number) => { for (let i = 0; i < steps; i++) { act(); a.step(first); } };
  play(3000);
  const file = await a.packBattle(a.captureBattle(first, 'Test'));
  play(1500);

  const savedGame = await b.unpackBattle(file);
  const second = await b.startBattle(root, { ...savedGame.setup, savedGame });
  expect(b.hashState(b.captureState(second))).toBe(b.hashState(savedGame.state));
  second.orders.play(first.orders.record.filter(order => order.tick > 3000));
  for (let i = 0; i < 1500; i++) b.step(second);
  expect(b.differences(a.captureState(first), b.captureState(second), 3)).toEqual([]);
  // It can still be replayed from its beginning
  expect(b.replayOf(second)).toEqual(a.replayOf(first));
}, 120_000);
