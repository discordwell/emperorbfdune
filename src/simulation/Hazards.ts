/** What the desert and old shots do to whoever stands in the wrong place: poison and fallout. */
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { ImpactType } from '../config/WeaponDefs';
import { Health, Owner } from '../core/ECS';
import type { Gun } from './combat/Arsenal';
import { blastRoom } from './combat/Damage';
import { isCleanFor, leavePoison, stepBack, wayToGround } from './Footing';
import { leadingComputer } from './Leaders';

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
    if (ctx.groundSplats.length === 0) return;
    const reach = poolOf(ctx, 'inkvine').blast;
    for (const pool of ctx.groundSplats) {
      if (pool.type !== 'inkvine' || Math.hypot(pool.x - x, pool.z - z) > reach) continue;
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
  // The guns of a computer player wait for his word
  ctx.combatSystem.setPlacesForGuns({
    isAsked: eid => !leadingComputer(ctx, Owner.playerId[eid]), isClean: (eid, x, z) => isCleanFor(ctx, eid, x, z), wayTo: (eid, x, z) => wayToGround(ctx, eid, x, z),
  });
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
  leavePoison(ctx, poolsNow(ctx), poolCells(ctx));
}

/** A pool as it is now. `damage`: what it still does to somebody without armour before it is gone */
export interface Puddle { x: number; z: number; gun: Gun; owner: number; damage: number }
export interface Pool { x: number; z: number; room: number }

/** All, or those around a place */
export const poolsNow = (ctx: GameContext, at: { x: number; z: number } | null = null, around = Infinity): Puddle[] => (at ? ctx.groundSplats.filter(({ x, z }) => Math.hypot(x - at.x, z - at.z) <= around) : ctx.groundSplats).map(({ x, z, type, ticksLeft, ownerPlayerId }) => {
  const gun = poolOf(ctx, type);
  return { x, z, gun, owner: ownerPlayerId, damage: gun.damage * (ticksLeft / (type === 'burning' ? BURNS_FASTER : 1)) };
});

/** World units of a cell, and cells on each side of the largest map */
const CELL = 8, WIDE = 64;
const cellOf = (v: number): number => Math.max(0, Math.min(WIDE - 1, Math.floor(v / CELL)));
/** A rough look at who may stand in a pool: of thousands beside hundreds of pools few do. */
function poolCells(ctx: GameContext): (x: number, z: number) => boolean {
  const cells = new Uint8Array(WIDE * WIDE), rooms = new Map<string, number>();
  let largest = 0;
  for (const { size } of ctx.gameRules.units.values()) largest = Math.max(largest, size);
  for (const { x, z, type } of ctx.groundSplats) {
    const room = rooms.get(type) ?? blastRoom(poolOf(ctx, type), { size: largest });
    rooms.set(type, room);
    for (let cz = cellOf(z - room); cz <= cellOf(z + room); cz++) cells.fill(1, cz * WIDE + cellOf(x - room), cz * WIDE + cellOf(x + room) + 1);
  }
  return (x, z) => cells[cellOf(z) * WIDE + cellOf(x)] === 1;
}

/** The pools around a place that somebody minds, each with the distance at which it does not touch him. */
export function poolsFor(ctx: GameContext, eid: number, x: number, z: number, around: number, all: readonly Puddle[] = poolsNow(ctx, { x, z }, around)): Pool[] {
  const { damage, fighters } = ctx.combatSystem, unit = fighters.of(eid).unit!;
  return all.flatMap(pool => {
    if (Math.hypot(pool.x - x, pool.z - z) > around) return [];
    const costs = pool.damage * damage.share(pool.gun, eid) * damage.sideOf(pool.gun, eid, { eid: -1, owner: pool.owner });
    return costs > MINDS * Health.max[eid] ? [{ x: pool.x, z: pool.z, room: blastRoom(pool.gun, unit) }] : [];
  });
}
