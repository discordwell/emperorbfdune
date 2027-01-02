/** One large melee of five sides in the middle of the map: everybody fights at once, and the fallen come back at the edge of it. */
import { Health, Owner, Position, unitQuery } from '../../src/core/ECS';
import { TILE_SIZE } from '../../src/utils/MathUtils';
import type { GameContext } from '../../src/core/GameContext';
export { createBattle, step } from './battle';
export { watchSystems } from './crowd';
export { hashGame } from '../../src/core/SimulationHash';

const ARMY = ['Infantry', 'LightInf', 'Sniper', 'Kindjal', 'Mongoose', 'Minotaurus', 'APC', 'Trooper', 'Flamer', 'Assault', 'Buzzsaw', 'InkVine', 'Missile', 'AATrooper', 'Chemical', 'Mortar', 'DustScout', 'Laser', 'Kobra'];

/** Call the result before each step. It returns how many live now. */
export function melee(ctx: GameContext, living: number, { nobodyFalls = false } = {}): () => number {
  const world = ctx.game.getWorld(), sides = ctx.totalPlayers;
  const cx = ctx.terrain.getMapWidth() * TILE_SIZE / 2, cz = ctx.terrain.getMapHeight() * TILE_SIZE / 2;
  const reach = Math.min(Math.sqrt(living) * 1.9 + 10, Math.min(cx, cz) - 8);
  const armies = Array.from({ length: sides }, (_, owner) => {
    const { prefix } = [ctx.house, ...ctx.opponents][owner];
    return { owner, next: 0, types: ARMY.map(name => prefix + name).filter(name => ctx.gameRules.units.has(name)) };
  });
  const spot = (owner: number, n: number): { x: number; z: number } => {
    // Each side in a sector of its own, from the edge inwards
    for (let k = 0; ; k++) {
      const turn = (owner + ((n * 0.618 + k * 0.37) % 1)) / sides * Math.PI * 2, far = reach * Math.sqrt(0.15 + 0.85 * ((n * 0.377 + k * 0.21) % 1));
      const x = cx + Math.cos(turn) * far, z = cz + Math.sin(turn) * far;
      if (k > 40 || !ctx.movement.isBlocked(x, z)) return { x, z };
    }
  };
  return () => {
    const count = new Array(sides).fill(0), idle: number[][] = Array.from({ length: sides }, () => []);
    const tick = ctx.game.getTickCount();
    let total = 0;
    for (const eid of unitQuery(world)) {
      if (!(Health.current[eid] > 0) || Owner.playerId[eid] >= sides) continue;
      if (nobodyFalls) Health.current[eid] = Health.max[eid];
      count[Owner.playerId[eid]]++;
      total++;
      if (tick % 50 === Owner.playerId[eid] * 10 && ctx.combatSystem.isWaiting(eid)) idle[Owner.playerId[eid]].push(eid);
    }
    for (const army of armies) {
      const fresh: number[] = [];
      for (let n = count[army.owner]; n < living / sides; n++, total++) {
        const at = spot(army.owner, army.next);
        fresh.push(ctx.spawnUnit(world, army.types[army.next++ % army.types.length], army.owner, at.x, at.z));
      }
      const go = [...fresh, ...idle[army.owner]];
      if (go.length === 0) continue;
      const foe = (army.owner + 1 + Math.floor(tick / 500) % (sides - 1)) % sides, at = spot(foe, tick);
      ctx.movement.orderMove(go, (at.x + cx) / 2, (at.z + cz) / 2);
      ctx.combatSystem.setAttackMove(go);
    }
    return total;
  };
}

/** As many, but all are friends and march in groups of a thousand, to and fro between the ends of the map. */
export function march(ctx: GameContext, living: number): () => number {
  const world = ctx.game.getWorld(), width = ctx.terrain.getMapWidth() * TILE_SIZE, height = ctx.terrain.getMapHeight() * TILE_SIZE;
  melee(ctx, living)();
  const eids = [...unitQuery(world)];
  for (const eid of eids) Owner.playerId[eid] = 0;
  eids.sort((a, b) => Position.x[a] - Position.x[b] || a - b);
  return () => {
    const tick = ctx.game.getTickCount(), leg = Math.floor(tick / 1000);
    if (tick % 1000 === 0) for (let i = 0; i < eids.length; i += 1000) {
      const side = (i / 1000 + leg) % 2 ? 0.15 : 0.85;
      ctx.movement.orderMove(eids.slice(i, i + 1000), width * (0.1 + 0.8 * (i + 500) / eids.length), height * side);
    }
    return eids.length;
  };
}
