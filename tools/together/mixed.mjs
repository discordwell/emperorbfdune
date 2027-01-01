/** Two different browsers in one battle, both with plain players: PORT=8101 node tools/together/mixed.mjs [firefox|webkit] [seconds]
 * Firefox draws only on a screen: Xvfb :97 & DISPLAY=:97 ... */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { begun, compare, look, meet, wait } from './meet.mjs';
const { chromium, ...kinds } = createRequire(import.meta.url)('@playwright/test');
const other = process.argv.find(arg => arg in kinds) ?? 'firefox', seconds = Number(process.argv.find(arg => Number(arg)) ?? 40);
const t0 = Date.now(), say = (...words) => console.log(((Date.now() - t0) / 1000).toFixed(0), ...words);
const browsers = [await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] }), await kinds[other].launch({ headless: !process.env.DISPLAY, env: { ...process.env, LIBGL_ALWAYS_SOFTWARE: '1', MOZ_X11_EGL: '1' }, firefoxUserPrefs: { 'webgl.force-enabled': true, 'webgl.disabled': false } })];
const { all, close } = await meet({ browsers });
try {
  await all[1].page.getByRole('button', { name: 'Begin' }).click();
  await begun(all, say, 80);
  say('the battle runs');
  const script = readFileSync(new URL('player.js', import.meta.url), 'utf8');
  for (const { page } of all) { await page.evaluate(script); await page.evaluate(() => playPlainly({ gather: 6, every: 400 })); }
  await all[0].page.evaluate(() => ctx.game.setSpeed(3));
  await wait(seconds * 1000);
  say((await look(all)).map(one => JSON.stringify(one)).join('\n   '));
  say('checks', JSON.stringify(await compare(all)));
} catch (error) { say(String(error.stack).slice(0, 700)); }
for (const { i, errors } of all) console.log(i, errors.slice(0, 6));
await close();
process.exit();
