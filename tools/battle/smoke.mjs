/** A short battle of four houses: fails when a step throws, when two runs of the same battle differ, or when a computer player pays other prices. */
import { loadBattleCode, root } from './bundle.mjs';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const STEPS = 3000;
if (process.argv[2] === 'run') {
  const errors = [];
  console.error = (...args) => errors.push(args.map(String).join(' '));
  const { createBattle, step } = await loadBattleCode();
  const ctx = await createBattle(root, {
    map: 'M22', seed: 7,
    players: ['AT', 'HK', 'OR', 'AT'].map((prefix, i) => ({ prefix, difficulty: ['easy', 'normal', 'hard', 'normal'][i] })),
  });
  ctx.aiPlayers.forEach(({ playerId }) => {
    const factor = ctx.productionSystem.getCostMultiplier(playerId);
    if (factor !== 1) errors.push(`computer player ${playerId} pays ${factor} times the price`);
  });
  for (let i = 0; i < STEPS; i++) step(ctx);
  process.send({ hash: ctx.hashTracker.getHash(ctx.hashTracker.getLatestTick()), errors: [...new Set(errors)] });
  process.disconnect();
} else {
  const once = () => new Promise((resolve, reject) => {
    let result;
    fork(fileURLToPath(import.meta.url), ['run'])
      .on('message', message => { result = message; })
      .on('exit', code => code ? reject(new Error(`battle ended with code ${code}`)) : resolve(result));
  });
  const [a, b] = await Promise.all([once(), once()]);
  for (const error of a.errors) console.log('ERROR', error.slice(0, 400));
  console.log(`hashes ${a.hash} ${b.hash}`);
  if (a.errors.length > 0 || a.hash !== b.hash || a.hash === null) {
    console.log('SMOKE FAILED');
    process.exit(1);
  }
  console.log('smoke ok');
}
