import type { GameContext } from '../../core/GameContext';
import type { UnitDef } from '../../config/UnitDefs';
import { EventBus, type SpecialEvent } from '../../core/EventBus';
import { Owner, Position } from '../../core/ECS';

/** Something that ends at a step. */
interface Until { until: number }

/**
 * What special units are in the middle of, by entity id. The rules themselves are functions in the files beside this one.
 * 
 */
export class Specials {
  /** Gassed vehicles and whose they really are. */
  readonly deviated = new Map<number, Until & { owner: number }>();
  /** Vehicles with a leech's larva in them. */
  readonly larvae = new Map<number, { owner: number; type: string; health: number }>();
  /** Men in a troop carrier. */
  readonly passengers = new Map<number, number[]>();
  /** Men on their way into a troop carrier, or into the barracks to teach. */
  readonly boarding = new Map<number, { eid: number }>();
  /** Holograms, with the projector that keeps them up and the unit they copy. */
  readonly replicas = new Map<number, Until & { eid: number; original: number }>();
  /** Big guns being set up (`to` 1) or taken down (0). `forTarget`: for the target of an order, and not by hand. */
  readonly settingUp = new Map<number, Until & { to: 0 | 1; forTarget: boolean }>();
  /** What aircraft fired at before they ran out, to go back to it. */
  readonly sorties = new Map<number, { eid: number }>();
  /** The landing pad that was promised to an aircraft until it is loaded. */
  readonly pads = new Map<number, number>();
  /** Whose big gun stands. */
  readonly deployed = new Map<number, { forTarget: boolean }>();
  /** Who packed his gun to get out of poison and sets it up again outside. */
  readonly displaced = new Map<number, object>();
  /** Niab tanks that have just folded space. */
  readonly asleep = new Map<number, Until>();
  /** Reactors and bombs about to go off. */
  readonly fuses = new Map<number, Until>();
  /** Fedaykin with a thumper out. */
  readonly calling = new Map<number, Until>();
  /** Struck by the Hawk. */
  readonly fleeing = new Map<number, Until>();
  /** Hidden units shown by an infiltrator's bang, until a step. */
  readonly exposed = new Map<number, Until>();
  /** Who has found a crate that hides him from then on. */
  readonly veiled = new Map<number, object>();
  /** Since when a big gun that nobody leads has been standing */
  readonly standing = new Map<number, number>();
  /** MCVs on their way to the rock where they unpack. */
  readonly settling = new Map<number, { x: number; z: number }>();
  /** Hidden units: where they were when they hid, and how long the others have stood still. */
  readonly stillness = new Map<number, { x: number; z: number; still: number }>();

  private get all(): Map<number, unknown>[] {
    return [this.deviated, this.larvae, this.passengers, this.boarding, this.settling, this.replicas, this.settingUp, this.asleep, this.fuses,
      this.calling, this.fleeing, this.exposed, this.standing, this.stillness, this.deployed, this.sorties, this.displaced, this.pads, this.veiled];
  }

  forget(eid: number): void {
    for (const map of this.all) map.delete(eid);
  }
}

export function defOf(ctx: GameContext, eid: number): UnitDef | null {
  const f = ctx.combatSystem.fighters;
  return f.loadout[eid] >= 0 ? f.of(eid).unit : null;
}

/** Tells the picture, the sound and the message list what happened. */
export function tell(what: SpecialEvent, eid: number, owner = Owner.playerId[eid], victim = owner): void {
  EventBus.emit('special', { what, eid, owner, victim, x: Position.x[eid], z: Position.z[eid] });
}
