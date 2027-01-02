import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';
import { twoRocks } from '../drawnMaps';
import fieldsOf13 from './fieldsOfVersion13.json';

/** tools/battle/same.mjs --saved does the same with many battles, moments and minutes. */
const SKIRMISH = {
  map: 'M29', person: 'OR', seed: 5, credits: 20000,
  players: [{ prefix: 'AT', difficulty: 'easy' as const }, { prefix: 'HK', difficulty: 'hard' as const }, { prefix: 'OR', difficulty: 'normal' as const }],
};

it.skipIf(!existsSync(resolve(root, 'extracted'))).each([
  ['skirmish', SKIRMISH], ['mission', 'ATP1M6FR'],
  // The editor's own copy is not there: it may have been changed or deleted since
  ['skirmish on a drawn map', { ...SKIRMISH, map: 'OWN-TEST', drawn: twoRocks('OWN-TEST'), players: SKIRMISH.players.slice(0, 1) }],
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

it.skipIf(!existsSync(resolve(root, 'extracted')))('orders in a pause are carried out at once, and neither a save in the middle of it nor a replay goes another way', async () => {
  const load = () => loadBattleCode(resolve(root, 'tools/battle/person.ts')) as Promise<typeof import('../../tools/battle/person')>;
  const [a, b, c] = await Promise.all([load(), load(), load()]);
  const first = await a.openBattle(root, SKIRMISH), act = a.restlessPerson(first, 9);
  const steps = (code: typeof a, ctx: typeof first, count: number, before = () => {}) => { for (let i = 0; i < count; i++) { before(); code.step(ctx); } };
  /** A picture of a page whose battle stands still */
  const picture = () => (first.game as unknown as { loop(now: number): void }).loop(performance.now());
  Object.assign(first.game, { running: true, headless: true });
  steps(a, first, 1500, act);

  first.game.pause();
  const at = first.game.getTickCount(), queue = () => first.productionSystem.getQueue(0, false, 'infantry').length, before = queue();
  for (let i = 0; i < 3; i++) { first.orders.give({ type: 'build', name: 'ORChemical' }); picture(); }
  for (let i = 0; i < 40; i++) { act(); picture(); }
  expect(queue()).toBeGreaterThan(before);
  expect(first.game.getTickCount()).toBe(at + 1);

  const saved = await a.unpackBattle(await a.packBattle(a.captureBattle(first, 'Paused')));
  first.game.pause();
  steps(a, first, 800);

  const loaded = await b.startBattle(root, { ...saved.setup, savedGame: saved });
  steps(b, loaded, 800);
  expect(b.differences(a.captureState(first), b.captureState(loaded), 3)).toEqual([]);

  const again = await c.openBattle(root, SKIRMISH);
  again.orders.play(first.orders.record);
  steps(c, again, first.game.getTickCount());
  expect(c.replayOf(again).checks).toEqual(a.replayOf(first).checks);
}, 120_000);

// Whoever had taken the state of the one who leads was held against his own old number again, and asked for the state four times over
it.skipIf(!existsSync(resolve(root, 'extracted')))('a state that takes the place of a running battle brings its own check numbers', async () => {
  const code = await loadBattleCode(resolve(root, 'tools/battle/person.ts')) as typeof import('../../tools/battle/person');
  const ctx = await code.openBattle(root, SKIRMISH), play = (steps: number) => { for (let i = 0; i < steps; i++) code.step(ctx); };
  play(60);
  const state = code.captureForOther(ctx, 'other side');
  play(20);
  code.replaceBattle(ctx, { ...state, checks: [[25, 1], [50, 2]] });
  expect([25, 50, 75].map(step => ctx.hashTracker.getHash(step))).toEqual([1, 2, null]);
}, 60_000);

// Every mission that was saved in version 13 was refused: three fields had come into a battle since. Whoever adds another one names it in CAME_WITH of SaveFile.ts
it.skipIf(!existsSync(resolve(root, 'extracted')))('a mission that was saved in version 13 goes on', async () => {
  const load = () => loadBattleCode(resolve(root, 'tools/battle/person.ts')) as Promise<typeof import('../../tools/battle/person')>;
  const [a, b] = await Promise.all([load(), load()]), first = await a.openBattle(root, 'ATP1M6FR');
  for (let i = 0; i < 250; i++) a.step(first);

  // What that version did not know is not there when this one is written
  const known = new Map(Object.entries<string>(fieldsOf13).map(([where, names]) => [where, new Set(names.split(' '))]));
  const at = (path: string) => path.split('.').reduce<Record<string, unknown>>((object, key) => object[key] as Record<string, unknown>, first as unknown as Record<string, unknown>);
  const forget = (node: unknown, where: string): void => {
    if (!Array.isArray(node) || node[0] !== 'class' || !known.has(where)) return;
    for (let i = 2; i < node.length; i += 2) {
      if (known.get(where)!.has(node[i])) forget(node[i + 1], `${where}.${node[i]}`); else delete at(where)[node[i]];
    }
  };
  for (const [name, node] of Object.entries(a.captureState(first).parts)) forget(node, name);
  const old = a.captureBattle(first, 'Old');
  old.info.version = 13;

  const savedGame = await b.unpackBattle(await a.packBattle(old)), second = await b.startBattle(root, { ...savedGame.setup, savedGame });
  for (let i = 0; i < 250; i++) b.step(second);
  expect(second.game.getTickCount()).toBe(500);
}, 60_000);
