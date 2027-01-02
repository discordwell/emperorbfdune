/**
 * A game that somebody hosts on his Wi-Fi, from the list to a running battle: who sees it and who does not, how long, and
 * which way the battle takes. Two people in one house and a third in another (houses.mjs).
 *   node tools/together/wifi.mjs [--apart]        --apart: a Wi-Fi whose devices do not reach each other
 */
import { begun, compare, drawNothing, look, wait } from './meet.mjs';
import { houses } from './houses.mjs';
const apart = process.argv.includes('--apart'), t0 = Date.now(), since = () => (Date.now() - t0) / 1000, say = (...words) => console.log(since().toFixed(1).padStart(5), ...words);
const net = await houses([2, 1], { apart, net: Number(process.env.NET ?? (apart ? 61 : 60)) }), names = ['Anna', 'Ben', 'Cleo'];
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void net.close().then(() => process.exit(1)));
say('the houses stand');
const open = async context => {
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => say('PAGE', String(error.stack).slice(0, 300)));
  await page.goto(net.site);
  await page.locator('[data-page=home]').waitFor({ timeout: 40000 });
  return page;
};
const toList = page => page.getByRole('button', { name: 'Play on this Wi-Fi' }).click();
const listed = page => page.evaluate(() => [...document.querySelectorAll('.wifi-game')].map(row => row.innerText.replace(/\n/g, ', ')));
/** Seconds until the list is so long */
const until = async (page, length, most = 15) => { const from = Date.now(); while ((await listed(page)).length !== length) { if (Date.now() - from > most * 1000) return `NOT in ${most} s`; await wait(50); } return `${((Date.now() - from) / 1000).toFixed(1)} s`; };
try {
  const contexts = await Promise.all(net.browsers.map(async (browser, i) => {
    const context = await browser.newContext({ viewport: { width: 1000, height: 640 } });
    await context.addInitScript(drawNothing);
    await context.addInitScript(name => { sessionStorage.setItem('ebfd_greeted', '1'); if (!localStorage.getItem('ebfd_room')) localStorage.setItem('ebfd_room', JSON.stringify({ name })); }, names[i]);
    return context;
  }));
  const [anna, ben, cleo] = await Promise.all(contexts.map(open)), watcher = await open(contexts[1]);
  for (const page of [anna, ben, cleo, watcher]) await toList(page);
  await wait(500);
  await anna.getByRole('button', { name: 'Host a game' }).click();
  await anna.locator('.room').waitFor();
  say('Ben sees it after', await until(ben, 1), JSON.stringify(await listed(ben)));
  await ben.locator('.wifi-game').click();
  await ben.locator('.room').waitFor();
  await wait(7000);
  say('the room:', await anna.evaluate(() => [...document.querySelectorAll('.room .title, .invite-says, .person')].map(node => node.innerText.replace(/\n/g, ' ')).join(' | ')));
  say('who looks on reads', JSON.stringify(await listed(watcher)), '; in the other house', JSON.stringify(await listed(cleo)), await cleo.evaluate(() => document.querySelector('.wifi-says').innerText));
  const link = await anna.evaluate(() => room.link), guest = await contexts[2].newPage();
  await guest.goto(link);
  await guest.locator('.room').waitFor({ timeout: 40000 });
  await wait(7500);
  say('who came from the other house by the link:', await guest.evaluate(() => [...document.querySelectorAll('.person')].map(node => node.innerText.replace(/\n/g, ' ')).join(' | ')), '; Anna reads', await anna.evaluate(() => document.querySelector('.seats').innerText.replace(/\n/g, ' ').slice(0, 80)));
  await guest.getByRole('button', { name: 'Back' }).click();
  await wait(800);
  await guest.close();
  const pair = await anna.evaluate(async () => {
    const line = [...room.circle.lines.values()][0], stats = await line.direct?.peer.getStats() ?? new Map();
    const pair = [...stats.values()].find(one => one.type === 'candidate-pair' && one.nominated && one.state === 'succeeded');
    return pair ? [stats.get(pair.localCandidateId).candidateType, stats.get(pair.remoteCandidateId).candidateType].join(' to ') : 'no straight way';
  });
  say('from browser to browser:', pair);
  const all = [anna, ben].map((page, i) => ({ i, page }));
  say('his button says', await ben.evaluate(() => document.querySelector('.room .start').textContent));
  await anna.getByRole('button', { name: 'Begin' }).click();
  say('once it begins it is gone from the list after', await until(watcher, 0));
  await begun(all, say);
  await wait(3000);
  const before = net.introduced(), from = Date.now();
  await wait(15000);
  say('bytes a second over the server:', Math.round((net.introduced() - before) / (Date.now() - from) * 1000), JSON.stringify((await look(all)).map(({ step, isDirect, trip, differed }) => ({ step, isDirect, trip, differed }))));
  say('checks', JSON.stringify(await compare(all)), 'way:', await anna.evaluate(() => room.battle.wayTo(room.battle.seats.find(([id]) => id !== room.me)[0])));
  // In the other house: who hosts goes
  const other = await open(contexts[2]);
  await toList(other);
  const host = async (page, seenBy) => { await page.getByRole('button', { name: 'Host a game' }).click(); return until(seenBy, 1); };
  say('Cleo hosts: seen after', await host(cleo, other));
  await cleo.getByRole('button', { name: 'Back' }).click();
  say('she goes back to the menu: gone after', await until(other, 0));
  await toList(cleo);
  await host(cleo, other);
  await cleo.close();
  say('she closes the page: gone after', await until(other, 0));
  // His own list would be told over the line that is cut
  const again = await open(contexts[0]);
  await toList(again);
  await host(again, watcher);
  net.cut(0, true);
  say("Anna's plug is pulled: gone after", await until(watcher, 0));
} catch (error) { say('FAILED', String(error.stack).slice(0, 600)); }
await net.close();
process.exit();
