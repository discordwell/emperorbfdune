import type { GameContext } from '../../core/GameContext';
import { Health, Owner, Position, unitQuery } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { TILE_SIZE } from '../../utils/MathUtils';
import { defOf, tell } from './Specials';

/** Bombs below an Eye in the Sky, as many as its model has. */
const BOMBS = 6, SPREAD = 2.2;

/** The Eye in the Sky breaks up: bombs on whatever is below, and its saboteur comes down. */
export function dropBombs(ctx: GameContext, eid: number): void {
  const x = Position.x[eid], z = Position.z[eid], owner = Owner.playerId[eid];
  tell('bombs', eid);
  Health.current[eid] = 0;
  EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, consumed: true });
  for (let i = 0; i < BOMBS; i++) {
    const turn = i / BOMBS * Math.PI * 2;
    ctx.combatSystem.damage.explode(defOf(ctx, eid)?.resource || 'EITSBomb_B', x + Math.cos(turn) * SPREAD, z + Math.sin(turn) * SPREAD, { eid: -1, owner });
  }
}

/** It carries a saboteur, who gets away also when it is shot down. */
export function letSaboteurOut(ctx: GameContext, eid: number): void {
  const x = Position.x[eid], z = Position.z[eid];
  const man = ctx.spawnUnit(ctx.game.getWorld(), 'ORSaboteur', Owner.playerId[eid], x, z);
  if (man < 0) return;
  Position.y[man] = Position.y[eid];
  ctx.descendingUnits.set(man, { startTick: ctx.game.getTickCount(), duration: 40 });
}

/** AA mines burst into rockets when an enemy aircraft comes near. */
export function updateAirMines(ctx: GameContext, tick: number): void {
  const { fighters: f, nearby, shots, arsenal, sight } = ctx.combatSystem;
  for (const eid of unitQuery(ctx.game.getWorld())) {
    if ((tick + eid) % 4 !== 0 || !f.lives(eid)) continue;
    const def = f.of(eid).unit!;
    if (!def.airborneMine) continue;
    const reach = def.viewRange * TILE_SIZE;
    const count = nearby.units(Position.x[eid], Position.z[eid], reach, found);
    const targets: number[] = [];
    for (let i = 0; i < count; i++) {
      const other = found[i];
      if (f.lives(other) && f.flies[other] && f.isFoe(Owner.playerId[eid], other) && f.gapTo(Position.x[eid], Position.z[eid], other) < reach
        && sight.sees(Owner.playerId[eid], Position.x[other], Position.z[other])) targets.push(other);
    }
    if (targets.length === 0) continue;
    const gun = arsenal.bomb(def.resource);
    for (let i = 0; i < def.lifespan; i++) shots.fire(gun, eid, targets[i % targets.length], 0, 0, 1);
    tell('mineBurst', eid);
    Health.current[eid] = 0;
    EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, consumed: true });
  }
}
const found = new Int32Array(256);
