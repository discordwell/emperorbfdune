/** What the chosen units can do on their own account, for the panel, the pointer's tip and the buttons for fingers. */
import type { GameContext } from '../core/GameContext';
import { getShortName } from '../config/DisplayNames';
import { Health, MoveTarget, Owner } from '../core/ECS';
import { abilityOf, canUse, gunOf, type AbilityId } from '../simulation/abilities';
import type { GlyphName } from './glyphs';

interface Look { label: string; /** What the same button says once it is done */ back?: string; icon: GlyphName; hint: string }

/** In this order on the panel; what destroys the unit comes last. */
const LOOKS: Record<AbilityId, Look> = {
  settle: { label: 'Deploy', icon: 'deploy', hint: 'Becomes a Construction Yard' },
  bigGun: { label: 'Set up gun', back: 'Fold up', icon: 'gun', hint: 'Shoots far, stands still' },
  callWorm: { label: 'Call worm', back: 'Stop', icon: 'worm', hint: 'Rides it when it comes' },
  unload: { label: 'Unload', icon: 'unload', hint: 'Everybody out here' },
  project: { label: 'Copy', icon: 'copy', hint: 'A harmless image of any unit' },
  fold: { label: 'Teleport', icon: 'teleport', hint: 'To any place, then recharges' },
  dismount: { label: 'Let worm go', icon: 'worm', hint: 'It dives, the rider walks' },
  dropBombs: { label: 'Drop bombs', icon: 'skull', hint: 'On what is below. The Eye is gone, its Saboteur comes down' },
  selfDestruct: { label: 'Blow up', icon: 'skull', hint: 'Goes off in a moment, and is gone' },
};
const ORDER = Object.keys(LOOKS) as AbilityId[];

export interface ActState extends Look {
  id: AbilityId;
  eids: number[];
  /** It is done, and the next press takes it back. */
  isOn: boolean;
  /** Why it cannot be done now, or empty */
  problem: string;
}

export const isFatal = (id: AbilityId): boolean => id === 'selfDestruct' || id === 'dropBombs';

/** The acts of these units, the one that the key does first. */
export function actsOf(ctx: GameContext, eids: readonly number[]): ActState[] {
  const found = new Map<AbilityId, number[]>();
  for (const eid of eids) {
    const id = Health.current[eid] > 0 ? abilityOf(ctx, eid)?.id : undefined;
    if (!id || ctx.specials.replicas.has(eid)) continue;
    const units = found.get(id);
    if (units) units.push(eid); else found.set(id, [eid]);
  }
  return ORDER.filter(id => found.has(id)).map(id => {
    const units = found.get(id)!, isOn = units.every(eid => isDone(ctx, eid));
    const able = units.filter(eid => canUse(ctx, eid) && (isOn || !isDone(ctx, eid)));
    return { id, ...LOOKS[id], isOn, eids: able, problem: able.length > 0 ? '' : problemOf(ctx, id, units[0]) };
  });
}

/** Those for whom the key D is meant: nobody blows himself up because others were meant. */
export function whoActs(ctx: GameContext, eids: readonly number[]): number[] {
  const acts = actsOf(ctx, eids), fatal = acts.find(act => isFatal(act.id));
  return fatal && fatal.eids.length === eids.length ? fatal.eids : acts.filter(act => !isFatal(act.id)).flatMap(act => act.eids);
}

function isDone({ combatSystem, specials }: GameContext, eid: number): boolean {
  return combatSystem.isDeployed(eid) || specials.calling.has(eid);
}

function problemOf(ctx: GameContext, id: AbilityId, eid: number): string {
  const { specials } = ctx;
  if (id === 'unload') return 'Nobody aboard';
  if (id === 'callWorm') return 'Only on sand';
  if (id === 'fold') return `Recharging, ${seconds(ctx, specials.asleep.get(eid))}`;
  if (id === 'selfDestruct') return 'Goes off in a moment';
  return 'Not now';
}

/** What goes on with this unit, for the line under its name. */
export function statusOf(ctx: GameContext, eid: number): string {
  const { specials, sandwormSystem, combatSystem, commands, movement } = ctx;
  const replica = specials.replicas.get(eid), fuse = specials.fuses.get(eid), asleep = specials.asleep.get(eid), deviated = specials.deviated.get(eid);
  if (replica) return `Image, ${seconds(ctx, replica)}`;
  if (fuse) return `Goes off in ${seconds(ctx, fuse)}`;
  if (specials.settingUp.has(eid)) return combatSystem.isDeployed(eid) ? 'Folding up' : 'Setting up';
  if (specials.calling.has(eid)) return 'Waits for the worm';
  if (asleep) return `Recharging, ${seconds(ctx, asleep)}`;
  const worm = sandwormSystem.getWorms().find(one => one.kind === 'ridden' && one.eid === eid);
  if (worm) return `Worm stays ${Math.ceil(worm.life / 25)} s`;
  if (deviated && Owner.playerId[eid] !== deviated.owner) return `Under gas for ${seconds(ctx, deviated)}`;
  if (combatSystem.getEscortTarget(eid) !== undefined) return 'Follows and guards';
  if (commands.routeOf(eid)?.type === 'patrol') return 'On patrol';
  if (movement.waits(eid)) return 'Waits for the slower ones behind';
  if (combatSystem.isAttackMove(eid)) return MoveTarget.active[eid] === 0 && combatSystem.targetOf(eid) >= 0 ? 'Fires from here first' : 'Attacks on the way';
  if (combatSystem.fighters.hidden[eid]) return 'Hidden from the enemy';
  const gun = gunOf(ctx, eid);
  if (gun?.state === 'setUp') return `Set up, range ${Math.round(gun.reachSetUp)}`;
  // The red shield over its head says the same
  return combatSystem.getGuardPosition(eid) && MoveTarget.active[eid] !== 1 ? 'Guards this place' : '';
}

/** '5 of 8 guns set up', or nothing when there are none among them. */
export function gunsOf(ctx: GameContext, eids: readonly number[]): string {
  const guns = eids.flatMap(eid => Health.current[eid] > 0 ? gunOf(ctx, eid) ?? [] : []), standing = guns.filter(({ state }) => state === 'setUp').length;
  return guns.length === 0 ? '' : guns.length === 1 ? (standing ? 'gun set up' : 'gun not set up') : standing === guns.length ? `all ${standing} guns set up` : `${standing} of ${guns.length} guns set up`;
}

/** Why the quick ones of a group that was sent to fight go slowly. */
export const waitOf = ({ movement }: GameContext, eids: readonly number[]): string => eids.some(eid => movement.waits(eid)) ? 'some wait for the slower ones behind' : '';

/** Of several that the gas has taken over, who turns back first. */
export function takenOf(ctx: GameContext, eids: readonly number[]): string {
  const { deviated } = ctx.specials, taken = eids.filter(eid => Health.current[eid] > 0 && deviated.has(eid)).sort((a, b) => deviated.get(a)!.until - deviated.get(b)!.until);
  return taken.length === 0 ? '' : `${getShortName(ctx.commands.unitDef(taken[0])?.name ?? '')} turns on you in ${seconds(ctx, deviated.get(taken[0]))}`;
}

export function secondsLeft(ctx: GameContext, end: { until: number } | undefined): number {
  return Math.max(1, Math.ceil(((end?.until ?? 0) - ctx.game.getTickCount()) / 25));
}

const seconds = (ctx: GameContext, end: { until: number } | undefined): string => `${secondsLeft(ctx, end)} s`;
