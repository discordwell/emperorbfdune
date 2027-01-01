/** What the desert and old shots do to whoever stands in the wrong place: poison and fallout. */
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { ImpactType } from '../config/WeaponDefs';
import { Health } from '../core/ECS';
import { blastRoom } from './combat/Damage';
import { leavePoison, stepBack } from './Footing';

const GROUND_LIFE = 1000;
/** Steps between two bites of the poison. */
export const POISON_EVERY = 12;
/** Bullets of rules.txt that a pool of ink vine, the same on fire, and the fallout of a Death Hand are made of. */
const POOLS = { inkvine: 'InkVinePoison_B', burning: 'InkVineFlame_B', fallout: 'DeathHandSplat_B' } as const;
/** A pool on fire is gone five times as fast. */
const BURNS_FASTER = 5;
/** Share of his health that somebody must lose in a pool before it is gone, or he does not mind it. */
const MINDS = 0.05;

export function registerHazards(ctx: GameContext): void {
  const poison = (x: number, z: number, type: 'inkvine' | 'fallout', owner: number) => {
    ctx.groundSplats.push({ x, z, type, ticksLeft: GROUND_LIFE, ownerPlayerId: owner });
    EventBus.emit('ground:poisoned', { x, z, type, radius: poolOf(ctx, type).blast });
  };
  // Whatever explodes or burns sets ink vine on fire, except more ink vine
  const ignite = (x: number, z: number) => {
    for (const pool of ctx.groundSplats) {
      if (pool.type !== 'inkvine' || Math.hypot(pool.x - x, pool.z - z) > poolOf(ctx, 'inkvine').blast) continue;
      pool.type = 'burning';
      EventBus.emit('ground:burns', { x: pool.x, z: pool.z });
    }
  };
  EventBus.on('combat:impact', ({ weaponType, x, z, owner }) => {
    if (weaponType === 'InkVine_B') poison(x, z, 'inkvine', owner);
    else ignite(x, z);
  });
  EventBus.on('combat:fire', ({ impactType, targetX, targetZ }) => {
    if (impactType === ImpactType.Flame) ignite(targetX, targetZ);
  });
  EventBus.on('superweapon:struck', ({ owner, type, x, z }) => {
    if (type === 'DeathHand') poison(x, z, 'fallout', owner);
  });
  ctx.combatSystem.setStepBack((eid, shooter) => stepBack(ctx, eid, shooter));
}

export const poolRadius = (ctx: GameContext, type: keyof typeof POOLS) => poolOf(ctx, type).blast;

function poolOf(ctx: GameContext, type: keyof typeof POOLS) { return ctx.combatSystem.arsenal.bomb(POOLS[type], type === 'fallout'); }

/** Ink vine hurts enemy men, fallout everybody. */
export function updatePoisonedGround(ctx: GameContext): void {
  if (ctx.groundSplats.length === 0) return;
  for (const pool of ctx.groundSplats) {
    pool.ticksLeft -= POISON_EVERY * (pool.type === 'burning' ? BURNS_FASTER: 1);
    ctx.combatSystem.damage.spread(poolOf(ctx, pool.type), pool.x, pool.z, false, { eid: -1, owner: pool.ownerPlayerId }, POISON_EVERY);
    if (pool.ticksLeft <= 0) EventBus.emit('ground:clean', { x: pool.x, z: pool.z });
  }
  ctx.groundSplats.splice(0, Infinity, ...ctx.groundSplats.filter(pool => pool.ticksLeft > 0));
  leavePoison(ctx);
}

export interface Pool { x: number; z: number; room: number }

/** The pools around a place that somebody minds, each with the distance at which it does not touch him. */
export function poolsFor(ctx: GameContext, eid: number, x: number, z: number, around: number): Pool[] {
  const { damage, fighters } = ctx.combatSystem, unit = fighters.of(eid).unit!;
  return ctx.groundSplats.flatMap(pool => {
    if (Math.hypot(pool.x - x, pool.z - z) > around) return [];
    const gun = poolOf(ctx, pool.type), steps = pool.ticksLeft / (pool.type === 'burning' ? BURNS_FASTER : 1);
    const costs = gun.damage * steps * damage.share(gun, eid) * damage.sideOf(gun, eid, pool.ownerPlayerId);
    return costs > MINDS * Health.max[eid] ? [{ x: pool.x, z: pool.z, room: blastRoom(gun, unit) }] : [];
  });
}
