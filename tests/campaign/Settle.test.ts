/** An MCV looks for its own place by the length of the way and not by the distance through the air. */
import { beforeAll, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadBattleCode, root } from '../../tools/battle/bundle.mjs';

let code: typeof import('../../tools/missions/code/testing');
beforeAll(async () => { code = await loadBattleCode(resolve(root, 'tools/missions/code/testing.ts')); }, 60_000);

// The rock next to it lay on a cliff whose only way up is at the other end of the map: it was under way for more than two minutes
it.skipIf(!existsSync(resolve(root, 'extracted/MISSIONS0001')))('unpacks soon after the order in a valley under a cliff', async () => {
  const { ctx, step } = await code.startBattle(code.setupOf(code.battleOf('ORP2M5SM'))), { ecs } = code, world = ctx.game.getWorld();
  step(5);
  const mcv = [...ecs.unitQuery(world)].find(eid => ecs.Owner.playerId[eid] === 0 && ctx.typeRegistry.unitTypeNames[ecs.UnitType.id[eid]] === 'MCV')!;
  ctx.orders.give({ type: 'use', eids: [mcv], x: ecs.Position.x[mcv], z: ecs.Position.z[mcv] });
  step(60 * 25);
  expect([...ecs.buildingQuery(world)].some(eid => ecs.Owner.playerId[eid] === 0 && ctx.typeRegistry.buildingTypeNames[ecs.BuildingType.id[eid]] === 'ORConYard')).toBe(true);
}, 60_000);
