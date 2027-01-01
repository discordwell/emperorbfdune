import type { GameContext } from '../core/GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import type { UnitDef } from '../config/UnitDefs';
import { BuildingType, UnitType, hasComponent } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';

/** What a type is worth in a fight, read once from the rules. */
export interface Kind {
  name: string;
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

  constructor(private ctx: GameContext) {
    const { gameRules: rules, typeRegistry: types } = ctx;
    this.units = types.unitTypeNames.map(name => this.read(name, rules.units.get(name)!, null));
    this.buildings = types.buildingTypeNames.map(name => this.read(name, null, rules.buildings.get(name)!));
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
    const def = (unit ?? building)!, loadout = arsenal.loadouts[arsenal.indexOf(name)];
    // A gun that has to be set up first counts half; everybody else has the same guns either way
    const bigGun = loadout.reach[1] > loadout.reach[0];
    const damage = (air: 0 | 1) => Float32Array.from(loadout.power[air], (power, i) => (bigGun ? (power + loadout.power[2 + air][i]) / 2 : power) * STEPS_PER_SECOND);
    const ground = damage(0), air = damage(1);
    const hitsGround = ground.some(d => d > 0), hitsAir = air.some(d => d > 0);
    const kind: Kind = {
      name, unit, building, cost: def.cost, health: def.health + (unit?.shieldHealth ?? 0),
      armour: types.armourIdMap.get(def.armour) ?? 0,
      speed: unit?.speed ?? 0,
      range: Math.max(...loadout.reach), reach: loadout.reach,
      pace: loadout.pace, ground, air, edge: edgeOf(bigGun ? (loadout.reach[0] + loadout.reach[1]) / 2 : loadout.reach[0], Math.max(0, ...loadout.guns.map(gun => gun.blast)), unit?.speed ?? 6), armed: hitsGround || hitsAir, hitsAir, hitsGround,
      flies: unit?.canFly ?? false,
      infantry: unit?.infantry ?? false,
    };
    this.kinds.set(name, kind);
    return kind;
  }

  /** Damage per second that one does to the other. */
  damage(a: Kind, b: Kind): number {
    return (b.flies ? a.air : a.ground)[b.armour] * b.pace;
  }

  /**
   * How a fight would go: 1 is even, 2 is a clear win. After Lanchester: the damage each side deals to the other's
   * mix, times the health it has to deal it with.
   */
  odds(ours: Combatant[], theirs: Combatant[]): number {
    const against = this.strength(theirs, ours);
    if (against <= 0) return 99;
    return Math.sqrt(this.strength(ours, theirs) / against);
  }

  private strength(side: Combatant[], other: Combatant[]): number {
    let health = 0, damage = 0, otherHealth = 0;
    for (const b of other) otherHealth += b.health;
    for (const a of side) {
      if (!a.kind.armed) continue;
      health += a.health;
      if (otherHealth <= 0) { damage++; continue; }
      for (const b of other) damage += a.kind.edge * this.damage(a.kind, b.kind) * b.health / otherHealth;
    }
    return health * damage;
  }
}

/**
 * Who reaches further shoots first and with more men at once, a blast hits several, the quick ones close in. The numbers
 * are fitted to armies of equal price that really fought (tools/battle/balance.mjs armies): with them the book names the
 * winner of 84 in 100 pairs, without them of 79. Units that turn enemies instead of killing them are not in this count.
 */
function edgeOf(reach: number, blast: number, speed: number): number {
  const tiles = Math.max(1, reach / TILE_SIZE);
  return tiles ** 1.25 * (1 + 0.35 * Math.min(3, blast / TILE_SIZE)) * Math.max(1, speed) ** 0.25 / 12;
}

const books = new WeakMap<GameContext, Book>();

/** One book for all computer players of a battle. */
export function bookOf(ctx: GameContext): Book {
  let book = books.get(ctx);
  if (!book) books.set(ctx, book = new Book(ctx));
  return book;
}
