import type { GameContext } from '../core/GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import type { UnitDef } from '../config/UnitDefs';
import { BuildingType, UnitType, hasComponent } from '../core/ECS';
import { footprintOf } from '../simulation/BuildingGrid';
import { TILE_SIZE } from '../utils/MathUtils';
import { MEASURED_ODDS, MEASURED_TYPES } from './Odds';

/** What a type is worth in a fight, read once from the rules. */
export interface Kind {
  name: string;
  index: number;
  unit: UnitDef | null;
  building: BuildingDef | null;
  cost: number;
  health: number;
  armour: number;
  speed: number;
  /** World units */
  range: number;
  /** Range as it stands, and with its big gun set up */
  reach: [number, number];
  /** Share of the damage in the rules that gets through to it: men and vehicles fall faster than turrets and houses */
  pace: number;
  /** Damage per second, by the numbers in the rules, against things on the ground and in the air, by armour; all zero for the unarmed */
  ground: Float32Array;
  air: Float32Array;
  /** What range, blast and speed make of its damage in a fight of many, see `edgeOf` */
  edge: number;
  armed: boolean;
  hitsAir: boolean;
  hitsGround: boolean;
  flies: boolean;
  infantry: boolean;
  /** Half the shorter side of a building without what lies before its door, in world units: so far it reaches whichever way it is turned. 0 for units */
  half: number;
}

export interface Combatant {
  kind: Kind;
  /** Health left in points */
  health: number;
}

const STEPS_PER_SECOND = 25;

export class Book {
  private units: Kind[];
  private buildings: Kind[];
  /** All types by name */
  readonly kinds = new Map<string, Kind>();
  private advantages: Float32Array;

  constructor(private ctx: GameContext) {
    const { gameRules: rules, typeRegistry: types } = ctx;
    this.units = types.unitTypeNames.map(name => this.read(name, rules.units.get(name)!, null));
    this.buildings = types.buildingTypeNames.map(name => this.read(name, null, rules.buildings.get(name)!));
    this.advantages = new Float32Array(this.kinds.size ** 2).fill(NaN);
  }

  named(name: string): Kind {
    return this.kinds.get(name)!;
  }

  of(eid: number): Kind {
    return hasComponent(this.ctx.game.getWorld(), BuildingType, eid)
      ? this.buildings[BuildingType.id[eid]]
      : this.units[UnitType.id[eid]];
  }

  private read(name: string, unit: UnitDef | null, building: BuildingDef | null): Kind {
    const { typeRegistry: types, combatSystem: { arsenal } } = this.ctx;
    const fp = building && footprintOf(building);
    const def = (unit ?? building)!, loadout = arsenal.loadouts[arsenal.indexOf(name)];
    // A gun that has to be set up first counts half; everybody else has the same guns either way
    const bigGun = loadout.reach[1] > loadout.reach[0];
    const damage = (air: 0 | 1) => Float32Array.from(loadout.power[air], (power, i) => (bigGun ? (power + loadout.power[2 + air][i]) / 2 : power) * STEPS_PER_SECOND);
    const ground = damage(0), air = damage(1);
    const hitsGround = ground.some(d => d > 0), hitsAir = air.some(d => d > 0);
    const kind: Kind = {
      name, index: this.kinds.size, unit, building, cost: def.cost, health: def.health + (unit?.shieldHealth ?? 0),
      armour: types.armourIdMap.get(def.armour) ?? 0,
      speed: unit?.speed ?? 0,
      range: Math.max(...loadout.reach), reach: loadout.reach,
      pace: loadout.pace, ground, air, edge: edgeOf(bigGun ? (loadout.reach[0] + loadout.reach[1]) / 2 : loadout.reach[0], Math.max(0, ...loadout.guns.map(gun => gun.blast)), unit?.speed ?? 6), armed: hitsGround || hitsAir, hitsAir, hitsGround,
      flies: unit?.canFly ?? false,
      infantry: unit?.infantry ?? false,
      half: fp ? Math.min(fp.body.w, fp.body.h) * TILE_SIZE / 2 : 0,
    };
    this.kinds.set(name, kind);
    return kind;
  }

  /** Damage per second that one does to the other. */
  damage(a: Kind, b: Kind): number {
    return (b.flies ? a.air : a.ground)[b.armour] * b.pace;
  }

  /**
   * How a fight would go: 1 is even, 2 is a clear win. Every type against every type of the other side, as they fought for
   * the same money, weighted by what each is worth; and then who has more.
   */
  odds(ours: Combatant[], theirs: Combatant[]): number {
    return this.oddsOf(new Force(ours), new Force(theirs));
  }

  oddsOf(a: Force, b: Force): number {
    if (b.worth <= 0) return 99;
    if (a.worth <= 0) return 0;
    let sum = 0;
    for (const [kind, worth] of a.parts) for (const [other, much] of b.parts) sum += worth * much * this.advantage(kind, other);
    return a.worth / b.worth * Math.exp(sum / (a.worth * b.worth));
  }

  /** How well a type is matched against these for the same money, as a logarithm: 0 is even, -0.7 half as good, 0.7 twice as good. */
  matchUp(kind: Kind, theirs: Combatant[]): number {
    const { worth, parts } = new Force(theirs);
    let sum = 0;
    for (const [other, much] of parts) sum += much * this.advantage(kind, other);
    return worth > 0 ? sum / worth : 0;
  }

  /** Logarithm of the odds of this type against such a mix of fighters, each with its worth, for the same money. */
  against(kind: Kind, mix: ReadonlyMap<Kind, number>): number {
    let sum = 0, total = 0;
    for (const [other, worth] of mix) { sum += worth * this.advantage(kind, other); total += worth; }
    return total > 0 ? sum / total : 0;
  }

  /** Logarithm of the odds of one type against another for the same money: measured where both have fought, else reckoned from the rules. */
  private advantage(a: Kind, b: Kind): number {
    const key = a.index * this.kinds.size + b.index;
    let value = this.advantages[key];
    if (Number.isNaN(value)) this.advantages[key] = value = MEASURED.get(a.name)?.get(b.name) ?? this.reckoned(a, b);
    return value;
  }

  /** After Lanchester: the damage that each does to the other, times the health it has to do it with. */
  private reckoned(a: Kind, b: Kind): number {
    const power = (one: Kind, other: Kind) => one.health * one.edge * this.damage(one, other) / one.cost ** 2;
    const ours = power(a, b), theirs = power(b, a);
    if (ours <= 0 && theirs <= 0) return 0;
    return Math.max(-MOST, Math.min(MOST, Math.log(ours / theirs) / 2));
  }
}

/** What is only reckoned counts for no more than this: in a mixed army the others help out where one alone would be lost. */
const MOST = 1.2;

const MEASURED = new Map(MEASURED_TYPES.map(type => [type, new Map<string, number>()]));
MEASURED_ODDS.forEach((row, i) => row.split(' ').forEach((value, j) => {
  const a = MEASURED_TYPES[i + 1], b = MEASURED_TYPES[j];
  MEASURED.get(a)!.set(b, Number(value) / 100);
  MEASURED.get(b)!.set(a, -Number(value) / 100);
}));

/** The armed ones by type, as `oddsOf` counts them. Who is hurt fights on with the same gun, but not for as long. */
export class Force {
  worth = 0;
  readonly parts = new Map<Kind, number>();

  constructor(side: Iterable<Combatant> = []) { for (const one of side) this.add(one); }

  add({ kind, health }: Combatant): void {
    if (!kind.armed) return;
    const much = kind.cost * Math.sqrt(Math.min(1, health / kind.health));
    this.worth += much;
    this.parts.set(kind, (this.parts.get(kind) ?? 0) + much);
  }
}

/**
 * Who reaches further shoots first and with more men at once, a blast hits several, the quick ones close in. The numbers
 * are fitted to armies of equal price that really fought (tools/battle/balance.mjs armies): with them the book names the
 * winner of 84 in 100 pairs, without them of 79. Units that turn enemies instead of killing them are not in this count.
 */
function edgeOf(reach: number, blast: number, speed: number): number {
  const tiles = Math.max(1, reach / TILE_SIZE);
  return Math.pow(tiles, 1.25) * (1 + 0.35 * Math.min(3, blast / TILE_SIZE)) * Math.pow(Math.max(1, speed), 0.25) / 12;
}

const books = new WeakMap<GameContext, Book>();

/** One book for all computer players of a battle. */
export function bookOf(ctx: GameContext): Book {
  let book = books.get(ctx);
  if (!book) books.set(ctx, book = new Book(ctx));
  return book;
}
