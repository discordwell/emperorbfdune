import { Armour, Body, Health, Owner, Position, Veterancy } from '../../core/ECS';
import { Diplomacy } from '../Diplomacy';
import type { Loadout, Rank } from './Arsenal';

/** Why somebody does not fight now. While any but `Other` and `Landing` holds, he does not move either. */
export const enum Rest { Other = 1, Fuse = 2, SettingUp = 4, Asleep = 8, Calling = 16, Fleeing = 32, Rising = 64 }
export const ROOTED = Rest.Fuse | Rest.SettingUp | Rest.Asleep | Rest.Calling;

/** bitECS hands out ids below this. */
const MAX = 100_000;

/** What combat knows of every unit and building, by entity id. */
export class Fighters {
  readonly loadout = new Int16Array(MAX).fill(-1);
  /** Changes when an id is given to a new unit, so a rocket in the air does not take it for the old one. */
  readonly serial = new Uint32Array(MAX);
  readonly building = new Uint8Array(MAX);
  readonly infantry = new Uint8Array(MAX);
  readonly flies = new Uint8Array(MAX);
  readonly deployed = new Uint8Array(MAX);
  /** Hidden from enemies; `foundBy` has a bit for each side that sees it all the same. */
  readonly hidden = new Uint8Array(MAX);
  readonly foundBy = new Uint16Array(MAX);
  /** Bits of `Rest`. */
  readonly idle = new Uint8Array(MAX);
  /** A hologram: gone at the first hit. */
  readonly replica = new Uint8Array(MAX);
  /** Sits on something else, out of reach: a Fedaykin on his worm. */
  readonly aboard = new Uint8Array(MAX);
  readonly onRock = new Uint8Array(MAX);
  readonly rangeIntoRock = new Float32Array(MAX);
  readonly slowedFor = new Uint16Array(MAX);
  readonly crawlsFor = new Uint16Array(MAX);
  /** Fires on friend and foe (Chaos Lightning). */
  readonly berserkFor = new Uint16Array(MAX);
  readonly attacker = new Int32Array(MAX).fill(-1);
  readonly attackedAt = new Int32Array(MAX);
  /** Damage that is on its way, and that those who aim at it will do next. */
  readonly incoming = new Float32Array(MAX);
  readonly claimed = new Float32Array(MAX);

  /** Who fights whom; everybody against everybody until a battle brings its own. */
  diplomacy = new Diplomacy(256);

  constructor(readonly loadouts: Loadout[]) {}

  /** Does this side fire at that unit or building without being told? */
  isFoe(side: number, eid: number): boolean { return this.diplomacy.isEnemy(side, Owner.playerId[eid]); }

  /** Its own, or an ally's. */
  isFriend(side: number, eid: number): boolean { return this.diplomacy.isFriend(side, Owner.playerId[eid]); }

  add(eid: number, index: number): void {
    const { unit, building } = this.loadouts[index];
    this.forget(eid);
    this.loadout[eid] = index;
    this.building[eid] = building ? 1 : 0;
    this.infantry[eid] = unit?.infantry ? 1 : 0;
    this.flies[eid] = unit?.canFly ? 1 : 0;
    this.rangeIntoRock[eid] = unit ? unit.viewRangeIntoRock * 2 : building!.viewRange * 2 + Math.max(Body.halfX[eid], Body.halfZ[eid]);
  }

  forget(eid: number): void {
    this.loadout[eid] = -1;
    this.serial[eid]++;
    for (const list of [this.deployed, this.hidden, this.foundBy, this.idle, this.replica, this.aboard, this.onRock, this.slowedFor, this.crawlsFor, this.berserkFor, this.incoming, this.claimed]) list[eid] = 0;
    this.attacker[eid] = -1;
    this.attackedAt[eid] = -1000;
  }

  of(eid: number): Loadout {
    return this.loadouts[this.loadout[eid]];
  }

  rank(eid: number): Rank {
    const { ranks } = this.of(eid);
    return ranks[Math.min(Veterancy.rank[eid], ranks.length - 1)];
  }

  lives(eid: number): boolean {
    return this.loadout[eid] >= 0 && Health.current[eid] > 0 && Position.x[eid] >= 0 && this.aboard[eid] === 0;
  }

  shownTo(eid: number, player: number): boolean {
    return this.hidden[eid] === 0 || (this.foundBy[eid] & this.diplomacy.eyesOf(player)) !== 0 || (Owner.playerId[eid] !== player && this.isFriend(player, eid));
  }

  /** Damage per step to be expected against a target. */
  powerAgainst(eid: number, target: number): number {
    return this.of(eid).power[this.deployed[eid] * 2 + this.flies[target]][Armour.type[target]];
  }

  /** From a point to the edge of a body; 0 inside. */
  gapTo(x: number, z: number, target: number): number {
    const dx = Math.abs(Position.x[target] - x), dz = Math.abs(Position.z[target] - z);
    if (this.building[target]) {
      const ox = Math.max(0, dx - Body.halfX[target]), oz = Math.max(0, dz - Body.halfZ[target]);
      return Math.sqrt(ox * ox + oz * oz);
    }
    return Math.max(0, Math.sqrt(dx * dx + dz * dz) - Body.radius[target]);
  }
}
