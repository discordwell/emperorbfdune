/**
 * What harvesters bring: one player, no enemies, a number of harvesters and refineries, for some minutes.
 *   node tools/battle/income.mjs [--maps M1,M22] [--minutes 30] [--jobs 3] [--setups 1x1,2x1,3x2] [--worms]
 * A setup is harvesters x refineries, "+c" with a Carryall for each harvester. Prints credits per minute, the share of time in
 * each state, and in seconds the longest time a harvester stood idle while spice was in reach, waited for a pad, and did not get on.
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MAPS = ['M1', 'M12', 'M14', 'M22', 'M29', 'T3', 'T14', 'T21'];
const SETUPS = ['1x1', '2x1', '3x1', '5x1', '3x2', '5x2', '3x2+c', '5x2+c'];
const NAMES = ['idle', 'to spice', 'harvest', 'return', 'unload', 'wait', 'leave', 'flee', 'ram', 'ordered', 'carried', 'mending', 'searching'];

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? fallback : args[i + 1];
};

if (process.send) {
  process.on('message', async tasks => {
    const { loadBattleCode, root } = await import('./bundle.mjs');
    const code = await loadBattleCode(fileURLToPath(new URL('./income.ts', import.meta.url)));
    for (const task of tasks) process.send(await code.measureIncome(root, task));
    process.disconnect();
  });
} else {
  const minutes = Number(option('minutes', '30'));
  const maps = option('maps', MAPS.join(',')).split(',');
  const setups = option('setups', SETUPS.join(',')).split(',');
  const tasks = maps.flatMap(map => setups.map(setup => ({ map, setup, minutes, worms: args.includes('--worms') })));
  const jobs = Math.min(Number(option('jobs', '3')), tasks.length);
  const rows = [];
  await Promise.all(Array.from({ length: jobs }, (_, j) => new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), []);
    child.on('message', row => { rows.push(row); });
    child.on('exit', code => code ? reject(new Error(`ended with code ${code}`)) : resolve());
    child.send(tasks.filter((_task, i) => i % jobs === j));
  })));
  rows.sort((a, b) => maps.indexOf(a.map) - maps.indexOf(b.map) || setups.indexOf(a.setup) - setups.indexOf(b.setup));
  console.log('map  setup   credits/min at 0-10 10-20 20-30   per harvester   idle  pad wait stuck  eaten   share of time');
  for (const r of rows) {
    const shares = r.shares.map((s, i) => s >= 0.005 ? `${NAMES[i]} ${Math.round(s * 100)}%` : '').filter(Boolean).join(', ');
    console.log(`${r.map.padEnd(4)} ${r.setup.padEnd(6)} ${r.income.map(c => String(Math.round(c)).padStart(6)).join('')}`
      + `   ${String(Math.round(r.perHarvester)).padStart(5)}/min   ${r.longestIdle.toFixed(0).padStart(4)}  ${r.longestWait.toFixed(0).padStart(4)}   ${r.longestStuck.toFixed(0).padStart(4)}    ${String(r.lost).padStart(4)}      ${shares}`);
  }
  const stuck = rows.filter(r => r.longestStuck > 20);
  if (stuck.length > 0) console.log(`STUCK on the way for more than 20 s: ${stuck.map(r => `${r.map} ${r.setup}`).join(', ')}`);
  const bad = rows.filter(r => r.longestIdle > 10);
  console.log(bad.length > 0 ? `IDLE for more than 10 s: ${bad.map(r => `${r.map} ${r.setup}`).join(', ')}` : 'no harvester idle for more than 10 s');
}
