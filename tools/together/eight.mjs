/** Eight people in one battle, without anything drawn: PORT=8101 node tools/together/eight.mjs [seconds] [people] */
import { readFileSync } from 'node:fs';
import { compare, look, meet, wait } from './meet.mjs';
const seconds = Number(process.argv[2] ?? 30), people = Number(process.argv[3] ?? 8), t0 = Date.now(), say = (...words) => console.log(((Date.now() - t0) / 1000).toFixed(0), ...words);
const { all, close } = await meet({ people, viewport: { width: 480, height: 320 } });
try {
  say(`${people} in the room`, await all[0].page.evaluate(() => JSON.stringify({ map: room.state.map, sides: room.state.sides.map(({ person, house, colour, team }) => `${person}${house}${colour}/${team}`), missing: document.querySelector('.start')?.innerText })));
  const wide = await all[0].page.evaluate(() => room.state.sides.length);
  if (wide < people) { await all[0].page.evaluate(() => { const map = room.maps.find(({ players }) => players >= 8); room.ask({ do: 'map', map: map.id }); }); await wait(1500); }
  await all[0].page.evaluate(() => room.ask({ do: 'mode', mode: 'against' }));
  await wait(1000);
  say('the button says', await all[3].page.locator('.start').innerText());
  await all[3].page.evaluate(() => room.ask({ do: 'begin' }));
  for (const { page } of all) await page.waitForFunction(() => window.ctx?.game.getTickCount() > 5, null, { timeout: 90000 });
  say('the battle runs');
  const script = readFileSync(new URL('player.js', import.meta.url), 'utf8');
  for (const { page } of all) { await page.evaluate(script); await page.evaluate(() => playPlainly({ gather: 5, every: 250 })); }
  await wait(seconds * 1000);
  say(JSON.stringify((await look(all)).map(({ step, leads, behind, trip, isDirect, differed }) => `${step}${leads ? '*' : ''} -${behind} ${trip}ms ${isDirect ? 'direct' : 'relay'} d${differed}`)));
  say('checks', JSON.stringify(await compare(all)));
} catch (error) { say(String(error.stack).slice(0, 700)); }
for (const { i, errors } of all) if (errors.some(text => !/parallel_shader/.test(text))) console.log(i, errors.filter(text => !/parallel_shader/.test(text)).slice(0, 4));
await close();
process.exit();
