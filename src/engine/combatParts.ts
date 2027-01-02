/** The parts of combat (src/simulation/combat) as others know them, with the work done by the engine in Rust: rust/src/{nearby,sight,shots,damage,aircraft}.rs. */
import type { DeathType } from '../core/EventBus';
import type { Arsenal, Gun } from '../simulation/combat/Arsenal';
import { Damage, type Culprit } from '../simulation/combat/Damage';
import type { Fighters } from '../simulation/combat/Fighters';
import type { Nearby } from '../simulation/combat/Nearby';
import type { Shots } from '../simulation/combat/Shots';
import { Sight } from '../simulation/combat/Sight';
import { lie, share, type Engine, type Numbers } from './Engine';

/** All that is not private */
type Face<T> = Pick<T, keyof T>;
type Floats = Float32Array<ArrayBuffer>;
type Whole = Int32Array<ArrayBuffer>;

/** Gives an object all columns whose names begin so. */
function take(target: object, prefix: string, { columns }: Engine, except: readonly string[] = []): void {
  for (const [name, column] of Object.entries(columns)) {
    const field = name.slice(prefix.length);
    if (name.startsWith(prefix) && !except.includes(field)) (target as Record<string, Numbers>)[field] = column;
  }
}

export class RustNearby implements Omit<Face<Nearby>, 'fit' | 'rebuild'> {
  static readonly transient = ['engine', 'found'];
  readonly buildings: number[] = [];
  readonly wild: number[] = [];
  private readonly start: Numbers;
  private readonly eids: Numbers;
  private readonly found: Numbers;

  constructor(private readonly engine: Engine) {
    const { columns } = engine;
    [this.start, this.eids, this.found] = [columns.nb_start, columns.nb_eids, columns.nb_found];
    share(this, 'w', columns.nb_w);
    share(this, 'h', columns.nb_h);
    // Movement asks for them too, and after loading before combat has listed them again
    lie(this, 'buildings', columns.nb_buildings, columns.nb_buildings_count);
  }

  units(x: number, z: number, radius: number, out: Int32Array): number {
    const count = this.engine.call.nearby_units(this.engine.world, x, z, radius, out.length);
    for (let i = 0; i < count; i++) out[i] = this.found[i];
    return count;
  }
}

export class RustSight extends Sight {
  static readonly transient = ['engine'];

  constructor(private readonly engine: Engine) {
    super();
    const { columns } = engine;
    for (const field of ['w', 'h', 'betrayedCount', 'revealedCount']) share(this, field, columns[`st_${field}`]);
    share(this, 'step', columns.cb_step);
    for (const field of ['remembered', 'betrayers', 'betrayedUntil', 'revealedTo', 'revealedX', 'revealedZ', 'revealedRange', 'revealedUntil']) (this as unknown as Record<string, Numbers>)[field] = columns[`st_${field}`];
    for (const field of ['seen', 'seenOnRock', 'explored']) {
      // As long as the map has cells
      const all = columns[`st_${field}`] as Uint16Array;
      let part = all.subarray(0, 0);
      const length = (): number => columns.st_w[0] * columns.st_h[0];
      Object.defineProperty(this, field, {
        get: () => part.length === length() ? part : part = all.subarray(0, length()), set: (cells: Uint16Array) => { all.set(cells); }, enumerable: true,
      });
    }
  }

  override explore(player: number, x = 0, z = 0, range = Infinity): void { this.engine.call.sight_explore(this.engine.world, player, x, z, range); }
  override forget(player: number, x: number, z: number, range: number): void { this.engine.call.sight_forget(this.engine.world, player, x, z, range); }
  override betray(eid: number, player: number, step: number): void { this.engine.call.sight_betray(this.engine.world, eid, player, step); }
  override reveal(player: number, x: number, z: number, range: number, steps: number): void { this.engine.call.sight_reveal(this.engine.world, player, x, z, range, steps); }
}

export class RustShots implements Omit<Face<Shots>, 'update'> {
  static readonly transient = ['engine', 'guns'];
  declare count: number;
  readonly gun: Gun[] = [];
  declare readonly serial: Whole;
  declare readonly x: Floats; declare readonly y: Floats; declare readonly z: Floats;
  declare readonly vx: Floats; declare readonly vz: Floats;
  declare readonly fromX: Floats; declare readonly fromY: Floats; declare readonly fromZ: Floats;
  declare readonly toX: Floats; declare readonly toY: Floats; declare readonly toZ: Floats;
  declare readonly age: Whole;
  declare readonly life: Whole;
  declare readonly owner: Whole;
  declare readonly target: Whole;
  private readonly gunIds: Numbers;

  constructor(private readonly engine: Engine, private readonly guns: readonly Gun[]) {
    const { columns } = engine;
    this.gunIds = columns.sh_gun;
    take(this, 'sh_', engine, ['count', 'fired', 'gun']);
    share(this, 'count', columns.sh_count);
    share(this, 'fired', columns.sh_fired);
  }

  fire(gun: Gun, shooter: number, target: number, x: number, z: number, strength: number): void {
    this.engine.call.shots_fire(this.engine.world, gun.id, shooter, target, x, z, strength);
    this.list();
  }

  /** The guns themselves, for the picture */
  list(): void {
    const { gun, guns, gunIds, count } = this;
    gun.length = count;
    for (let i = 0; i < count; i++) gun[i] = guns[gunIds[i]];
  }
}

/** As `gun_death` in rust/src/world.rs says how a bullet kills, and then all others */
export const DEATHS: readonly DeathType[] = ['normal', 'burn', 'dissolve', 'explode', 'electrify', 'crush', 'bigExplosion', 'wreck', 'swallowed', 'storm', 'leeched'];

export class RustDamage extends Damage {
  static override readonly transient = [...Damage.transient, 'engine'];

  constructor(fighters: Fighters, nearby: Nearby, arsenal: Arsenal, private readonly engine: Engine) {
    super(fighters, nearby, arsenal);
    share(this, 'bursting', engine.columns.dm_bursting);
    share(this, 'step', engine.columns.cb_step);
  }

  override hit(gun: Gun, target: number, by: Culprit, strength: number): void { this.engine.call.damage_hit(this.engine.world, gun.id, target, by.eid, by.owner, strength); }
  override blast(gun: Gun, x: number, z: number, inAir: boolean, by: Culprit, strength: number, spare = -1): void {
    this.engine.call.damage_blast(this.engine.world, gun.id, x, z, Number(inAir), by.eid, by.owner, strength, spare);
  }
  override spread(gun: Gun, x: number, z: number, inAir: boolean, by: Culprit, strength: number, spare = -1): void {
    this.engine.call.damage_spread(this.engine.world, gun.id, x, z, Number(inAir), by.eid, by.owner, strength, spare);
  }
  override explode(bulletName: string, x: number, z: number, by: Culprit, inAir = false, spare = -1): void {
    this.engine.call.damage_explode(this.engine.world, this.arsenal.bomb(bulletName).id, x, z, by.eid, by.owner, Number(inAir), spare);
  }
  override take(target: number, amount: number, by: Culprit, death: DeathType = 'normal'): void {
    this.engine.call.damage_take(this.engine.world, target, amount, by.eid, by.owner, DEATHS.indexOf(death));
  }
  override earn(eid: number, points: number, quietly = false): void { this.engine.call.damage_earn(this.engine.world, eid, points, Number(quietly)); }
}

/** Runs of aircraft: `AttackRuns` of src/simulation/Aircraft.ts */
export class RustRuns {
  declare private readonly has: Numbers;
  constructor(engine: Engine) { take(this, 'run_', engine); }
  forget(eid: number): void { this.has[eid] = 0; }
}

/** Who was sent at somebody that can drive off: `hunts` of CombatSystem.ts */
export class RustHunts {
  declare private readonly has: Numbers;
  constructor(engine: Engine) { take(this, 'hunts_', engine); }
  delete(eid: number): void { this.has[eid] = 0; }
}
