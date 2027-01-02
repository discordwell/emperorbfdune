/**
 * Enlarges pictures in a browser as a player's own would, and measures it.
 *
 *   node tools/sharp/browser.mjs SMALL OUT [--names a,b or FILE] [--on processor|played|card] [--by 4] [--browser firefox|webkit] [--port 8324]
 *
 * SMALL: pictures as PNG, from tools/sharp/list.ts. OUT/NAME.png: what came back. --on played: a graphics card that the
 * processor plays, for a machine without one: that tells whether it counts rightly, not how quickly. --on card: the real one, and
 * with it how long it worked at most without a rest. The worker is built here and served without the game. What comes out is made of the game's pictures: it stays at home.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import * as browsers from '@playwright/test';
import { build } from 'esbuild';

const { PNG } = createRequire(import.meta.url)('pngjs');
const { values, positionals: [small, out] } = parseArgs({ allowPositionals: true, options: { names: { type: 'string', default: '' }, on: { type: 'string', default: 'processor' }, by: { type: 'string', default: '4' }, browser: { type: 'string', default: 'chromium' }, port: { type: 'string', default: '8324' } } });
if (!small || !out) { console.error('node tools/sharp/browser.mjs SMALL OUT [--names a,b or FILE] [--on processor|played|card] [--by 4]'); process.exit(1); }
mkdirSync(out, { recursive: true });
const list = values.names && existsSync(values.names) ? readFileSync(values.names, 'utf8').split(/\s+/).filter(Boolean) : values.names ? values.names.split(',') : readdirSync(small).filter(file => file.endsWith('.png')).map(file => basename(file, '.png'));
const names = list.filter(name => existsSync(join(small, `${name}.png`)));

const root = join(import.meta.dirname, '../..');
const made = await build({
  stdin: { contents: `export { enlarged } from './src/rendering/enlarge/enlarged';`, resolveDir: root, loader: 'ts' },
  bundle: true, write: false, format: 'esm', target: 'es2022',
});
const worker = await build({ entryPoints: [join(root, 'src/rendering/enlarge/enlarge.worker.ts')], bundle: true, write: false, minify: true, format: 'iife', target: 'es2022', loader: { '.wasm': 'binary', '.net': 'binary' } });
const files = {
  '/': ['text/html', '<!doctype html><link rel="icon" href="data:,"><title>Enlarging</title>'],
  '/enlarged.js': ['text/javascript', made.outputFiles[0].contents],
  '/dist/enlarge.worker.js': ['text/javascript', worker.outputFiles[0].contents],
};
const server = createServer((request, response) => {
  const [type, body] = files[new URL(request.url, 'http://localhost').pathname] ?? [];
  if (!type) return response.writeHead(404).end();
  response.writeHead(200, { 'Content-Type': type }).end(body);
}).listen(Number(values.port), '127.0.0.1');

const browser = await browsers[values.browser].launch(values.browser !== 'chromium' ? {} : { channel: 'chromium', args: { processor: [], card: ['--enable-unsafe-webgpu'], played: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] }[values.on] });
try {
  const page = await browser.newPage();
  page.on('console', message => console.log('page:', message.text()));
  page.on('pageerror', error => console.log('page:', error.message));
  await page.goto(`http://127.0.0.1:${values.port}/`);
  const pictures = names.map(name => {
    const { width, height, data } = PNG.sync.read(readFileSync(join(small, `${name}.png`)));
    return { name, width, height, pixels: data.toString('base64') };
  });
  const answer = await page.evaluate(async ({ pictures, by, on }) => {
    // The worker takes what it is to run on from its name
    const Plain = Worker;
    let slice = 0;
    window.Worker = class extends Plain {
      constructor(address) {
        super(address, { name: on });
        this.addEventListener('message', ({ data }) => { slice = Math.max(slice, data.slice); });
      }
    };
    const { enlarged } = await import('/enlarged.js');
    const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
    const ready = pictures.map(picture => ({ ...picture, pixels: bytes(picture.pixels) }));
    // How long the page itself was held up
    let held = 0, last = performance.now();
    const watch = setInterval(() => { const now = performance.now(); held = Math.max(held, now - last - 5); last = now; }, 5);
    const round = async () => {
      const begin = performance.now(), times = [];
      const results = await Promise.all(ready.map(picture => enlarged(picture.name, picture, by).then(made => { times.push(performance.now() - begin); return made; })));
      return { results, times };
    };
    const first = await round(), again = await round();
    clearInterval(watch);
    const text = ({ width, height, pixels }) => { let s = ''; for (let i = 0; i < pixels.length; i += 32768) s += String.fromCharCode(...pixels.subarray(i, i + 32768)); return { width, height, pixels: btoa(s) }; };
    const isSame = first.results.every((a, i) => a && again.results[i]?.pixels.every((v, k) => v === a.pixels[k]));
    const { usage = 0 } = await navigator.storage?.estimate() ?? {};
    return { times: first.times, again: again.times, isSame, held, slice, usage, results: first.results.map(result => result && text(result)) };
  }, { pictures, by: Number(values.by), on: values.on });
  names.forEach((name, i) => {
    const result = answer.results[i];
    if (!result) return console.log('not made:', name);
    const png = new PNG({ width: result.width, height: result.height });
    png.data = Buffer.from(result.pixels, 'base64');
    writeFileSync(join(out, `${name}.png`), PNG.sync.write(png));
  });
  const points = pictures.reduce((sum, { width, height }) => sum + width * height, 0), all = Math.max(...answer.times);
  console.log(JSON.stringify({
    on: values.on, by: Number(values.by), pictures: names.length, points, first_ms: Math.round(Math.min(...answer.times)), all_ms: Math.round(all), points_per_s: Math.round(points / all * 1000),
    kept_all_ms: Math.round(Math.max(...answer.again)), kept_is_same: answer.isSame, kept_MB: +(answer.usage / 1e6).toFixed(1), page_held_ms: Math.round(answer.held), slice_ms: +answer.slice.toFixed(1), worker_KB: Math.round(worker.outputFiles[0].contents.length / 1024),
  }));
} finally {
  await browser.close();
  server.close();
}
