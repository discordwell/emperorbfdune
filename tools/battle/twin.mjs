/**
 * The twin of a battle (src/twin) without a page: one process plays the rules and packs a packet after each step, another one reads them.
 *   node tools/battle/twin.mjs [minutes] [battle ...]     is the twin the same as the rules? Battles as in same.mjs, or missions by their names
 *   node tools/battle/twin.mjs --cost [200,1000,5000]     what packing and reading cost with so many units in one melee: processor time
 */
import { loadBattleCode, root } from './bundle.mjs';
import { BATTLES } from './battles.mjs';
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Steps between two pauses with orders in them */
const PAUSE = 400;
const file = fileURLToPath(import.meta.url), print = console.log.bind(console);
/** The clock of the processor is coarse: only the sum of many is right. */
const mean = list => list.reduce((sum, ms) => sum + ms, 0) / list.length;
const spent = before => { const { user, system } = process.threadCpuUsage(before); return (user + system) / 1000; };
if (process.argv[1] === file) {
  const args = process.argv.slice(2);
  if (args[0] === 'rules') await rules(...args.slice(1));
  else if (args[0] === 'page') await page();
  else {
    const isCost = args[0] === '--cost';
    if (isCost) args.shift();
    const minutes = !isCost && args[0] > 0 ? Number(args.shift()) : 10;
    const list = isCost ? (args[0] ?? '200,1000,5000').split(',') : args.length > 0 ? args : Object.keys(BATTLES);
    let bad = 0;
    for (const one of list) bad += await run(isCost ? ['cost', one, 400] : ['same', one, minutes * 1500]);
    process.exit(bad ? 1 : 0);
  }
}

function run(args) {
  return new Promise(done => fork(file, ['rules', ...args.map(String)], { serialization: 'advanced' }).on('exit', code => done(code ? 1 : 0)));
}

async function rules(what, which, steps) {
  const code = await loadBattleCode(resolve(root, 'tools/battle/twin.ts'));
  const { openBattle, createBattle, restlessPerson, melee, step, Packer, beginningOf, lookAt } = code;
  const isCost = what === 'cost';
  const ctx = isCost ? await createBattle(root, { map: 'M29', seed: 1, unitCap: 1000, person: 'AT', players: ['HK', 'OR', 'AT', 'HK'].map(prefix => ({ prefix, difficulty: 'hard' })) })
    : await openBattle(root, BATTLES[which] ?? which);
  const act = isCost ? melee(ctx, +which) : restlessPerson(ctx, 5), packer = new Packer(ctx), packs = [];
  const other = fork(file, ['page'], { serialization: 'advanced' });
  const answers = [];
  let wake = () => {};
  other.on('message', message => { answers.push(message); wake(); });
  const tell = message => new Promise(done => other.send(message, done));
  const next = async () => { while (answers.length === 0) await new Promise(go => { wake = go; }); return answers.shift(); };
  const copy = ({ memory, fresh }) => ({ memory: new Uint8Array(memory).slice(), fresh });
  let memory;
  const pack = () => {
    const { game } = ctx, before = process.threadCpuUsage(), packet = packer.pack({ step: game.done, hasBegun: game.done < game.getTickCount(), due: 0, every: 40 }, memory);
    packs.push(spent(before));
    memory = packet.memory;
    return packet;
  };
  await tell({ setup: ctx.setup, ...beginningOf(ctx), packet: copy(pack()) });
  packer.asked = new Set(await next());
  let bad = 0, size = 0, looks = 0;
  const send = async isLookedAt => {
    const packet = copy(pack()), look = isLookedAt ? lookAt(ctx) : null;
    size += packet.memory.length;
    await tell({ packet, look });
    if (!look) return;
    looks++;
    const wrong = await next();
    for (const line of wrong.slice(0, 8)) print(`battle ${which}: ${line}`);
    if (wrong.length > 0) bad++;
  };
  for (let n = 1; n <= +steps && bad < 3; n++) {
    act();
    // A pause: what is ordered in it begins the next step, and the rest of that waits
    if (!isCost && n % PAUSE === 0) for (let i = 0; i < 25; i++) { act(); if (ctx.game.beginAsked()) await send(true); }
    step(ctx);
    await send(!isCost && n % 125 === 0);
  }
  await tell({ end: true });
  const { takes, tells } = await next();
  if (isCost) print(`${which} units: packed in ${mean(packs.slice(100)).toFixed(2)} ms, read in ${mean(takes.slice(100)).toFixed(2)} ms, ${Math.round(size / +steps / 1024)} KB`);
  else print(`battle ${which}: ${bad ? 'DIFFERS' : 'the same'} in ${looks} looks, ${ctx.game.getTickCount()} steps, ${tells} events told`);
  other.disconnect();
  process.exit(bad ? 1 : 0);
}

async function page() {
  const code = await loadBattleCode(resolve(root, 'tools/battle/twin.ts')), { EventBus, openTwin, fillTwin, lookAt, differ, whenOf } = code;
  // What the picture, the messages and the sounds ask for, and nothing of what only the rules hear
  const asked = ['unit:died', 'combat:fire', 'combat:impact', 'unit:damaged', 'special', 'production:complete', 'building:placed', 'building:completed', 'building:destroyed', 'unit:promoted', 'crate:dropped', 'crate:collected', 'worm:sign'];
  let ctx, unpacker, tells = 0;
  const takes = [];
  let before = Promise.resolve();
  process.on('message', message => { before = before.then(() => hear(message)); });
  async function hear({ setup, packet, look, end, ...beginning }) {
    if (end) { process.send({ takes, tells }, () => process.disconnect()); return; }
    const own = { memory: packet.memory.buffer.byteLength === packet.memory.length ? packet.memory.buffer : packet.memory.slice().buffer, fresh: packet.fresh };
    if (setup) {
      ctx = await openTwin(root, setup);
      unpacker = fillTwin(ctx, { ...beginning, packet: own });
      for (const name of asked) EventBus.on(name, () => { tells++; });
      process.send(asked);
      return;
    }
    const start = process.threadCpuUsage();
    const { step, hasBegun } = whenOf(own);
    ctx.game.follow(step, hasBegun, () => unpacker.apply(own));
    takes.push(spent(start));
    if (look) process.send(differ(lookAt(ctx), look));
  }
}
