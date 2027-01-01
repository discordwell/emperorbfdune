/**
 * People who think slowly play together, each in a browser of his own: the battle goes on only while somebody does something.
 *   PORT=8101 node tools/together/table.mjs serve FOLDER [people]     starts it; the pictures go into FOLDER
 *   node tools/together/table.mjs PERSON look                         a picture of what he sees; each answer names the file
 *   node tools/together/table.mjs PERSON go ADDRESS | click X Y [right|shift] | double X Y | drag X Y X2 Y2 | move X Y | wheel N | key KEY | type TEXT | wait SECONDS | reload
 *   node tools/together/table.mjs PERSON eval CODE                    for who watches the players, not for them
 */
import http from 'node:http';
const TABLE = Number(process.env.TABLE ?? 8199), args = process.argv.slice(2);
if (args[0] !== 'serve') {
  const request = http.request({ port: TABLE, method: 'POST' }, answer => answer.pipe(process.stdout));
  request.on('error', error => console.log(String(error)));
  request.end(JSON.stringify(args));
} else {
  const { createRequire } = await import('node:module');
  const { drawNothing, wait } = await import('./meet.mjs');
  const { chromium } = createRequire(import.meta.url)('@playwright/test');
  const [, folder, count = '2'] = args, site = `http://localhost:${process.env.PORT ?? 8080}`;
  /** PHONE=1,2: who has a phone, held across */
  const phones = (process.env.PHONE ?? '').split(',').filter(Boolean).map(Number), all = [];
  for (let i = 0; i < Number(count); i++) {
    const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'] });
    const isPhone = phones.includes(i), context = await browser.newContext(isPhone ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true } : { viewport: { width: 1200, height: 750 }, permissions: ['clipboard-read', 'clipboard-write'] });
    await context.addInitScript(drawNothing);
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    all.push({ i, page, isPhone, errors: [] });
    page.on('pageerror', error => console.log(i, String(error.stack).slice(0, 600)));
    page.on('console', message => { if (message.type() === 'error') console.log(i, message.text().slice(0, 300)); });
  }
  /** While nobody acts the one who leads makes no turns, and nobody sees a sign of it. */
  const hold = isHeld => Promise.all(all.map(({ page }) => page.evaluate(isHeld => {
    window.isHeld = isHeld;
    const battle = window.room?.battle;
    if (!battle || battle.isPatched) return;
    const advance = battle.advance.bind(battle);
    battle.isPatched = true;
    battle.advance = (elapsed, step) => window.isHeld && battle.leads && ctx.game.getTickCount() > 0 ? 0 : advance(elapsed, step);
  }, isHeld).catch(() => {})));
  let busy = 0, pictures = 0;
  const mouse = (page, button) => ({ x, y }) => page.mouse.click(x, y, { button });
  const acts = {
    look: async () => {}, go: (page, address) => page.goto(address.startsWith('http') ? address : site + address), reload: page => page.reload(),
    click: async (page, x, y, how) => {
      if (all.find(one => one.page === page).isPhone) return page.touchscreen.tap(+x, +y);
      if (how === 'shift') await page.keyboard.down('Shift');
      // A person sees first what lies under the pointer
      await page.mouse.move(+x, +y);
      await wait(250);
      await mouse(page, how === 'right' ? 'right' : 'left')({ x: +x, y: +y });
      if (how === 'shift') await page.keyboard.up('Shift');
    },
    double: (page, x, y) => page.mouse.dblclick(+x, +y),
    drag: async (page, x, y, x2, y2) => { await page.mouse.move(+x, +y); await page.mouse.down(); await page.mouse.move((+x + +x2) / 2, (+y + +y2) / 2, { steps: 4 }); await page.mouse.move(+x2, +y2, { steps: 4 }); await page.mouse.up(); },
    move: async (page, x, y) => { await page.mouse.move(+x, +y); await wait(900); }, wheel: (page, n) => page.mouse.wheel(0, Number(n) * 120),
    key: (page, key) => page.keyboard.press(key), type: (page, ...words) => page.keyboard.type(words.join(' ')), wait: async (_, seconds) => wait(Math.min(40, Number(seconds)) * 1000),
  };
  http.createServer((request, answer) => {
    let body = '';
    request.on('data', piece => { body += piece; }).on('end', async () => {
      const [person, act, ...rest] = JSON.parse(body), one = all[Number(person)];
      try {
        if (act === 'eval') { answer.end(`${JSON.stringify(await one.page.evaluate(rest.join(' ')))}\n`); return; }
        if (!acts[act]) { answer.end('look, go, click, double, drag, move, wheel, key, type, wait, reload\n'); return; }
        busy++;
        await hold(false);
        await acts[act](one.page, ...rest);
        if (act !== 'look') await wait(700);
        const path = `${folder}/${person}-${String(++pictures).padStart(3, '0')}.png`;
        await one.page.evaluate(() => { window.draws = true; return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }).catch(() => {});
        await one.page.screenshot({ path, timeout: 60000 });
        await one.page.evaluate(() => { window.draws = false; }).catch(() => {});
        answer.end(`${path}\n`);
      } catch (error) { answer.end(`${String(error).slice(0, 400)}\n`); } finally { if (act !== 'eval' && acts[act] && --busy === 0) await hold(true); }
    });
  }).listen(TABLE, '127.0.0.1', () => console.log('ready'));
}
