/**
 * A whole battle of several people from the link to the page of the result, played by plain scripts:
 *   node tools/together/whole.mjs [--people=2] [--mode=together|against] [--strength=easy] [--computers=1] [--speed=3] [--minutes=8]
 *     [--bad] [--trouble] [--relay] [--shots=FOLDER]
 * --bad: 200 ms there and back, one packet in twenty lost. --trouble: now and then somebody's plug is pulled or a page loaded anew.
 */
import { readFileSync } from 'node:fs';
import { begun, compare, look, meet, open, picture, wait } from './meet.mjs';
import { lines } from './lines.mjs';
const flag = (name, otherwise) => { const arg = process.argv.find(one => one === `--${name}` || one.startsWith(`--${name}=`)); return arg === undefined ? otherwise : arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : true; };
const people = Number(flag('people', 2)), speed = Number(flag('speed', 3)), minutes = Number(flag('minutes', 8)), shots = flag('shots', null);
const BAD = { delay: 50, jitter: 10, loss: 2.5 };
const t0 = Date.now(), since = () => (Date.now() - t0) / 1000, say = (...words) => console.log(since().toFixed(0).padStart(4), ...words);
const nets = flag('bad', false) ? await lines(people, { delay: 1 }, { net: Number(process.env.NET ?? 80), noDirect: flag('relay', false) }) : null;
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void Promise.resolve(nets?.close()).then(() => process.exit(1)));
const script = readFileSync(new URL('player.js', import.meta.url), 'utf8');
const play = async one => { await one.page.evaluate(script); await one.page.evaluate(() => playPlainly()); };
let met;
try {
  met = await meet({ people, ...nets ? { browsers: nets.browsers, address: nets.site } : {} });
  const { all, code } = met, first = all[0].page, ask = change => first.evaluate(change => room.ask(change), change);
  await ask({ do: 'mode', mode: flag('mode', 'together') });
  for (let i = 1; i < Number(flag('computers', 1)); i++) await ask({ do: 'addComputer' });
  if (flag('mode', 'together') === 'against' && !Number(flag('computers', 1))) for (const side of await first.evaluate(() => room.state.sides.filter(side => side.person === null).map(({ id }) => id))) await ask({ do: 'removeComputer', side });
  for (const side of await first.evaluate(() => room.state.sides.filter(side => side.person === null).map(({ id }) => id))) await ask({ do: 'side', side, to: { strength: flag('strength', 'easy') } });
  await wait(500);
  if (shots) await first.screenshot({ path: `${shots}/whole-room.png` });
  await all[people - 1].page.getByRole('button', { name: 'Begin' }).click();
  await begun(all, say);
  say('the battle runs:', await first.evaluate(() => ctx.sides.map(({ prefix, person, team, difficulty }) => `${prefix} ${person ?? difficulty} ${team ?? ''}`).join(', ')));
  if (nets) for (let i = 0; i < people; i++) nets.set(i, BAD);
  await first.evaluate(speed => ctx.game.setSpeed(speed), speed);
  for (const one of all) await play(one);
  let trouble = 30, turn = 0, isOver = false;
  while (!isOver && since() < minutes * 60) {
    await wait(5000);
    const now = await look(all);
    isOver = now.every(({ outcome }) => outcome);
    if (Math.round(since() / 5) % 6 === 0 || isOver) say(now.map(({ step, leads, behind, trip, units, differed, states, outcome }) => `${step}${leads ? '*' : ''} -${behind} ${trip}ms ${units} d${differed} s${states} ${outcome ?? ''}`).join(' | '));
    if (shots && !isOver && since() > 60 && !met.shot) { met.shot = true; for (const one of all) await picture(one, `${shots}/whole-battle-${one.i}.png`); }
    if (flag('trouble', false) && !isOver && since() > trouble + 60) {
      trouble = since();
      const who = all[turn++ % people];
      if (nets && turn % 3 === 1) { say(`the plug of ${who.i} is pulled for 10 s`); nets.cut(who.i, true); await wait(10000); nets.cut(who.i, false); }
      else { say(`${who.i} loads his page anew`); await who.page.reload(); await who.page.waitForFunction(() => window.ctx?.game.getTickCount() > 5 && window.room.battle.behind < 75); await play(who); say(`${who.i} is back`); }
    }
  }
  say('checks', JSON.stringify(await compare(all)), 'orders', JSON.stringify(await Promise.all(all.map(({ page }) => page.evaluate(() => [ctx.orders.record.length, ordersGiven()])))));
  await wait(5000);
  for (const { i, page } of all) {
    say(i, (await page.locator('[data-page=result]').innerText({ timeout: 15000 }).catch(() => 'no result page')).split('\n').slice(0, 3).join(' / '));
    if (shots) await page.screenshot({ path: `${shots}/whole-result-${i}.png` });
  }
  if (isOver) {
    for (const { page } of all) await page.getByRole('button', { name: 'Back to the room' }).click();
    await wait(6000);
    for (const { i, page } of all) say(i, 'in the room again:', await page.evaluate(() => JSON.stringify({ people: room.state.people, begins: room.state.begins })).catch(error => String(error).slice(0, 200)));
  }
} catch (error) { say(String(error.stack).slice(0, 900)); }
for (const { i, errors } of met?.all ?? []) console.log(i, [...new Set(errors)].filter(text => !/parallel_shader|network error/.test(text)).slice(0, 8));
await met?.close().catch(() => {});
await nets?.close();
process.exit();
