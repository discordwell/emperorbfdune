import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Book, Combatant, Kind } from './Book';

/** An enemy as this player last saw it. */
export interface Sighting extends Combatant {
  eid: number;
  owner: number;
  kind: Kind;
  x: number;
  z: number;
  /** Step of the last look at it */
  step: number;
}

/** Side of a cell in world units: four tiles. */
const CELL = 4 * TILE_SIZE;
/** An enemy counts as in view for so many steps after the last look. */
const FRESH = 20;
/** Units go away; after this long nobody counts on finding one where it was. */
const FORGET_UNIT = 25 * 150;
/** One that left the view a moment ago cannot be far. */
const STILL_NEAR = 25 * 12;

/** What one player remembers of what it saw. Nothing else in src/ai looks at enemies directly. */
export class Sight {
  /** Buildings until their place is seen without them, units for a while. */
  readonly enemies = new Map<number, Sighting>();
  private w: number;
  private h: number;
  /** Step of the last look at each cell, 0 for never */
  private seen: Int32Array;
  private step = 1;

  constructor(private ctx: GameContext, private player: number, private book: Book) {
    this.w = Math.ceil(ctx.terrain.getMapWidth() * TILE_SIZE / CELL);
    this.h = Math.ceil(ctx.terrain.getMapHeight() * TILE_SIZE / CELL);
    this.seen = new Int32Array(this.w * this.h);
  }

  /** Look around, in two halves of the work: the ground, and who is on it. */
  look(step: number, half: 0 | 1): void {
    this.step = step;
    if (half === 0) {
      for (let j = 0; j < this.h; j++) {
        for (let i = 0; i < this.w; i++) if (this.sees((i + 0.5) * CELL, (j + 0.5) * CELL)) this.seen[j * this.w + i] = step;
      }
      return;
    }
    const world = this.ctx.game.getWorld();
    for (const eid of unitQuery(world)) this.lookAt(eid);
    for (const eid of buildingQuery(world)) this.lookAt(eid);
    for (const [eid, known] of this.enemies) {
      if (known.step === step) continue;
      const away = step - known.step, looking = this.seesAnyOf(known.kind, known.x, known.z);
      const fell = looking && Health.current[eid] <= 0;
      if (fell || (known.kind.unit ? away > FORGET_UNIT || (looking && away > STILL_NEAR) : looking)) this.enemies.delete(eid);
    }
  }

  private lookAt(eid: number): void {
    const x = Position.x[eid], z = Position.z[eid], owner = Owner.playerId[eid], { sight, fighters } = this.ctx.combatSystem;
    if (Health.current[eid] <= 0 || !fighters.isFoe(this.player, eid)) return;
    const kind = this.book.of(eid);
    if (kind.building?.house === 'Incidental') return; // barrels and wrecks
    if (x < 0 || !(sight.sees(this.player, x, z, fighters.onRock[eid] === 1) || (kind.building && this.seesAnyOf(kind, x, z))) || !fighters.shownTo(eid, this.player)) return;
    const known = this.enemies.get(eid);
    if (known && known.kind === kind) {
      known.owner = owner; known.x = x; known.z = z; known.health = Health.current[eid]; known.step = this.step;
    } else {
      this.enemies.set(eid, { eid, owner, kind, x, z, health: Health.current[eid], step: this.step });
    }
  }

  /** Does somebody look at this place now? */
  sees(x: number, z: number): boolean {
    return this.ctx.combatSystem.sight.sees(this.player, x, z);
  }

  /** A refinery is eleven tiles wide: whoever stands at its edge sees it, and not its middle. */
  private seesAnyOf({ half }: Kind, x: number, z: number): boolean {
    return this.sees(x, z) || (half > 0 && (this.sees(x - half, z) || this.sees(x + half, z) || this.sees(x, z - half) || this.sees(x, z + half)));
  }

  /** Steps since somebody looked at this place; Infinity for never. */
  age(x: number, z: number): number {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    if (i < 0 || j < 0 || i >= this.w || j >= this.h || this.seen[j * this.w + i] === 0) return Infinity;
    return this.step - this.seen[j * this.w + i];
  }

  /** Steps since the last look at this enemy */
  sinceSeen(known: Sighting): number { return this.step - known.step; }

  /** Is this enemy in view now? */
  isVisible(known: Sighting): boolean {
    return this.step - known.step <= FRESH;
  }

  /** Enemies around a place that were seen within `age` steps; buildings always count. */
  around(x: number, z: number, radius: number, age: number): Sighting[] {
    const found: Sighting[] = [];
    for (const known of this.enemies.values()) {
      if (known.kind.unit && this.step - known.step > age) continue;
      const dx = known.x - x, dz = known.z - z;
      if (dx * dx + dz * dz <= radius * radius) found.push(known);
    }
    return found;
  }

  buildings(): Sighting[] {
    return [...this.enemies.values()].filter(known => known.kind.building && !known.kind.building.wall);
  }
}
