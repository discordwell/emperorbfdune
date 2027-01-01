/** Two players fight a battle of the third chapter for a while, with everything there is: nothing may stop the game. */
import { beforeAll, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

let code: typeof import('../../tools/missions/code/testing');
beforeAll(async () => { code = await loadBattleCode(resolve(root, 'tools/missions/code/testing.ts')); }, 60_000);

// Somebody who had fallen in the same step was asked for his guns: 17 of 28 late missions stopped, and no test fought long enough to see it
it.skipIf(!existsSync(resolve(root, 'extracted/MISSIONS0001')))('goes on for eight minutes of hard fighting', async () => {
  const { ctx, step } = await code.startBattle(code.setupOf(code.battleOf('ATP3M1FR'))), robot = new code.Robot(ctx);
  for (let i = 0; i < 8 * 1500; i++) { robot.think(); step(); }
  const fallen = ctx.gameStats.unitsLost[0] + ctx.gameStats.unitsLost[1];
  expect(fallen).toBeGreaterThan(50);
}, 120_000);
