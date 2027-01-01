import { Health, Position, type World, buildingQuery, unitQuery } from '../../core/ECS';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Fighters } from './Fighters';

const CELL = 8;

/** All living units by place, and all standing buildings. Built anew every step. */
export class Nearby {
  readonly buildings: number[] = [];
  /** Living things that belong to nobody: worms. */
  readonly wild: number[] = [];
  private w = 0;
  private h = 0;
  private first = new Int32Array(0);
  private next: Int32Array;

  constructor(private fighters: Fighters) {
    this.next = new Int32Array(fighters.loadout.length);
    this.fit(256, 256);
  }

  /** For a map of so many tiles. */
  fit(mapWidth: number, mapHeight: number): void {
    const w = Math.ceil(mapWidth * TILE_SIZE / CELL), h = Math.ceil(mapHeight * TILE_SIZE / CELL);
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.first = new Int32Array(w * h);
  }

  rebuild(world: World): void {
    this.first.fill(-1);
    const units = unitQuery(world);
    for (let i = units.length + this.wild.length - 1; i >= 0; i--) {
      const eid = i < units.length ? units[i] : this.wild[i - units.length];
      if (!this.fighters.lives(eid)) continue;
      const cell = this.cell(Position.x[eid], this.w) + this.cell(Position.z[eid], this.h) * this.w;
      this.next[eid] = this.first[cell];
      this.first[cell] = eid;
    }
    this.buildings.length = 0;
    for (const eid of buildingQuery(world)) if (this.fighters.lives(eid)) this.buildings.push(eid);
  }

  /** Fills `out` with the units in a square around a point and returns how many there are. */
  units(x: number, z: number, radius: number, out: Int32Array): number {
    const x0 = this.cell(x - radius, this.w), x1 = this.cell(x + radius, this.w);
    const z0 = this.cell(z - radius, this.h), z1 = this.cell(z + radius, this.h);
    let count = 0;
    for (let cz = z0; cz <= z1; cz++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let eid = this.first[cz * this.w + cx]; eid >= 0 && count < out.length; eid = this.next[eid]) out[count++] = eid;
      }
    }
    return count;
  }

  private cell(v: number, size: number): number {
    return Math.min(size - 1, Math.max(0, Math.floor(v / CELL)));
  }
}
