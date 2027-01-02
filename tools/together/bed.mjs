/**
 * Two friends against the computer: the menu of one pauses for both, the other goes on; then both leave with 'Exit game' and
 * both come back, one from the quiet page and one from the main menu: PORT=8080 node tools/together/bed.mjs [FOLDER for pictures]
 */
import { begun, compare, look, meet, picture, wait } from './meet.mjs';
const folder = process.argv[2], t0 = Date.now(), say = (...words) => console.log(((Date.now() - t0) / 1000).toFixed(1).padStart(5), ...words);
const names = ['Anna', 'Ben'];
const room = await meet({ prepare: ({ i, context }) => context.addInitScript(name => localStorage.setItem('ebfd_room', JSON.stringify({ name })), names[i]) });
const { all } = room, [anna, ben] = all, problems = [];
const check = (what, isSo) => { say(isSo ? 'ok  ' : 'FAIL', what); if (!isSo) problems.push(what); };
const steps = async () => (await look(all)).map(one => one.step);
const standsStill = async () => { const before = await steps(); await wait(1500); const now = await steps(); return now.every((step, i) => step === before[i]); };
const until = async (test, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) if (await test()) return true; return false; };
const reads = (one, text) => one.page.evaluate(words => document.body.innerText.toLowerCase().includes(words.toLowerCase()), text).catch(() => false); // while it loads itself anew
try {
  await anna.page.waitForFunction(() => document.querySelector('.room .start')?.disabled === false);
  await wait(1500); // his name and his house come after him, and each change ends the countdown
  await anna.page.evaluate(() => room.ask({ do: 'begin' }));
  await begun(all, say);
  await wait(3000);
  await anna.page.keyboard.press('Escape');
  check('the menu of one stops the battle for both', await until(standsStill));
  check('Ben reads who has paused', await until(() => reads(ben, 'Anna')));
  if (folder) await picture(ben, `${folder}/paused-by-friend.png`);
  await ben.page.keyboard.press('Escape');
  await ben.page.locator('[data-page=pause]').waitFor();
  if (folder) await picture(ben, `${folder}/menu-of-friend.png`);
  await ben.page.locator('[data-page=pause]').getByRole('button', { name: 'Resume' }).click();
  check('he goes on for both', await until(async () => !await standsStill()));
  await wait(4000);
  const left = await steps();
  for (const one of all) { if (!await one.page.locator('[data-page=pause]').isVisible()) await one.page.keyboard.press('Escape'); }
  await wait(500);
  await anna.page.getByRole('button', { name: 'Exit game' }).click();
  await wait(2500);
  await ben.page.getByRole('button', { name: 'Exit game' }).click();
  check('both read that they can close the tab', await until(async () => await reads(anna, 'You can close this tab') && await reads(ben, 'You can close this tab')));
  say('left at', left.join(' and '));
  await wait(6000);
  await anna.page.getByRole('button', { name: 'Back to the game' }).click();
  await ben.page.goto(ben.site);
  await ben.page.getByRole('button', { name: 'Back to the battle' }).click();
  await begun(all, say, 60);
  const back = await steps();
  check(`the battle goes on where it was (${back.join(' and ')})`, back.every(step => step >= Math.min(...left) - 30));
  await wait(8000);
  const now = await look(all), same = await compare(all);
  say(now.map(one => JSON.stringify(one)).join('\n      '));
  check(`both have the same battle (${same.compared} numbers compared)`, same.compared > 2 && same.wrongInAll === 0);
} catch (error) { problems.push(String(error).slice(0, 400)); say('stopped:', String(error).slice(0, 400)); if (folder) for (const one of all) await picture(one, `${folder}/stopped-${one.i}.png`).catch(() => {}); }
for (const { i, errors } of all) if (errors.length) say(names[i], errors.slice(0, 4));
await room.close();
process.exit(problems.length ? 1 : 0);
