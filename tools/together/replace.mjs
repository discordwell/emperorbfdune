/**
 * Whoever has fallen behind, or whose battle differs, gets the state of the one who leads while his own battle runs.
 * This proves without a browser that it goes on exactly from there: node tools/together/replace.mjs [steps] [steps to go on]
 */
import { fork } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBattleCode, root } from '../battle/bundle.mjs';

const of = (prefix, difficulty) => ({ prefix, difficulty });
const BATTLES = [
  { map: 'M29', person: 'AT', seed: 11, players: [of('HK', 'hard'), of('OR', 'normal'), of('AT', 'easy')] },
  { map: 'M22', seed: 16, players: [of('AT', 'easy'), of('HK', 'normal'), of('OR', 'hard'), of('AT', 'hard')], credits: 10000 },
  { map: 'M25', person: 'AT', seed: 17, players: [of('HK', 'hard'), of('OR', 'normal'), of('AT', 'easy'), of('HK', 'hard')], credits: 20000 },
];
const [one, at = '8000', goOn = '3000'] = process.argv[2] === 'one' ? process.argv.slice(3) : ['', ...process.argv.slice(2)];
if (process.argv[2] === 'one') {
  const { tryReplacing } = await loadBattleCode(resolve(root, 'tools/together/replace.ts'));
  const print = console.log.bind(console);
  console.log = () => {};
  print(JSON.stringify(await tryReplacing(root, BATTLES[one], Number(at), Number(goOn))));
  process.exit();
}
const codes = await Promise.all(BATTLES.map((_, i) => new Promise(done => fork(fileURLToPath(import.meta.url), ['one', i, at, goOn].map(String)).on('exit', done))));
process.exit(codes.some(Boolean) ? 1 : 0);
