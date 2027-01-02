import type { GameRules } from '../../config/RulesParser';
import type { UnitDef } from '../../config/UnitDefs';
import type { BuildingDef } from '../../config/BuildingDefs';
import { classifyImpactType, createDefaultTurretDef, type BulletDef, type ImpactType, type TurretDef } from '../../config/WeaponDefs';
import { MODEL_SCALE, TILE_SIZE } from '../../utils/MathUtils';
import { CORRECTIONS, PACE, RANKS } from './Damage';

export const enum Flight {
  /** Hits in the step it is fired. */
  Instant,
  /** Flies straight to where the target stood. */
  Straight,
  /** Turns after its target. */
  Homing,
  /** Lobbed: lands where the target stood. */
  Arc,
  /** Flame, sound, gas: goes on to its full range and through everything on its way. */
  Stream,
}

export const enum Stand { Any, Deployed, Undeployed }

/** One gun of a unit or building. Lengths in world units, times in steps, angles in radians. */
export interface Gun {
  id: number;
  turret: TurretDef;
  bullet: BulletDef;
  reload: number;
  salvo: number;
  /** Steps between two shots of a salvo. */
  gap: number;
  /** Enemies struck by one discharge. */
  arcs: number;
  range: number;
  minRange: number;
  /** Turns on its body between minYaw and maxYaw; otherwise the whole body turns. */
  turns: boolean;
  minYaw: number;
  maxYaw: number;
  turnRate: number;
  aim: number;
  stand: Stand;
  flight: Flight;
  speed: number;
  steer: number;
  damage: number;
  blast: number;
  /** Share of the damage that the shooter's own side takes. */
  toFriends: number;
  hitsAir: boolean;
  hitsGround: boolean;
  /** Damage multiplier by armour id. */
  versus: Float64Array;
  /** Its damage is not slowed by `PACE`: bombs, reactors, and the sniper, who loads longer instead. */
  full: boolean;
  ignoresShield: boolean;
  knife: boolean;
  /** How a hit looks. */
  impact: ImpactType;
}

export interface Loadout {
  name: string;
  unit: UnitDef | null;
  building: BuildingDef | null;
  guns: Gun[];
  /** One of the guns turns by itself, so it can fire while it drives. */
  turns: boolean;
  /** Longest range [undeployed, deployed]. */
  reach: [number, number];
  /** Share of a hit that gets through, see `PACE`. */
  pace: number;
  /** Bonuses by rank, 0 to 3. A level of rules.txt names only what is new, so they add up. */
  ranks: Rank[];
  /** Damage per step by armour id, for each of the four cases of `powerCase`. */
  power: Float64Array[];
  bestPower: [number, number];
}

export interface Rank {
  score: number;
  damage: number;
  /** Share of the damage that gets through. */
  through: number;
  range: number;
  speed: number;
  health: number;
  repairs: boolean;
  stealth: boolean;
  elite: boolean;
}

export const powerCase = (deployed: number, air: number) => deployed * 2 + air;

/**
 * How often a gun fires in one firing animation and how many steps that takes, read from the original models (they release a
 * shot at marked frames), for each gun in turn. rules.txt has only the pause from one animation to the next; a gun whose
 * animation takes longer than its `ReloadCount` fires as fast as the animation goes.
 */
const FIRING: Record<string, [shots: number, steps: number][]> = {
  ATInfantry: [[1, 44]], IMSardaukar: [[1, 52]], ORAATrooper: [[1, 67]], ORChemical: [[1, 41]], TLContaminator: [[1, 46]],
  HKMissile: [[6, 34]], HKDevastator: [[2, 2], [3, 12]], ATMinotaurus: [[4, 30]], ORAPC: [[2, 10]], SMQuad: [[2, 10]], ORDeviator: [[2, 8]],
  GUMaker: [[1, 53]], HKGunship: [[2, 4]], HKADP: [[8, 60]], GUNIAP: [[1, 115]],
  ATPillbox: [[8, 82]], ATRocketTurret: [[4, 20]], HKGunTurret: [[8, 60]], ORPopUpTurret: [[3, 12]],
};
/** Half the width of a sound wave or a gas jet that has no `BlastRadius`: the original gives every bullet this one. */
const LEAST_WIDTH = 1;
export const streamWidth = (gun: Gun) => gun.blast > 0 ? gun.blast : LEAST_WIDTH;
/** Radius of an ordinary body, a little wider than a man. */
const BODY = 1;
/** rules.txt gives streams their damage per step: for so many steps one lies on a body while it passes. */
export const streamSteps = (gun: Gun) => 2 * (streamWidth(gun) + BODY) / gun.speed;

export const perSalvo = (gun: Gun) => gun.damage * gun.salvo * (gun.flight === Flight.Stream ? streamSteps(gun) : 1);

const DEGREES = Math.PI / 180;

export interface Weapon { turret: TurretDef; bullet: BulletDef }

/** To the hundredth, because people read it. */
const share = (number: number, part: number) => Math.round(number * part * 100) / 100;

/** One weapon of a unit or building with its entry in `CORRECTIONS`. Units share bullets in rules.txt, so a corrected one is a copy. */
function weapon(rules: GameRules, owner: string, turretName: string, steps = 0): Weapon | null {
  const turret = rules.turrets.get(turretName), bullet = turret && rules.bullets.get(turret.bullet);
  if (!turret || !bullet) return null;
  const correction = CORRECTIONS[turretName] ?? CORRECTIONS[owner];
  if (!correction) return { turret, bullet };
  const { damage = 1, blast = 1, reach = 1, pause = 1 } = correction;
  return {
    turret: { ...turret, reloadCount: Math.max(steps, share(Math.max(turret.reloadCount, steps), pause)) },
    bullet: { ...bullet, damage: share(bullet.damage, damage), blastRadius: share(bullet.blastRadius, blast), maxRange: share(bullet.maxRange, reach) },
  };
}

/** What a player reads about a weapon. `setUp`: it fires only when the unit has set it up. */
export interface MainWeapon extends Weapon { shots: number; steps: number; setUp: boolean }

/** The weapon that a unit or building is built for as it fights: the big gun of those who set one up, else the first. */
export function mainWeapon(rules: GameRules, { name, turretAttach }: UnitDef | BuildingDef): MainWeapon | null {
  const turrets = turretAttach.split(',').map(turret => turret.trim());
  const big = turrets.findIndex(turret => rules.turrets.get(turret)?.turretDisableIfUnitUndeployed);
  const main = Math.max(0, big), [shots, steps] = FIRING[name]?.[main] ?? [1, 0];
  const armed = weapon(rules, name, turrets[main], steps);
  return armed && { ...armed, shots, steps: Math.max(1, armed.turret.reloadCount, steps), setUp: big >= 0 };
}

export class Arsenal {
  readonly guns: Gun[] = [];
  readonly loadouts: Loadout[] = [];
  private byName = new Map<string, number>();
  /** A gun without a turret for every bullet, and the same with less than its full damage */
  readonly bombs = new Map<string, Gun>();
  readonly pools = new Map<string, Gun>();

  constructor(private rules: GameRules) {
    for (const def of rules.units.values()) this.add(def.name, def, null, def.turretAttach);
    for (const def of rules.buildings.values()) this.add(def.name, null, def, def.turretAttach);
    for (const [name, bullet] of rules.bullets) {
      for (const [guns, full] of [[this.bombs, true], [this.pools, false]] as const) {
        const gun = this.makeGun(NO_TURRET, bullet);
        gun.full = full;
        guns.set(name, gun);
      }
    }
  }

  /** Index of a type in `loadouts`, or -1. */
  indexOf(typeName: string): number {
    return this.byName.get(typeName) ?? -1;
  }

  /** A mission may let some types take the whole of a hit, or more, see `PACE`. */
  takeWholeHits(concerns: (loadout: Loadout) => boolean, pace = 1): void {
    for (const loadout of this.loadouts) if (concerns(loadout)) loadout.pace = pace;
  }

  /** Shots that an aircraft carries (`TurretBulletCount`); 0 = it never runs out. */
  magazine(typeName: string): number {
    return this.loadouts[this.indexOf(typeName)]?.guns[0]?.turret.bulletCount ?? 0;
  }

  /** How far it shoots as it is built, in world units */
  reachOf(typeName: string): number { return this.loadouts[this.indexOf(typeName)]?.reach[0] ?? 0; }

  /** A bullet without a turret: the bang of a saboteur, or poison on the ground (`full` false). */
  bomb(bulletName: string, full = true): Gun {
    const gun = (full ? this.bombs : this.pools).get(bulletName);
    if (!gun) throw new Error(`rules.txt has no bullet ${bulletName}`);
    return gun;
  }

  private add(name: string, unit: UnitDef | null, building: BuildingDef | null, turretAttach: string): void {
    const guns: Gun[] = [];
    for (const turretName of turretAttach.split(',')) {
      const [shots, steps] = FIRING[name]?.[guns.length] ?? [1, 0];
      const armed = weapon(this.rules, name, turretName.trim(), steps);
      if (armed) guns.push(this.makeGun(armed.turret, armed.bullet, shots, steps));
    }
    const reach = (without: Stand) => guns.reduce((r, gun) => gun.stand === without ? r : Math.max(r, gun.range), 0);
    const armours = this.rules.armourTypes.length;
    const power = [0, 1, 2, 3].map(c => Float64Array.from({ length: armours }, (_, armour) => guns.reduce((sum, gun) => {
      const works = gun.stand !== (c >= 2 ? Stand.Undeployed : Stand.Deployed) && ((c & 1) === 1 ? gun.hitsAir : gun.hitsGround);
      return works ? sum + perSalvo(gun) * gun.versus[armour] / gun.reload : sum;
    }, 0)));
    const best = (deployed: number) => Math.max(1e-6, ...power[powerCase(deployed, 0)], ...power[powerCase(deployed, 1)]);
    this.byName.set(name, this.loadouts.length);
    this.loadouts.push({
      name, unit, building, guns, turns: guns.some(gun => gun.turns), ranks: ranksOf(unit), power,
      pace: unit?.engineer || unit?.saboteur ? PACE.intruders : !building || building.wall ? PACE.units : guns.length > 0 ? PACE.turrets
        : building.name.endsWith('ConYard') ? PACE.yards : PACE.buildings,
      reach: [reach(Stand.Deployed), reach(Stand.Undeployed)], bestPower: [best(0), best(1)],
    });
  }

  private makeGun(turret: TurretDef, bullet: BulletDef, shots = 1, steps = 0): Gun {
    const warhead = this.rules.warheads.get(bullet.warhead);
    const versus = Float64Array.from(this.rules.armourTypes, armour => (warhead?.vs[armour] ?? 100) / 100);
    // One shot of a sniper, one man
    const sniper = bullet.warhead === '50.cal_W';
    const gun: Gun = {
      id: this.guns.length, turret, bullet,
      reload: Math.round(Math.max(1, turret.reloadCount, steps) / (sniper ? PACE.units : 1)),
      salvo: shots,
      gap: Math.max(1, Math.floor(steps / shots)),
      // The manual: from its many ports the Niab tank strikes several units around it at once
      arcs: turret.name === 'GUNIABTankGun' ? 3 : 1,
      range: bullet.maxRange * TILE_SIZE,
      minRange: bullet.minRange * TILE_SIZE,
      turns: turret.yRotationAngle > 0,
      minYaw: turret.minYRotation * DEGREES,
      maxYaw: turret.maxYRotation * DEGREES,
      turnRate: turret.yRotationAngle * DEGREES,
      aim: turret.acceptableAim * DEGREES,
      stand: turret.turretDisableIfUnitDeployed ? Stand.Undeployed : turret.turretDisableIfUnitUndeployed ? Stand.Deployed : Stand.Any,
      flight: bullet.speed < 0 ? Flight.Instant : bullet.continuous ? Flight.Stream : bullet.trajectory ? Flight.Arc
        : bullet.homing ? Flight.Homing : Flight.Straight,
      speed: Math.max(1, bullet.speed) * MODEL_SCALE,
      steer: bullet.turnRate,
      damage: bullet.damage,
      blast: bullet.blastRadius * MODEL_SCALE,
      toFriends: bullet.damageFriendly ? bullet.friendlyDamageAmount / 100 : 0,
      hitsAir: bullet.antiAircraft,
      hitsGround: bullet.antiGround,
      versus, full: sniper,
      // The manual: "The flame ignores shields", and so does the gas
      ignoresShield: bullet.warhead === 'Flame_W' || bullet.deviate || bullet.leech,
      knife: bullet.warhead === 'Stab_W',
      impact: classifyImpactType(bullet),
    };
    this.guns.push(gun);
    return gun;
  }
}

const NO_TURRET: TurretDef = { ...createDefaultTurretDef(''), reloadCount: 1, minYRotation: 0, maxYRotation: 0, acceptableAim: 180 };

function ranksOf(unit: UnitDef | null): Rank[] {
  let rank: Rank = {
    score: 0, damage: 1, through: 1, range: 1, speed: unit?.speed ?? 0, health: unit?.health ?? 0,
    repairs: unit?.canSelfRepair ?? false, stealth: unit?.stealth ?? false, elite: false,
  };
  const ranks = [rank];
  for (const level of unit?.veterancy ?? []) {
    rank = {
      score: level.scoreThreshold,
      damage: level.extraDamage ? 1 + level.extraDamage / 100 * RANKS.damage : rank.damage,
      through: level.extraArmour ? 1 - level.extraArmour / 100 * RANKS.armour : rank.through,
      range: level.extraRange ? 1 + level.extraRange / 100 : rank.range,
      speed: level.speed ?? rank.speed,
      health: level.health ?? rank.health,
      repairs: level.canSelfRepair ?? rank.repairs,
      stealth: level.stealth ?? rank.stealth,
      elite: level.elite ?? rank.elite,
    };
    ranks.push(rank);
  }
  return ranks;
}
