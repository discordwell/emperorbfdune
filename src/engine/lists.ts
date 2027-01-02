/** Maps and sets of entities that lie in the memory of the engine in Rust (rust/src/lists.rs has the same). They can what Map and Set can. */
import { lie, type Engine, type Numbers } from './Engine';

export interface Spot { x: number; z: number }
const HEAD = 0, TAIL = 1, SIZE = 2;

/** From an entity to `T`, in the order in which they came */
abstract class EntityMap<T> {
  protected readonly is: Numbers;
  private readonly next: Numbers;
  private readonly prev: Numbers;
  /** First, last and how many; the numbers of entities are kept one higher, so that 0 is nobody */
  private readonly ends: Numbers;

  constructor({ columns }: Engine, name: string) {
    this.is = columns[`${name}_has`];
    this.next = columns[`${name}_next`];
    this.prev = columns[`${name}_prev`];
    this.ends = columns[`${name}_ends`];
  }

  protected abstract read(eid: number): T;
  protected abstract write(eid: number, value: T): void;

  get size(): number { return this.ends[SIZE]; }
  has(eid: number): boolean { return this.is[eid] !== 0; }
  get(eid: number): T | undefined { return this.is[eid] !== 0 ? this.read(eid) : undefined; }

  set(eid: number, value: T): this {
    if (this.is[eid] === 0) {
      const last = this.ends[TAIL];
      this.prev[eid] = last;
      this.next[eid] = 0;
      if (last) this.next[last - 1] = eid + 1; else this.ends[HEAD] = eid + 1;
      this.ends[TAIL] = eid + 1;
      this.ends[SIZE]++;
    }
    this.is[eid] = 1;
    this.write(eid, value);
    return this;
  }

  delete(eid: number): boolean {
    if (this.is[eid] === 0) return false;
    const before = this.prev[eid], after = this.next[eid];
    if (before) this.next[before - 1] = after; else this.ends[HEAD] = after;
    if (after) this.prev[after - 1] = before; else this.ends[TAIL] = before;
    this.is[eid] = 0;
    this.ends[SIZE]--;
    return true;
  }

  clear(): void { for (const eid of [...this.keys()]) this.delete(eid); }

  /** Whoever is asked for may go while it runs, and others may come at the end. */
  *keys(): Generator<number> {
    for (let at = this.ends[HEAD]; at !== 0;) {
      const eid = at - 1, after = this.next[eid];
      yield eid;
      at = this.is[eid] !== 0 ? this.next[eid] : after;
    }
  }
  *entries(): Generator<[number, T]> { for (const eid of this.keys()) yield [eid, this.read(eid)]; }
  *values(): Generator<T> { for (const eid of this.keys()) yield this.read(eid); }
  forEach(tell: (value: T, eid: number) => void): void { for (const [eid, value] of this.entries()) tell(value, eid); }
  [Symbol.iterator](): Generator<[number, T]> { return this.entries(); }
  get [Symbol.toStringTag](): string { return 'EntityMap'; }
}

/** What `get` gives back can be written to, as the object in a Map can. */
export class SpotMap extends EntityMap<Spot> {
  private readonly x: Numbers;
  private readonly z: Numbers;
  constructor(engine: Engine, name: string) {
    super(engine, name);
    this.x = engine.columns[`${name}_x`];
    this.z = engine.columns[`${name}_z`];
  }
  protected read(eid: number): Spot {
    const { x, z } = this;
    return { get x() { return x[eid]; }, set x(to) { x[eid] = to; }, get z() { return z[eid]; }, set z(to) { z[eid] = to; } };
  }
  protected write(eid: number, { x, z }: Spot): void { [this.x[eid], this.z[eid]] = [x, z]; }
}

/** `null` is an order without a place. */
export class ForcedMap extends EntityMap<Spot | null> {
  private readonly x: Numbers;
  private readonly z: Numbers;
  constructor(engine: Engine, name: string) {
    super(engine, name);
    this.x = engine.columns[`${name}_x`];
    this.z = engine.columns[`${name}_z`];
  }
  protected read(eid: number): Spot | null { return this.is[eid] === 2 ? null : { x: this.x[eid], z: this.z[eid] }; }
  protected write(eid: number, spot: Spot | null): void {
    if (spot) [this.x[eid], this.z[eid]] = [spot.x, spot.z];
    else this.is[eid] = 2;
  }
}

export class WhomMap extends EntityMap<number> {
  private readonly whom: Numbers;
  constructor(engine: Engine, name: string) {
    super(engine, name);
    this.whom = engine.columns[`${name}_whom`];
  }
  protected read(eid: number): number { return this.whom[eid]; }
  protected write(eid: number, whom: number): void { this.whom[eid] = whom; }
}

/** Who shells whose groups from far off (`shellers` in rust/src/lists.rs). Only Rust asks for them: here they are written down for a save. */
export class ShellerList {
  readonly key: Numbers = new Int32Array();
  readonly x: Numbers = new Float32Array();
  readonly z: Numbers = new Float32Array();
  readonly step: Numbers = new Int32Array();
  constructor({ columns }: Engine) { for (const field of ['key', 'x', 'z', 'step']) lie(this, field, columns[`sl_${field}`], columns.sl_count); }
}

/** Engineers and saboteurs close to a building (`at_the_door` in rust/src/lists.rs), for a save as well */
export class DoorList {
  readonly key: Numbers = new Int32Array();
  readonly until: Numbers = new Int32Array();
  constructor({ columns }: Engine) { for (const field of ['key', 'until']) lie(this, field, columns[`door_${field}`], columns.door_count); }
}

/** Nobody asks in which order they came. */
export class EntitySet {
  constructor(private readonly is: Numbers) {}
  has(eid: number): boolean { return this.is[eid] !== 0; }
  add(eid: number): this { this.is[eid] = 1; return this; }
  delete(eid: number): boolean { const was = this.has(eid); this.is[eid] = 0; return was; }
  clear(): void { this.is.fill(0); }
  *[Symbol.iterator](): Generator<number> { for (let eid = 0; eid < this.is.length; eid++) if (this.is[eid] !== 0) yield eid; }
}
