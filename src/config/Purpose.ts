import type { BuildingDef } from './BuildingDefs';
import { getDisplayName } from './DisplayNames';
import { primaryTurretName, type GameRules } from './RulesParser';
import type { UnitDef } from './UnitDefs';
import { list } from './Words';
import { mainWeapon } from '../simulation/combat/Arsenal';

/** In a few words what a thing is for, read from the rules that the battle itself uses. */

const TARGETS: [name: string, armours: string[]][] = [
  ['men', ['None']], ['light vehicles', ['Light']], ['tanks', ['Medium', 'Heavy']], ['buildings', ['Building']],
];
/** Tiles from which on a weapon outranges most others. */
const FAR = 9;

const bulletOf = (rules: GameRules, turret: string) => rules.bullets.get(rules.turrets.get(turret)?.bullet ?? '');
/** The second gun of a soldier is the one that he has to set up. */
const secondGun = (turretAttach: string): string => turretAttach.split(',')[1]?.trim() ?? '';

/** Whom a gun of the rules harms most, and whom hardly at all. Null for one that hurts nobody. */
function harmOf(rules: GameRules, turret: string): { good: string[]; weak: string[]; isForAll: boolean } | null {
  const bullet = bulletOf(rules, turret), harm = bullet && rules.warheads.get(bullet.warhead)?.vs;
  if (!harm || bullet.damage <= 0 || bullet.deviate) return null;
  if (!bullet.antiGround) return { good: ['aircraft'], weak: [], isForAll: false };
  const marks = TARGETS.map(([name, armours]) => ({ name, part: armours.reduce((sum, armour) => sum + (harm[armour] ?? 0), 0) / armours.length }));
  const best = Math.max(...marks.map(({ part }) => part));
  if (best <= 0) return null;
  const good = marks.filter(({ part }) => part >= best * 0.7).map(({ name }) => name), weak = marks.filter(({ part }) => part <= best * 0.35).map(({ name }) => name);
  const isForAll = good.length === TARGETS.length;
  return { good: bullet.antiAircraft ? [...good, 'aircraft'] : good, weak, isForAll };
}

/** 'Good against tanks, weak against men' */
export function goodAgainst(rules: GameRules, turretAttach: string): string {
  const harm = harmOf(rules, primaryTurretName(turretAttach));
  if (!harm) return '';
  const { good, weak, isForAll } = harm;
  if (isForAll) return good.includes('aircraft') ? 'Good against everything' : 'Good against everything on the ground';
  return `${good[0] === 'aircraft' ? 'Only' : 'Good'} against ${list(good)}${weak.length > 0 ? `, weak against ${list(weak)}` : ''}`;
}

/** What a unit can do beside shooting, and whether that is all it is for. */
function skillOf(unit: UnitDef): { says: string; isAll?: boolean } | null {
  const { name } = unit;
  const skills: [unknown, string, isAll?: boolean][] = [
    [name.endsWith('Harvester'), 'Brings in spice, which is your money'], [name.endsWith('MCV'), 'Becomes another Construction Yard'],
    [unit.engineer, 'Takes over an enemy building or mends one of yours, once', true], [unit.saboteur, 'Blows up a building and itself, and hurts all within three tiles, yours too', true], [unit.infiltrator, 'Finds hidden units and blows itself up'],
    [unit.eyeInTheSky, 'Flies to a place and drops a Saboteur'], [unit.repair, 'Repairs vehicles near it'], [unit.advancedCarryall, 'Lifts vehicles, also the enemy\'s'],
    [name.endsWith('Carryall'), 'Lifts harvesters over sand and cliffs'], [unit.apc, `Carries ${unit.passengerCapacity} men`], [unit.deviator, 'Makes enemy vehicles fight for you for a while', true],
    [unit.leech, 'Puts a larva into vehicles', true], [unit.projector, 'Makes false copies of units'], [unit.niabTank, 'Jumps to any place'],
    [name === 'TLContaminator', 'Turns men into Contaminators'], [unit.dustScout, 'Fast, hides in dust bowls'], [unit.wormRider, 'Calls a worm and rides it'],
  ];
  const skill = skills.find(([has]) => has);
  return skill ? { says: skill[1], isAll: skill[2] } : null;
}

export function purposeOfUnit(rules: GameRules, unit: UnitDef): string {
  const skill = skillOf(unit), target = goodAgainst(rules, unit.turretAttach);
  if (!target || skill?.isAll) return skill?.says ?? (unit.infantry && unit.stealth ? 'Sees far, hides when it stands still. Unarmed' : '');
  const bigGun = unit.infantry ? harmOf(rules, secondGun(unit.turretAttach)) : null;
  const isFar = (mainWeapon(rules, unit)?.bullet.maxRange ?? 0) >= FAR;
  const extra = skill ? skill.says : unit.kobra ? 'Shoots very far when its gun is set up' : bigGun ? `Its gun, once set up, against ${list(bigGun.good)}`
    : isFar ? 'Shoots from afar' : unit.stealth ? 'Hides when it stands still' : '';
  return extra ? `${target}. ${extra}` : target;
}

export function purposeOfBuilding(rules: GameRules, def: BuildingDef): string {
  const { name } = def;
  if (def.powerGenerated > 0) return 'Gives power to the other buildings';
  if (name.endsWith('ConYard')) return 'Builds all other buildings';
  if (def.outpost) return 'Switches on the radar';
  if (def.dockable) return 'A second place to unload beside a refinery, with a harvester and a carryall';
  if (def.refinery) return 'Turns spice into money. Brings a harvester and a carryall';
  if (def.wall) return 'Stops men and vehicles';
  if (name.endsWith('Helipad')) return 'Aircraft get new ammunition here';
  if (name.endsWith('Starport')) return 'Buys units from the Guild, at changing prices';
  const target = goodAgainst(rules, def.turretAttach);
  if (target) return `${target}${def.disableWithLowPower ? '. Needs power' : ''}`;
  if (name.endsWith('Hanger')) return 'Builds aircraft. Carryalls bring your harvesters home';
  const makes = [...rules.units.values()].filter(unit => unit.offered && (unit.primaryBuilding === name || unit.primaryBuildingAlts.includes(name)));
  if (makes.length === 0) return '';
  if (!/^(AT|HK|OR)/.test(name)) return `Makes ${list(makes.map(unit => getDisplayName(unit.name)))}`;
  return makes.every(unit => unit.infantry) ? 'Trains men' : makes.every(unit => unit.canFly) ? 'Builds aircraft' : 'Builds vehicles';
}

/** What can be bought with this building, or with its upgrade, and not without. Names of the rules. */
export function opens(rules: GameRules, building: string, byUpgrade: boolean, isOurs: (name: string) => boolean): string[] {
  const needs = (def: UnitDef | BuildingDef): boolean => {
    if (!def.offered || def.cost <= 0 || def.name === building) return false;
    const isMadeHere = def.primaryBuilding === building || def.primaryBuildingAlts.includes(building);
    return byUpgrade ? isMadeHere && def.upgradedPrimaryRequired : !isMadeHere && def.secondaryBuildings.includes(building);
  };
  const buildings = [...rules.buildings.values()].filter(def => needs(def) && isOurs(def.name));
  const units = [...rules.units.values()].filter(def => needs(def) && [def.primaryBuilding, ...def.primaryBuildingAlts].some(isOurs));
  return [...buildings, ...units].map(({ name }) => name);
}
