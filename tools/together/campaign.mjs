/**
 * Two people play some missions of one campaign one after the other, from its map: the first has the campaign and answers
 * its screens, the second came with the link, and both give orders to the one army.
 *   PORT=8080 node tools/together/campaign.mjs [--house=AT] [--seed=5] [--difficulty=easy] [--missions=3] [--speed=3] [--minutes=25]
 *     [--steps=3000] [--bad] [--guest] [--owner] [--stuck] [--repairs] [--shots=FOLDER] [--phase=13] [--hands=8]
 * --steps: after so many steps an order of this tool wins the battle; left out, the two play it to its end.
 * --bad: 200 ms there and back, one packet in twenty lost (Linux, sudo). --guest, --owner: he loads his page anew in the middle of each mission.
 * --stuck: both pages do nothing for up to seven seconds again and again, so that the lead changes hands; it says who asked for which state.
 * --repairs: whoever follows takes the state of the other every three seconds, as if he had been too late.
 * --phase: the campaign stands there already: 10 the Heighliner, 11 the attack on the home world, 12 the enemy's, 13 the last battle. --hands: both look at the battle once in so many seconds, as tools/missions/play.ts has it.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { look, meet, picture, wait } from './meet.mjs';
import { lines } from './lines.mjs';
const esbuild = createRequire(import.meta.url)('esbuild');
const flag = (name, otherwise) => { const arg = process.argv.find(one => one === `--${name}` || one.startsWith(`--${name}=`)); return arg === undefined ? otherwise : arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : true; };
const missions = Number(flag('missions', 3)), speed = Number(flag('speed', 3)), shots = flag('shots', null), house = flag('house', 'AT');
const t0 = Date.now(), since = () => (Date.now() - t0) / 1000, say = (...words) => console.log(since().toFixed(0).padStart(4), ...words);

/** The page with the robot of tools/missions in it, which must work on the same modules */
const root = fileURLToPath(new URL('../..', import.meta.url));
const bundle = async contents => (await esbuild.build({ stdin: { contents, resolveDir: root, loader: 'ts' }, bundle: true, write: false, outdir: 'out', format: 'esm', target: 'es2022', loader: { '.wasm': 'binary' }, define: { 'process.env.NODE_ENV': '"development"', BUILT: '1' } })).outputFiles.find(({ path }) => path.endsWith('.js')).text;
const game = await bundle(`
  import './src/index'; import { Robot } from './tools/missions/robot'; import { EventBus } from './src/core/EventBus';
  // It thinks in each 25th step, and the page tells of several steps at once
  Object.assign(window, { playWell: () => {
    let now = 0; const clock = Object.create(ctx.game, { getTickCount: { value: () => now } }), robot = new Robot(Object.create(ctx, { game: { value: clock } }), { hands: ${Number(flag('hands', 1))} });
    EventBus.on('game:tick', ({ tick }) => { if (tick - now >= 25 && !ctx.mission.end.decided) { now = tick - tick % 25; robot.think(); } });
    // An order that only this tool knows: --steps. The rules run in their worker
    void window.inRules(({ ctx }) => {
      const kind = Object.getPrototypeOf(ctx.commands), { execute } = kind;
      kind.execute = function (order) { if (order.type === 'win') ctx.mission.end.win(ctx); else execute.call(this, order); };
    });
  } });`);
const begin = await bundle(`import { startCampaign } from './src/campaign/CampaignFlow'; window.begin = startCampaign;`);

const BAD = { delay: 50, jitter: 10, loss: 2.5 }, code = `campaign-try-${Math.random().toString(36).slice(2, 10)}`;
const nets = flag('bad', false) ? await lines(2, { delay: 1 }, { net: Number(process.env.NET ?? 83) }) : null;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void Promise.resolve(nets?.close()).then(() => process.exit(1)));

async function prepare(one) {
  // Nobody looks: the battle has a clock of its own, and a picture now and then is enough
  await one.context.addInitScript(() => { const ask = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = run => window.draws ? ask(run) : setTimeout(() => run(performance.now()), window.ctx?.game.getTickCount() > 5 ? 3000 : 100); });
  await one.context.route('**/dist/game.js*', route => route.fulfill({ contentType: 'text/javascript', body: game }));
  await one.context.route('**/blank', route => route.fulfill({ contentType: 'text/html', body: `<script type="module">${begin}</script>` }));
  const page = await one.context.newPage();
  await page.goto(`${one.site}/blank`);
  await page.waitForFunction(() => window.begin);
  // The second one has a campaign of his own, which nobody may touch
  await page.evaluate(([i, house, difficulty, seed, code, phase]) => {
    window.begin(i ? 'OR' : house, difficulty, seed);
    if (!i && phase) {
      const kept = JSON.parse(localStorage.getItem('ebfd_campaign'));
      Object.assign(kept.rules, { phase, tech: 7, target: house === 'OR' ? 'AT' : 'OR', stages: [{ kind: 'mission' }] });
      localStorage.setItem('ebfd_campaign', JSON.stringify(kept));
    }
    localStorage.setItem('ebfd_room', JSON.stringify({ name: i ? 'Ben' : 'Anna' }));
    if (i) return;
    localStorage.setItem(`ebfd_room_${code}`, 'anna');
    localStorage.setItem('ebfd_campaign_room', JSON.stringify({ code, key: 'anna', battle: null }));
  }, [one.i, house, flag('difficulty', 'easy'), Number(flag('seed', 5)), code, Number(flag('phase', 0))]);
  one.own = await page.evaluate(() => localStorage.getItem('ebfd_campaign'));
  await page.close();
}

const shown = page => page.evaluate(() => [...document.querySelectorAll('.cg .guest-line, .cg h1, .cg h2, .cg .company')].map(one => one.textContent).join(' | ')).catch(() => '');
/** Presses what leads to the next battle, until it is there for both. */
async function toBattle(anna, ben, seconds = 180) {
  const seen = ['', ''];
  let told = since();
  for (const until = since() + seconds; since() < until; await wait(400)) {
    if ((await Promise.all([anna, ben].map(({ page }) => page.evaluate(() => (window.ctx?.game.getTickCount() ?? 0) > 5).catch(() => false)))).every(Boolean)) return;
    for (const [i, { page }] of [anna, ben].entries()) { const now = await shown(page); if (now && now !== seen[i]) say(i ? '     Ben ' : 'Anna ', seen[i] = now); }
    if (since() - told > 8) { told = since(); say('not yet:', (await look([anna, ben])).map(one => JSON.stringify(one)).join(' ').slice(0, 500)); }
    await ben.page.evaluate(() => document.querySelector('.film') && window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))).catch(() => {});
    await anna.page.evaluate(() => {
      if (document.querySelector('.film')) { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return; }
      const go = document.querySelector('.cg .panels .btn.go'), land = document.querySelector('.cg .arrakis .land.use');
      if (go) go.click(); else if (document.querySelector('.cg .war') && land) land.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }).catch(() => {});
  }
  throw new Error('No battle begins');
}

/** In the page: it stands still now and then, and writes down what became of states and of the lead. */
function stick(seed) {
  const battle = window.room.battle, notes = window.notes = [];
  for (const name of ['wantState', 'putState', 'giveState', 'leaderChanged']) {
    const method = battle[name];
    battle[name] = function (what) { notes.push(`${name} ${typeof what === 'object' ? what?.step : what ?? ''} at ${ctx.game.given}/${battle.turns.known} led by ${battle.leader}`); return method.call(this, what); };
  }
  let chance = seed * 7919;
  const next = () => { chance = (chance * 48271) % 2147483647; return chance / 2147483647; };
  const stop = () => { for (const until = performance.now() + 1000 + next() * 8000; performance.now() < until;); setTimeout(stop, 1500 + next() * 4000); };
  setTimeout(stop, 2000 + next() * 4000);
}

let met;
try {
  met = await meet({ code, prepare, ...nets ? { browsers: nets.browsers, address: nets.site } : {} });
  const [anna, ben] = met.all;
  for (let mission = 1; mission <= missions; mission++) {
    await toBattle(anna, ben);
    const checks = [new Map(), new Map()], began = since();
    const gather = () => Promise.all([anna, ben].map(async ({ page }, i) => {
      const now = await page.evaluate(() => window.ctx?.checks ?? []).catch(() => []);
      // Turns that did not count are gone from his list again
      if (now.length) for (const step of [...checks[i].keys()]) if (step >= now[0][0]) checks[i].delete(step);
      for (const [step, hash] of now) checks[i].set(step, hash);
    }));
    const play = async ({ page }) => page.evaluate(() => window.playWell());
    say(`mission ${mission}:`, await anna.page.evaluate(() => `${ctx.setup.battle.script} on ${ctx.setup.mapId}, seats ${JSON.stringify(room.battle.seats)}, sides ${ctx.sides.length}`));
    if (nets) for (const i of [0, 1]) nets.set(i, BAD);
    for (const one of [anna, ben]) await play(one);
    if (flag('stuck', false)) for (const { page, i } of [anna, ben]) await page.evaluate(stick, 1 + i);
    let hasReloaded = false, told = 0, isWon = false, looks = 0;
    for (;;) {
      await wait(1500);
      await gather();
      for (const { page, i } of [anna, ben]) for (const note of await page.evaluate(() => window.notes?.splice(0) ?? []).catch(() => [])) say(i, note);
      if (flag('repairs', false) && ++looks % 2 === 0) for (const { page } of [anna, ben]) await page.evaluate(() => { const { battle } = window.room; if (!battle.leads && !battle.isOver) { battle.stateAskedAt = -Infinity; battle.wantState('behind'); } }).catch(() => {});
      // A scene begins at the usual speed and gives back the one before it
      await ben.page.evaluate(speed => { if (window.ctx && ctx.game.getSpeed() !== speed) ctx.game.setSpeed(speed); }, speed).catch(() => {});
      const isOver = await Promise.all([anna, ben].map(({ page }) => page.evaluate(() => !window.ctx || !!window.room?.battle?.isOver).catch(() => true)));
      if (isOver.every(Boolean)) break;
      if (since() - told > 30) { told = since(); say((await look([anna, ben])).map(({ step, leads, behind, trip, units, differed, states }) => `${step}${leads ? '*' : ''} -${behind} ${trip}ms ${units} d${differed} s${states}`).join(' | ')); }
      if (shots && since() - began > 40 && !met.shot) { met.shot = true; for (const one of [anna, ben]) await picture(one, `${shots}/mission-${one.i}.png`); }
      if (!isWon && Math.max(...checks[0].keys(), 0) > Number(flag('steps', Infinity))) { isWon = true; await ben.page.evaluate(() => ctx.orders.give({ type: 'win', eids: [...window._ecsRefs.unitQuery(ctx.game.getWorld())].filter(eid => window._ecsRefs.Owner.playerId[eid] === 0) })); }
      const who = flag('guest', false) ? ben : flag('owner', false) ? anna : null;
      if (who && !hasReloaded && since() - began > 25) {
        hasReloaded = true;
        say(`${who.i ? 'Ben' : 'Anna'} loads the page anew`);
        await who.page.reload();
        await who.page.waitForFunction(() => window.ctx?.game.getTickCount() > 5 && window.room.battle.behind < 75, null, { timeout: 60000 }).catch(async error => {
          for (const { i, page } of [anna, ben]) say(i, await page.evaluate(() => { const r = window.room, c = r?.circle; return JSON.stringify({ page: document.body.innerText.slice(0, 80), ctx: !!window.ctx, me: c?.me, leader: c?.leader, term: c?.term, can: c?.canLead, alone: c?.leaderlessFor, others: c?.others, truth: !!r?.truth, patience: r?.patience, battle: r?.battle && { needs: r.battle.needs, hasState: r.battle.hasState, waits: r.battle.waitsForState, halt: r.battle.standing }, note: JSON.stringify(r?.noted ?? null).slice(0, 200) }); }).catch(String));
          throw error;
        });
        await play(who);
        say('and is back', JSON.stringify(await look([anna, ben])));
      }
      if (since() - began > Number(flag('minutes', 25)) * 60) { say('too long: the owner gives up'); await anna.page.evaluate(() => ctx.campaign.giveUp()); await wait(8000); }
    }
    const both = [...checks[0]].filter(([step]) => checks[1].has(step)), wrong = both.filter(([step, hash]) => checks[1].get(step) !== hash);
    say(`over after step ${Math.max(...checks[0].keys())}. Checks compared ${both.length}, different ${wrong.length}`, wrong.slice(0, 3).map(([step]) => step).join());
    await Promise.all([anna, ben].map(({ page }) => page.waitForFunction(() => document.querySelector('.cg .panels h1'), null, { timeout: 60000 })));
    await wait(3000);
    say('Anna ', await shown(anna.page)); say('     Ben ', await shown(ben.page));
    if (shots) for (const one of [anna, ben]) await picture(one, `${shots}/results-${mission}-${one.i}.png`);
  }
  say("Ben's own campaign is as it was:", await ben.page.evaluate(() => localStorage.getItem('ebfd_campaign')) === ben.own, '; Anna has', await anna.page.evaluate(() => { const { rules } = JSON.parse(localStorage.getItem('ebfd_campaign')); return `phase ${rules.phase}, battles ${rules.battles}, lost ${rules.lost}, stages ${rules.stages.map(({ kind }) => kind)}`; }));
} catch (error) { say(String(error.stack).slice(0, 900)); }
for (const { i, errors } of met?.all ?? []) console.log(i, [...new Set(errors)].filter(text => !/parallel_shader|network error|Film .* cannot/.test(text)).slice(0, 8));
await met?.close().catch(() => {});
await nets?.close();
process.exit();
