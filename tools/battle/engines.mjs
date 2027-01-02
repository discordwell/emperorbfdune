/**
 * How long a step of the rules takes with each engine, in Node and in a worker of a page in Chromium, Firefox and WebKit: the fight of
 * fight.ts, in which five sides fight in the middle of the map while twenty harvesters work and a worm crawls.
 *   node tools/battle/engines.mjs [node,chromium,firefox,webkit] [old,rust] [200,1000,5000] [steps]
 * Each measurement runs three times in a program of its own, one after the other, and the run with the lowest median is the one that is told.
 * `processor`: processor time of the whole program for one step, with everything that a browser does beside it, as compiling and clearing
 * up, and without waiting for other programs on the machine, which the clock counts. Linux only.
 */
import esbuild from 'esbuild';
import * as playwright from '@playwright/test';
import { createServer } from 'node:http';
import { fork } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bundleBattleCode, root } from './bundle.mjs';

const here = fileURLToPath(import.meta.url), RUNS = 3, TICKS_A_SECOND = 100;
const args = process.argv.slice(2), isPart = args[0] === 'run';
if (isPart) args.shift();
const [places = 'node,chromium,firefox,webkit', engines = 'old,rust', sizes = '200,1000,5000', steps = '400'] = args;

if (isPart) {
  const dir = mkdtempSync(resolve(tmpdir(), 'engines-'));
  try { process.send(await (places === 'node' ? inNode : inBrowser)(resolve(dir, 'fight.mjs'), +sizes, +steps)); } finally { rmSync(dir, { recursive: true }); }
  process.exit();
}
const run = (place, engine, living) => new Promise((done, fail) => {
  const part = fork(here, ['run', place, engine, living, steps], { env: { ...process.env, ENGINE: engine } });
  part.on('message', done).on('exit', code => { if (code) fail(new Error(`${place}, ${engine}, ${living} units: ended with ${code}`)); });
});
for (const place of places.split(',')) for (const living of sizes.split(',')) {
  const all = new Map(engines.split(',').map(engine => [engine, []]));
  // In turns, so that what else the machine does meets all of them alike
  for (let i = 0; i < RUNS; i++) for (const [engine, runs] of all) runs.push(await run(place, engine, living));
  for (const [engine, runs] of all) tell(place, engine, living, runs);
}

function tell(place, engine, living, runs) {
  const best = runs.reduce((a, b) => b.median < a.median ? b : a), least = name => Math.min(...runs.map(run => run[name]));
  console.log(`${place.padEnd(8)} ${engine.padEnd(5)} ${living.padStart(4)} units: median ${best.median.toFixed(2)} ms (${runs.map(run => run.median.toFixed(2)).join(', ')}), 95 of 100 ${best.most.toFixed(2)}, `
    + `processor ${least('processor').toFixed(2)}, first step after ${least('first').toFixed(0)} ms (check ${best.check})`);
}

async function inNode(file, living, steps) {
  await bundleBattleCode(resolve(root, 'tools/battle/engines.ts'), file);
  const { prepare } = await import(pathToFileURL(file).href), { first, go } = await prepare(root, living);
  const before = process.cpuUsage(), result = go(steps), { user, system } = process.cpuUsage(before);
  return { ...result, first, processor: (user + system) / 1000 / steps };
}

async function inBrowser(file, living, steps) {
  await bundleBattleCode(resolve(root, 'tools/battle/engines.ts'), file, {
    platform: 'browser', target: 'es2022', minify: true, sourcemap: false, alias: { 'node:fs': resolve(root, 'tools/battle/served-files.ts') },
    define: { 'process.env': JSON.stringify({ ENGINE: process.env.ENGINE }), indexedDB: 'undefined' },
  });
  await esbuild.stop();
  // Alone in its process a page has a finer clock
  const headers = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' };
  const server = createServer(({ url }, answer) => {
    const path = decodeURIComponent(url.split('?')[0]);
    try {
      const body = path === '/' ? '<!doctype html><title>fight</title>' : readFileSync(path === '/fight.mjs' ? file : root + path);
      answer.writeHead(200, { ...headers, 'Content-Type': path === '/' ? 'text/html' : path.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream' }).end(body);
    } catch { answer.writeHead(404, headers).end(); }
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const browser = await playwright[places].launch({ firefoxUserPrefs: { 'privacy.reduceTimerPrecision': false } });
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    // Playwright puts a debugger on each worker of a page in Firefox, and under it WebAssembly runs four times as slowly. A shared worker it leaves alone.
    await page.evaluate(isShared => {
      const failed = ({ message }) => window.hear(Promise.reject(new Error(message)));
      if (isShared) {
        const worker = new SharedWorker('/fight.mjs', { type: 'module' });
        worker.onerror = failed;
        window.fight = worker.port;
      } else (window.fight = new Worker('/fight.mjs', { type: 'module' })).onerror = failed;
      window.fight.onmessage = ({ data }) => window.hear(data);
    }, places === 'firefox');
    const ask = message => page.evaluate(message => new Promise(done => { window.hear = done; window.fight.postMessage(message); }), message);
    const first = await ask({ living }), before = processorTime();
    const result = await ask({ steps });
    return { ...result, first, processor: (processorTime() - before) / steps };
  } finally {
    await browser.close();
    server.close();
  }
}

/** Of all programs that this one has started, in ms */
function processorTime() {
  const all = readdirSync('/proc').filter(name => /^\d+$/.test(name)).flatMap(pid => {
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, 'latin1').replace(/^.*\) /s, '').split(' ');
      return [{ pid: +pid, parent: +fields[1], ticks: +fields[11] + +fields[12] }];
    } catch { return []; } // it has just ended
  });
  const family = new Set([process.pid]);
  for (let size = 0; size !== family.size;) { size = family.size; for (const { pid, parent } of all) if (family.has(parent)) family.add(pid); }
  return all.reduce((sum, { pid, ticks }) => family.has(pid) && pid !== process.pid ? sum + ticks : sum, 0) * 1000 / TICKS_A_SECOND;
}
