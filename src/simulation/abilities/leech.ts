import type { GameContext } from '../../core/GameContext';
import type { Gun } from '../combat/Arsenal';
import type { Culprit } from '../combat/Damage';
import { Health, Owner, Position } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { defOf, tell } from './Specials';

export function canBeLeeched(ctx: GameContext, eid: number): boolean {
  const def = defOf(ctx, eid);
  return def !== null && !def.infantry && !def.canFly && !def.cantBeLeeched && !ctx.specials.larvae.has(eid);
}

/** A larva that hits a vehicle stays in it. */
export function plantLarva(ctx: GameContext, gun: Gun, target: number, by: Culprit, type: string): boolean {
  if (ctx.diplomacy.isFriend(by.owner, Owner.playerId[target]) || !canBeLeeched(ctx, target)) return false;
  ctx.specials.larvae.set(target, { owner: by.owner, type, health: gun.bullet.leechHealth });
  tell('larvaOn', target, by.owner, Owner.playerId[target]);
  return true;
}

/** An engineer or a repair vehicle gets it out. */
export function removeLarva(ctx: GameContext, eid: number): void {
  if (ctx.specials.larvae.delete(eid)) tell('larvaOff', eid);
}

/** Steps between two bites. */
const BITES = 25;

export function updateLarvae(ctx: GameContext, tick: number): void {
  const { damage, arsenal } = ctx.combatSystem;
  const gun = arsenal.bomb('Leech_B');
  for (const [eid, larva] of ctx.specials.larvae) if ((tick + eid) % BITES === 0) damage.take(eid, gun.bullet.leechDamage * BITES, { eid: -1, owner: larva.owner }, 'leeched');
}

/** A vehicle that dies with a larva in it becomes a leech. */
export function hatch(ctx: GameContext, eid: number): void {
  const larva = ctx.specials.larvae.get(eid);
  if (!larva) return;
  ctx.specials.larvae.delete(eid);
  const born = ctx.spawnUnit(ctx.game.getWorld(), larva.type, larva.owner, Position.x[eid], Position.z[eid]);
  if (born >= 0) tell('leechBorn', born);
}

/** The touch of a Contaminator: the man dies and rises as one of them. */
export function contaminate(ctx: GameContext, target: number, by: Culprit, type: string): boolean {
  const def = defOf(ctx, target);
  if (!def?.infantry || def.cantBeLeeched || ctx.diplomacy.isFriend(by.owner, Owner.playerId[target])) return false;
  const x = Position.x[target], z = Position.z[target], victim = Owner.playerId[target];
  Health.current[target] = 0;
  EventBus.emit('unit:died', { entityId: target, killerEntity: by.eid, deathType: 'dissolve' });
  const born = ctx.spawnUnit(ctx.game.getWorld(), type, by.owner, x, z);
  if (born >= 0) tell('contaminated', born, by.owner, victim);
  if (by.eid >= 0) ctx.combatSystem.addXp(by.eid, def.score);
  return true;
}
