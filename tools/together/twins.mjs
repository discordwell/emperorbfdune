/**
 * Does a battle of several people come to the same result on each of their machines? Nothing in the rules may ask who sits at a screen.
 *   node tools/together/twins.mjs [minutes] [battle ...]      battles 0 to 3, all by default
 * The same battle with the orders of scripted people runs in a process of its own for the seat of each of them, and in one more
 * that comes later: it takes its seat with a saved game of the first. They give units and base every kind of order, send each other
 * money, leave their side to the computer, come back and give up. Compared are the check number of every second (ctx.checks) and
 * the whole state every ten seconds. All but the first also look around between the steps, as a screen does: that may change nothing either.
 */
import { loadBattleCode, root } from '../battle/bundle.mjs';
import { fork } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const person = (prefix, name, more) => ({ prefix, difficulty: 'normal', person: name, ...more }), computer = (prefix, difficulty, more) => ({ prefix, difficulty, ...more });
const BATTLES = [
  // Two people against two computers
  { map: 'M22', person: 'AT', subhouse: 'FR', shared: { person: 'Anna', team: 1 }, seed: 21, credits: 10000, people: 2,
    players: [person('HK', 'Ben', { team: 1, subhouse: 'IX' }), computer('OR', 'hard', { team: 2 }), computer('AT', 'easy', { team: 2 })] },
  // Three people and five computers
  { map: 'M29', person: 'OR', shared: { person: 'Anna', team: 1, startPlace: 3 }, seed: 22, credits: 10000, people: 3,
    players: [person('AT', 'Ben', { team: 2, subhouse: 'GU' }), person('HK', 'Chen', { team: 1, startPlace: 5 }), computer('OR', 'hard', { team: 1 }), computer('HK', 'normal', { team: 2 }),
      computer('AT', 'hard', { team: 2 }), computer('OR', 'easy'), computer('HK', 'hard')] },
  // One against one
  { map: 'M16', person: 'HK', shared: { person: 'Anna' }, seed: 23, credits: 20000, people: 2, players: [person('OR', 'Ben', { subhouse: 'TL' })] },
  { map: 'M24', person: 'AT', shared: { person: 'Anna' }, seed: 24, credits: 10000, people: 3, victoryCondition: 'conyard',
    players: [person('AT', 'Ben'), person('OR', 'Chen', { subhouse: 'IM' }), computer('HK', 'hard')] },
];
const MINUTE = 1500, LOOK = 250, print = console.log.bind(console), file = fileURLToPath(import.meta.url);

if (process.argv[2] === 'part') {
  await part(...process.argv.slice(3));
  process.exit();
}

const args = process.argv.slice(2), minutes = Number(args[0]) > 0 ? Number(args.shift()) : 10;
const dir = mkdtempSync(resolve(tmpdir(), 'twins-'));
let bad = 0;
for (const i of args.length ? args.map(Number) : BATTLES.keys()) {
  const run = (...how) => new Promise((done, fail) => fork(file, ['part', i, minutes * MINUTE, dir, ...how.map(String)]).on('exit', code => (code ? fail(new Error(`battle ${i}, ${how} ended with code ${code}`)) : done())));
  await Promise.all([run('seat', 0), run('seat', 1)]);
  await Promise.all([...BATTLES[i].people > 2 ? [run('seat', 2)] : [], run('late', 1)]);
  const read = name => JSON.parse(readFileSync(resolve(dir, `${i}-${name}.json`))), first = read('seat-0');
  for (const name of ['seat-1', ...BATTLES[i].people > 2 ? ['seat-2'] : [], 'late-1']) {
    const other = read(name), from = other.from;
    const checks = first.checks.filter(([step]) => step > from), differs = checks.find(([step, hash], n) => other.checks.at(n - checks.length)?.[0] !== step || other.checks.at(n - checks.length)[1] !== hash);
    const look = Object.keys(first.looks).map(Number).find(step => step > from && first.looks[step] !== other.looks[step]);
    if (differs || look !== undefined) bad++;
    print(`battle ${i}, ${name}: ${differs ? `other CHECKS from step ${differs[0]} on` : 'the same checks'}, ${look === undefined ? 'the same state' : `another STATE from step ${look} on`}; ${checks.length} checks, ${first.orders} orders of ${first.kinds} kinds; ${first.end}`);
  }
}
rmSync(dir, { recursive: true });
process.exit(bad ? 1 : 0);

async function part(i, steps, dir, how, seat) {
  const code = await loadBattleCode(resolve(root, 'tools/battle/person.ts'));
  const { openBattle, startBattle, step, restlessPerson, captureBattle, captureState, packBattle, unpackBattle, hashState, sitAt, curiousPerson } = code;
  const { people, ...setup } = BATTLES[i], half = Math.floor(+steps / 2 / LOOK) * LOOK, save = resolve(dir, `${i}.save`);
  sitAt(+seat);
  const savedGame = how === 'late' ? await unpackBattle(new Uint8Array(readFileSync(save))) : null;
  const ctx = savedGame ? await startBattle(root, { ...savedGame.setup, savedGame }) : await openBattle(root, setup);
  if (savedGame) ctx.orders.play(JSON.parse(readFileSync(resolve(dir, `${i}-orders.json`))).filter(({ tick }) => tick > half));
  const acts = savedGame ? [] : Array.from({ length: people }, (_, side) => restlessPerson(ctx, setup.seed * 100 + side, side)), looks = {}, from = ctx.game.getTickCount();
  // The first one never looks at anything, all others look at everything
  const look = seat === '0' ? () => {} : curiousPerson(ctx, setup.seed * 7 + Number(seat), Number(seat));
  for (let tick = from; tick < +steps; tick++) {
    acts.forEach((act, side) => { if (ctx.leaders.isPerson(side) && !ctx.victorySystem.isBeaten(side)) act(); });
    if (!savedGame) together(ctx, tick, people);
    step(ctx);
    look();
    if ((tick + 1) % LOOK === 0) looks[tick + 1] = hashState(captureState(ctx));
    if (tick + 1 === half && how === 'seat' && seat === '0') writeFileSync(save, await packBattle(captureBattle(ctx, '')));
  }
  const { record } = ctx.orders, outcomes = ctx.sides.map((_, side) => ctx.victorySystem.isBeaten(side) ? 'out' : ctx.victorySystem.getOutcome(side));
  if (how === 'seat' && seat === '0') writeFileSync(resolve(dir, `${i}-orders.json`), JSON.stringify(record));
  writeFileSync(resolve(dir, `${i}-${how}-${seat}.json`), JSON.stringify({ from, looks, checks: ctx.checks, orders: record.length, kinds: new Set(record.map(({ order }) => order.type)).size, end: outcomes.join(' ') }));
}

/** What people do with their sides, at times that belong to the battle */
function together(ctx, tick, people) {
  const at = minute => tick === Math.floor(minute * MINUTE), last = people - 1;
  if (at(1) || at(3)) ctx.orders.give({ type: 'gift', to: last, money: 700 }, 0);
  if (at(2)) ctx.orders.give({ type: 'computerLeads' }, 1);
  if (at(4)) ctx.orders.give({ type: 'personLeads' }, 1);
  if (at(4.5)) ctx.orders.give({ type: 'computerLeads' }, 0);
  if (at(5.5)) ctx.orders.give({ type: 'personLeads' }, 0);
  if (at(8)) ctx.orders.give({ type: 'giveUp' }, last);
}
