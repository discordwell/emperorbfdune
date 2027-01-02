/** Opens one room in several browsers without a window, and asks each about the battle. For the other tools here. */
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('@playwright/test');

const ARGS = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];
export const wait = ms => new Promise(done => setTimeout(done, ms));

/** Runs in the page before anything else. */
export function drawNothing() {
  window.draws = false;
  // The better looks paint some pictures once, such as the form of the ground. They would be empty here, and the ground black in a later picture
  if (!localStorage.getItem('ebfd_look')) localStorage.setItem('ebfd_look', 'original');
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced', 'drawRangeElements', 'clear']) {
    const draw = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...args) { if (window.draws) draw.apply(this, args); };
  }
}

/** `prepare`: done with each before he opens the link. `browsers`: one for each person, each in a network of its own (see lines.mjs); without them they are started here. */
export async function meet({ people = 2, address = `http://localhost:${process.env.PORT ?? 8080}`, addresses = [], code = `try-${Math.random().toString(36).slice(2, 10)}`, browsers = [], viewport = { width: 800, height: 500 }, noDirect = false, draws = false, prepare = async () => {} } = {}) {
  const all = [];
  for (let i = 0; i < people; i++) {
    const browser = browsers[i] ?? await chromium.launch({ args: ARGS });
    const context = await browser.newContext({ viewport });
    // Drawing without a graphics card takes nearly all of the time: nothing is drawn but for `picture`
    if (!draws) await context.addInitScript(drawNothing);
    // A browser without WebRTC, or one that is not allowed to use it
    if (noDirect) await context.addInitScript(() => { delete window.RTCPeerConnection; });
    const one = { i, browser, context, page: null, errors: [], site: addresses[i] ?? address };
    all.push(one);
    await prepare(one);
    await open(one, code);
  }
  return { code, all, close: () => Promise.all(all.map(({ browser }) => browser.close())) };
}

export async function open(one, code) {
  const page = one.page = await one.context.newPage();
  page.setDefaultTimeout(120000);
  page.on('console', message => { if (['error', 'warning'].includes(message.type()) && !/404|GPU stall|GL Driver/.test(message.text())) one.errors.push(message.text().slice(0, 300)); });
  page.on('pageerror', error => one.errors.push(`PAGE ${String(error.stack).slice(0, 500)}`));
  await page.goto(`${one.site}/?room=${code}`);
  await page.waitForFunction(() => window.room?.state);
}

export async function picture(one, path) {
  await one.page.evaluate(() => { window.draws = true; });
  await one.page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  await one.page.screenshot({ path, timeout: 60000 });
  await one.page.evaluate(() => { window.draws = false; });
}

/** How the battle stands for each of them */
export const look = all => Promise.all(all.map(({ page }) => page.evaluate(() => {
  const { battle } = window.room, ctx = window.ctx;
  if (!ctx) return { loaded: battle ? +battle.loadedOf(battle.me).toFixed(2) : null, people: window.room.state?.people.filter(person => person.isHere).length };
  const other = battle.seats.map(([id]) => id).find(id => id !== battle.me);
  return {
    step: ctx.game.getTickCount(), leads: battle.leads, cutOff: battle.isCutOff || undefined, behind: battle.behind, trip: Math.round(battle.roundTrip(other)), isDirect: window.room.circle.lines.get(other)?.isDirect,
    units: ctx.gameStats.unitsBuilt.join('/'), ...battle.counts, halt: JSON.stringify(battle.standing), outcome: ctx.victorySystem.getOutcome() === 'playing' ? undefined : ctx.victorySystem.getOutcome(),
  };
}).catch(error => ({ error: String(error).slice(0, 100) }))));

/** Waits until the battle runs for all of them, and says every five seconds how far they are. */
export async function begun(all, say, seconds = 60) {
  for (let t = 0; t < seconds * 5; t++) {
    const now = await look(all);
    if (now.every(one => one.step > 5)) return;
    if (t % 25 === 24) say('not yet:', now.map(one => JSON.stringify(one)).join(' '));
    await wait(200);
  }
  throw new Error('The battle does not begin');
}

/** The steps in which the numbers of any two differ. */
export async function compare(all) {
  const lists = await Promise.all(all.map(({ page }) => page.evaluate(() => window.ctx.checks)));
  const [first, ...others] = lists.map(list => new Map(list));
  let compared = 0;
  const wrong = [];
  for (const other of others) for (const [step, hash] of other) if (first.has(step)) { compared++; if (first.get(step) !== hash) wrong.push(step); }
  return { compared, wrong: wrong.slice(0, 5), wrongInAll: wrong.length };
}
