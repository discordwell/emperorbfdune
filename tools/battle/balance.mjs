/** Table over all units: seconds to kill each kind of target, and what it destroys in ten seconds as a share of its own price.
 *   node tools/battle/balance.mjs [type ...]
 *   node tools/battle/balance.mjs armies [type ...]   armies for the same money march at each other; 100 = nothing lost, -100 = all lost */
import { loadBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARMIES = ['ATInfantry', 'ATSniper', 'ATKindjal', 'ATTrike', 'ATMongoose', 'ATMinotaurus', 'ATSonicTank', 'HKLightInf', 'HKTrooper', 'HKFlamer', 'HKBuzzsaw', 'HKAssault',
  'HKFlame', 'HKMissile', 'HKInkVine', 'HKDevastator', 'ORChemical', 'ORAATrooper', 'ORMortar', 'ORDustScout', 'ORLaserTank', 'ORAPC', 'ORKobra', 'ORDeviator', 'IMSardaukar',
  'IMADVSardaukar', 'FRFremen', 'FRADVFremen', 'GUMaker', 'GUNIABTank', 'TLLeech', 'TLContaminator'];
const PARTS = 3, here = fileURLToPath(import.meta.url);
if (process.argv[2] === 'part') {
  const { measure, clash } = await loadBattleCode(resolve(dirname(here), 'balance.ts'));
  if (process.argv[4] === 'armies') {
    const types = process.argv.slice(5);
    process.send(await clash(root, +process.argv[3], PARTS, types.length > 0 ? types : ARMIES), () => process.exit());
    await new Promise(() => {});
  }
  const rows = await measure(root, +process.argv[3], PARTS, process.argv.slice(4));
  process.send(rows.map(row => ({ ...row, kills: Object.entries(row.kills), pays: Object.entries(row.pays) })), () => process.exit());
} else {
  const parts = await Promise.all(Array.from({ length: PARTS }, (_, part) => new Promise(done => {
    fork(here, ['part', part, ...process.argv.slice(2)], { serialization: 'advanced' }).on('message', done);
  })));
  if (process.argv[2] === 'armies') {
    const types = process.argv.length > 3 ? process.argv.slice(3) : ARMIES, table = new Map();
    for (const [a, b, won] of parts.flat()) { table.set(a + b, won); table.set(b + a, -won); }
    const short = type => type.slice(0, 6).padStart(6);
    console.log(' '.repeat(15), 'mean', ...types.map(short));
    const mean = type => types.reduce((sum, other) => sum + (table.get(type + other) ?? 0), 0) / (types.length - 1);
    for (const a of types) console.log(a.padEnd(15), String(Math.round(mean(a) * 100)).padStart(4), ...types.map(b => (a === b ? '.' : String(Math.round(table.get(a + b) * 100))).padStart(6)));
    process.exit();
  }
  const rows = parts.flat().sort((a, b) => a.type < b.type ? -1 : 1);
  const kinds = rows[0].kills.map(([kind]) => kind);
  console.log(['type'.padEnd(16), 'cost', ' range', ...kinds.map(kind => kind.padStart(9))].join(' '), ' |', ...kinds.map(kind => kind.slice(0, 6).padStart(6)));
  for (const { type, cost, range, kills, pays } of rows) {
    const seconds = kills.map(([, t]) => (t < 1000 ? t.toFixed(1) : '-').padStart(9)), shares = pays.map(([, p]) => (p > 0 ? p.toFixed(2) : '-').padStart(6));
    console.log([type.padEnd(16), String(cost).padStart(4), String(range).padStart(6), ...seconds].join(' '), ' |', ...shares);
  }
}
