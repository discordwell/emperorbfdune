/**
 * Holds the engine in Rust against the one in TypeScript: both play the same battle side by side in one process, and after each
 * system of each step every number that it leaves behind has to be the same. Says the first one that is not.
 *   node tools/battle/judge.mjs [melee:1000 | march:1000 | zoo:300 | 0 to 7 | NAME OF A MISSION] [steps] [seed]
 * `zoo`: every unit and building of rules.txt at once, and what rarely happens in a battle happens all the time (zoo.ts).
 * Battles 0 to 7 are those of same.mjs, with a person who gives orders all the time. With EVERY=10 it looks only in each tenth step,
 * for long battles; with SPOIL=100 something is changed in Rust's battle in step 100, to see that the judge finds it.
 */
import { loadBattleCode, root } from './bundle.mjs';
import { resolve } from 'node:path';
import { BATTLES } from './battles.mjs';

const print = console.log.bind(console);
const [what = 'melee:500', steps = '500', seed = '1'] = process.argv.slice(2);

async function open(engine) {
  process.env.ENGINE = engine;
  const code = await loadBattleCode(resolve(root, 'tools/battle/judge.ts'));
  const [kind, count] = what.split(':');
  if (kind === 'melee' || kind === 'march' || kind === 'zoo') {
    const ctx = await code.createBattle(root, { map: 'M29', seed: +seed, unitCap: 1000, person: 'AT', players: ['HK', 'OR', 'AT', 'HK'].map(prefix => ({ prefix, difficulty: 'hard' })) });
    return { code, ctx, act: kind === 'zoo' ? code.zoo(ctx, +(count ?? 300), +seed) : code[kind](ctx, +(count ?? 500)) };
  }
  const setup = BATTLES[what] ?? what, ctx = await code.openBattle(root, setup);
  return { code, ctx, act: setup.person || setup === what ? code.restlessPerson(ctx, setup.seed ?? +seed) : () => {} };
}

/** Calls `look` after each system and at the end of the step. */
function watch({ ctx }, look) {
  for (const name of ['movement', 'combatSystem', 'harvestSystem']) {
    const system = ctx[name], update = system.update;
    system.update = function (...args) { update.apply(this, args); if (ctx.game.getTickCount() % EVERY === 0) look(name); };
  }
}

const EVERY = Number(process.env.EVERY ?? 1), SPOIL = Number(process.env.SPOIL ?? -1);
const old = await open('old'), rust = await open('rust'), seen = new Map();
let found = 0, compared = 0;
old.code.listen(); rust.code.listen();
/** The ways are large and change with movement alone: they are looked at after it. */
const looks = ({ code, ctx }, system) => system === 'movement' ? [...code.looks(ctx), ...code.looksOfWays(ctx)] : code.looks(ctx);
watch(old, name => seen.set(name, looks(old, name)));
watch(rust, name => compare(name));

function compare(system) {
  if (found) return;
  const there = seen.get(system), here = looks(rust, system), step = rust.ctx.game.getTickCount();
  there.forEach(({ name, by, numbers: a }, i) => {
    const { numbers: b } = here[i];
    compared += a.length;
    if (found >= 8) return;
    let at = -1;
    at = differs(a, b, 0);
    if (at < 0) return;
    let others = 0;
    for (let k = differs(a, b, at + 1); k >= 0; k = differs(a, b, k + 1)) others++;
    found++;
    print(`step ${step}, after ${system}: ${name}[${at}]${by === 'entity' ? ` (${old.code.nameOf(old.ctx, at)})` : ''} is ${a[at]} in TypeScript and ${b[at]} in Rust, and ${others} others`);
  });
}

/** The first place from `k` on where they are not equal, or -1. 0 and -0 are, and so are two NaN. */
function differs(a, b, k) {
  for (const end = Math.max(a.length, b.length); k < end; k++) if (a[k] !== b[k] && !(a[k] !== a[k] && b[k] !== b[k])) return k;
  return -1;
}

const spent = { old: 0, rust: 0 }, clock = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
for (let n = 0; n < +steps && !found; n++) {
  old.act(); rust.act();
  let t = clock();
  old.code.step(old.ctx);
  spent.old += clock() - t;
  const isLookedAt = n % EVERY === 0;
  if (isLookedAt) seen.set('step', old.code.looks(old.ctx));
  if (n === SPOIL) rust.ctx.combatSystem.fighters.claimed[7] += 0.001;
  t = clock();
  rust.code.step(rust.ctx);
  spent.rust += clock() - t;
  if (isLookedAt) compare('step');
}
if (!found) print(`${what}: the same for ${steps} steps, ${(compared / 1e6).toFixed(0)} million numbers (check ${rust.code.hashGame(rust.ctx)})`);
process.exit(found ? 1 : 0);
