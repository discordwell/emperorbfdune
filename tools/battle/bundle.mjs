/** Bundles the game's rules for Node, with everything that draws or sounds replaced by view-stubs.ts. */
import esbuild from 'esbuild';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const root = resolve(here, '../..');
const stubs = resolve(here, 'view-stubs.ts');
const stubbed = new Set([...readFileSync(stubs, 'utf8').matchAll(/^export const (\w+) =/gm)].map(m => m[1]));

/** Build `entry` (a .ts file that exports a battle's code) into one file. `options` of esbuild, for a page; its `plugins` come before the one here. */
export async function bundleBattleCode(entry, outfile, { plugins = [], ...options } = {}) {
  await esbuild.build({
    entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', target: 'node22',
    sourcemap: 'inline', logLevel: 'error', loader: { '.wasm': 'binary' },
    plugins: [...plugins, {
      name: 'no-view',
      setup(build) {
        build.onResolve({ filter: /^\.\.?\// }, args =>
          stubbed.has(basename(args.path, '.ts')) && /\/src\/(rendering|ui|audio)\//.test(resolve(args.resolveDir, args.path)) ? { path: stubs } : null);
      },
    }],
    ...options,
  });
}

/** Build `entry` and import it. */
export async function loadBattleCode(entry = resolve(here, 'battle.ts')) {
  const dir = mkdtempSync(resolve(tmpdir(), 'battle-'));
  const outfile = resolve(dir, 'code.mjs');
  await bundleBattleCode(entry, outfile);
  try {
    return await import(pathToFileURL(outfile).href);
  } finally {
    rmSync(dir, { recursive: true });
  }
}
