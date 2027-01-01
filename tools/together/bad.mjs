/**
 * Two people on a bad line, 200 ms there and back between them, one packet in twenty lost:
 *   node tools/together/bad.mjs play|cut|lid|reload|leader|both|gone|busy [--relay] [--seconds=20]
 * play: only the bad line. cut: the plug of the second one is pulled for a while. leader: the one who leads closes his page and
 * comes back. lid: the machine of the one who leads sleeps for 25 seconds. reload: the second one loads his page anew. both: both do so at the same time. gone: the second one goes, the first
 * does not wait, and a computer leads until he is back.
 * busy: both pages are stuck again and again, each for up to nine seconds, while both give orders. --relay: the two browsers cannot reach each other at all. NET=78 for a
 * second run at the same time.
 */
import { readFileSync } from 'node:fs';
import { begun, compare, look, meet, open, wait } from './meet.mjs';
import { lines } from './lines.mjs';
const args = process.argv.slice(2), what = args.find(arg => !arg.startsWith('--')) ?? 'play', noDirect = args.includes('--relay');
const seconds = Number(args.find(arg => arg.startsWith('--seconds='))?.slice(10) ?? 15);
const GOOD = { delay: 1 }, BAD = { delay: 50, jitter: 10, loss: 2.5 };
const t0 = Date.now(), say = (...words) => console.log(((Date.now() - t0) / 1000).toFixed(1), ...words);
const nets = await lines(2, GOOD, { noDirect, net: Number(process.env.NET ?? 77) });
// Ended from outside it still takes its networks down
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void nets.close().then(() => process.exit(1)));
const show = async all => say((await look(all)).map(one => JSON.stringify(one)).join('\n     '));
let room;
try {
  room = await meet({ browsers: nets.browsers, address: nets.site });
  const { all, code } = room;
  say('both in the room');
  await all[1].page.evaluate(() => room.ask({ do: 'begin' }));
  await begun(all, say);
  say('the battle runs');
  for (const i of [0, 1]) nets.set(i, BAD);
  await wait(3000);
  const leads = (await look(all)).findIndex(one => one.leads), other = 1 - leads, before = nets.bytes(other);
  await wait(what === 'busy' ? 2000 : seconds * 1000);
  await show(all);
  say('bytes a second, got and sent, of the one who follows:', nets.bytes(other).map((n, i) => Math.round((n - before[i]) / seconds)).join(' '));
  if (what === 'cut') {
    nets.cut(other, true);
    await wait(11000);
    say('11 s after the cut');
    await show(all);
    nets.cut(other, false);
    await wait(7000);
    say('7 s after it came back');
    await show(all);
  }
  if (what === 'lid') {
    nets.sleep(leads, true);
    await wait(12000);
    say('12 s after his lid was closed');
    await show([all[other]]);
    await wait(13000);
    nets.sleep(leads, false);
    await wait(9000);
    say('9 s after it was opened');
    await show(all);
  }
  if (what === 'reload' || what === 'leader') {
    const who = all[what === 'leader' ? leads : other], stays = all[what === 'leader' ? other : leads];
    await who.page.close({ runBeforeUnload: false });
    await wait(4000);
    say('he is gone for 4 s');
    await show([stays]);
    await open(who, code);
    await who.page.waitForFunction(() => window.ctx?.scene);
    await who.page.waitForFunction(() => window.room.battle.behind < 75);
    say('he is with the others again');
    await wait(5000);
    await show(all);
  }
  if (what === 'gone') {
    const who = all[other], stays = all[leads].page, led = () => stays.evaluate(() => JSON.stringify({ byPerson: room.battle.seats.map(([, side]) => ctx.leaders.isPerson(side)), halt: room.battle.standing }));
    await who.page.close({ runBeforeUnload: false });
    await wait(5000);
    say('he is gone:', await led());
    await stays.evaluate(() => room.battle.goOn());
    await wait(4000);
    say('nobody waits:', await led(), 'steps', (await look([all[leads]]))[0].step);
    await open(who, code);
    await begun([who], say);
    await wait(5000);
    await wait(4000);
    say('he is back:', await led());
    await show(all);
  }
  if (what === 'busy') {
    const script = readFileSync(new URL('player.js', import.meta.url), 'utf8'), end = Date.now() + seconds * 1000;
    for (const { page } of all) { await page.evaluate(script); await page.evaluate(() => playPlainly({ gather: 4, every: 150 })); }
    await all[0].page.evaluate(() => ctx.game.setSpeed(2));
    const stuck = async ({ page }) => { while (Date.now() < end) { await wait(Math.random() * 6000); await page.evaluate(ms => { const until = performance.now() + ms; while (performance.now() < until); }, 1500 + Math.random() * 7500); } };
    await Promise.all(all.map(stuck));
    await wait(9000);
    await show(all);
  }
  if (what === 'both') {
    const step = (await look(all))[0].step;
    await Promise.all(all.map(({ page }) => page.reload()));
    await begun(all, say);
    say(`both are back, and the battle goes on. It was in step ${step}`);
    await wait(3000);
    await show(all);
  }
  say('checks', JSON.stringify(await compare(all)));
} catch (error) { say(String(error.stack).slice(0, 900)); }
for (const { i, errors } of room?.all ?? []) console.log(i, errors.filter(text => !/parallel_shader/.test(text)).slice(0, 8));
await nets.close();
process.exit();
