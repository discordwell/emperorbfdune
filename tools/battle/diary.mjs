/**
 * One battle between computer players in plain sentences.
 *   node tools/battle/diary.mjs M22 AT:hard:FR:tanks HK:normal [--seed 1] [--minutes 45] [--allowance 0]
 */
import { loadBattleCode, root } from './bundle.mjs';
import { resolve } from 'node:path';

const args = process.argv.slice(2);
const option = (name, otherwise) => {
  const i = args.indexOf(`--${name}`);
  return i < 0 ? otherwise : args.splice(i, 2)[1];
};
const seed = +option('seed', 1), minutes = +option('minutes', 45);
const allowance = +option('allowance', 0);
const [map, ...sides] = args;
const print = console.log.bind(console);
const { playMatch } = await loadBattleCode(resolve(root, 'tools/battle/match.ts'));
const players = sides.map(side => {
  const [prefix, difficulty = 'normal', subhouse, opening] = side.split(':');
  return { prefix, difficulty, ...(subhouse && { subhouse }), ...(opening && { opening }) };
});
const record = await playMatch(root, { map, seed, players }, { minutes, allowance, tell: print });
print(JSON.stringify(record, null, 1));
process.exit();
