/**
 * How a script holds on to a unit or building.
 *
 * Entity ids are used again after an entity is gone. A script variable keeps
 * its value for the whole mission, so a handle carries a serial number beside
 * the id: once the object is gone the handle means "no object", and never the
 * stranger who got the id later.
 */
import { Health, hasComponent, type World } from '../../../core/ECS';

export const NO_OBJECT = -1;
const IDS = 2 ** 20;

export class ScriptObjects {
  private serials = new Map<number, number>();
  /** Who was infected is the same object in another body */
  private heirs = new Map<number, number>();
  /** Those that left the map alive, or became something else */
  private departed = new Set<number>();

  handleOf(eid: number): number {
    return eid < 0 ? NO_OBJECT : (this.serials.get(eid) ?? 0) * IDS + eid;
  }

  /** The handle of the body that it has now. */
  latest(handle: number): number {
    const heir = this.heirs.get(handle);
    return heir === undefined ? handle : this.latest(heir);
  }

  /** The living entity behind a handle, or -1. */
  entity(world: World, given: number): number {
    const handle = this.latest(given);
    if (handle < 0) return -1;
    const eid = handle % IDS;
    if ((this.serials.get(eid) ?? 0) !== Math.floor(handle / IDS)) return -1;
    return hasComponent(world, Health, eid) && Health.current[eid] > 0 ? eid : -1;
  }

  hasDeparted(handle: number): boolean {
    return this.departed.has(this.latest(handle));
  }

  inherit(handle: number, heir: number): void {
    this.heirs.set(handle, heir);
  }

  /** The entity has left the world: every handle to it is void from now on. */
  release(eid: number, isAlive: boolean): void {
    if (isAlive) this.departed.add(this.handleOf(eid));
    this.serials.set(eid, (this.serials.get(eid) ?? 0) + 1);
  }
}
