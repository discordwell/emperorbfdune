/**
 * Writes the memory of the engine in Rust down in the middle of the melee, for rust/src/bin/march.rs.
 *   node tools/battle/dump.mjs FILE [units] [steps before] [map] [seed]
 * With MARCH=1 all are friends and march across the map in groups of a thousand.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from './bundle.mjs';

const [file, living = '5000', steps = '150', map = 'M29', seed = '1'] = process.argv.slice(2);
process.env.ENGINE = 'rust';
const { createBattle, step, melee, march } = await loadBattleCode(resolve(root, 'tools/battle/melee.ts'));
const ctx = await createBattle(root, { map, seed: +seed, unitCap: 1000, person: 'AT', players: ['HK', 'OR', 'AT', 'HK'].map(prefix => ({ prefix, difficulty: 'hard' })) });
const goOn = (process.env.MARCH ? march : melee)(ctx, +living), { movement } = ctx, { engine, nav } = movement;
for (let i = 0; i < +steps; i++) { goOn(); step(ctx); }
goOn();
// What a step of movement gets from TypeScript, without the step itself
const { move_step } = engine.call;
engine.call.move_step = () => {
  const end = Math.max(...Object.values(engine.columns).map(column => column.byteOffset + column.byteLength)) - engine.world;
  writeFileSync(file, Buffer.concat([engine.bytes(engine.world, end + 7 & ~7), nav.image]));
  engine.call.move_step = move_step;
};
movement.update(ctx.game.getWorld());
process.exit();
