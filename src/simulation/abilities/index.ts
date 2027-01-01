/**
 * Everything special that a unit can do on demand, for a click of a person and for a computer player alike:
 * `abilityOf` says what a unit has, `canUse` whether it works now, `use` does it. `primaryAction` is the click on the
 * selected unit itself. What units do on their own (hide, mend, board, burn) runs in `updateSpecials`.
 */
import type { GameContext } from '../../core/GameContext';
import type { UnitDef } from '../../config/UnitDefs';
import { AttackTarget, Health, MoveTarget, Owner, Position, unitQuery } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { Rest } from '../combat/Fighters';
import { hasBigGun, packWhenSent, setUpAgain, setUpOnTheWay, setUpUnled, turnGuns, updateBigGuns } from './bigGuns';
import { updateCrushing } from './crush';
import { canBeDeviated, deviate, updateDeviated } from './deviator';
import { engineerAtWork, engineerCanUse } from './engineer';
import { canBeLeeched, contaminate, hatch, plantLarva, updateLarvae } from './leech';
import { canFold, fold, updateAsleep } from './niab';
import { interceptIntruders } from './intruders';
import { dropBombs, letSaboteurOut, updateAirMines } from './ordosAir';
import { canProject, endProjection, project, updateReplicas, vanish } from './projector';
import { updateRepair } from './repair';
import { bombOnContact, startFuse, updateFuses } from './selfDestruct';
import { settle, updateSettling } from './settle';
import { defOf } from './Specials';
import { updateStealth } from './stealth';
import { loseCarrier, unload, updateBoarding } from './transport';
import { callWorm, canCallWorm, updateCalling, dismount } from './wormRider';

export { board, canGoInto } from './transport';
export { canTeach } from './instructor';
export { engineerCanUse } from './engineer';
export { gunOf, turnGuns, type Gun } from './bigGuns';

export type AbilityId = 'selfDestruct' | 'bigGun' | 'fold' | 'project' | 'unload' | 'callWorm' | 'dismount' | 'settle' | 'dropBombs';
/** Where, or with whom. */
export interface Aim { x: number; z: number; eid?: number }

export interface Ability {
  id: AbilityId;
  /** What must still be clicked: nothing, a place or a unit. */
  needs: 'nothing' | 'place' | 'unit';
  has(def: UnitDef, ctx: GameContext, eid: number): boolean;
  can(ctx: GameContext, eid: number, aim?: Aim): boolean;
  use(ctx: GameContext, eid: number, aim: Aim): void;
}

const always = () => true;

export const ABILITIES: readonly Ability[] = [
  { id: 'selfDestruct', needs: 'nothing', has: def => def.selfDestruct || def.saboteur || def.infiltrator, can: (ctx, eid) => !ctx.specials.fuses.has(eid), use: startFuse },
  { id: 'bigGun', needs: 'nothing', has: (_def, ctx, eid) => hasBigGun(ctx, eid), can: always, use: (ctx, eid) => turnGuns(ctx, [eid]) },
  { id: 'fold', needs: 'place', has: def => def.niabTank, can: (ctx, eid, aim) => aim ? canFold(ctx, eid, aim.x, aim.z) : !ctx.specials.asleep.has(eid), use: (ctx, eid, aim) => fold(ctx, eid, aim.x, aim.z) },
  { id: 'project', needs: 'unit', has: def => def.projector, can: (ctx, eid, aim) => aim === undefined || (aim.eid !== undefined && canProject(ctx, eid, aim.eid)), use: (ctx, eid, aim) => project(ctx, eid, aim.eid!) },
  { id: 'unload', needs: 'nothing', has: def => def.apc, can: (ctx, eid) => (ctx.specials.passengers.get(eid)?.length ?? 0) > 0, use: (ctx, eid) => { unload(ctx, eid); } },
  { id: 'callWorm', needs: 'nothing', has: def => def.wormRider, can: canCallWorm, use: callWorm },
  { id: 'dismount', needs: 'nothing', has: (_def, ctx, eid) => ctx.sandwormSystem.isRidden(eid), can: always, use: dismount },
  { id: 'settle', needs: 'nothing', has: def => def.mcv, can: always, use: settle },
  { id: 'dropBombs', needs: 'nothing', has: def => def.eyeInTheSky, can: always, use: dropBombs },
];

export function abilityOf(ctx: GameContext, eid: number): Ability | null {
  const def = defOf(ctx, eid);
  return def ? ABILITIES.find(ability => ability.has(def, ctx, eid)) ?? null : null;
}

/** Without an aim: could it be used at all now? A hologram can do nothing special. */
export function canUse(ctx: GameContext, eid: number, aim?: Aim): boolean {
  const ability = abilityOf(ctx, eid);
  return ability !== null && ctx.combatSystem.fighters.lives(eid) && !ctx.specials.replicas.has(eid) && ability.can(ctx, eid, aim);
}

export function use(ctx: GameContext, eid: number, aim?: Aim): boolean {
  const ability = abilityOf(ctx, eid);
  if (!ability || (ability.needs !== 'nothing' && !aim) || !canUse(ctx, eid, aim)) return false;
  ability.use(ctx, eid, aim ?? { x: Position.x[eid], z: Position.z[eid] });
  return true;
}

/** A click on a unit that is selected already: 'done', or what must be clicked next (then call `use` with it), or null. */
export function primaryAction(ctx: GameContext, eid: number): 'done' | 'place' | 'unit' | null {
  if (!canUse(ctx, eid)) return null;
  const { needs } = abilityOf(ctx, eid)!;
  if (needs !== 'nothing') return needs;
  return use(ctx, eid) ? 'done' : null;
}

/** Can this unwarlike unit be sent against that one (engineer, saboteur, infiltrator)? It then goes and does its work. */
export function canWorkOn(ctx: GameContext, eid: number, target: number): boolean {
  const def = defOf(ctx, eid), f = ctx.combatSystem.fighters;
  if (!def || !f.lives(target)) return false;
  if (def.engineer) return engineerCanUse(ctx, eid, target);
  return (def.saboteur || def.infiltrator) && !f.flies[target] && f.isFoe(Owner.playerId[eid], target);
}

export function registerSpecials(ctx: GameContext): void {
  const { combatSystem: combat, specials } = ctx, f = combat.fighters;
  combat.damage.onSpecialHit = (gun, target, by) => {
    if (gun.bullet.deviate) return deviate(ctx, target, by);
    const shooter = gun.turret.name === 'TLContaminatorGun' ? 'TLContaminator' : 'TLLeech';
    return shooter === 'TLContaminator' ? contaminate(ctx, target, by, shooter) : plantLarva(ctx, gun, target, by, shooter);
  };
  combat.damage.onReplicaHit = eid => vanish(ctx, eid);
  // A special weapon goes for what it is made for
  combat.worth = (eid, target) => {
    const bullet = f.of(eid).guns[0].bullet;
    if (bullet.deviate) return canBeDeviated(ctx, target) ? 3 : 0.05;
    if (bullet.name === 'Contaminator_B') return f.infantry[target] && !defOf(ctx, target)?.cantBeLeeched ? 3 : 0;
    if (bullet.leech) return canBeLeeched(ctx, target) ? 3 : 0.05;
    return 1;
  };
  // A turret fires when it is finished
  EventBus.on('building:placed', ({ entityId, ticks }) => {
    if (ticks) combat.rest(entityId, Rest.Rising, true);
  });
  EventBus.on('building:completed', ({ entityId }) => combat.rest(entityId, Rest.Rising, false));
  EventBus.on('unit:died', ({ entityId, silent, consumed, deathType }) => {
    if (ctx.processedDeaths.has(entityId)) return;
    const { unit, building } = f.loadout[entityId] >= 0 ? f.of(entityId) : { unit: null, building: null };
    if (!silent && !consumed && !f.replica[entityId]) {
      hatch(ctx, entityId);
      const bang = unit?.explosionType ?? building?.explosionType ?? '';
      // Sardaukar only take along what crushes them (see crush.ts), flame throwers explode in any case
      const byCrusher = bang === 'CrushedInfantry' && (deathType === 'crush' || deathType === 'swallowed' || !unit?.name.includes('Flamer'));
      if (ctx.gameRules.bullets.has(bang) && !byCrusher) {
        combat.damage.explode(bang, Position.x[entityId], Position.z[entityId], { eid: -1, owner: Owner.playerId[entityId] }, false, entityId);
      }
    }
    if (unit?.eyeInTheSky && !silent) letSaboteurOut(ctx, entityId);
    loseCarrier(ctx, entityId);
    specials.replicas.delete(entityId);
    endProjection(ctx, entityId);
  });
}

/** After loading: what the maps of `Specials` mean for combat. */
export function restoreSpecials(ctx: GameContext): void {
  const { combatSystem: combat, specials } = ctx;
  for (const eid of specials.deployed.keys()) combat.setDeployed(eid, true);
  for (const eid of specials.replicas.keys()) combat.fighters.replica[eid] = 1;
  const rests = [[specials.fuses, Rest.Fuse], [specials.settingUp, Rest.SettingUp], [specials.asleep, Rest.Asleep], [specials.calling, Rest.Calling], [specials.fleeing, Rest.Fleeing]] as const;
  for (const [map, why] of rests) for (const eid of map.keys()) combat.rest(eid, why, true);
}

export function updateSpecials(ctx: GameContext, tick: number): void {
  updateFuses(ctx, tick);
  updateLarvae(ctx, tick);
  updateDeviated(ctx, tick);
  updateAsleep(ctx, tick);
  updateBigGuns(ctx, tick);
  updateReplicas(ctx, tick);
  updateBoarding(ctx);
  updateSettling(ctx);
  updateCalling(ctx, tick);
  updateStealth(ctx, tick);
  updateRepair(ctx, tick);
  updateAirMines(ctx, tick);
  interceptIntruders(ctx, tick);
  if (tick % 2 === 0) updateCrushing(ctx);
  for (const eid of unitQuery(ctx.game.getWorld())) {
    const def = defOf(ctx, eid);
    if (!def) continue;
    if (def.kobra || def.deployInf) {
      setUpOnTheWay(ctx, eid, tick);
      packWhenSent(ctx, eid);
      setUpUnled(ctx, eid);
      setUpAgain(ctx, eid);
    }
    else if (AttackTarget.active[eid] === 1 && (def.engineer || def.saboteur || def.infiltrator)) workOnTarget(ctx, eid, def);
  }
}

function workOnTarget(ctx: GameContext, eid: number, def: UnitDef): void {
  const target = AttackTarget.entityId[eid], own = ctx.diplomacy.isFriend(Owner.playerId[eid], Owner.playerId[target]);
  // The Harkonnen engineer has a pistol for all that he cannot enter
  if (def.turretAttach && !own && ctx.combatSystem.fighters.building[target] === 0) return;
  if (ctx.specials.replicas.has(eid) || !canWorkOn(ctx, eid, target)) {
    AttackTarget.active[eid] = MoveTarget.active[eid] = 0;
    return;
  }
  if (def.engineer) engineerAtWork(ctx, eid, target);
  else bombOnContact(ctx, eid, target);
}
