/**
 * How long a step takes with 500 living units and four computer players.
 *   node --expose-gc tools/battle/bench.mjs [M29,M31] [steps] [seed]
 * The armies march at each other all the time and the fallen come back at their base, so the load stays the same.
 */
import { loadBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PerformanceObserver, constants } from 'node:perf_hooks';

const [maps = 'M29,M31', steps = '3000', seed = '1'] = process.argv.slice(2).filter(arg => arg !== 'run');
if (process.argv[2] !== 'run') {
  for (const map of maps.split(',')) {
    await new Promise(done => fork(fileURLToPath(import.meta.url), ['run', map, steps, seed], { execArgv: [...new Set([...process.execArgv, '--expose-gc'])] }).on('exit', done));
  }
  process.exit();
}

const LIVING = 500, WARM_UP = 500;
const print = console.log.bind(console);
const { createBattle, step, crowd, watchSystems } = await loadBattleCode(resolve(root, 'tools/battle/crowd.ts'));
const ctx = await createBattle(root, {
  map: maps, seed: +seed, unitCap: 200,
  players: ['AT', 'HK', 'OR', 'AT'].map(prefix => ({ prefix, difficulty: 'hard' })),
});
const keepFighting = crowd(ctx, LIVING);
for (let i = 0; i < WARM_UP; i++) { keepFighting(); step(ctx); }

const pauses = [];
new PerformanceObserver(list => { for (const e of list.getEntries()) pauses.push({ kind: e.detail.kind, ms: e.duration }); }).observe({ entryTypes: ['gc'] });
globalThis.gc();
await new Promise(setImmediate);
pauses.length = 0;

const systems = watchSystems(ctx);
const times = [], walls = [];
const cpu = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
let bytes = 0, counted = 0, living = 0;
for (let i = 0; i < +steps; i++) {
  living += keepFighting();
  const before = process.memoryUsage().heapUsed;
  systems.start();
  const wall = performance.now(), t = cpu();
  step(ctx);
  times.push(cpu() - t);
  walls.push(performance.now() - wall);
  systems.stop();
  const grown = process.memoryUsage().heapUsed - before;
  if (grown > 0) { bytes += grown; counted++; } // a collection inside the step makes it negative
  if (i % 100 === 99) await new Promise(setImmediate);
}
await new Promise(done => setTimeout(done, 20));

const spread = list => {
  const sorted = list.toSorted((a, b) => a - b), at = q => sorted[Math.floor(q * (sorted.length - 1))].toFixed(2);
  return `median ${at(0.5)}, 95% ${at(0.95)}, 99% ${at(0.99)}, longest ${at(1)}, mean ${(list.reduce((a, b) => a + b, 0) / list.length).toFixed(2)}`;
};
const total = walls.reduce((a, b) => a + b, 0);
const ofKind = kinds => { const list = pauses.filter(p => kinds.includes(p.kind)); const ms = list.map(p => p.ms).sort((a, b) => a - b); return `${ms.length} (usually ${(ms[ms.length >> 1] ?? 0).toFixed(1)}, longest ${(ms.at(-1) ?? 0).toFixed(1)} ms)`; };
print(`${maps}: ${(living / +steps).toFixed(0)} living units, ${steps} steps`);
print(`  ms per step: ${spread(times)}`);
print(`  by the clock, with other programs in the way: ${spread(walls)}`);
print(`  memory: ${(bytes / counted / 1024).toFixed(0)} KB per step; ${(pauses.reduce((sum, p) => sum + p.ms, 0) / total * 100).toFixed(1)}% of the time for collecting it; small collections ${ofKind([constants.NODE_PERFORMANCE_GC_MINOR])}, large ${ofKind([constants.NODE_PERFORMANCE_GC_MAJOR, constants.NODE_PERFORMANCE_GC_INCREMENTAL, constants.NODE_PERFORMANCE_GC_WEAKCB])}`);
for (const [name, ms, worst] of systems.report()) {
  if (ms / total >= 0.004) print(`  ${(ms / total * 100).toFixed(1).padStart(5)}%  ${(ms / times.length).toFixed(3)} ms, longest ${worst.toFixed(1)}  ${name}`);
}
process.exit();
