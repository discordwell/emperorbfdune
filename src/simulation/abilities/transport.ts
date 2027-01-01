import type { GameContext } from '../../core/GameContext';
import { AttackTarget, Health, MoveTarget, Owner, Position } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { freeSpot } from '../Doors';
import { canTeach, teach } from './instructor';
import { defOf, tell } from './Specials';

const TOUCH = 1.5;
const INSIDE = -999;

export function canBoard(ctx: GameContext, man: number, carrier: number): boolean {
  const def = defOf(ctx, carrier);
  return def !== null && def.apc && defOf(ctx, man)?.infantry === true && Owner.playerId[man] === Owner.playerId[carrier]
    && ctx.combatSystem.fighters.lives(carrier) && Position.x[man] >= 0
    && (ctx.specials.passengers.get(carrier)?.length ?? 0) < def.passengerCapacity;
}

/** Is there something for this man to go into: room in a carrier, or a barracks where he can teach? */
export function canGoInto(ctx: GameContext, man: number, place: number): boolean {
  return canBoard(ctx, man, place) || canTeach(ctx, man, place);
}

/** Send men into a carrier or a barracks; whoever finds it full stays outside. */
export function board(ctx: GameContext, men: readonly number[], carrier: number): boolean {
  const able = men.filter(man => canGoInto(ctx, man, carrier));
  for (const man of able) {
    if (ctx.specials.boarding.get(man)?.eid === carrier) continue;
    AttackTarget.active[man] = 0;
    ctx.combatSystem.forgetOrders(man);
    ctx.specials.boarding.set(man, { eid: carrier });
  }
  return able.length > 0;
}

export function updateBoarding(ctx: GameContext): void {
  for (const [man, { eid: carrier }] of ctx.specials.boarding) {
    // Sent away, or onto a building or an enemy: five saboteurs climbed in who should have blown up a yard
    if (!canGoInto(ctx, man, carrier) || ctx.combatSystem.wasSentAway(man) || AttackTarget.active[man] === 1) { ctx.specials.boarding.delete(man); continue; }
    if (!ctx.combatSystem.approach(man, carrier, TOUCH)) continue;
    ctx.specials.boarding.delete(man);
    if (ctx.combatSystem.fighters.building[carrier]) { teach(ctx, man); continue; }
    putInside(ctx, man, carrier);
    tell('boarded', carrier);
  }
}

export function putInside(ctx: GameContext, man: number, carrier: number): void {
  const inside = ctx.specials.passengers.get(carrier) ?? [];
  inside.push(man);
  ctx.specials.passengers.set(carrier, inside);
  Position.x[man] = Position.y[man] = Position.z[man] = INSIDE;
  MoveTarget.active[man] = AttackTarget.active[man] = 0;
  ctx.combatSystem.forgetOrders(man);
}

export function unload(ctx: GameContext, carrier: number): number {
  const inside = ctx.specials.passengers.get(carrier) ?? [];
  ctx.specials.passengers.delete(carrier);
  inside.forEach((man, i) => {
    const turn = i / inside.length * Math.PI * 2;
    const spot = freeSpot(ctx, Position.x[carrier] + Math.cos(turn) * 3.5, Position.z[carrier] + Math.sin(turn) * 3.5, true, 0.5);
    Position.x[man] = spot.x;
    Position.z[man] = spot.z;
    Position.y[man] = ctx.terrain.getHeightAt(spot.x, spot.z) + 0.1;
  });
  if (inside.length > 0) tell('unloaded', carrier);
  return inside.length;
}

/** Whoever sits in a carrier dies with it. */
export function loseCarrier(ctx: GameContext, carrier: number): void {
  const inside = ctx.specials.passengers.get(carrier) ?? [];
  ctx.specials.passengers.delete(carrier);
  for (const man of inside) {
    Health.current[man] = 0;
    EventBus.emit('unit:died', { entityId: man, killerEntity: -1, silent: true });
  }
}
