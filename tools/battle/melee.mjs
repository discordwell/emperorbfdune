/**
 * How long a step of the rules takes with so many units in one melee of five sides, and which system needs it.
 *   node tools/battle/melee.mjs [200,500,1000] [steps] [map] [seed]
 * With MARCH=1 all are friends and march across the map in groups of a thousand.
 * Each number in a process of its own, one after the other: they would slow each other down. "Of the processor" leaves out the time in which other programs had it.
 */
import { loadBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), isPart = args[0] === 'run';
if (isPart) args.shift();
const [living = '200,500,1000,2000', steps = '300', map = 'M29', seed = '1'] = args;
if (!isPart) {
  for (const n of living.split(',')) await new Promise(done => fork(fileURLToPath(import.meta.url), ['run', n, steps, map, seed]).on('exit', done));
  process.exit();
}
const print = console.log.bind(console);
const { createBattle, step, melee, march, watchSystems, hashGame } = await loadBattleCode(resolve(root, 'tools/battle/melee.ts'));
const ctx = await createBattle(root, { map, seed: +seed, unitCap: 1000, person: 'AT', players: ['HK', 'OR', 'AT', 'HK'].map(prefix => ({ prefix, difficulty: 'hard' })) });
const goOn = (process.env.MARCH ? march : melee)(ctx, +living);
for (let i = 0; i < 100; i++) { goOn(); step(ctx); }
const systems = watchSystems(ctx), times = [], own = [], clock = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
let alive = 0;
for (let i = 0; i < +steps; i++) {
  alive += goOn();
  systems.start();
  const t = performance.now(), c = clock();
  step(ctx);
  own.push(clock() - c);
  times.push(performance.now() - t);
  systems.stop();
}
const sorted = times.toSorted((a, b) => a - b), at = (q, list = sorted) => list[Math.floor(q * (list.length - 1))].toFixed(1), busy = own.toSorted((a, b) => a - b), sum = times.reduce((a, b) => a + b, 0);
print(`${map}, ${Math.round(alive / +steps)} alive: a step takes ${at(0.5)} ms, 95 of 100 ${at(0.95)}, longest ${at(1)}; of the processor ${at(0.5, busy)}, ${at(0.95, busy)}   (check ${hashGame(ctx)})`);
print('   ' + systems.report().filter(([, ms]) => ms / sum > 0.01).map(([name, ms]) => `${name} ${(ms / times.length).toFixed(2)}`).join(', '));
process.exit();
