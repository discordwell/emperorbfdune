import type { GameContext } from '../core/GameContext';
import { BuildingType, Harvester, Health, Owner, Position, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import type { Book, Combatant, Kind } from './Book';

export interface OwnBuilding { eid: number; kind: Kind; x: number; z: number; }

/** What a player owns, read anew twice a second. Not the garrison of the map, which keeps its posts. */
export class Roster {
  /** Everything that can fight, in the order of its age */
  fighters: number[] = [];
  harvesters: number[] = [];
  /** Engineers, saboteurs, scouts, repair vehicles and others without a weapon, and those of the side house who go only on ventures */
  helpers: number[] = [];
  buildings: OwnBuilding[] = [];
  /** All units on the map */
  size = 0;
  private counts = new Map<string, number>();

  constructor(private ctx: GameContext, private player: number, private book: Book, private apart: string[] = []) {}

  read(): void {
    const world = this.ctx.game.getWorld();
    this.fighters = []; this.harvesters = []; this.helpers = []; this.buildings = [];
    this.counts.clear();
    this.size = 0;
    for (const eid of unitQuery(world)) {
      if (!this.owns(eid) || Position.x[eid] < 0 || this.ctx.specials.replicas.has(eid) || this.ctx.combatSystem.holdsPost(eid)) continue; // passengers wait outside the map
      const kind = this.book.of(eid);
      this.count(kind.name);
      this.size++;
      if (hasComponent(world, Harvester, eid)) this.harvesters.push(eid);
      else if (kind.armed && !kind.unit!.engineer && !this.apart.includes(kind.name)) this.fighters.push(eid);
      else this.helpers.push(eid);
    }
    for (const eid of buildingQuery(world)) {
      if (!this.owns(eid) || this.ctx.combatSystem.holdsPost(eid)) continue;
      const kind = this.book.of(eid);
      this.count(kind.name);
      this.buildings.push({ eid, kind, x: Position.x[eid], z: Position.z[eid] });
    }
  }

  private count(name: string): void {
    this.counts.set(name, (this.counts.get(name) ?? 0) + 1);
  }

  has(name: string): number {
    return this.counts.get(name) ?? 0;
  }

  /** Alive and still ours: ids are used again, and Deviators change owners. */
  owns(eid: number): boolean {
    return Health.current[eid] > 0 && Owner.playerId[eid] === this.player;
  }

  combatants(eids: readonly number[]): Combatant[] {
    return eids.map(eid => ({ kind: this.book.of(eid), health: Health.current[eid] }));
  }

  worth(eids: Iterable<number>): number {
    let sum = 0;
    for (const eid of eids) sum += this.book.of(eid).cost;
    return sum;
  }

  /** The middle of a group: the member nearest to its mean, so that it is a place where somebody stands. */
  middle(eids: readonly number[]): { x: number; z: number } {
    let x = 0, z = 0;
    for (const eid of eids) { x += Position.x[eid]; z += Position.z[eid]; }
    x /= eids.length; z /= eids.length;
    let best = eids[0], bestDist = Infinity;
    for (const eid of eids) {
      const dist = (Position.x[eid] - x) ** 2 + (Position.z[eid] - z) ** 2;
      if (dist < bestDist) { best = eid; bestDist = dist; }
    }
    return { x: Position.x[best], z: Position.z[best] };
  }

  isBuilding(eid: number): boolean {
    return hasComponent(this.ctx.game.getWorld(), BuildingType, eid);
  }
}
