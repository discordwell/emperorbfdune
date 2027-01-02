/** Is the twin the same as the rules? Both sides write down what the page is told of, each by itself (tools/play/twin.mjs). */
import { COMPONENTS, Health, Owner, QUERIES, entityIds, hasComponent, unitQuery } from '../core/ECS';
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { scopeOfBattle } from '../core/save/GameState';
import { differences, writeState, type StateImage } from '../core/save/StateImage';
import { BY_CELL, BY_ENTITY, BY_SHOT } from './columns';
import { TOLD } from './told';

export interface Look { step: number; images: Record<string, StateImage> }

export function lookAt(ctx: GameContext): Look {
  const whole = scopeOfBattle(ctx), told = new Set(TOLD.map(({ field, holder }) => holder(ctx)?.[field]));
  // What is a part of a save has a name there, and here all of it is wanted
  const scope = { ...whole, names: new Map([...whole.names].filter(([value]) => !told.has(value))) };
  const world = ctx.game.getWorld(), { commands, combatSystem } = ctx, ids = entityIds().count;
  const own = unitQuery(world).filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0);
  const parts: Record<string, unknown> = {
    ids,
    components: Array.from({ length: ids }, (_, eid) => Object.values(COMPONENTS).reduce((bits, store, i) => hasComponent(world, store, eid) ? bits | 1 << i : bits, 0)),
    lists: Object.fromEntries(Object.entries(QUERIES).map(([name, query]) => [name, [...query(world)]])),
    rows: BY_ENTITY.map(row => row(ctx).slice(0, ids)),
    shots: BY_SHOT.map(row => row(ctx).slice(0, combatSystem.shots.count)),
    guns: [...combatSystem.shots.gun],
    cells: BY_CELL.map(row => row(ctx).slice()),
    ground: ctx.terrain['terrainData'].slice(),
    spice: ctx.terrain['spiceAmount'].slice(),
    errands: own.map(eid => [eid, commands.routeOf(eid), combatSystem.isAttackMove(eid), combatSystem.getEscortTarget(eid) ?? null, combatSystem.targetOf(eid)]),
    ...Object.fromEntries(TOLD.map(({ name, field, holder }) => [name, holder(ctx)?.[field]])),
  };
  return {
    step: ctx.game.getTickCount(),
    images: Object.fromEntries(Object.entries(parts).map(([name, value]) => [name, writeState(scope, new Map([[name, { value }]]))])),
  };
}

export const differ = (here: Look, there: Look): string[] =>
  Object.keys(there.images).flatMap(name => differences(here.images[name], there.images[name], 2).map(line => `step ${there.step}, page | rules: ${line}`));
