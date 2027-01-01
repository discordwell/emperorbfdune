import esbuild from 'esbuild';
import { serve } from './server/serve.js';

// Without anything: builds after each change and serves. --production: small files. --build: builds once and ends.
const isProduction = process.argv.includes('--production');

const shared = {
  bundle: true,
  outdir: 'dist',
  platform: 'browser',
  target: 'es2022',
  sourcemap: !isProduction,
  minify: isProduction,
  define: {
    'process.env.NODE_ENV': isProduction ? '"production"' : '"development"',
    // People who play together need the same program (src/net/sameGame.ts)
    BUILT: String(Date.now()),
  },
};

const pageOptions = {
  ...shared,
  format: 'esm',
  entryPoints: { game: 'src/index.ts', start: 'src/import/start.ts' },
};

const workerOptions = {
  ...shared,
  format: 'iife',
  entryPoints: {
    'import.worker': 'src/import/import.worker.ts',
    'film.worker': 'src/import/film.worker.ts',
    sw: 'src/import/sw.ts',
  },
};

if (process.argv.includes('--build')) {
  await Promise.all([esbuild.build(pageOptions), esbuild.build(workerOptions)]);
  console.log('Built into dist/');
} else {
  await esbuild.build(workerOptions);
  await (await esbuild.context(workerOptions)).watch();
  const { port: inner } = await (await esbuild.context(pageOptions)).serve({ servedir: '.', host: '127.0.0.1', port: 0 });
  const port = Number(process.env.PORT ?? 8080);
  await serve(import.meta.dirname, port, `http://127.0.0.1:${inner}`);
  console.log(`Open http://localhost:${port}`);
}
