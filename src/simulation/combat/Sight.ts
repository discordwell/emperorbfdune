import { Body, Health, Owner, Position, ViewRange, type World, buildingQuery, unitQuery } from '../../core/ECS';
import { TILE_SIZE } from '../../utils/MathUtils';
import { Diplomacy } from '../Diplomacy';

/** Side of a cell in world units. */
const CELL = 2 * TILE_SIZE;
/** Every side looks again after this many steps, two in the same one. */
const EVERY = 8;
/** A bit for each of them. */
const SIDES = 16;
/** A shooter is seen for so many steps after his hit, with a little ground around him. */
const BETRAYED_FOR = 75, SHOOTER_ROOM = 3;

/** What each side's units and buildings see now, computer players' the same as a person's, and what they have seen so far. */
export class Sight {
  private w = 0;
  private h = 0;
  private seen = new Uint16Array(0);
  private seenOnRock = new Uint16Array(0);
  private explored = new Uint16Array(0);
  /** Whoever hit something of a player (eid * SIDES + player), and until which step that player sees him wherever he goes. */
  private betrayed = new Map<number, number>();
  /** By entity: a bit for each player who has seen this building, or a part of it. It does not run away, so he knows it from then on. */
  private remembered = new Uint16Array(100_000);
  /** Places that a player sees with nobody there. */
  private revealed: { player: number; x: number; z: number; range: number; until: number }[] = [];
  private step = 0;
  /** Who sees with whose eyes; everybody with his own until a battle brings its own. */
  diplomacy = new Diplomacy(SIDES);

  /** For a map of so many tiles. */
  fit(mapWidth: number, mapHeight: number): void {
    const w = Math.ceil(mapWidth * TILE_SIZE / CELL), h = Math.ceil(mapHeight * TILE_SIZE / CELL);
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.seen = new Uint16Array(w * h);
    this.seenOnRock = new Uint16Array(w * h);
    this.explored = new Uint16Array(w * h);
  }

  /** Not before the first steps of a new battle */
  get hasLooked(): boolean { return this.seen.some(cell => cell !== 0); }

  /** `onRock` is set for men on infantry rock, whom others see only from near. */
  sees(player: number, x: number, z: number, onRock = false): boolean {
    return this.has(onRock ? this.seenOnRock : this.seen, player, x, z);
  }

  /** Has somebody of this side ever seen that place? */
  hasExplored(player: number, x: number, z: number): boolean { return this.has(this.explored, player, x, z); }

  private has(cells: Uint16Array, player: number, x: number, z: number): boolean {
    if (player >= SIDES || this.w === 0) return true;
    const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
    if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return false;
    return (cells[cz * this.w + cx] & this.diplomacy.eyesOf(player)) !== 0;
  }

  /** Lifts the shroud around a place, or from the whole map. */
  explore(player: number, x = 0, z = 0, range = Infinity): void {
    if (range < Infinity) this.mark(this.explored, player, x, z, range);
    else for (let i = 0; i < this.explored.length; i++) this.explored[i] |= 1 << player;
  }

  /** And lays it over the place again. */
  forget(player: number, x: number, z: number, range: number): void {
    for (let i = 0; i < this.explored.length; i++) {
      if (Math.hypot((i % this.w + 0.5) * CELL - x, (Math.floor(i / this.w) + 0.5) * CELL - z) < range) this.explored[i] &= ~(1 << player);
    }
  }

  knowsBuilding(player: number, eid: number): boolean { return player >= SIDES || this.w === 0 || (this.remembered[eid] & (1 << player)) !== 0; }
  remember(player: number, eid: number): void { this.remembered[eid] |= 1 << player; }
  /** Another one has the number now, or it belongs to somebody else. */
  forgetBuilding(eid: number): void { this.remembered[eid] = 0; }

  private lookAtBuildings(world: World, player: number): void {
    const list = buildingQuery(world);
    for (let i = 0; i < list.length; i++) {
      const eid = list[i];
      if (Owner.playerId[eid] !== player && !this.knowsBuilding(player, eid) && this.seesPartOf(player, eid)) this.remember(player, eid);
    }
  }

  private seesPartOf(player: number, eid: number): boolean {
    const x = Position.x[eid], z = Position.z[eid], halfX = Math.max(0, Body.halfX[eid] - 0.5), halfZ = Math.max(0, Body.halfZ[eid] - 0.5);
    for (let gz = Math.floor((z - halfZ) / CELL); gz * CELL <= z + halfZ; gz++) {
      for (let gx = Math.floor((x - halfX) / CELL); gx * CELL <= x + halfX; gx++) if (this.sees(player, gx * CELL, gz * CELL)) return true;
    }
    return false;
  }

  /** Somebody hit something of this player. */
  betray(eid: number, player: number, step: number): void {
    if (player >= SIDES || this.w === 0) return;
    const key = eid * SIDES + player;
    if (!this.betrayed.has(key)) this.markShooter(player, eid);
    this.betrayed.set(key, step + BETRAYED_FOR);
  }

  /** The player sees this place for so many steps, with nobody there. */
  reveal(player: number, x: number, z: number, range: number, steps: number): void {
    if (player >= SIDES || this.w === 0) return;
    this.revealed.push({ player, x, z, range, until: this.step + steps });
    this.markPlace(player, x, z, range);
  }

  private markPlace(player: number, x: number, z: number, range: number): void {
    for (const cells of [this.seen, this.seenOnRock]) this.mark(cells, player, x, z, range);
  }

  private markShooter(player: number, eid: number): void {
    this.markPlace(player, Position.x[eid], Position.z[eid], SHOOTER_ROOM);
  }

  update(world: World, step: number, rangeIntoRock: Float32Array): void {
    this.step = step;
    const first = step % EVERY, second = first + EVERY, keep = ~(1 << first | 1 << second);
    for (let i = 0; i < this.seen.length; i++) { this.seen[i] &= keep; this.seenOnRock[i] &= keep; }
    for (const query of [unitQuery, buildingQuery]) {
      const list = query(world);
      for (let i = 0; i < list.length; i++) {
        const eid = list[i], player = Owner.playerId[eid];
        if ((player !== first && player !== second) || Health.current[eid] <= 0) continue;
        this.mark(this.seen, player, Position.x[eid], Position.z[eid], ViewRange.range[eid]);
        this.mark(this.seenOnRock, player, Position.x[eid], Position.z[eid], rangeIntoRock[eid]);
        this.mark(this.explored, player, Position.x[eid], Position.z[eid], ViewRange.range[eid]);
      }
    }
    for (const [key, until] of this.betrayed) {
      const eid = Math.floor(key / SIDES), player = key % SIDES;
      if (until <= step || Health.current[eid] <= 0) this.betrayed.delete(key);
      else if (player === first || player === second) this.markShooter(player, eid);
    }
    this.revealed = this.revealed.filter(({ until }) => until > step);
    for (const { player, x, z, range } of this.revealed) if (player === first || player === second) this.markPlace(player, x, z, range);
    for (const player of [first, second]) this.lookAtBuildings(world, player);
  }

  private mark(cells: Uint16Array, player: number, x: number, z: number, range: number): void {
    const bit = 1 << player, r = range / CELL + 0.5;
    const cx = x / CELL - 0.5, cz = z / CELL - 0.5;
    const z0 = Math.max(0, Math.ceil(cz - r)), z1 = Math.min(this.h - 1, Math.floor(cz + r));
    for (let gz = z0; gz <= z1; gz++) {
      const half = Math.sqrt(Math.max(0, r * r - (gz - cz) * (gz - cz)));
      const x0 = Math.max(0, Math.ceil(cx - half)), x1 = Math.min(this.w - 1, Math.floor(cx + half));
      for (let i = gz * this.w + x0, end = gz * this.w + x1; i <= end; i++) cells[i] |= bit;
    }
  }
}
