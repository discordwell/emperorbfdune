/**
 * Two armies meet: who wins, how long it takes, what is left, who destroyed what. One line of JSON on stdout, progress on stderr.
 *   node tools/battle/armies.mjs fight "ATInfantry 20, ATMinotaurus 2" lead "ORMortar 15, ORChemical 20" hold
 *   node tools/battle/armies.mjs fight "6000: ATInfantry 1, ATMinotaurus 2" lead "6000: ORMortar 1, ORChemical 1" lead --fights 64
 *   node tools/battle/armies.mjs search OR 6000 --against "6000: ATInfantry 1, ATMinotaurus 2" --does lead --they lead --minute 8
 *   node tools/battle/armies.mjs units OR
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
import { mkdtempSync, rmSync } from 'node:fs';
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
  process.on('message', fights => process.send(fights === 'units' ? field.units() : fights.map(fight => field.fight(fight))));
} else {
  const [task, ...rest] = process.argv.slice(2), { words, options } = read(rest);
  const pool = await openPool(Math.min(4, +options.workers));
  try {
    const units = new Map((await pool.ask('units')).map(unit => [unit.type, unit]));
    if (task === 'units') listUnits([...units.values()].filter(unit => words.length === 0 || words.includes(unit.house)));
    else if (task === 'fight') print(JSON.stringify(await meet(pool, units, words, options)));
    else if (task === 'search') print(JSON.stringify(await search(pool, units, words, options)));
    else throw new Error('fight, search or units? See the head of tools/battle/armies.mjs');
  } finally {
    pool.close();
  }
}

// --- What was asked for ---

function read(args) {
  const words = [], options = {
    ground: 'sand,rock,gap,ramp', seed: '1', seconds: '180', scouts: '1', workers: '4', fights: '', each: false,
    against: [], does: 'lead', they: 'lead', minute: '', tech: '8', upgraded: 'yes', with: '', only: '', without: '',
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
