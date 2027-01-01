/** Two people from the link into a battle, on this machine: PORT=8101 node tools/together/two.mjs [seconds] [--relay] */
import { begun, compare, look, meet, picture, wait } from './meet.mjs';
const seconds = Number(process.argv[2] ?? 20), t0 = Date.now(), since = () => ((Date.now() - t0) / 1000).toFixed(1);
const { all, close } = await meet({ noDirect: process.argv.includes('--relay') });
try {
  console.log(since(), 'both in the room', JSON.stringify(await all[1].page.evaluate(() => room.state.people)));
  if (process.env.SHOTS) for (const { i, page } of all) await page.screenshot({ path: `${process.env.SHOTS}/room-${i}.png` });
  await all[1].page.getByRole('button', { name: 'Begin' }).click();
  await begun(all, (...words) => console.log(since(), ...words));
  console.log(since(), 'the battle runs');
  const steps = () => all[0].page.evaluate(() => [performance.now(), ctx.game.getTickCount()]), [from, first] = await steps();
  for (let t = 0; t < seconds; t += 10) { await wait(10000); console.log(since(), JSON.stringify((await look(all)).map(({ halt, units, ...rest }) => rest))); }
  if (process.env.SHOTS) for (const one of all) await picture(one, `${process.env.SHOTS}/battle-${one.i}.png`);
  const [to, last] = await steps();
  console.log('steps a second', ((last - first) / (to - from) * 1000).toFixed(1));
  console.log('checks', JSON.stringify(await compare(all)));
} catch (error) { console.log(String(error).slice(0, 600)); }
for (const { i, errors } of all) console.log(i, errors.slice(0, 8));
await close();
