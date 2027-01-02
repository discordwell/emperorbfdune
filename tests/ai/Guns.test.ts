import { beforeAll, expect } from 'vitest';
import { it } from '../withGame';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../..'), T = 2, ORDOS = 3;
let code: typeof import('../../tools/battle/stage');
beforeAll(async () => {
  const { loadBattleCode } = await import('../../tools/battle/bundle.mjs' as string);
  code = await loadBattleCode(resolve(root, 'tools/battle/stage.ts'));
}, 60_000);

/** Three Kobras of a computer player in the middle, places in tiles east of them: in how many of 100 looks from the 4th to the 16th second do they stand set up and fire at something in their reach? */
async function looksFiring(at: { base: number; front: number; scouts: number[] }, enemies: [type: string, dx: number][]): Promise<number> {
  const stage = await code.openStage(root), { ctx, sand } = stage, { Health, Owner, AttackTarget, unitQuery } = code.ecs, world = ctx.game.getWorld();
  ctx.spawnBuilding(world, 'ORSmWindtrap', ORDOS, sand.x + at.base * T, sand.z);
  const kobras = [-3, 0, 3].map(dz => stage.spawn('ORKobra', ORDOS, 0, dz));
  for (const dx of at.scouts) stage.spawn('ORScout', ORDOS, dx, 6);
  // They hold their position: shelled men would step out of reach
  enemies.forEach(([type, dx], i) => ctx.combatSystem.setStance(stage.spawn(type, 1, dx, (i - enemies.length / 2) * 2), 2));
  const ai = ctx.aiPlayers[ORDOS - 1] as any;
  let firing = 0, looks = 0;
  for (let i = 0; i < 400; i++) {
    for (const eid of unitQuery(world)) Health.current[eid] = Health.max[eid];
    ai.update(world, 0);
    ai.mind.army.front = { x: sand.x + at.front * T, z: sand.z };
    stage.run(1);
    if (i < 100 || i % 10 !== 0) continue;
    looks += kobras.length;
    firing += kobras.filter(eid => ctx.combatSystem.isDeployed(eid) && AttackTarget.active[eid] === 1 && Owner.playerId[AttackTarget.entityId[eid]] === 1
      && ctx.combatSystem.inReach(eid, AttackTarget.entityId[eid])).length;
  }
  return Math.round(100 * firing / looks);
}

it('a Kobra that hits an enemy from where it stands is not called back to the front, however strong he is', async () => {
  const strong = Array.from({ length: 8 }, (): [string, number] => ['ATMinotaurus', 13]);
  expect(await looksFiring({ base: -6, front: -16, scouts: [8] }, strong)).toBeGreaterThan(80);
}, 60_000);

it('a Kobra with an enemy in its reach does not pack up for one at the base behind it', async () => {
  expect(await looksFiring({ base: -17, front: -17, scouts: [8, -20] }, [['ATInfantry', 13], ['ATInfantry', 13], ['ATMongoose', -33], ['ATMongoose', -33]])).toBeGreaterThan(80);
}, 60_000);
