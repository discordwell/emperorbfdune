/** Plays the scenes of special units and weapons: node tools/battle/scenes.mjs [name ...] */
import { loadBattleCode, root } from './bundle.mjs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const print = console.log.bind(console);
console.error = (...args) => print('ERROR', ...args.map(arg => arg?.stack ?? String(arg)));
const { play } = await loadBattleCode(resolve(dirname(fileURLToPath(import.meta.url)), 'scenes.ts'));
const wrong = await play(root, process.argv.slice(2), print);
print(wrong ? `${wrong} WRONG` : 'all scenes right');
process.exit(wrong ? 1 : 0);
