import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { MODEL_SCALE, angleBetween } from '../utils/MathUtils';
import { AttackTarget, BuildingType, Health, MoveTarget, Owner, Position, Rotation, buildingQuery } from '../core/ECS';

// --- Attack ------------------------------------------------------------------

/** World units: a run ends so near to its target, leads so far past it, and nobody turns to a target that is nearer than this. */
const OVER = 4, PAST = 22, TOO_NEAR = 26;
/** Steps after which it turns back in any case */
const LONGEST_WAY_OUT = 60;
/** A gunship circles so far from the target's walls, and flies so far ahead along the circle. */
const RING = 5, LEAST_RING = 8.5, AHEAD = 0.8;
/** Steps between the shots of one run, and the most it saves for one while it turns */
const BURST = 5, MOST_SAVED = 4;

interface Run { target: number; isLeaving: boolean; exitX: number; exitZ: number; since: number; count: number; saved: number }

/**
 * How Ornithopters and Gunships attack. They never stand in the air before their target: one whose gun looks ahead
 * sweeps in, shoots, passes over the target and comes back for the next run; one whose gun turns all round circles.
 */
export class AttackRuns {
  private readonly runs = new Map<number, Run>();
  private readonly way = { x: 0, z: 0, shoots: true };

  forget(eid: number): void { this.runs.delete(eid); }

  /** Where it flies in this step, and whether it may shoot. `size`: from the middle of the target to its walls. */
  steer(eid: number, target: number, step: number, size: number, turnsRound: boolean, reload: number): { x: number; z: number; shoots: boolean } {
    const { way } = this, x = Position.x[eid], z = Position.z[eid], tx = Position.x[target], tz = Position.z[target], far = Math.hypot(tx - x, tz - z);
    way.x = tx; way.z = tz; way.shoots = true;
    if (turnsRound) {
      const ring = Math.max(LEAST_RING, size + RING);
      if (far > ring + 9) return way;
      const ahead = angleBetween(tx, tz, x, z) + (eid % 2 ? AHEAD : -AHEAD);
      way.x += Math.sin(ahead) * ring;
      way.z += Math.cos(ahead) * ring;
      return way;
    }

    let run = this.runs.get(eid);
    if (!run || run.target !== target) this.runs.set(eid, run = { target, isLeaving: false, exitX: 0, exitZ: 0, since: step, count: run?.count ?? 0, saved: run?.saved ?? 0 });
    run.saved = Math.min(MOST_SAVED, run.saved + 1 / reload);
    const toTarget = angleBetween(x, z, tx, tz), isBehind = Math.cos(toTarget - Rotation.y[eid]) < 0.5;
    if (!run.isLeaving && (far < OVER || (isBehind && far < TOO_NEAR))) {
      // It turns away to one side, and next time to the other
      const away = Rotation.y[eid] + ((eid + run.count) % 2 ? 0.45 : -0.45);
      run.isLeaving = true; run.since = step; run.count++;
      run.exitX = x + Math.sin(away) * PAST; run.exitZ = z + Math.cos(away) * PAST;
    }
    if (run.isLeaving) {
      if (Math.hypot(run.exitX - x, run.exitZ - z) < 6 || step - run.since > LONGEST_WAY_OUT) run.isLeaving = false;
      else { way.x = run.exitX; way.z = run.exitZ; way.shoots = false; return way; }
    }
    // Several of them do not fly in one line
    const beside = (eid % 3 - 1) * 2;
    way.x += Math.cos(toTarget) * beside;
    way.z -= Math.sin(toTarget) * beside;
    return way;
  }

  /** Steps until its next shot: what it could not shoot while it turned follows in one burst. */
  reload(eid: number, usual: number): number {
    const run = this.runs.get(eid);
    return run && run.saved >= 1 && run.saved-- >= 2 ? BURST : usual;
  }
}

// --- Ammunition ----------------------------------------------------------------

/** So near to a pad, or to a hangar where there is no pad, it loads. */
const PAD_REACH = 5, HANGAR_REACH = 10;
/** Who waits for a pad flies round a place so far beside it. */
const BESIDE = 9;

const PAD = /Helipad|LandPad/;

/** How high the landing pad at this place is, 0 if there is none. */
export function padHeightAt(ctx: GameContext, x: number, z: number): number {
  const { fighters, nearby } = ctx.combatSystem;
  const pad = nearby.buildings.find(eid => fighters.lives(eid) && PAD.test(fighters.of(eid).name) && fighters.gapTo(x, z, eid) === 0);
  return pad === undefined ? 0 : fighters.of(pad).building!.roofHeight * MODEL_SCALE;
}

/** An aircraft that has fired its last shot flies home for more. */
export function registerAircraft(ctx: GameContext): void {
  EventBus.on('combat:fire', ({ attackerEntity: eid }) => {
    const ammo = eid === undefined ? undefined : ctx.aircraftAmmo.get(eid);
    if (eid === undefined || ammo === undefined) return;
    ctx.aircraftAmmo.set(eid, Math.max(0, ammo - 1));
    if (ammo > 1 || ctx.rearmingAircraft.has(eid)) return;
    MoveTarget.active[eid] = 0;
    const target = ctx.combatSystem.targetOf(eid);
    if (target >= 0) ctx.specials.sorties.set(eid, { eid: target });
    AttackTarget.active[eid] = 0;
    ctx.combatSystem.setSuppressed(eid, true);
    ctx.rearmingAircraft.add(eid);
    if (goHome(ctx, eid) !== null) EventBus.emit('aircraft:returning', { entityId: eid, owner: Owner.playerId[eid] });
  });
}

function flyTo(eid: number, x: number, z: number): void {
  MoveTarget.x[eid] = x;
  MoveTarget.z[eid] = z;
  MoveTarget.active[eid] = 1;
}

/** Where it is, or where it flies to */
const placeOf = (eid: number): { x: ArrayLike<number>; z: ArrayLike<number> } => MoveTarget.active[eid] === 1 ? MoveTarget : Position;
const gapTo = (eid: number, building: number): number => Math.hypot(Position.x[eid] - Position.x[building], Position.z[eid] - Position.z[building]);
const isAt = (eid: number, pad: number): boolean => Math.hypot(placeOf(eid).x[eid] - Position.x[pad], placeOf(eid).z[eid] - Position.z[pad]) < PAD_REACH;

/** Who stands on this pad or flies to it, apart from `eid` */
function guestOf(ctx: GameContext, pad: number, eid: number): number | undefined {
  for (const other of ctx.aircraftAmmo.keys()) {
    if (other === eid || Health.current[other] <= 0 || !isAt(other, pad)) continue;
    const held = ctx.specials.pads.get(other);
    // Two may be on their way to the same pad: it belongs to whom it was promised
    if (held === pad || held === undefined && !ctx.rearmingAircraft.has(other)) return other;
  }
  return undefined;
}

function buildingsOf(ctx: GameContext, eid: number, kind: RegExp): number[] {
  return buildingQuery(ctx.game.getWorld())
    .filter(building => Owner.playerId[building] === Owner.playerId[eid] && Health.current[building] > 0 && kind.test(ctx.typeRegistry.buildingTypeNames[BuildingType.id[building]] ?? ''))
    .sort((a, b) => gapTo(eid, a) - gapTo(eid, b) || a - b);
}

/** Sends it to the nearest pad that nobody else has, and while all are taken into the air beside one. Gives back where it will load, or null. */
function goHome(ctx: GameContext, eid: number): number | null {
  const { pads } = ctx.specials, own = buildingsOf(ctx, eid, PAD);
  if (own.length === 0) {
    const [hangar] = buildingsOf(ctx, eid, /Hanger/);
    if (hangar === undefined) return null;
    if (gapTo(eid, hangar) >= HANGAR_REACH) flyTo(eid, Position.x[hangar], Position.z[hangar]);
    return hangar;
  }
  let pad = own.find(each => guestOf(ctx, each, eid) === undefined);
  if (pad === undefined) {
    // One that only rests there makes room
    pad = own.find(each => !ctx.rearmingAircraft.has(guestOf(ctx, each, eid)!));
    if (pad !== undefined) waitBeside(guestOf(ctx, pad, eid)!, pad);
  }
  if (pad === undefined) {
    pads.delete(eid);
    if (gapTo(eid, own[0]) > BESIDE * 2) waitBeside(eid, own[0]);
    return null;
  }
  pads.set(eid, pad);
  flyTo(eid, Position.x[pad], Position.z[pad]);
  return pad;
}

/** A place in the air, another one for each aircraft */
function waitBeside(eid: number, pad: number): void {
  flyTo(eid, Position.x[pad] + Math.sin(eid * 2.4) * BESIDE, Position.z[pad] + Math.cos(eid * 2.4) * BESIDE);
}

/** One shot for every aircraft that stands at its pad; the others are sent to one. */
export function rearmAircraft(ctx: GameContext): void {
  for (const eid of ctx.rearmingAircraft) {
    const owner = Owner.playerId[eid];
    if (!isLoading(ctx, eid)) {
      if (MoveTarget.active[eid] !== 1 || !ctx.specials.pads.has(eid)) goHome(ctx, eid);
      continue;
    }
    const ammo = (ctx.aircraftAmmo.get(eid) ?? 0) + 1;
    ctx.aircraftAmmo.set(eid, ammo);
    if (ammo < ctx.combatSystem.arsenal.magazine(ctx.combatSystem.fighters.of(eid).name)) continue;
    ctx.rearmingAircraft.delete(eid);
    ctx.specials.pads.delete(eid);
    ctx.combatSystem.setSuppressed(eid, false);
    const target = ctx.specials.sorties.get(eid)?.eid ?? -1;
    ctx.specials.sorties.delete(eid);
    if (target >= 0 && ctx.combatSystem.canTarget(eid, target) && ctx.diplomacy.isEnemy(owner, Owner.playerId[target])) ctx.combatSystem.attack(eid, target);
    EventBus.emit('aircraft:rearmed', { entityId: eid, owner });
  }
}

function isLoading(ctx: GameContext, eid: number): boolean {
  const pad = ctx.specials.pads.get(eid);
  if (pad !== undefined && Health.current[pad] > 0 && Owner.playerId[pad] === Owner.playerId[eid] && gapTo(eid, pad) < PAD_REACH) return true;
  const [hangar] = buildingsOf(ctx, eid, /Hanger/);
  return hangar !== undefined && gapTo(eid, hangar) < HANGAR_REACH && buildingsOf(ctx, eid, PAD).length === 0;
}
