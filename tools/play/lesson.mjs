/**
 * Plays the whole lesson in the page with mouse and keys, as its lines say: what is selected, where one looks and what is pressed has to
 * reach the rules, wherever they run.
 *   PORT=8080 node tools/play/lesson.mjs [engine]      worker (default), page or old
 */
import { launch } from './browser.mjs';

const [engine = 'worker'] = process.argv.slice(2);
const browser = await launch(), page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 300)); });
page.on('pageerror', error => errors.push(String(error.stack ?? error).slice(0, 400)));
await page.goto(`http://localhost:${process.env.PORT ?? 8080}/?ui=2d&mission=ATTutorial&seed=2&engine=${engine}`);
await page.waitForFunction(() => window.game?.getTickCount() > 0 && !document.getElementById('loading-screen'), undefined, { timeout: 120_000 });
await page.evaluate(() => { ctx.scene.renderer.render = () => {}; });

const wait = ms => page.waitForTimeout(ms);
const now = () => page.evaluate(async () => {
  const { id, step } = await inRules(({ ctx }) => ({ id: ctx.mission.teacher.id, step: ctx.mission.teacher.step })), { teacher, end } = ctx.mission;
  return { id, step, asks: teacher.asks, over: end.decided, tick: game.getTickCount(), chosen: ctx.selectionManager.getSelectedEntities().length, mode: ctx.commandManager.getMode()?.kind, inHand: ctx.buildingPlacement.describe()?.typeName, ...teacher.now };
});
/** Brings a place into the picture and says where it is on the screen. */
const show = at => page.evaluate(async ({ x, z }) => {
  ctx.scene.snapTo(x, z);
  await new Promise(done => setTimeout(done, 250));
  const v = ctx.scene.cameraTarget.clone().set(x, ctx.terrain.getHeightAt(x, z), z).project(ctx.scene.camera);
  return { x: (v.x + 1) / 2 * innerWidth, y: (1 - v.y) / 2 * innerHeight };
}, at);
const press = async (at, button = 'left') => { const { x, y } = await show(at); await page.mouse.move(x, y); await wait(60); await page.mouse.click(x, y, { button }); await wait(250); };
const beside = ({ x, z }) => ({ x: x + 3, z: z + 3 });
const buy = async (name, times = 1) => {
  const tile = page.locator(`#sidebar .tile[data-type="${name}"]`);
  if (!await tile.isVisible()) for (const tab of await page.locator('#sidebar [role=tab], #sidebar .tab').all()) { await tab.click(); await wait(250); if (await tile.isVisible()) break; }
  for (let i = 0; i < times; i++) { await tile.click(); await wait(80); }
};
const army = () => page.keyboard.press('F2');

/** Who was sent somewhere needs time to get there. */
let sent = { id: '', tick: 0 };
const send = async (at, where, button) => {
  if (sent.id === at.id && at.tick - sent.tick < 500) return;
  sent = { id: at.id, tick: at.tick };
  await press(where, button);
};

const began = new Map();
for (let turn = 0; turn < 900; turn++) {
  const at = await now();
  if (at.over) break;
  if (!began.has(at.id)) { began.set(at.id, at.tick); console.log(`${String(at.tick).padStart(6)}  ${at.id}: ${at.text}`); }
  else if (at.tick - began.get(at.id) > 1500 && turn % 40 === 0) console.log(`${String(at.tick).padStart(6)}    still ${at.id}: ${at.count ?? ''}, ${at.chosen} chosen, ${at.asks ? 'asks' : 'scene'}, hand ${at.mode ?? at.inHand ?? 'empty'}, ${at.text.slice(0, 90)}`);
  if (!at.asks) { await page.mouse.click(640, 300); await wait(150); continue; } // a scene: seen enough of it
  await page.evaluate(() => { if (game.getSpeed() !== 3) game.setSpeed(3); });
  const { text, mark, press: button } = at;
  // The click that ended the scene may have chosen somebody else
  if (at.id === 'post' && at.chosen < 6) { await army(); await wait(300); continue; }
  if (at.id === 'look') { await page.keyboard.down('ArrowRight'); await wait(900); await page.keyboard.up('ArrowRight'); }
  else if (button?.act === 'settle') await page.keyboard.press('d');
  else if (button?.act) await page.locator(`#lower [data-act="${button.act}"]`).click();
  else if (/under the arrow to place/.test(text) && mark) await press(mark);
  else if (button?.build) await buy(button.build, /times/.test(text) ? 5 : 1);
  else if (/press A/.test(text) && at.chosen && at.mode !== 'attackMove' && !(sent.id === at.id && at.tick - sent.tick < 500)) { await page.keyboard.press('a'); await wait(150); if (mark) await send(at, beside(mark)); }
  else if (at.mode === 'attackMove' && mark) await send(at, beside(mark));
  else if (/drag a box|press F2/.test(text)) await army();
  else if (/^(Right click|Click under)|Now right click|Right click beside/.test(text) && at.chosen && mark) await send(at, at.id === 'harvester' ? mark : beside(mark), 'right');
  else if (/Click (the|it|your)|The packed yard|He is on his way/.test(text) && mark) { if (!/on its way|on his way/.test(text)) await press(mark); }
  await wait(350);
}
const end = await now();
console.log(`${engine}: ${end.over === 'won' ? 'the lesson is learnt' : `STUCK at ${end.id}: ${end.text}`}, ${began.size} steps, ${end.tick} ticks`);
for (const error of new Set(errors)) console.log('ERROR', error);
await page.screenshot({ path: process.env.SHOT ?? '/dev/null', type: 'png' }).catch(() => {});
await browser.close();
process.exit(end.over === 'won' && errors.length === 0 ? 0 : 1);
