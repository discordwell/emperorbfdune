/** Aircraft against one target that does not shoot back, for tests/battle/aircraft.test.ts. */
import { AttackTarget, Health, Position } from '../../src/core/ECS';
import { createBattle, step } from './battle';

const MIDDLE = { x: 130, z: 130 };

export async function sky(root: string) {
  const ctx = await createBattle(root, { map: 'M29', seed: 3, players: [{ prefix: 'AT', difficulty: 'normal' }, { prefix: 'HK', difficulty: 'easy' }] });
  for (const ai of ctx.aiPlayers) ai.update = () => {};
  ctx.sandwormSystem.wild = false;
  const world = ctx.game.getWorld(), { x, z } = MIDDLE;
  return {
    pads: [0, 1].map(i => ctx.spawnBuilding(world, 'ATHelipad', 0, x - 40 + i * 12, z + 36)),
    target(type: string) {
      const eid = ctx.spawnUnit(world, type, 1, x, z);
      Health.current[eid] = Health.max[eid] = 1e6;
      ctx.combatSystem.setSuppressed(eid, true);
      return eid;
    },
    fly: (type: string, count: number) => Array.from({ length: count }, (_, i) => ctx.spawnUnit(world, type, 0, x - 30 + i * 4, z + 30)),
    attack: (eids: number[], target: number) => { step(ctx); ctx.commands.execute({ type: 'attack', eids, target }); return AttackTarget.active[eids[0]] === 1; },
    go: (steps: number, each = () => {}) => { for (let i = 0; i < steps; i++) { step(ctx); each(); } },
    at: (eid: number) => ({ x: Position.x[eid], z: Position.z[eid] }),
    between: (a: number, b: number) => Math.hypot(Position.x[a] - Position.x[b], Position.z[a] - Position.z[b]),
    ammo: (eid: number) => ctx.aircraftAmmo.get(eid)!,
    load: (eid: number, shots: number) => { ctx.aircraftAmmo.set(eid, shots); },
    isRearming: (eid: number) => ctx.rearmingAircraft.has(eid),
  };
}
