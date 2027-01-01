import type { GameContext } from '../../core/GameContext';
import { AttackTarget, Health, Owner } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { tell } from './Specials';
import { removeLarva } from './leech';

const TOUCH = 1.2;

/** An engineer can take a building of an enemy or of nobody (the Ordos win their home world back outpost by outpost), mend one of his own side or its friends and take a leech off a vehicle. */
export function engineerCanUse(ctx: GameContext, eid: number, target: number): boolean {
  const f = ctx.combatSystem.fighters;
  if (!f.lives(target)) return false;
  const side = Owner.playerId[eid], own = f.isFriend(side, target);
  if (!f.building[target]) return own && ctx.specials.larvae.has(target);
  return own ? Health.current[target] < Health.max[target] : f.of(target).building!.canBeEngineered;
}

export function engineerAtWork(ctx: GameContext, eid: number, target: number): void {
  if (!engineerCanUse(ctx, eid, target)) { AttackTarget.active[eid] = 0; return; }
  if (!ctx.combatSystem.approach(eid, target, TOUCH)) return;
  AttackTarget.active[eid] = 0;
  const f = ctx.combatSystem.fighters, owner = Owner.playerId[eid], before = Owner.playerId[target];
  if (!f.building[target]) { removeLarva(ctx, target); return; }
  if (f.isFriend(owner, target)) {
    Health.current[target] = Health.max[target];
    tell('mended', target);
  } else {
    capture(ctx, target, owner);
    tell('captured', target, owner, before);
  }
  Health.current[eid] = 0;
  EventBus.emit('unit:died', { entityId: eid, killerEntity: -1, silent: true });
}

export function capture(ctx: GameContext, building: number, owner: number): void {
  const name = ctx.combatSystem.fighters.of(building).name, before = Owner.playerId[building];
  ctx.productionSystem.removePlayerBuilding(before, name);
  ctx.repairingBuildings.delete(building);
  Owner.playerId[building] = owner;
  ctx.productionSystem.addPlayerBuilding(owner, name);
  ctx.combatSystem.registerUnit(building, name);
}
