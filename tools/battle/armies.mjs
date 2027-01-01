/**
 * Two armies meet: who wins, how long it takes, what is left, who destroyed what. One line of JSON on stdout, progress on stderr.
 *   node tools/battle/armies.mjs fight "ATInfantry 20, ATMinotaurus 2" lead "ORMortar 15, ORChemical 20" hold
 *   node tools/battle/armies.mjs fight "6000: ATInfantry 1, ATMinotaurus 2" lead "6000: ORMortar 1, ORChemical 1" lead --fights 64
 *   node tools/battle/armies.mjs search OR 6000 --against "6000: ATInfantry 1, ATMinotaurus 2" --does lead --they lead --minute 8
 *   node tools/battle/armies.mjs units OR
 *   node tools/battle/armies.mjs odds    what the computer player's book knows, from some 6300 fights, written to src/ai/Odds.ts.
 *                        To be made again after every change of weapons or of the handling in src/ai
 *   node tools/battle/armies.mjs check --fights 300        mixed armies by chance: how often the computer player's book names the winner
 * An army is a list of types and how many of each, or a sum of money and the parts of it that go into each type.
 * Handlings (see armies.ts): march, lead, player, hold, distance.
 *
 * For both: --ground sand,rock,gap,ramp   --seed 1   --seconds 180 (then the fight is over)   --scouts 1 (free, each side)   --workers 4
 * fight:    --fights 32   --each (one line for each fight too)
 * search:   finds the army that has most left, and least against it.
 *   --against ARMY       again for every further opposing army; the mean over all of them counts
 *   --does lead          handling of the army that is sought      --they lead    of the others; one for all, or one for each
 *   --minute 8           only what computer players on Hard could buy by then (the median of 38 battles)
 *   --tech 5             only types up to this TechLevel          --upgraded no  none that wants an upgraded barracks or factory
 *   --with IX,TL         units of these sub-houses too            --only, --without  types
 *   --fights 64          fights with new seeds for the best ones at the end, against each opposing army
 * Aircraft take part only when --only names them.
 */
import { bundleBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = fileURLToPath(import.meta.url);
const print = text => process.stdout.write(text + '\n'), tell = text => process.stderr.write(text + '\n');
const sum = list => list.reduce((a, b) => a + b, 0), mean = list => sum(list) / Math.max(1, list.length);
const round = (x, digits = 2) => +x.toFixed(digits);

/** Minute from which a computer player on Hard could buy each type: median of 38 battles on six maps with the rules of 1ee32ff. */
const SINCE = {
  ATInfantry: 0.1, ATMongoose: 0.1, ATScout: 0.1, ATSniper: 0.1, ATTrike: 0.1, ATAPC: 0.3, ATMinotaurus: 0.3, ATRepairUnit: 0.3, ATEngineer: 3.5, ATKindjal: 3.5, ATADP: 6.8, ATADVCarryall: 7.7, ATOrni: 7.7, ATSonicTank: 8.6,
  HKAssault: 0.1, HKBuzzsaw: 0.1, HKLightInf: 0.1, HKScout: 0.1, HKTrooper: 0.1, HKFlame: 0.3, HKInkVine: 0.3, HKMissile: 0.3, HKEngineer: 4.3, HKFlamer: 4.3, HKADP: 6.8, HKADVCarryall: 7.6, HKGunship: 7.6, HKDevastator: 9.2,
  ORAATrooper: 0.1, ORChemical: 0.1, ORDustScout: 0.1, ORLaserTank: 0.1, ORScout: 0.1, ORAPC: 0.3, ORKobra: 0.3, OREngineer: 0.4, ORMortar: 0.4, ORSaboteur: 0.4, ORADP: 8, ORADVCarryall: 8.4, OREITS: 8.4, ORDeviator: 9.1,
  FRFremen: 6.3, FRADVFremen: 7.2,
  IMSardaukar: 5.7, IMADVSardaukar: 6.1,
  IXInfiltrator: 6.3, IXProjector: 6.8,
  TLContaminator: 6.3, TLLeech: 7.2,
  GUMaker: 8.1, GUNIABTank: 8.9,
};

if (process.argv[2] === 'work') {
  os.setPriority(0, 15);
  const { Field } = await import(pathToFileURL(process.argv[3]).href), field = await Field.open(root);
  process.on('message', ask => process.send(ask === 'units' ? field.units() : ask.odds ? ask.odds.map(([a, b]) => field.odds(a, b)) : ask.map(fight => field.fight(fight))));
} else {
  const [task, ...rest] = process.argv.slice(2), { words, options } = read(rest);
  const pool = await openPool(Math.min(4, +options.workers));
  try {
    const units = new Map((await pool.ask('units')).map(unit => [unit.type, unit]));
    if (task === 'units') listUnits([...units.values()].filter(unit => words.length === 0 || words.includes(unit.house)));
    else if (task === 'fight') print(JSON.stringify(await meet(pool, units, words, options)));
    else if (task === 'search') print(JSON.stringify(await search(pool, units, words, options)));
    else if (task === 'odds') await measureOdds(pool, units, options);
    else if (task === 'check') print(JSON.stringify(await check(pool, units, options)));
    else throw new Error('fight, search, units, odds or check? See the head of tools/battle/armies.mjs');
  } finally {
    pool.close();
  }
}

// --- What was asked for ---

function read(args) {
  const words = [], options = {
    ground: 'sand,rock,gap,ramp', seed: '1', seconds: '180', scouts: '1', workers: '4', fights: '', each: false,
    against: [], does: 'lead', they: 'lead', money: '4000', save: '', minute: '', tech: '8', upgraded: 'yes', with: '', only: '', without: '',
  };
  for (let i = 0; i < args.length; i++) {
    if (!args[i].startsWith('--')) { words.push(args[i]); continue; }
    const name = args[i].slice(2);
    if (!(name in options)) throw new Error(`Unknown option ${args[i]}`);
    if (name === 'each') options.each = true;
    else if (name === 'against') options.against.push(args[++i]);
    else options[name] = args[++i];
  }
  return { words, options };
}

function armyOf(text, units) {
  const [, money, list] = /^(?:\s*(\d+)\s*:)?(.*)$/s.exec(text);
  const parts = list.split(',').map(part => {
    const type = /[A-Za-z]+/.exec(part)?.[0], count = +(/\d+(\.\d+)?/.exec(part)?.[0] ?? 1);
    if (!units.has(type)) throw new Error(`No unit ${type} can be bought`);
    return [type, count];
  });
  return money ? spend(+money, parts, units) : parts;
}

/** An army for a sum of money of which each type gets its part. */
function spend(money, parts, units) {
  const all = sum(parts.map(([, part]) => part)), cost = type => units.get(type).cost;
  const army = new Map(parts.map(([type, part]) => [type, Math.floor(money * part / all / cost(type))]));
  for (let left = money - priceOf([...army], units); ; ) {
    const [next] = parts.filter(([type]) => cost(type) <= left)
      .sort(([p, a], [q, b]) => (money * b / all - army.get(q) * cost(q)) - (money * a / all - army.get(p) * cost(p)));
    if (!next) return [...army].filter(([, count]) => count > 0);
    army.set(next[0], army.get(next[0]) + 1);
    left -= cost(next[0]);
  }
}

function priceOf(army, units) { return sum(army.map(([type, count]) => count * units.get(type).cost)); }

function textOf(army) { return army.map(([type, count]) => `${type} ${count}`).join(', '); }

// --- Fights ---

/** Every ground and both sides of it in turn; places and chances are the same for all armies. */
function plan(from, count, { ground, seed, seconds, scouts }) {
  const grounds = ground.split(',');
  return Array.from({ length: count }, (_, i) => {
    const n = from + i, pair = n >> 1;
    return { ground: grounds[pair % grounds.length], seed: +seed + pair, swapped: n % 2 === 1, second: Math.floor(pair / grounds.length) % 2 === 1, seconds: +seconds, scouts: +scouts };
  });
}

/** What an army needs besides its price. */
function needs(army, units) {
  const all = army.map(([type]) => units.get(type)), since = all.map(unit => SINCE[unit.type]);
  return {
    price: priceOf(army, units), tech: Math.max(...all.map(unit => unit.tech)),
    buildings: [...new Set(all.flatMap(unit => [unit.from, ...(unit.also.length > 0 ? [unit.also.join(' or ')] : [])]))],
    upgraded: [...new Set(all.map(unit => unit.upgrade).filter(Boolean))],
    minute: since.includes(undefined) ? null : Math.max(...since),
  };
}

async function meet(pool, units, [one, does, two, they], options) {
  const a = { army: armyOf(one, units), does }, b = { army: armyOf(two, units), does: they };
  const start = performance.now(), fights = plan(0, +(options.fights || 32), options).map(fight => ({ ...fight, a, b }));
  const outcomes = await pool.run(fights);
  if (options.each) outcomes.forEach((outcome, i) => print(JSON.stringify({ ground: fights[i].ground, seed: fights[i].seed, swapped: fights[i].swapped, ...outcome })));
  const count = (list, who) => list.filter(({ winner }) => winner === who).length, leads = outcomes.map(({ left }) => left.a - left.b);
  const by = {};
  outcomes.forEach((outcome, i) => { (by[fights[i].ground] ??= []).push(outcome); });
  return {
    a: textOf(a.army), aDoes: does, b: textOf(b.army), bDoes: they, fights: outcomes.length,
    won: { a: count(outcomes, 'a'), b: count(outcomes, 'b'), nobody: count(outcomes, null) }, open: outcomes.filter(({ open }) => open).length,
    seconds: round(mean(outcomes.map(({ seconds }) => seconds)), 0),
    left: { a: round(mean(outcomes.map(({ left }) => left.a))), b: round(mean(outcomes.map(({ left }) => left.b))) },
    /** What a has left more than b, as a share of the army, and the error of that mean */
    lead: round(mean(leads)), error: round(errorOf(leads)),
    grounds: Object.fromEntries(Object.entries(by).map(([ground, list]) => [ground, { a: count(list, 'a'), b: count(list, 'b'), lead: round(mean(list.map(({ left }) => left.a - left.b))) }])),
    needs: { a: needs(a.army, units), b: needs(b.army, units) },
    destroyed: { a: tally(outcomes.map(({ destroyed }) => destroyed.a), units), b: tally(outcomes.map(({ destroyed }) => destroyed.b), units) },
    perMinute: Math.round(outcomes.length / (performance.now() - start) * 60000),
  };
}

/** For each type the worth of what it destroyed in one fight, and how many of what. */
function tally(lists, units) {
  const all = {};
  for (const list of lists) for (const [killer, victims] of Object.entries(list)) for (const [victim, count] of Object.entries(victims)) {
    const own = all[killer] ??= { worth: 0 };
    own.worth += count * (units.get(victim)?.cost ?? 0) / lists.length;
    own[victim] = (own[victim] ?? 0) + count / lists.length;
  }
  return Object.fromEntries(Object.entries(all).sort(([, p], [, q]) => q.worth - p.worth)
    .map(([killer, own]) => [killer, Object.fromEntries(Object.entries(own).map(([key, n]) => [key, round(n, key === 'worth' ? 0 : 1)]).filter(([, n]) => n > 0))]));
}

function errorOf(list) {
  const middle = mean(list);
  return Math.sqrt(sum(list.map(x => (x - middle) ** 2)) / Math.max(1, list.length - 1) / Math.max(1, list.length));
}

// --- Search ---

async function search(pool, units, [house, sum_], options) {
  const money = +sum_, start = performance.now(), list = name => options[name].split(',').filter(Boolean);
  const houses = [house, ...list('with')], only = list('only'), without = list('without');
  const allowed = [...units.values()].filter(unit => (only.length > 0 ? only.includes(unit.type) : houses.includes(unit.house) && unit.armed && !unit.flies && !unit.special)
    && unit.tech <= +options.tech && (options.upgraded === 'yes' || !unit.upgrade) && !without.includes(unit.type) && unit.cost <= money
    && (!options.minute || SINCE[unit.type] <= +options.minute)).map(unit => unit.type);
  const they = list('they'), others = options.against.map((text, i) => ({ army: armyOf(text, units), does: they[Math.min(i, they.length - 1)] }));
  if (allowed.length === 0 || others.length === 0) throw new Error('Nothing allowed, or nobody to fight against');
  tell(`${house} for ${money}: ${allowed.join(', ')}`);

  let fought = 0;
  const known = new Map();
  const recordOf = (army, seed = options.seed) => {
    const sorted = [...army].sort(([p], [q]) => p < q ? -1 : 1), key = `${seed} ${textOf(sorted)}`;
    if (!known.has(key)) known.set(key, { army: sorted, seed, leads: [], left: [], won: 0 });
    return known.get(key);
  };
  const score = record => mean(record.leads);
  /** Lets each of them fight until it has done so `count` times against every opposing army. The best first. */
  const test = async (records, count) => {
    const fights = [...new Set(records)].flatMap(record => {
      const done = record.leads.length / others.length;
      return plan(done, Math.max(0, count - done), { ...options, seed: record.seed }).flatMap(fight => others.map(b => ({ record, fight: { ...fight, a: { army: record.army, does: options.does }, b } })));
    });
    const outcomes = await pool.run(fights.map(({ fight }) => fight));
    outcomes.forEach(({ left, winner }, i) => {
      const { record } = fights[i];
      record.leads.push(left.a - left.b);
      record.left.push(left.a);
      if (winner === 'a') record.won++;
    });
    fought += fights.length;
    return [...new Set(records)].sort((p, q) => score(q) - score(p));
  };
  /** Many a few times, the better ones more often. */
  const race = async records => {
    let ranked = await test(records, 8);
    ranked = await test(ranked.slice(0, Math.max(4, Math.ceil(ranked.length / 4))), 24);
    return test(ranked.slice(0, 3), 64);
  };
  const say = (what, record) => tell(`${what}: ${textOf(record.army)}  lead ${round(score(record))} +-${round(errorOf(record.leads))} after ${record.leads.length} fights`);

  const singles = allowed.map(type => recordOf(spend(money, [[type, 1]], units)));
  const pairs = allowed.flatMap((p, i) => allowed.slice(i + 1).map(q => recordOf(spend(money, [[p, 1], [q, 1]], units))));
  const [bestSingle] = await race(singles), starts = await race([...singles, ...pairs]);
  say('best single type', bestSingle);

  const tops = [];
  for (const first of starts.slice(0, 2)) {
    let best = first;
    say('climbs from', best);
    for (let step = money / 4; step >= money / 16;) {
      const moves = neighbours(best.army, step, money, allowed, units).map(army => recordOf(army)).filter(record => record !== best);
      const [challenger] = moves.length > 0 ? await race(moves) : [];
      if (challenger && score(challenger) > score(best) + Math.hypot(errorOf(challenger.leads), errorOf(best.leads))) { best = challenger; say(`  ${Math.round(step)} swapped`, best); }
      else step /= 2;
    }
    tops.push(best);
  }
  // The best of many is partly luck: new seeds tell what it is worth
  const again = await test([...tops, ...starts.slice(0, 2), bestSingle].map(record => recordOf(record.army, +options.seed + 100000)), +(options.fights || 64));
  const show = record => ({ army: textOf(record.army), lead: round(score(record)), error: round(errorOf(record.leads)), left: round(mean(record.left)), won: `${record.won} of ${record.leads.length}` });
  return {
    house, money, does: options.does, against: others.map(({ army, does }) => `${textOf(army)} (${does})`), allowed,
    best: { ...show(again[0]), needs: needs(again[0].army, units) }, next: again.slice(1).map(show), bestSingle: textOf(bestSingle.army),
    armiesTried: known.size - again.length, fights: fought, seconds: Math.round((performance.now() - start) / 1000), perMinute: Math.round(fought / (performance.now() - start) * 60000),
  };
}

/** All armies in which about `step` of the money has gone from one type to another. */
function neighbours(army, step, money, allowed, units) {
  const cost = type => units.get(type).cost, found = [];
  for (const [from, count] of army) for (const to of allowed) {
    if (to === from) continue;
    const next = new Map(army), out = Math.min(count, Math.max(1, Math.round(Math.max(step, cost(to)) / cost(from))));
    next.set(from, count - out);
    let left = money - priceOf([...next], units);
    const more = Math.floor(left / cost(to));
    if (more === 0) continue;
    next.set(to, (next.get(to) ?? 0) + more);
    left -= more * cost(to);
    for (const [type] of [...next].filter(([, n]) => n > 0).sort(([p], [q]) => cost(q) - cost(p))) {
      const rest = Math.floor(left / cost(type));
      next.set(type, next.get(type) + rest);
      left -= rest * cost(type);
    }
    found.push([...next].filter(([, n]) => n > 0));
  }
  return found;
}

// --- What the computer player's book knows ---

/** After Lanchester: who has the share f of his army left when the other has nothing was 1 / sqrt(1 - f * f) times as strong. Its logarithm, for the same money. */
function advantage(outcomes, priceA, priceB) {
  const gone = name => 1.02 - mean(outcomes.map(({ left }) => Math.min(1, left[name]) ** 2)); // leeches are more in the end than at the start
  return 0.5 * Math.log(gone('b') / gone('a')) - Math.log(priceA / priceB);
}

async function measureOdds(pool, units, options) {
  const types = [...units.values()].filter(unit => unit.armed && !unit.special).map(unit => unit.type).sort(), start = performance.now();
  const many = async (list, what) => {
    const outcomes = [], BATCH = 400;
    for (let at = 0; at < list.length; at += BATCH) {
      outcomes.push(...await pool.run(list.slice(at, at + BATCH)));
      tell(`${what}: ${outcomes.length} of ${list.length} fights after ${Math.round((performance.now() - start) / 1000)} s`);
    }
    return outcomes;
  };
  const led = (a, b) => ({ a: { army: a, does: 'lead' }, b: { army: b, does: 'lead' } });

  // Every type alone against every other, once on each ground. In a mixed army no match is as hopeless as alone: the others help
  const MOST = 1.2;
  const pairs = types.flatMap((_, i) => types.slice(0, i).map((_, j) => [i, j])), alone = types.map(type => spend(+options.money, [[type, 1]], units));
  const duels = await many(pairs.flatMap(([i, j]) => plan(0, 8, options).filter((_, n) => n % 2 === (n >> 1) % 2).map(fight => ({ ...fight, ...led(alone[i], alone[j]) }))), 'type against type');
  const table = types.map(() => types.map(() => 0));
  pairs.forEach(([i, j], n) => {
    table[i][j] = Math.max(-MOST, Math.min(MOST, advantage(duels.slice(n * 4, n * 4 + 4), priceOf(alone[i], units), priceOf(alone[j], units))));
    table[j][i] = -table[i][j];
  });

  // Mixed armies tell what each is worth beside others
  const mixed = meetings(+(options.fights || 3500), +options.seed + 1e6, units);
  const fights = await many(mixed.map(({ a, b }, i) => ({ ...plan(i, 1, options)[0], ...led(a, b) })), 'mixed armies');
  learn(table, mixed.map(({ a, b }, i) => ({ a: sharesOf(a, types, units), b: sharesOf(b, types, units), more: Math.log(priceOf(a, units) / priceOf(b, units)), lead: fights[i].left.a - fights[i].left.b })));

  writeFileSync(resolve(root, 'src/ai/Odds.ts'), `/** Made by \`node tools/battle/armies.mjs odds\`: nobody writes here by hand. */
export const MEASURED_TYPES = '${types.join(' ')}'.split(' ');

/**
 * What a type is worth against each type before it in the list, for the same money and beside others as in real armies, one row for every
 * type from the second on: the logarithm of the odds, times 100. 0 is even, 69 twice as strong, -69 half as strong.
 */
export const MEASURED_ODDS = [
${table.slice(1).map((row, i) => `  '${row.slice(0, i + 1).map(x => Math.round(100 * x)).join(' ')}',`).join('\n')}
];
`);
}

function sharesOf(army, types, units) {
  const all = priceOf(army, units);
  return army.map(([type, count]) => [types.indexOf(type), count * units.get(type).cost / all]);
}

/**
 * Corrects the table until it foretells the mixed fights: one value for each type and one for each pair, both held near 0 so that chance
 * does not write the table. Steps down the slope of the squared error.
 */
function learn(table, fights) {
  const n = table.length, STEPS = 800, HOLD_TYPE = 0.01, HOLD_PAIR = 0.015, rate = 30 / fights.length;
  const ofType = new Float64Array(n), ofPair = new Float64Array(n * n), slopeType = new Float64Array(n), slopePair = new Float64Array(n * n);
  let scale = 1;
  const worth = (i, j) => table[i][j] + ofType[i] - ofType[j] + ofPair[i * n + j] - ofPair[j * n + i];
  for (let step = 0; step < STEPS; step++) {
    slopeType.fill(0); slopePair.fill(0);
    let slopeScale = 0;
    for (const { a, b, more, lead } of fights) {
      let odds = more;
      for (const [i, x] of a) for (const [j, y] of b) odds += x * y * worth(i, j);
      const said = Math.tanh(scale * odds), slope = (said - lead) * (1 - said * said);
      slopeScale += slope * odds;
      for (const [i, x] of a) for (const [j, y] of b) {
        const part = slope * scale * x * y;
        slopeType[i] += part; slopeType[j] -= part;
        slopePair[i * n + j] += part; slopePair[j * n + i] -= part;
      }
    }
    scale -= rate * slopeScale * 0.1;
    for (let i = 0; i < n; i++) ofType[i] -= rate * slopeType[i] + HOLD_TYPE * ofType[i];
    for (let i = 0; i < n * n; i++) ofPair[i] -= rate * slopePair[i] + HOLD_PAIR * ofPair[i];
  }
  const learned = table.map((row, i) => row.map((_, j) => i === j ? 0 : worth(i, j)));
  learned.forEach((row, i) => { table[i] = row; });
}

/** Mulberry32 */
function chanceFrom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Pairs of armies by chance, each of a house and a sub-house and one to five types; every other pair for different sums of money. */
function meetings(count, seed, units) {
  const chance = chanceFrom(seed), pick = list => list[Math.floor(chance() * list.length)];
  const fighters = [...units.values()].filter(unit => unit.armed && !unit.special);
  /** In rows as the stage puts them up (see `muster`), with two tiles to spare: who stands beside whom is chance there too. */
  const fits = army => {
    const list = army.flatMap(([type, count]) => Array.from({ length: count }, () => ({ ...units.get(type), lot: chance() }))).sort((p, q) => p.reach - q.reach || p.lot - q.lot);
    let depth = 0;
    for (let wide = 19, deep = 0; list.length > 0;) {
      const { room } = list.shift();
      if (wide + room > 19) { depth += deep; wide = deep = 0; }
      wide += room;
      deep = Math.max(deep, room);
      if (list.length === 0) depth += deep;
    }
    return depth < 12;
  };
  const army = money => {
    const houses = [pick(['AT', 'HK', 'OR']), pick(['FR', 'IM', 'IX', 'TL', 'GU'])], own = fighters.filter(unit => houses.includes(unit.house) && unit.cost <= money);
    const found = spend(money, [...new Set(Array.from({ length: 1 + Math.floor(chance() * 5) }, () => pick(own).type))].map(type => [type, 0.3 + chance()]), units);
    return fits(found) ? found : army(money);
  };
  return Array.from({ length: count }, (_, i) => {
    const money = 1500 + chance() * 5500, more = i % 2 === 0 ? 1 : Math.exp((chance() - 0.5) * 1.2);
    return { a: army(money), b: army(money * more) };
  });
}

/** How often the computer player's book names the winner of four fights. */
async function check(pool, units, options) {
  const EACH = 4, pairs = meetings(+(options.fights || 300), +options.seed, units);
  const said = await pool.ask({ odds: pairs.map(({ a, b }) => [a, b]) });
  const outcomes = await pool.run(pairs.flatMap(({ a, b }, i) => plan(i * EACH, EACH, options).map(fight => ({ ...fight, a: { army: a, does: options.does }, b: { army: b, does: options.they } }))));
  const rows = pairs.map((pair, i) => {
    const leads = outcomes.slice(i * EACH, (i + 1) * EACH).map(({ left }) => left.a - left.b);
    return { ...pair, even: i % 2 === 0, said: round(said[i]), lead: round(mean(leads)), leads: leads.map(x => round(x)) };
  });
  if (options.save) writeFileSync(options.save, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
  const right = list => `${Math.round(100 * list.filter(row => (row.said > 1) === (row.lead > 0)).length / list.length)} % of ${list.length}`;
  return { sameMoney: right(rows.filter(row => row.even)), all: right(rows), clear: right(rows.filter(row => Math.abs(row.lead) > 0.3)), whenSure: right(rows.filter(row => row.said > 1.4 || row.said < 1 / 1.4)) };
}

// --- Units ---

function listUnits(units) {
  print('type             price tech  from minute  needs');
  for (const { type, cost, tech, upgrade, from, also, armed, flies } of units) {
    print([type.padEnd(16), String(cost).padStart(5), String(tech).padStart(4), String(SINCE[type] ?? '-').padStart(12), ' ', from + (upgrade ? ' upgraded' : ''), also.length > 0 ? `and ${also.join(' or ')}` : '', flies ? '(flies)' : armed ? '' : '(unarmed)'].join(' '));
  }
}

// --- Processes ---

/** Each opens the map once; fights are dealt out in a fixed order, so the same question gets the same answer. */
async function openPool(size) {
  const dir = mkdtempSync(resolve(os.tmpdir(), 'armies-')), code = resolve(dir, 'armies.mjs');
  await bundleBattleCode(resolve(root, 'tools/battle/armies.ts'), code);
  const workers = Array.from({ length: size }, () => fork(here, ['work', code], { serialization: 'advanced' }));
  const ask = (worker, message) => new Promise((done, fail) => {
    const gone = exit => fail(new Error(`a worker ended with code ${exit}`));
    worker.once('exit', gone);
    worker.once('message', answer => { worker.off('exit', gone); done(answer); });
    worker.send(message);
  });
  return {
    ask: message => ask(workers[0], message),
    async run(fights) {
      const answers = await Promise.all(workers.map((worker, w) => ask(worker, fights.filter((_, i) => i % size === w))));
      return fights.map((_, i) => answers[i % size][Math.floor(i / size)]);
    },
    close() { for (const worker of workers) { worker.removeAllListeners('exit'); worker.kill(); } rmSync(dir, { recursive: true }); },
  };
}
