/** A bare piece of ground of a real map, for scenes of weapons and special units. */
import { createBattle, step } from './battle';
import type { GameContext } from '../../src/core/GameContext';
import { EventBus } from '../../src/core/EventBus';
import {
  AttackTarget, Health, MoveTarget, Owner, Position, UnitType, BuildingType, unitQuery, buildingQuery,
} from '../../src/core/ECS';
import { TerrainType } from '../../src/rendering/TerrainRenderer';
import { TILE_SIZE } from '../../src/utils/MathUtils';
import * as ecs from '../../src/core/ECS';

export { ecs };
export const HOUSES = ['AT', 'HK', 'OR', 'AT'];

export interface Stage {
  ctx: GameContext;
  /** Middle of a wide open place, in world units. */
  sand: { x: number; z: number };
  rock: { x: number; z: number };
  /** Owner 1 is Atreides, 2 Harkonnen, 3 Ordos; `dx`, `dz` in tiles from the middle of the sand. */
  spawn(type: string, owner: number, dx: number, dz: number, ground?: 'sand' | 'rock'): number;
  run(steps: number, until?: () => boolean): number;
  attack(eid: number, target: number): void;
  move(eid: number, dx: number, dz: number): void;
  hp(eid: number): number;
  alive(eid: number): boolean;
  /** Living units of a type. */
  count(type: string, owner?: number): number;
  /** Listens until the stage is cleared. */
  on(event: Parameters<typeof EventBus.on>[0], listener: (data: any) => void): void;
  clear(): void;
}

export async function openStage(root: string, map = 'M29'): Promise<Stage> {
  const ctx = await createBattle(root, {
    map, seed: 1, start: 'empty', players: HOUSES.map(prefix => ({ prefix, difficulty: 'normal' })),
  });
  ctx.sandwormSystem.wild = false;
  ctx.sandstorm.update = () => {};
  const world = () => ctx.game.getWorld();
  const names = ctx.typeRegistry.unitTypeNames;
  const open = (types: TerrainType[], half: number) => {
    const w = ctx.terrain.getMapWidth(), h = ctx.terrain.getMapHeight();
    for (let size = half; size >= 6; size--) {
      for (let tz = size + 4; tz < h - size - 4; tz += 3) for (let tx = size + 4; tx < w - size - 4; tx += 3) {
        let free = true;
        for (let dz = -size; free && dz <= size; dz++) for (let dx = -size; dx <= size; dx++) {
          if (!types.includes(ctx.terrain.getTerrainType(tx + dx, tz + dz))) { free = false; break; }
        }
        if (free) return { x: tx * TILE_SIZE, z: tz * TILE_SIZE };
      }
    }
    throw new Error('no open place');
  };
  const sand = open([TerrainType.Sand, TerrainType.SpiceLow, TerrainType.SpiceHigh], 24);
  const rock = open([TerrainType.Rock], 20);
  const listeners: [any, (data: any) => void][] = [];
  const stage: Stage = {
    ctx, sand, rock,
    spawn(type, owner, dx, dz, ground = 'sand') {
      const at = ground === 'sand' ? sand : rock;
      const x = at.x + dx * TILE_SIZE, z = at.z + dz * TILE_SIZE;
      return ctx.gameRules.buildings.has(type) ? ctx.spawnBuilding(world(), type, owner, x, z) : ctx.spawnUnit(world(), type, owner, x, z);
    },
    run(steps, until) {
      for (let i = 1; i <= steps; i++) { step(ctx); if (until?.()) return i; }
      return steps;
    },
    attack(eid, target) { AttackTarget.entityId[eid] = target; AttackTarget.active[eid] = 1; },
    move(eid, dx, dz) { MoveTarget.x[eid] = sand.x + dx * TILE_SIZE; MoveTarget.z[eid] = sand.z + dz * TILE_SIZE; MoveTarget.active[eid] = 1; },
    hp: eid => Health.current[eid],
    alive: eid => ctx.combatSystem.fighters.lives(eid),
    count: (type, owner) => unitQuery(world()).filter(eid => Health.current[eid] > 0 && names[UnitType.id[eid]] === type && (owner === undefined || Owner.playerId[eid] === owner)).length,
    on(event, listener) { listeners.push([event, listener]); EventBus.on(event, listener); },
    clear() {
      for (const [event, listener] of listeners.splice(0)) EventBus.off(event, listener);
      ctx.sandwormSystem.sendAway(ctx);
      // Buildings first: their crews come out
      for (const query of [buildingQuery, unitQuery]) for (const eid of [...query(world())]) {
        if (Health.current[eid] <= 0) continue;
        Health.current[eid] = 0;
        EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, silent: true });
      }
      ctx.combatSystem.shots.count = 0;
      ctx.groundSplats.length = 0;
      stage.run(250, () => unitQuery(world()).length + buildingQuery(world()).length === 0);
    },
  };
  return stage;
}
