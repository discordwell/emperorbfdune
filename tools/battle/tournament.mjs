/**
 * Many battles between computer players, one line of JSON each.
 *   node tools/battle/tournament.mjs out.jsonl [--games 60] [--workers 3] [--minutes 45] [--seed 1] [--allowance 0]
 *     [--maps M22,T10] [--houses AT-HK,OR-OR] [--strengths hard,normal] [--openings any,tanks]
 *     [--places swapped]   player 1 begins at the second place of each map: tells an advantage of the place from one of the player
 *     [--places once]      every pairing once, the places in turn: as many different battles as possible
 * The same battles under different corrections of the rules: settings.mjs.
 * Every pairing is played twice with places swapped. The map changes with every pairing, and the houses too, so that a short round sees many maps. Afterwards: node tools/battle/report.mjs out.jsonl
 */
import { bundleBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Maps for two to four players with spice, small and large. */
const MAPS = ['M12', 'M22', 'T10', 'M15', 'M24', 'T13', 'M11', 'M42', 'T29', 'M25', 'T12', 'M16'];
const HOUSES = ['AT-HK', 'HK-OR', 'OR-AT', 'AT-AT', 'HK-HK', 'OR-OR'];
const SUBHOUSES = ['FR', 'IM', 'IX', 'TL', 'GU'];

/** The battles of a tournament, in order: every pairing twice with places swapped, or `once` with the places in turn. */
export function schedule({ games, seed, maps, houses, strengths, openings = ['any', 'any'], places }) {
  const gcd = (a, b) => b ? gcd(b, a % b) : a, lcm = (a, b) => a * b / gcd(a, b);
  return Array.from({ length: games }, (_, game) => {
    const once = places === 'once', pair = once ? game : game >> 1, lap = Math.floor(pair / maps.length);
    const swapped = once ? (pair + lap) % 2 === 1 : game % 2 === 1;
    const players = houses[(pair + Math.floor(pair / lcm(maps.length, houses.length))) % houses.length].split('-').map((prefix, i) => ({
      prefix, difficulty: strengths[i],
      subhouse: SUBHOUSES[Math.floor(hash((seed + pair) * 2 + i) * SUBHOUSES.length)],
      ...(openings[i] !== 'any' && { opening: openings[i] }),
    }));
    return { map: maps[pair % maps.length], seed: seed + pair, players: swapped ? players.reverse() : players, ...(places === 'swapped' && { swapPlaces: true }) };
  });
}

/**
 * Bundles match.ts. `version` tells this code from any other; `play` fights the battles, each in a process of its own (`env`
 * goes with them), and hands over every record as it comes.
 */
export async function openGround({ minutes, allowance = 0, workers }) {
  const dir = mkdtempSync(resolve(tmpdir(), 'tournament-')), code = resolve(dir, 'match.mjs');
  await bundleBattleCode(resolve(root, 'tools/battle/match.ts'), code);
  const version = createHash('sha256').update(readFileSync(code, 'utf8').replace(/^\s*\/\/.*$/gm, '')).digest('hex').slice(0, 12);
  const fight = (setup, env = {}) => new Promise(done => {
    const child = fork(fileURLToPath(import.meta.url), ['play', code], { env: { ...process.env, ...env } });
    let record = null;
    child.on('message', message => { record = message; });
    child.on('exit', exit => done(record ?? { ...setup, winner: null, minutes: 0, players: [], errors: [`crashed with code ${exit}`] }));
    child.send({ setup, minutes, allowance });
  });
  const play = async (jobs, onRecord) => {
    const waiting = [...jobs];
    await Promise.all(Array.from({ length: workers }, async () => {
      for (let job = waiting.shift(); job; job = waiting.shift()) onRecord(await fight(job.setup, job.env), job);
    }));
  };
  return { version, play, close: () => rmSync(dir, { recursive: true }) };
}

if (import.meta.main && process.argv[2] === 'play') {
  const { playMatch } = await import(pathToFileURL(process.argv[3]).href);
  process.on('message', async ({ setup, ...options }) => {
    const record = await playMatch(root, setup, options);
    process.send(record, () => process.exit());
  });
} else if (import.meta.main) {
  const [out, ...rest] = process.argv.slice(2);
  const options = readOptions(rest, { games: '60', workers: '3', minutes: '45', seed: '1', allowance: '0', maps: MAPS.join(), houses: HOUSES.slice(0, 3).join(), strengths: 'normal,normal', openings: 'any,any', places: 'as on the map' });
  const list = name => options[name].split(',');
  const setups = schedule({ games: +options.games, seed: +options.seed, maps: list('maps'), houses: list('houses'), strengths: list('strengths'), openings: list('openings'), places: options.places });
  const start = Date.now(), ground = await openGround({ minutes: +options.minutes, allowance: +options.allowance, workers: +options.workers });
  await ground.play(setups.map(setup => ({ setup })), record => appendFileSync(out, JSON.stringify(record) + '\n'));
  ground.close();
  console.log(`${setups.length} battles in ${Math.round((Date.now() - start) / 1000)} s -> ${out}`);
}

/** `--name value` pairs over their defaults. */
export function readOptions(args, defaults) {
  const options = { ...defaults };
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].replace('--', '');
    if (!(name in options)) throw new Error(`Unknown option ${args[i]}`);
    options[name] = args[i + 1];
  }
  return options;
}

/** A number in [0, 1) that depends on `n` only. */
function hash(n) {
  let t = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  t = Math.imul(t ^ (t >>> 12), 0x297a2d39);
  return ((t ^ (t >>> 15)) >>> 0) / 2 ** 32;
}
