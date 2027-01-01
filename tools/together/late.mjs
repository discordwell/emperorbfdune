/** A third one opens the link while two are fighting: he watches, and after the battle he is in the room. PORT=8101 node tools/together/late.mjs [FOLDER for pictures] */
import { begun, compare, look, meet, open, picture, wait } from './meet.mjs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('@playwright/test');
const t0 = Date.now(), say = (...words) => console.log(((Date.now() - t0) / 1000).toFixed(0), ...words), folder = process.argv[2];
const { all, code, close } = await meet();
try {
  await all[1].page.getByRole('button', { name: 'Begin' }).click();
  await begun(all, say);
  await wait(4000);
  const { all: [late], close: end } = await meet({ people: 1, code });
  all.push(late);
  await late.page.waitForFunction(() => window.ctx?.game.getTickCount() > 5 && room.battle.behind < 75);
  await wait(4000);
  say('the third one is there:', JSON.stringify((await look(all)).map(({ step, behind, states }) => ({ step, behind, states }))), await late.page.evaluate(() => JSON.stringify({ side: room.battle.mySide, fog: ctx.fogOfWar.isEnabled(), observing: document.body.classList.contains('observing'), line: document.getElementById('feed').innerText.slice(0, 80) })));
  if (folder) await picture(late, `${folder}/late.png`);
  await late.page.evaluate(() => ctx.orders.give({ type: 'giveUp' }));
  await wait(1000);
  say('checks', JSON.stringify(await compare(all)));
  await all[0].page.evaluate(() => ctx.orders.give({ type: 'giveUp' }));
  await all[1].page.evaluate(() => ctx.orders.give({ type: 'giveUp' }));
  await late.page.locator('[data-page=result]').waitFor({ timeout: 40000 });
  await wait(1000);
  say('result:', (await late.page.locator('[data-page=result] header').innerText()).replace(/\n/g, ' / '), '|', (await all[0].page.locator('[data-page=result] header').innerText()).replace(/\n/g, ' / '));
  say('in the room now:', await all[0].page.evaluate(() => JSON.stringify(room.state.people.map(({ id, isHere }) => ({ id, isHere })))));
  await end();
} catch (error) { say(String(error.stack).slice(0, 700)); }
for (const { i, errors } of all) console.log(i, errors.filter(text => !/parallel_shader/.test(text)).slice(0, 6));
await close();
process.exit();
