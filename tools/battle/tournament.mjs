/**
 * Many battles between computer players, one line of JSON each.
 *   node tools/battle/tournament.mjs out.jsonl [--games 60] [--workers 3] [--minutes 45] [--seed 1] [--allowance 0]
 *     [--maps M22,T10] [--houses AT-HK,OR-OR] [--strengths hard,normal] [--openings any,tanks]
 *     [--places swapped]   player 1 begins at the second place of each map: tells an advantage of the place from one of the player
 * Every pairing is played twice with places swapped. Afterwards: node tools/battle/report.mjs out.jsonl
 */
import { bundleBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Maps for two to four players with spice, small and large. */
const MAPS = ['M12', 'M22', 'T10', 'M15', 'M24', 'T13', 'M11', 'M42', 'T29', 'M25', 'T12', 'M16'];
const HOUSES = ['AT-HK', 'HK-OR', 'OR-AT', 'AT-AT', 'HK-HK', 'OR-OR'];
const SUBHOUSES = ['FR', 'IM', 'IX', 'TL', 'GU'];

if (process.argv[2] === 'play') {
  const { playMatch } = await import(pathToFileURL(process.argv[3]).href);
  process.on('message', async ({ setup, ...options }) => {
    const record = await playMatch(root, setup, options);
    process.send(record, () => process.exit());
  });
} else {
  const [out, ...rest] = process.argv.slice(2);
  const options = { games: '60', workers: '3', minutes: '45', seed: '1', allowance: '0', maps: MAPS.join(), houses: HOUSES.slice(0, 3).join(), strengths: 'normal,normal', openings: 'any,any', places: 'as on the map' };
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i].replace('--', '');
    if (!(name in options)) throw new Error(`Unknown option ${rest[i]}`);
    options[name] = rest[i + 1];
  }
  const list = name => options[name].split(',');
  const maps = list('maps'), houses = list('houses'), strengths = list('strengths'), openings = list('openings');

  const setups = [];
  for (let game = 0; game < +options.games; game++) {
    const pair = game >> 1, swapped = game % 2 === 1, seed = +options.seed + pair;
    const players = houses[pair % houses.length].split('-').map((prefix, i) => ({
      prefix, difficulty: strengths[i],
      subhouse: SUBHOUSES[Math.floor(hash(seed * 2 + i) * SUBHOUSES.length)],
      ...(openings[i] !== 'any' && { opening: openings[i] }),
    }));
    setups.push({ map: maps[Math.floor(pair / houses.length) % maps.length], seed, players: swapped ? players.reverse() : players, ...(options.places === 'swapped' && { swapPlaces: true }) });
  }

  const dir = mkdtempSync(resolve(tmpdir(), 'tournament-'));
  const code = resolve(dir, 'match.mjs');
  await bundleBattleCode(resolve(root, 'tools/battle/match.ts'), code);
  let played = 0;
  const start = Date.now();
  const worker = async () => {
    for (let setup = setups.shift(); setup; setup = setups.shift()) {
      await new Promise(done => {
        const child = fork(fileURLToPath(import.meta.url), ['play', code]);
        let record = null;
        child.on('message', message => { record = message; });
        child.on('exit', exit => {
          record ??= { ...setup, winner: null, minutes: 0, players: [], errors: [`crashed with code ${exit}`] };
          appendFileSync(out, JSON.stringify(record) + '\n');
          played++;
          done();
        });
        child.send({ setup, minutes: +options.minutes, allowance: +options.allowance });
      });
    }
  };
  await Promise.all(Array.from({ length: +options.workers }, worker));
  rmSync(dir, { recursive: true });
  console.log(`${played} battles in ${Math.round((Date.now() - start) / 1000)} s -> ${out}`);
}

/** A number in [0, 1) that depends on `n` only. */
function hash(n) {
  let t = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 2 ** 32;
}
