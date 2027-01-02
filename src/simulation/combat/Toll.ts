import { Health, Owner, Position, Velocity } from '../../core/ECS';
import { Flight, streamSteps, streamWidth, type Gun } from './Arsenal';
import type { Culprit, Damage } from './Damage';
import type { Fighters } from './Fighters';
import type { Nearby } from './Nearby';
import { flightTime } from './Shots';

/** So much of what he costs counts an enemy without a gun: nobody gives a man for a harvester. */
const UNARMED = 1 / 3;

/** What a blast costs both sides, in credits. */
export class Toll {
  private found = new Int32Array(1024);

  constructor(private fighters: Fighters, private nearby: Nearby, private damage: Damage) {}

  /** Would a shot at this unit take more from the shooter's own side than from others? */
  isTooHigh(gun: Gun, shooter: number, target: number): boolean {
    const f = this.fighters;
    if (gun.toFriends <= 0 || f.building[target]) return false;
    if (gun.flight === Flight.Stream) return this.isInTheWay(gun, shooter, target);
    if (gun.blast <= 0) return false;
    const x = Position.x[target], z = Position.z[target], by: Culprit = { eid: shooter, owner: Owner.playerId[shooter] };
    const seconds = flightTime(gun, Math.hypot(x - Position.x[shooter], z - Position.z[shooter])) / 25;
    let own = 0, others = 0;
    const count = this.nearby.units(x, z, gun.blast + 6, this.found);
    for (let i = 0; i < count; i++) {
      const eid = this.found[i];
      if (f.flies[eid] !== f.flies[target] || !f.lives(eid)) continue;
      const isOwn = Owner.playerId[eid] === by.owner;
      // His own people will be where they go when it comes down
      const ahead = isOwn ? seconds : 0;
      const cost = this.costOf(gun, eid, x - Velocity.x[eid] * ahead, z - Velocity.z[eid] * ahead, by);
      if (isOwn) own += cost; else others += cost * (f.of(eid).guns.length > 0 ? 1 : UNARMED);
    }
    return own > others;
  }

  /** The same for a jet, which goes through everybody up to the end of its range: an enemy scout came into a camp, and the Sonic Tank killed him and the Scout that had found him. */
  private isInTheWay(gun: Gun, shooter: number, target: number): boolean {
    const f = this.fighters, by: Culprit = { eid: shooter, owner: Owner.playerId[shooter] }, x = Position.x[shooter], z = Position.z[shooter], far = Math.hypot(Position.x[target] - x, Position.z[target] - z) || 1;
    const length = Math.max(gun.range, far) + 1, dx = (Position.x[target] - x) / far, dz = (Position.z[target] - z) / far, width = streamWidth(gun);
    let own = 0, others = 0;
    const count = this.nearby.units(x + dx * length / 2, z + dz * length / 2, length / 2 + width + 3, this.found);
    for (let i = 0; i < count; i++) {
      const eid = this.found[i];
      if (eid === shooter || f.flies[eid] || !f.lives(eid)) continue;
      const along = Math.max(0, Math.min(length, (Position.x[eid] - x) * dx + (Position.z[eid] - z) * dz));
      if (this.damage.blastGap(x + dx * along, z + dz * along, eid) >= width) continue;
      const cost = this.lossOf(gun, eid, by, streamSteps(gun));
      if (Owner.playerId[eid] === by.owner) own += cost; else others += cost * (f.of(eid).guns.length > 0 ? 1 : UNARMED);
    }
    return own > others;
  }

  private costOf(gun: Gun, eid: number, x: number, z: number, by: Culprit): number {
    const gap = this.damage.blastGap(x, z, eid);
    if (gap >= gun.blast) return 0;
    return this.lossOf(gun, eid, by, gun.bullet.reduceDamageWithDistance ? 1 - gap / gun.blast : 1);
  }

  /** In credits, when it takes the damage so many times */
  private lossOf(gun: Gun, eid: number, by: Culprit, times: number): number {
    const harm = gun.damage * this.damage.share(gun, eid) * this.damage.sideOf(gun, eid, by) * times;
    return Math.min(harm, Health.current[eid]) / Health.max[eid] * this.fighters.of(eid).unit!.cost;
  }
}
