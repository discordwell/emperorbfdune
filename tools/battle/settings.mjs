/**
 * The same battles under different corrections of rules.txt (`CORRECTIONS` and `RANKS` in src/simulation/combat/Damage.ts).
 *   node tools/battle/settings.mjs out.jsonl settings.json [--pairings AT-HK,AT-OR,HK-OR] [--battles 32] [--workers 3]
 *     [--minutes 45] [--seed 1] [--maps M12,M22] [--strengths normal,normal]
 *   node tools/battle/settings.mjs out.jsonl       only the summary of what has been played so far
 * settings.json, or the same text in its place: {"as it is": {}, "weaker": {"units": {"ATMinotaurus": {"damage": 0.5}}, "ranks": {"armour": 0.5}}}
 * --battles counts for each pairing and setting. Every lap over the maps sees each of them once, the next lap the same battles
 * with places swapped, so the number is a multiple of the maps. Called again with the same file it goes on where it stopped;
 * more battles, pairings and settings may be added. For the units of one setting: SETTING=weaker node tools/battle/report.mjs out.jsonl
 */
import { openGround, readOptions, schedule } from './tournament.mjs';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

/** Small and large, for two to four players, all with spice. */
const MAPS = ['M12', 'M22', 'T10', 'M15', 'M24', 'T13', 'M11', 'T29'];

const [out, given, ...rest] = process.argv.slice(2);
const read = () => existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
if (given) await play();
summary(read());

async function play() {
  const settings = Object.entries(JSON.parse(given.trim().startsWith('{') ? given : readFileSync(given, 'utf8')));
  const options = readOptions(rest, { pairings: 'AT-HK,AT-OR,HK-OR', battles: '32', workers: '3', minutes: '45', seed: '1', maps: MAPS.join(), strengths: 'normal,normal' });
  const maps = options.maps.split(','), battles = +options.battles, laps = battles / maps.length;
  if (!Number.isInteger(laps)) throw new Error(`${battles} battles on ${maps.length} maps: take a multiple, so that every map counts the same`);

  const ground = await openGround({ minutes: +options.minutes, workers: +options.workers });
  const round = { code: ground.version, minutes: options.minutes, seed: options.seed, maps: options.maps, strengths: options.strengths };
  const before = read(), done = new Set(before.filter(isPlayed).map(keyOf));
  for (const line of before) {
    for (const key in round) if (line.round[key] !== round[key]) throw new Error(`${out} has battles with ${key} ${line.round[key]}, now it is ${round[key]}: take another file`);
    const change = Object.fromEntries(settings)[line.setting];
    if (change && JSON.stringify(change) !== JSON.stringify(line.change)) throw new Error(`${out} has a setting '${line.setting}' with other numbers: take another name`);
  }

  const jobs = [];
  for (let n = 0; n < battles; n++) {
    const map = n % maps.length, lap = Math.floor(n / maps.length), pair = (lap >> 1) * maps.length + map, swapped = (map + lap) % 2;
    for (const pairing of options.pairings.split(',')) {
      const setup = schedule({ games: 2 * pair + 2, seed: +options.seed, maps, houses: [pairing], strengths: options.strengths.split(',') })[2 * pair + swapped];
      for (const [setting, change] of settings) {
        // `first`: where the first house of the pairing stands in the list of players. `job`: battles do not end in the order they began
        const label = { setting, pairing, battle: n, first: swapped, job: before.length + jobs.length, change, round };
        if (!done.has(keyOf(label))) jobs.push({ setup, env: { BATTLE_CORRECTIONS: JSON.stringify(change) }, label });
      }
    }
  }
  console.log(`${jobs.length} battles to play, ${done.size} already in ${out}`);
  const start = Date.now();
  await ground.play(jobs, (record, { label }) => appendFileSync(out, JSON.stringify({ ...label, ...record }) + '\n'));
  ground.close();
  if (jobs.length > 0) console.log(`${Math.round(jobs.length / (Date.now() - start) * 3_600_000)} battles an hour`);
}

function keyOf({ setting, pairing, battle }) { return `${setting}|${pairing}|${battle}`; }
function isPlayed(line) { return line.players.length > 0; }
/** All that happened in a battle: equal for two battles that ran alike. */
function courseOf({ map, seed, winner, minutes, firstContact, players }) {
  return JSON.stringify([map, seed, winner, minutes, firstContact, players], (key, value) => key.startsWith('think') ? undefined : value);
}

function summary(lines) {
  lines.sort((a, b) => a.job - b.job);
  const played = new Map(lines.filter(isPlayed).map(line => [keyOf(line), line]));
  const settings = [...new Set(lines.map(line => line.setting))], pairings = [...new Set(lines.map(line => line.pairing))].sort();
  const ahead = line => line.ahead === line.first ? 1 : 0, percent = x => Math.round(x * 100);
  for (const pairing of pairings) {
    const [house, other] = pairing.split('-');
    console.log(`\n${house} against ${other}`.padEnd(23) + 'battles  won  lost  open (ahead)   share ahead, 95 % range   minutes');
    const of = setting => [...played.values()].filter(line => line.setting === setting && line.pairing === pairing);
    const first = new Map(of(settings[0]).map(line => [line.battle, line]));
    for (const setting of settings) {
      const list = of(setting), n = list.length;
      if (n === 0) continue;
      const won = list.filter(line => line.winner === line.first).length, open = list.filter(line => line.winner === null);
      const [low, high] = rangeOf(list.reduce((sum, line) => sum + ahead(line), 0), n);
      const cells = [String(n).padStart(7), String(won).padStart(5), String(n - open.length - won).padStart(6), String(open.length).padStart(6),
        `(${open.filter(ahead).length}:${open.filter(line => !ahead(line)).length})`.padEnd(8),
        `${percent(list.reduce((sum, line) => sum + ahead(line), 0) / n)} %, ${percent(low)} to ${percent(high)}`.padStart(22),
        (list.reduce((sum, line) => sum + line.minutes, 0) / n).toFixed(1).padStart(13)];
      console.log(`  ${setting.padEnd(20)}${cells.join('')}`);
      if (setting === settings[0]) continue;
      const both = list.filter(line => first.has(line.battle)).map(line => [line, first.get(line.battle)]);
      if (both.length === 0) continue;
      const moved = both.map(([line, before]) => ahead(line) - ahead(before)), unchanged = both.filter(([line, before]) => courseOf(line) === courseOf(before)).length;
      const up = moved.filter(d => d > 0).length, down = moved.filter(d => d < 0).length, [least, most] = shiftOf(up, down, both.length);
      console.log(`    the same ${both.length} battles as '${settings[0]}': ${up} go over to ${house}, ${down} to ${other}, ${unchanged} run alike; `
        + `${percent((up - down) / both.length)} points, ${percent(least)} to ${percent(most)}; by chance alone ${chance(up, down).toPrecision(2)}`);
    }
  }
  const crashed = lines.filter(line => !isPlayed(line) && !played.has(keyOf(line))), errors = lines.filter(line => isPlayed(line) && line.errors.length > 0);
  if (crashed.length > 0) console.log(`\n${crashed.length} CRASHED and are not counted, e.g. '${crashed[0].setting}' ${crashed[0].map} seed ${crashed[0].seed}: ${crashed[0].errors[0]}`);
  if (errors.length > 0) console.log(`\n${errors.length} battles with ERRORS, e.g. '${errors[0].setting}' ${errors[0].map} seed ${errors[0].seed}: ${errors[0].errors[0]}`);
}

/** 95 % range of a share after Wilson, which also holds for small numbers and near 0 and 1. */
function rangeOf(hits, n) {
  const z = 1.96, p = hits / n, middle = (p + z * z / (2 * n)) / (1 + z * z / n);
  const half = z / (1 + z * z / n) * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [middle - half, middle + half];
}

/** 95 % range of the difference between two shares of the same battles, after Agresti and Min: honest also when few or none changed sides. */
function shiftOf(up, down, n) {
  const middle = (up - down) / (n + 2), half = 1.96 * Math.sqrt(up + down + 1 - (up - down) ** 2 / (n + 2)) / (n + 2);
  return [Math.max(-1, middle - half), Math.min(1, middle + half)];
}

/** How often battles that changed sides would do so at least this one-sidedly if the setting made no difference (sign test). */
function chance(up, down) {
  const n = up + down;
  let term = 1, sum = 0;
  for (let k = 0; k <= Math.min(up, down); k++) { sum += term; term *= (n - k) / (k + 1); }
  return Math.min(1, 2 * sum / 2 ** n);
}
