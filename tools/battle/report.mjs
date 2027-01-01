/** Reads the lines of tournament.mjs or settings.mjs (there SETTING=name for one of them) and says who wins, how long battles last and how they are fought. */
import { readFileSync } from 'node:fs';

const games = process.argv.slice(2).flatMap(file => readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)))
  .filter(game => !process.env.SETTING || game.setting === process.env.SETTING);
const played = games.filter(g => g.players.length > 0);
const sides = played.flatMap(g => g.players.map((p, i) => ({ ...p, game: g, place: i, points: g.ahead === i ? 1 : 0, won: g.winner === i })));
const mean = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0;
const quantile = (list, q) => { const s = list.toSorted((a, b) => a - b); return s[Math.floor(q * (s.length - 1))] ?? 0; };
const percent = x => `${Math.round(x * 100)} %`;

const table = (title, key, filter = () => true) => {
  const groups = Map.groupBy(sides.filter(filter), key);
  if (groups.size < 2) return;
  console.log(`\n${title}`);
  for (const [name, list] of [...groups].sort((a, b) => mean(b[1].map(s => s.points)) - mean(a[1].map(s => s.points)))) {
    const share = mean(list.map(s => s.points)), spread = Math.sqrt(share * (1 - share) / list.length);
    console.log(`  ${String(name).padEnd(22)} ${percent(share).padStart(5)} +-${percent(1.96 * spread).padEnd(5)} of ${list.length}`);
  }
};

const ended = played.filter(g => g.winner !== null);
console.log(`${played.length} battles, ${percent(ended.length / played.length)} ended by themselves, length ${[0.1, 0.5, 0.9].map(q => quantile(ended.map(g => g.minutes), q)).join(' / ')} minutes (10, 50, 90 %)`);
console.log(`First contact ${quantile(played.map(g => g.firstContact ?? 99), 0.5)} min, first building lost ${quantile(played.map(g => g.firstBuildingLost ?? 99), 0.5)} min`);
const errors = Map.groupBy(games.flatMap(g => g.errors.map(e => ({ e, g }))), x => x.e.slice(0, 200));
for (const [text, list] of errors) console.log(`ERROR in ${list.length} battles, e.g. ${list[0].g.map} seed ${list[0].g.seed}: ${text}`);

const other = s => s.game.players[1 - s.place];
table('Houses against other houses', s => s.house, s => other(s) && other(s).house !== s.house);
table('Pairings', s => `${s.house} against ${other(s).house}`, s => other(s) && other(s).house !== s.house);
table('Strengths against other strengths', s => s.strength, s => other(s) && other(s).strength !== s.strength);
table('Openings', s => s.opening, s => other(s) && other(s).opening !== s.opening);
table('Sub-houses', s => s.subhouse, s => other(s) && other(s).subhouse !== s.subhouse);
table('Places', s => `${s.game.map} place ${s.place + 1}`, s => process.env.PLACES);
table('Place', s => s.place + 1);

const arms = new Map();
for (const { arms: list = {} } of sides) for (const [name, numbers] of Object.entries(list)) {
  const sum = arms.get(name) ?? arms.set(name, [0, 0, 0]).get(name);
  numbers.forEach((n, i) => { sum[i] += n; });
}
if (arms.size > 0) {
  const all = [...arms.values()].reduce((a, b) => [a[0], a[1] + b[1], a[2] + b[2]]);
  console.log(`\nUnits: worth destroyed per worth lost, 1 = the mean of ${(all[1] / all[2]).toFixed(2)}; number bought per side`);
  const known = [...arms].filter(([, [, killed, lost]]) => lost > 0 && killed + lost > 20000);
  for (const [name, [bought, killed, lost]] of known.sort((a, b) => b[1][1] / b[1][2] - a[1][1] / a[1][2])) {
    console.log(`  ${name.padEnd(16)} ${(killed / lost / (all[1] / all[2])).toFixed(2).padStart(5)} ${(bought / sides.length).toFixed(1).padStart(7)}`);
  }
}

console.log('\nBy strength            attacks   units   first   raids  retreats  harvesters lost  bought  harvested  idle money  thinking ms (median, 99 %, max)');
for (const [strength, list] of Map.groupBy(sides, s => s.strength)) {
  const attacks = list.flatMap(s => s.attacks);
  const cells = [mean(list.map(s => s.attacks.length)).toFixed(1), mean(attacks.map(a => a.units)).toFixed(1),
    quantile(list.map(s => s.attacks[0]?.minute ?? 99), 0.5), mean(list.map(s => s.raids)).toFixed(1), mean(list.map(s => s.retreats)).toFixed(1),
    mean(list.map(s => s.harvestersLost)).toFixed(1), Math.round(mean(list.map(s => s.bought))), Math.round(mean(list.map(s => s.harvested))), Math.round(mean(list.map(s => s.idleMoney))),
    `${quantile(list.map(s => s.thinkMedian), 0.5)}, ${quantile(list.map(s => s.think99), 0.5)}, ${Math.max(...list.map(s => s.thinkMax))}`];
  console.log(`  ${strength.padEnd(18)} ${cells.map((c, i) => String(c).padStart([9, 8, 8, 8, 9, 17, 8, 11, 12, 24][i])).join('')}`);
}
