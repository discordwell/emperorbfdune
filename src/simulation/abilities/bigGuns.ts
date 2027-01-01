import type { GameContext } from '../../core/GameContext';
import { AttackTarget, MoveTarget, Owner, Position } from '../../core/ECS';
import { leadingComputer } from '../Leaders';
import { TILE_SIZE } from '../../utils/MathUtils';
import { Rest } from '../combat/Fighters';
import { standsInPoison } from '../Footing';
import { defOf, tell } from './Specials';

/** Kindjal, Mortar and Kobra take a second to set up their gun or to pack it. */
const SET_UP = 25;
/** So long those whom nobody leads have to stand first, `NumTicksStandingStillUntilDeploy` in ai.ini: on the march they fight with the small gun. */
const STANDS_FIRST = 160;

export const hasBigGun = (ctx: GameContext, eid: number) => { const def = defOf(ctx, eid); return !!def && (def.kobra || def.deployInf); };

/** Is it set up, or about to be? */
const willStand = ({ specials, combatSystem }: GameContext, eid: number) => (specials.settingUp.get(eid)?.to ?? Number(combatSystem.isDeployed(eid))) === 1;

/** A big gun as the player is told of it, with the tiles that it reaches packed and set up. */
export interface Gun { state: 'packed' | 'settingUp' | 'setUp' | 'packing'; reach: number; reachSetUp: number }

export function gunOf(ctx: GameContext, eid: number): Gun | null {
  if (!hasBigGun(ctx, eid)) return null;
  const isUp = willStand(ctx, eid), reach = (setUp: boolean) => +(ctx.combatSystem.reachWhen(eid, setUp) / TILE_SIZE).toFixed(1);
  return { state: ctx.specials.settingUp.has(eid) ? isUp ? 'settingUp' : 'packing' : isUp ? 'setUp' : 'packed', reach: reach(false), reachSetUp: reach(true) };
}

/** Key D for some of them: all set up as long as one is not, and they pack only when all stand. */
export function turnGuns(ctx: GameContext, eids: number[]): void {
  const { combatSystem: combat, specials } = ctx, up = !eids.every(eid => willStand(ctx, eid));
  for (const eid of eids) {
    // From now on it stands because the player wants it, and not for a target
    if (up && AttackTarget.active[eid] === 1 && !combat.inReach(eid, AttackTarget.entityId[eid], true)) AttackTarget.active[eid] = 0;
    const standing = specials.settingUp.get(eid) ?? specials.deployed.get(eid);
    if (standing) standing.forTarget = false;
    if (up) combat.clearAttackMove([eid]);
    setUp(ctx, eid, up);
  }
}

/**
 * `byItself`: it goes on with its attack-move afterwards. A gun that set itself up for an ordered target packs again when nothing
 * is left in its reach.
 */
export function setUp(ctx: GameContext, eid: number, up: boolean, byItself = false): void {
  ctx.specials.displaced.delete(eid);
  if (willStand(ctx, eid) === up) return;
  const forTarget = up && byItself && AttackTarget.active[eid] === 1;
  ctx.specials.settingUp.set(eid, { until: ctx.game.getTickCount() + SET_UP, to: up ? 1 : 0, forTarget });
  ctx.combatSystem.rest(eid, Rest.SettingUp, true);
  if (up) MoveTarget.active[eid] = 0;
  if (!byItself) ctx.combatSystem.clearAttackMove([eid]);
  tell(up ? 'setUp' : 'packUp', eid);
}

export function updateBigGuns(ctx: GameContext, tick: number): void {
  const { combatSystem, specials } = ctx;
  for (const [eid, { until, to, forTarget }] of specials.settingUp) {
    if (tick < until) continue;
    specials.settingUp.delete(eid);
    combatSystem.rest(eid, Rest.SettingUp, false);
    combatSystem.setDeployed(eid, to === 1);
    if (to) specials.deployed.set(eid, { forTarget }); else specials.deployed.delete(eid);
  }
}

/** Garrisons of a map and the sides of a mission have nobody who tells them when: once they have stood for a while they set up for an enemy whom only the big gun reaches. */
export function setUpUnled(ctx: GameContext, eid: number): void {
  const { combatSystem: combat, totalPlayers, specials: { standing } } = ctx, tick = ctx.game.getTickCount();
  if (combat.isDeployed(eid) || (Owner.playerId[eid] < totalPlayers && !combat.holdsPost(eid))) return;
  const target = combat.targetOf(eid);
  if (tick - (standing.get(eid) ?? tick) >= STANDS_FIRST && target >= 0 && needsBigGun(ctx, eid, target)) { setUp(ctx, eid, true); return; }
  if (MoveTarget.active[eid] === 1) standing.delete(eid);
  else if (!standing.has(eid)) standing.set(eid, tick);
}

/**
 * A person's gun stands up by itself: on an attack-move before something that it reaches, and sent at a target as soon as only the
 * big gun reaches that. Without a target the attack-move takes it on.
 */
export function setUpOnTheWay(ctx: GameContext, eid: number): void {
  const { combatSystem: combat } = ctx;
  // At every step: with a look at each fifth a third of the mortars walked into the reach of a flame turret first
  if (combat.isDeployed(eid) || combat.isRooted(eid) || leadingComputer(ctx, Owner.playerId[eid])) return;
  const wants = AttackTarget.active[eid] === 1 ? needsBigGun(ctx, eid, AttackTarget.entityId[eid]) : combat.isAttackMove(eid) && combat.targetForBigGun(eid) >= 0;
  if (wants && (combat.getStance(eid) === 2 || !standsInPoison(ctx, eid))) setUp(ctx, eid, true, true);
}

/** Packs to get out of poison. What it was sent at it goes on with; without an order it sets up again on the next clean ground. */
export function packToLeave(ctx: GameContext, eid: number): void {
  setUp(ctx, eid, false, true);
  if (AttackTarget.active[eid] === 0 && !ctx.combatSystem.isAttackMove(eid)) ctx.specials.displaced.set(eid, {});
}

export function setUpAgain(ctx: GameContext, eid: number): void {
  const { combatSystem: combat, specials } = ctx;
  if (!specials.displaced.has(eid) || combat.isRooted(eid)) return;
  const isFree = combat.isWaiting(eid);
  if (isFree && (MoveTarget.active[eid] === 1 || standsInPoison(ctx, eid))) return;
  specials.displaced.delete(eid);
  if (isFree) setUp(ctx, eid, true);
}

function needsBigGun({ combatSystem: combat }: GameContext, eid: number, target: number): boolean {
  return combat.canTarget(eid, target) && combat.inReach(eid, target, true) && !combat.inReach(eid, target);
}

/** Sent somewhere, or against something out of its reach, it packs up first and then goes. */
export function packWhenSent(ctx: GameContext, eid: number): void {
  const { combatSystem: combat } = ctx;
  if (!combat.isDeployed(eid) || !hasBigGun(ctx, eid)) return;
  // The same attack order given again, as a hurried person does, must not take it down before what it shoots at: it would never fire
  if (MoveTarget.active[eid] === 1 && combat.isAttackMove(eid) && combat.targetForBigGun(eid) >= 0) { MoveTarget.active[eid] = 0; return; }
  const isSent = MoveTarget.active[eid] === 1 || (AttackTarget.active[eid] === 1 && !combat.inReach(eid, AttackTarget.entityId[eid]));
  if (isSent || (ctx.specials.deployed.get(eid)?.forTarget && combat.isOutOfWork(eid))) setUp(ctx, eid, false, combat.isAttackMove(eid));
}
