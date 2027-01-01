/**
 * The one who leads looks at another tab for a while: does the battle go on for the others? In a browser with a window that nobody
 * tells to stay awake, so not through Playwright: Xvfb :97 & DISPLAY=:97 PORT=8101 node tools/together/hidden.mjs [seconds]
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { drawNothing, look, meet, wait } from './meet.mjs';
const { chromium } = createRequire(import.meta.url)('@playwright/test');
const seconds = Number(process.argv[2] ?? 20), t0 = Date.now(), say = (...words) => console.log(((Date.now() - t0) / 1000).toFixed(0), ...words);
const site = `http://localhost:${process.env.PORT ?? 8080}`, code = `try-${Math.random().toString(36).slice(2, 10)}`, folder = mkdtempSync(join(tmpdir(), 'hidden-')), port = 9471;
const chrome = spawn(chromium.executablePath(), [`--remote-debugging-port=${port}`, `--user-data-dir=${folder}`, '--no-first-run', '--password-store=basic', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--window-size=900,600', 'about:blank'], { stdio: 'ignore' });
const end = () => { chrome.kill(); rmSync(folder, { recursive: true, force: true, maxRetries: 5 }); };
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { end(); process.exit(1); });
const ask = (path, method = 'GET') => fetch(`http://127.0.0.1:${port}${path}`, { method }).then(answer => answer.json());
async function tab(address) {
  const { id, webSocketDebuggerUrl } = await ask('/json/new', 'PUT'), socket = new WebSocket(webSocketDebuggerUrl), waiting = new Map();
  await new Promise(done => { socket.onopen = done; });
  socket.onmessage = ({ data }) => { const { id: number, result } = JSON.parse(data); waiting.get(number)?.(result); };
  let count = 0;
  const say = (method, params) => new Promise(done => { waiting.set(++count, done); socket.send(JSON.stringify({ id: count, method, params })); });
  await say('Page.enable', {});
  await say('Page.addScriptToEvaluateOnNewDocument', { source: `(${drawNothing})()` });
  // Its answer may take as long as the page
  void say('Page.navigate', { url: address });
  return { id, run: expression => say('Runtime.evaluate', { expression, returnByValue: true }).then(({ result }) => result?.value), show: () => fetch(`http://127.0.0.1:${port}/json/activate/${id}`) };
}
const until = async (page, what) => { for (let i = 0; i < 120; i++) { if (await page.run(what)) return; await wait(300); } throw new Error(`Never: ${what}. ${await page.run('location.href + document.body.innerText.slice(0, 300) + document.hidden')}`); };
let met;
try {
  for (let i = 0; i < 40 && !await ask('/json/version').catch(() => null); i++) await wait(250);
  say('the browser answers');
  const first = await tab(`${site}/?room=${code}`);
  say('the page opens');
  await until(first, 'Boolean(window.room?.state)');
  say('in the room');
  met = await meet({ people: 1, address: site, code });
  const { all: [other] } = met;
  await until(first, 'room.state.people.length === 2');
  await first.run(`room.ask({ do: 'begin' })`);
  await until(first, 'window.ctx?.game.getTickCount() > 20');
  say('the battle runs; the one with the window leads:', await first.run('room.battle.leads'));
  const second = await tab('about:blank');
  await second.show();
  await wait(1500);
  const before = await first.run('ctx.game.getTickCount()'), [{ step }] = await look([other]);
  say('he looks at another tab:', await first.run('document.hidden'));
  await wait(seconds * 1000);
  const [now] = await look([other]);
  say('steps a second meanwhile:', ((await first.run('ctx.game.getTickCount()') - before) / seconds).toFixed(1), 'and for the other', ((now.step - step) / seconds).toFixed(1), 'he leads still:', await first.run('room.battle.leads'), JSON.stringify(now));
} catch (error) { say(String(error.stack).slice(0, 700)); }
await met?.close();
end();
process.exit();
