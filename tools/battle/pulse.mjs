/**
 * Is the opponent worth beating? Plays many battles of a stand-in for a person against the computer and says what that one noticed of him:
 * the longest quiet stretch, the money that lay about, when the first things happened, and how it ended.
 *   node tools/battle/pulse.mjs [--plays newcomer,veteran] [--strength easy,normal,hard] [--houses AT,HK,OR] [--against AT,HK,OR] [--maps M18,M25,M44]
 *     [--seeds 1,2] [--minutes 45] [--workers 7] [--out FILE.jsonl] [--skill '{"maxWorth":6000}'] [--tell 1]
 * `newcomer` does every four seconds what the line for beginners says; `impatient` trains always and sends every dozen off; `steady` builds turrets
 * and attacks with 8,000, `slow` is the same with ten orders a minute and attacks with 10,000, `holds` never attacks; `veteran` is the computer player of Hard, without its extra money, as it was in the commit VETERAN; `expert` is the same
 * with as many orders as it likes; `twin` is Hard as it is today. `--tell 1` prints the diary of each battle. `--read FILE.jsonl` only prints the tables of an earlier run.
 */
import { bundleBattleCode, root } from './bundle.mjs';
import { execFileSync, fork } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MINUTE = 1500, print = console.log.bind(console);
if (process.argv[2] === 'work') await work(process.argv[3]);
else await main();

async function main() {
  const options = { plays: 'newcomer', strength: 'normal', houses: 'AT,HK,OR', against: 'AT,HK,OR', maps: 'M18,M25,M44', seeds: '1,2', minutes: '45', workers: String(Math.max(1, availableParallelism() - 1)), out: '', skill: '{}', tell: '0', read: '', side: '' };
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    const name = args[i].replace('--', '');
    if (!(name in options)) throw new Error(`No option ${args[i]}`);
    options[name] = args[i + 1];
  }
  if (options.read) { tables(readFileSync(options.read, 'utf8').trim().split('\n').map(line => JSON.parse(line))); return; }
  const list = name => options[name].split(',');
  const battles = list('plays').flatMap(plays => list('strength').flatMap(strength => list('seeds').flatMap(seed => list('against').flatMap(against => list('maps').flatMap(map => list('houses').map(house => ({
    plays, strength, seed: +seed, against, map, house, minutes: +options.minutes, skill: options.skill, tell: options.tell === '1', side: options.side,
  })))))));
  const dir = mkdtempSync(resolve(tmpdir(), 'pulse-')), code = resolve(dir, 'code.mjs');
  await bundleBattleCode(resolve(root, 'tools/battle/pulse.ts'), code, { plugins: [veteran(process.env.VETERAN ?? '9020e13c')] });
  const results = [];
  await Promise.all(Array.from({ length: Math.min(+options.workers, battles.length) }, () => new Promise(done => {
    const worker = fork(fileURLToPath(import.meta.url), ['work', code]), next = () => { const battle = battles.shift(); if (battle) worker.send(battle); else worker.disconnect(); };
    worker.on('message', result => {
      if (result.diary) print(`\n=== ${nameOf(result)}\n${result.diary.join('\n')}\n`);
      delete result.diary;
      results.push(result);
      if (options.out) appendFileSync(options.out, `${JSON.stringify(result)}\n`);
      next();
    });
    worker.on('exit', done);
    next();
  })));
  rmSync(dir, { recursive: true });
  tables(results);
}

/** src/ai as it was in that commit; everything else is the code of today. */
function veteran(ref) {
  const known = execFileSync('git', ['-C', root, 'cat-file', '-t', ref], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() === 'commit';
  return {
    name: 'veteran',
    setup(build) {
      build.onResolve({ filter: /^veteran:/ }, ({ path }) => ({ path: path.slice(8), namespace: 'veteran' }));
      build.onResolve({ filter: /^\./, namespace: 'veteran' }, ({ path }) => path.startsWith('./') ? { path: path.slice(2), namespace: 'veteran' } : build.resolve(path, { resolveDir: resolve(root, 'src/ai'), kind: 'import-statement' }));
      build.onLoad({ filter: /.*/, namespace: 'veteran' }, ({ path }) => ({ loader: 'ts', resolveDir: resolve(root, 'src/ai'), contents: known ? execFileSync('git', ['-C', root, 'show', `${ref}:src/ai/${path}.ts`], { encoding: 'utf8' }) : readFileSync(resolve(root, `src/ai/${path}.ts`), 'utf8') }));
    },
  };
}

async function work(code) {
  const { createBattle, step, EventBus, Newcomer, Impatient, SteadyPlayer, Veteran, Onlooker, SKILLS } = await import(pathToFileURL(code).href);
  const usual = structuredClone(SKILLS);
  process.on('message', async battle => {
    const { plays, strength, seed, against, map, house, minutes, skill, side } = battle, diary = battle.tell ? [] : null;
    for (const name of Object.keys(SKILLS)) Object.assign(SKILLS[name], structuredClone(usual[name]));
    const { campaign, ...other } = JSON.parse(skill);
    Object.assign(SKILLS[strength], other);
    const players = against.split('+').map(prefix => ({ prefix, difficulty: strength, ...(side && { subhouse: side }) }));
    const ctx = await createBattle(root, { map, seed, person: house, players, credits: 5000, unitCap: 50 });
    const looker = new Onlooker(ctx, diary && (line => diary.push(line)));
    const person = plays === 'newcomer' ? new Newcomer(ctx) : plays === 'impatient' ? new Impatient(ctx) : plays === 'steady' ? new SteadyPlayer(ctx, house, 20, 8000, 2) : plays === 'slow' ? new SteadyPlayer(ctx, house, 10, 10000, 3) : plays === 'holds' ? new SteadyPlayer(ctx, house, 10, Infinity, 2) : new Veteran(ctx, house, plays === 'expert' ? Infinity : 90, plays !== 'twin');
    let won = null, gaveUp = false, think = 0;
    EventBus.on('game:decided', event => { won ??= event.winners.includes(0); });
    EventBus.on('player:surrendered', ({ owner }) => { if (owner !== 0) gaveUp = true; });
    const tick = () => ctx.game.getTickCount(), hints = person.look !== undefined;
    for (const ai of ctx.aiPlayers.filter(ai => ai.playerId !== 0)) {
      const update = ai.update.bind(ai);
      ai.update = (world, dt) => { const before = process.threadCpuUsage(); update(world, dt); const after = process.threadCpuUsage(); think += after.user + after.system - before.user - before.system; };
    }
    while (won === null && tick() < minutes * MINUTE) {
      if (hints) { if (tick() % 5 === 0) person.look(); if (tick() >= 30 && tick() % 100 === 0) person.act(); } else person.act();
      step(ctx);
      looker.look();
    }
    process.send({ plays, strength, seed, against, map, house, won, gaveUp, minute: +(tick() / MINUTE).toFixed(1), think: +(think / tick() / 1000).toFixed(3), lost: ctx.gameStats.unitsLost, ...looker.sum(), ...(diary && { diary }) });
  });
}

function nameOf({ plays, strength, seed, against, map, house, won, minute }) {
  return `${plays} ${house} against ${against}:${strength} on ${map}, seed ${seed}: ${won === null ? 'OPEN' : won ? 'WON' : 'LOST'} at ${minute}`;
}

function tables(results) {
  const mean = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0, at = (list, q) => list.toSorted((a, b) => a - b)[Math.floor(q * (list.length - 1))] ?? 0;
  const pad = (value, n) => String(value).padStart(n), one = x => x.toFixed(1), k = x => (x / 1000).toFixed(1);
  const row = (name, games) => {
    const ends = games.filter(g => g.won !== null), over = m => games.filter(g => g.bank.length * 5 >= m);
    const kinds = Object.entries(games.flatMap(g => Object.entries(g.acts)).reduce((sum, [kind, n]) => ({ ...sum, [kind]: (sum[kind] ?? 0) + n }), {})).sort((a, b) => b[1] - a[1]);
    print(`${name.padEnd(26)} ${pad(games.filter(g => g.won).length, 3)} won ${pad(games.filter(g => g.won === null).length, 2)} open ${pad(games.filter(g => g.won === false).length, 2)} lost | ends ${[0.1, 0.5, 0.9].map(q => one(at(ends.map(g => g.minute), q))).join('/')} | quiet ${one(at(games.map(g => g.quiet), 0.5))} (90 %: ${one(at(games.map(g => g.quiet), 0.9))}, most ${one(Math.max(...games.map(g => g.quiet)))}), still ${one(at(games.map(g => g.still), 0.5))}/${one(at(games.map(g => g.still), 0.9))} | seen ${one(at(games.map(g => g.seen ?? 99), 0.5))} shot ${one(at(games.map(g => g.shot ?? 99), 0.5))}`);
    print(`${''.padEnd(26)} bank at 5,10,15,20: ${[5, 10, 15, 20].map(m => k(mean(over(m).map(g => g.bank[m / 5 - 1])))).join(' ')} | army ${[5, 10, 15, 20].map(m => k(mean(over(m).map(g => g.army[m / 5 - 1])))).join(' ')} against ${[5, 10, 15, 20].map(m => k(mean(over(m).map(g => g.mine[m / 5 - 1])))).join(' ')} | earned ${[10, 20].map(m => `${k(mean(over(m).map(g => g.earned[1][m / 5 - 1])))} against ${k(mean(over(m).map(g => g.earned[0][m / 5 - 1])))}`).join(', ')} | harvesters lost ${one(mean(games.map(g => g.harvesters[0])))}:${one(mean(games.map(g => g.harvesters[1])))} buildings ${one(mean(games.map(g => g.buildings[0])))}:${one(mean(games.map(g => g.buildings[1])))} | yards ${one(mean(games.map(g => g.yards)))} | ${mean(games.map(g => g.think)).toFixed(3)} ms`);
    const toll = Object.entries(games.flatMap(g => Object.entries(g.toll ?? {})).reduce((sum, [by, n]) => ({ ...sum, [by]: (sum[by] ?? 0) + n }), {})).sort((a, b) => b[1] - a[1]);
    print(`${''.padEnd(26)} what he lost, in thousands a battle, by: ${toll.slice(0, 14).map(([by, n]) => `${by} ${one(n / games.length)}`).join(', ')}`);
    print(`${''.padEnd(26)} acts a battle: ${kinds.map(([kind, n]) => `${kind} ${one(n / games.length)}`).join(', ')}`);
  };
  const tellRuins = games => { const early = games.filter(g => g.ruins?.some(([minute]) => minute < 10)); if (early.length > 0) print(`Before minute 10 the player lost buildings in ${early.length} of ${games.length} battles: ${early.map(g => `${g.plays} ${g.house} against ${g.against}:${g.strength} on ${g.map}, seed ${g.seed}: ${g.ruins.filter(([minute]) => minute < 10).map(ruin => ruin.join(' ')).join(', ')}`).join('; ')}`); };
  const tellGreat = great => great.length > 0 && print(`Great attacks: ${one(great.length / results.length)} a battle, the first at minute ${one(at(results.flatMap(g => g.great?.slice(0, 1).map(([minute]) => minute) ?? []), 0.5))}, with ${[0.1, 0.5, 0.9].map(q => at(great.map(([, units]) => units), q)).join('/')} units worth ${[0.1, 0.5, 0.9].map(q => one(at(great.map(([, , worth]) => worth), q))).join('/')} thousand`);
  const group = (title, key) => { const groups = Map.groupBy(results, key); if (groups.size > 1) { print(`\n${title}`); for (const [name, games] of [...groups].sort((a, b) => a[0] < b[0] ? -1 : 1)) row(name, games); } };
  results.sort((a, b) => nameOf(a) < nameOf(b) ? -1 : 1);
  print(`${results.length} battles`);
  row('all', results);
  tellGreat(results.flatMap(g => g.great ?? []));
  tellRuins(results);
  group('By strength', g => `${g.plays} ${g.strength}`);
  group('By house', g => `${g.plays} ${g.strength} ${g.against}`);
  const first = Map.groupBy(results.flatMap(g => g.firsts.slice(0, 5).map((act, i) => ({ i, ...act }))), act => act.i);
  print('\nThe first five things that he noticed, median minute and most frequent');
  for (const [i, acts] of first) print(`  ${i + 1}. ${one(at(acts.map(a => a.minute), 0.5))}  ${[...Map.groupBy(acts, a => a.kind)].map(([kind, list]) => [kind, list.length]).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([kind, n]) => `${kind} ${n}`).join(', ')}`);
  for (const game of results.filter(g => g.won !== true)) print(`  ${nameOf(game)}; quiet ${game.quiet} from ${game.quietAt}; his army ${game.army.map(k).join(' ')}, mine ${game.mine.map(k).join(' ')}`);
}
