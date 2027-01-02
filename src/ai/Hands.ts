import type { GameContext } from '../core/GameContext';
import { AttackTarget, MoveTarget, Position } from '../core/ECS';
import { use } from '../simulation/abilities';

/** The orders a computer player gives. The same ones a person gives with the mouse. */
export class Hands {
  /** Big guns that hit an enemy from where they stand: no other order reaches them */
  readonly firing = new Set<number>();

  /** Orders given so far, one for each group */
  given = 0;

  constructor(private ctx: GameContext) {}

  /** Go there and do not stop to fight. */
  move(eids: number[], x: number, z: number): void {
    eids = eids.filter(eid => !this.firing.has(eid));
    if (eids.length === 0) return;
    this.given++;
    this.release(eids);
    this.ctx.movement.orderMove(eids, x, z);
  }

  /** Go there and fight what comes in the way. */
  attackMove(eids: number[], x: number, z: number): void {
    eids = eids.filter(eid => !this.firing.has(eid));
    if (eids.length === 0) return;
    this.given++;
    this.release(eids);
    this.ctx.movement.orderMove(eids, x, z);
    this.ctx.combatSystem.setAttackMove(eids);
  }

  /** `force`: also somebody who is no enemy */
  attack(eids: number[], target: number, force = false): void {
    const news = eids.filter(eid => !this.firing.has(eid) && (AttackTarget.active[eid] !== 1 || AttackTarget.entityId[eid] !== target) && !isBusy(this.ctx, eid));
    if (news.length === 0) return;
    this.given++;
    this.release(news);
    for (const eid of news) this.ctx.combatSystem.attack(eid, target, force);
  }

  /** Throw at a place, whoever is there or not, until another order comes. */
  fireAt(eids: number[], x: number, z: number): void {
    if (eids.length === 0) return;
    this.given++;
    this.release(eids);
    for (const eid of eids) this.ctx.combatSystem.attackGround(eid, x, z);
  }

  /** Kindjals, mortars and Kobras set their big gun up as soon as it reaches the target, and fire from there. */
  aim(eids: number[], target: number): void {
    const { combatSystem } = this.ctx, others: number[] = [];
    for (const eid of eids) {
      if (!combatSystem.isDeployed(eid) && !combatSystem.inReach(eid, target) && combatSystem.inReach(eid, target, true)) this.setUp(eid);
      else others.push(eid);
    }
    this.attack(others, target);
  }

  setUp(eid: number): void {
    if (!this.ctx.combatSystem.isDeployed(eid) && !this.ctx.specials.settingUp.has(eid)) use(this.ctx, eid);
  }

  isGoingTo(eid: number, x: number, z: number, within: number): boolean {
    return MoveTarget.active[eid] === 1 && Math.hypot(MoveTarget.x[eid] - x, MoveTarget.z[eid] - z) < within;
  }

  private release(eids: number[]): void {
    this.ctx.combatSystem.clearAttackMove(eids);
    for (const eid of eids) {
      this.ctx.combatSystem.clearGuardPosition(eid);
      this.ctx.combatSystem.clearEscortTarget(eid);
    }
  }

  isIdle(eid: number): boolean {
    return MoveTarget.active[eid] !== 1 && AttackTarget.active[eid] !== 1;
  }

  distance(eid: number, x: number, z: number): number {
    return Math.hypot(Position.x[eid] - x, Position.z[eid] - z);
  }
}

/** Is it about to do something that an order would spoil? */
function isBusy(ctx: GameContext, eid: number): boolean {
  const { fuses, settingUp, asleep, boarding, calling } = ctx.specials;
  return fuses.has(eid) || settingUp.has(eid) || asleep.has(eid) || boarding.has(eid) || calling.has(eid);
}
