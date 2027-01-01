import type { GameContext } from '../../core/GameContext';
import { AttackTarget, MoveTarget, Owner, Position } from '../../core/ECS';
import { Rest } from '../combat/Fighters';
import { defOf, tell } from './Specials';

/** Kindjal, Mortar and Kobra take a second to set up their gun or to pack it. */
const SET_UP = 25;
/** So long those whom nobody leads have to stand first, `NumTicksStandingStillUntilDeploy` in ai.ini: on the march they fight with the small gun. */
const STANDS_FIRST = 160;

export const hasBigGun = (ctx: GameContext, eid: number) => { const def = defOf(ctx, eid); return !!def && (def.kobra || def.deployInf); };

export function setUp(ctx: GameContext, eid: number, up: boolean): void {
  if (ctx.specials.settingUp.has(eid) || ctx.combatSystem.isDeployed(eid) === up) return;
  ctx.specials.settingUp.set(eid, { until: ctx.game.getTickCount() + SET_UP, to: up ? 1 : 0 });
  ctx.combatSystem.rest(eid, Rest.SettingUp, true);
  if (up) { // it stays here: nothing that it was on the way to may take it along again
    ctx.combatSystem.clearAttackMove([eid]);
    MoveTarget.active[eid] = 0;
  }
  tell(up ? 'setUp' : 'packUp', eid);
}

export function updateBigGuns(ctx: GameContext, tick: number): void {
  const { combatSystem, specials } = ctx;
  for (const [eid, { until, to }] of specials.settingUp) {
    if (tick < until) continue;
    specials.settingUp.delete(eid);
    combatSystem.rest(eid, Rest.SettingUp, false);
    combatSystem.setDeployed(eid, to === 1);
    if (to) specials.deployed.set(eid, {}); else specials.deployed.delete(eid);
  }
}

/** Garrisons of a map and the sides of a mission have nobody who tells them when: once they have stood for a while they set up for an enemy whom only the big gun reaches. */
export function setUpUnled(ctx: GameContext, eid: number): void {
  const { combatSystem: combat, totalPlayers, specials: { standing } } = ctx, tick = ctx.game.getTickCount();
  if (combat.isDeployed(eid) || (Owner.playerId[eid] < totalPlayers && !combat.holdsPost(eid))) return;
  if (tick - (standing.get(eid) ?? tick) >= STANDS_FIRST && needsBigGun(ctx, eid)) { setUp(ctx, eid, true); return; }
  if (MoveTarget.active[eid] === 1) standing.delete(eid);
  else if (!standing.has(eid)) standing.set(eid, tick);
}

function needsBigGun({ combatSystem: combat }: GameContext, eid: number): boolean {
  const target = combat.targetOf(eid);
  if (target < 0) return false;
  const [near, far] = combat.fighters.of(eid).reach, gap = combat.fighters.gapTo(Position.x[eid], Position.z[eid], target);
  return gap > near && gap < far;
}

/** Sent somewhere, or against something out of its reach, it packs up first and then goes. */
export function packWhenSent(ctx: GameContext, eid: number): void {
  const { combatSystem: combat } = ctx;
  if (!combat.isDeployed(eid) || !hasBigGun(ctx, eid)) return;
  if (MoveTarget.active[eid] === 1 || (AttackTarget.active[eid] === 1 && !combat.inReach(eid, AttackTarget.entityId[eid]))) setUp(ctx, eid, false);
}
