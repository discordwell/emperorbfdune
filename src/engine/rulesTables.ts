/** What rules.txt says of guns, units and buildings, written into the tables of the engine in Rust (`gun_`, `lo_` and `rules_` in rust/src/world.rs). */
import type { Arsenal, Gun, Loadout } from '../simulation/combat/Arsenal';
import { PACE } from '../simulation/combat/Damage';
import { GameConstants } from '../utils/Constants';
import { MODEL_SCALE } from '../utils/MathUtils';
import { SCENERY, worthOfBuilding } from '../simulation/CombatSystem';
import type { Engine } from './Engine';

const ARMOURS = 16, GUNS_OF_ONE = 4, RANKS = 8;
const DEATHS: Record<string, number> = { Burnt: 1, Gassed: 2, BlowUp: 3 };
const PAD = /Helipad|LandPad/;
/** Whoever it touches becomes one of them; `worth` in simulation/abilities/index.ts knows it by this name. */
const CONTAMINATOR = 'Contaminator_B';
const MASKED = new Set(['ORChemical']);

/** In the order of the bits in rust/src/world.rs (`is`) */
const flagsOf = ({ name, unit, building }: Loadout): boolean[] => [
  !!unit?.infantry, !!unit?.canFly, !!unit?.engineer, !!unit?.saboteur, !!unit?.infiltrator, !!unit?.harvester, !!unit?.apc, !!unit?.ornithopter, !!unit?.prefersCrush, !!unit?.worm,
  !!unit?.canBeSuppressed, !!(unit?.getsHeightAdvantage ?? building?.getsHeightAdvantage), !!unit?.getsInfRockRangeBonus, !!building?.wall,
  name === 'MCV', MASKED.has(name), building?.house === 'Incidental', SCENERY.test(name), PAD.test(name),
];

export function writeRules({ columns }: Engine, arsenal: Arsenal): void {
  const { guns, loadouts } = arsenal;
  const put = (name: string, i: number, value: number | boolean): void => { columns[name][i] = Number(value); };
  const room = (name: string, count: number, each = 1): void => { if (count * each > columns[name].length) throw new Error(`More in rules.txt than the engine has room for: ${name}, ${count}`); };
  room('gun_reload', guns.length);
  room('lo_guns', loadouts.length, GUNS_OF_ONE);

  const NUMBERS = ['reload', 'salvo', 'gap', 'arcs', 'range', 'minRange', 'minYaw', 'maxYaw', 'turnRate', 'aim', 'speed', 'steer', 'damage', 'blast', 'toFriends',
    'turns', 'stand', 'flight', 'hitsAir', 'hitsGround', 'full', 'ignoresShield', 'knife', 'impact'] as const satisfies readonly (keyof Gun)[];
  guns.forEach((gun, g) => {
    for (const field of NUMBERS) put(`gun_${field}`, g, gun[field]);
    gun.versus.forEach((share, armour) => put('gun_versus', g * ARMOURS + armour, share));
    const { bullet } = gun;
    for (const field of ['homingDelay', 'lingerDuration', 'lingerDamage', 'isLaser', 'deviate', 'leech'] as const) put(`gun_${field}`, g, bullet[field]);
    put('gun_fadesWithDistance', g, bullet.reduceDamageWithDistance);
    put('gun_death', g, DEATHS[bullet.infantryDeathType] ?? 0);
    put('gun_isOdd', g, bullet.deviate || bullet.leech || bullet.name === CONTAMINATOR);
  });

  put('lo_count', 0, loadouts.length);
  loadouts.forEach((lo, i) => {
    const { unit, building } = lo;
    put('lo_gunCount', i, lo.guns.length);
    room('lo_guns', lo.guns.length);
    if (lo.guns.length > GUNS_OF_ONE || lo.ranks.length > RANKS) throw new Error(`${lo.name} has more guns or ranks than the engine has room for`);
    lo.guns.forEach((gun, n) => put('lo_guns', i * GUNS_OF_ONE + n, gun.id));
    put('lo_turns', i, lo.turns);
    lo.reach.forEach((reach, deployed) => put('lo_reach', i * 2 + deployed, reach));
    lo.bestPower.forEach((power, deployed) => put('lo_bestPower', i * 2 + deployed, power));
    lo.power.forEach((by, c) => by.forEach((power, armour) => put('lo_power', (i * 4 + c) * ARMOURS + armour, power)));
    put('lo_pace', i, lo.pace);
    put('lo_ranks', i, lo.ranks.length);
    lo.ranks.forEach((rank, r) => { for (const field of ['score', 'damage', 'through', 'range', 'speed', 'health'] as const) put(`lo_${field}`, i * RANKS + r, rank[field]); });
    put('lo_is', i, unit ? 1 : 2);
    put('lo_flags', i, flagsOf(lo).reduce((bits, is, bit) => is ? bits | 1 << bit : bits, 0) >>> 0);
    put('lo_points', i, unit?.score ?? building?.score ?? 0);
    put('lo_cost', i, unit?.cost ?? 0);
    put('lo_worth', i, building ? worthOfBuilding(building) : 0);
    put('lo_unitSpeed', i, unit?.speed ?? 0);
    put('lo_size', i, unit?.size ?? 0);
    for (const field of ['aiThreat', 'knifeRange', 'hitSlowDownAmount', 'hitSlowDownDuration', 'armourTerrainBonus'] as const) put(`lo_${field}`, i, unit?.[field] ?? 0);
    put('lo_padHeight', i, (building?.roofHeight ?? 0) * MODEL_SCALE);
  });
  columns.lo_said.fill(NaN);

  put('rules_guardTiles', 0, GameConstants.GUARD_TILE_RANGE);
  put('rules_heightRangeBonus', 0, GameConstants.HEIGHT_RANGE_BONUS);
  put('rules_rockRangeBonus', 0, GameConstants.INF_ROCK_RANGE_BONUS);
  put('rules_rockDamage', 0, GameConstants.INF_ROCK_DAMAGE_MULT);
  put('rules_crawl', 0, GameConstants.SUPPRESSION_SPEED_MULT);
  put('rules_gravity', 0, GameConstants.BULLET_GRAVITY * MODEL_SCALE);
  put('rules_suppressionChance', 0, GameConstants.SUPPRESSION_CHANCE * PACE.units);
  put('rules_suppressionDelay', 0, GameConstants.SUPPRESSION_DELAY);
}
