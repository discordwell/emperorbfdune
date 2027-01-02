import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import esbuild from 'esbuild';
import { serve } from './server/serve.js';

// Without anything: serves, and builds whatever has changed when the page asks for it. --production: small files, built before anybody asks. --build: builds once and ends.
const isProduction = process.argv.includes('--production');

const shared = {
  bundle: true,
  outdir: 'dist',
  platform: 'browser',
  target: 'es2022',
  sourcemap: !isProduction,
  minify: isProduction,
  loader: { '.wasm': 'binary' },
  define: {
    'process.env.NODE_ENV': isProduction ? '"production"' : '"development"',
    // People who play together need the same program (src/net/sameGame.ts)
    BUILT: String(Date.now()),
  },
};

const pageOptions = {
  ...shared,
  format: 'esm',
  // The rules in Rust are most of the time in their worker, which brings its own. The page fetches them when it runs the rules itself
  entryPoints: { game: 'src/index.ts', start: 'src/import/start.ts', engine: 'src/engine/bytes.ts' },
  plugins: [{ name: 'engine-apart', setup: build => build.onResolve({ filter: /^\.\/bytes$/ }, () => ({ path: '/dist/engine.js', external: true })) }],
};

const workerOptions = {
  ...shared,
  format: 'iife',
  loader: { '.wasm': 'binary', '.net': 'binary' },
  entryPoints: {
    'import.worker': 'src/import/import.worker.ts',
    'film.worker': 'src/import/film.worker.ts',
    'larger.worker': 'src/rendering/original/larger.worker.ts',
    'enlarge.worker': 'src/rendering/enlarge/enlarge.worker.ts',
    'finer.worker': 'src/rendering/finer.worker.ts',
    sw: 'src/import/sw.ts',
  },
};

// The rules of a battle in a worker of their own: recorders.ts stands there for all that draws, sounds and listens
const recorders = resolve(import.meta.dirname, 'src/twin/recorders.ts'), three = resolve(import.meta.dirname, 'src/twin/three.ts');
const replaced = new Set([...readFileSync(recorders, 'utf8').matchAll(/^export const (\w+) =/gm)].map(match => match[1]));
const rulesOptions = {
  ...shared,
  format: 'iife',
  entryPoints: { 'rules.worker': 'src/twin/rules.worker.ts' },
  plugins: [{
    name: 'no-picture',
    setup(build) {
      build.onResolve({ filter: /^\.\.?\// }, ({ path, resolveDir }) =>
        replaced.has(basename(path)) && /[\\/]src[\\/](rendering|ui|audio)[\\/]/.test(resolve(resolveDir, path)) ? { path: recorders } : null);
      build.onResolve({ filter: /^three$/ }, () => ({ path: three }));
    },
  }],
};
const workers = [workerOptions, rulesOptions];

if (process.argv.includes('--build')) {
  await Promise.all([pageOptions, ...workers].map(options => esbuild.build(options)));
  console.log('Built into dist/');
} else {
  await Promise.all(workers.map(options => esbuild.build(options)));
  for (const options of workers) await (await esbuild.context(options)).watch();
  const page = await esbuild.context(pageOptions), port = Number(process.env.PORT ?? 8080);
  let program = null;
  if (isProduction) {
    await page.rebuild();
    await page.watch();
  } else program = `http://127.0.0.1:${(await page.serve({ servedir: '.', host: '127.0.0.1', port: 0 })).port}`;
  await serve(import.meta.dirname, port, program);
  console.log(`Open http://localhost:${port}`);
}
