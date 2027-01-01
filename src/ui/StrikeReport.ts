import { count, list } from '../config/Words';
import type { Superweapon } from '../simulation/SuperweaponSystem';

/** So many buildings that still stand are named; the list must fit into one line. */
const NAMED = 3;
const FATE: Record<Exclude<Superweapon, 'DeathHand'>, string> = { HawkStrike: 'on the run', ChaosLightning: 'out of control' };

export interface Struck { name: string; isBuilding: boolean; /** Share of its health that is left, 0 when it is gone */ left: number }

/** What a person is told when the weapon of his palace has come down on these. */
export function reportOfStrike(type: Superweapon, met: readonly Struck[]): string {
  if (met.length === 0) return type === 'DeathHand' ? 'no enemies there' : 'no enemy units there, 3/4 of the charge stays';
  if (type !== 'DeathHand') return `${count(met.length, 'enemy unit')} ${FATE[type]}`;
  const gone = met.filter(({ left }) => left <= 0), hurt = met.filter(({ left }) => left > 0);
  const buildings = gone.filter(({ isBuilding }) => isBuilding).length, units = gone.length - buildings, damaged = hurt.filter(({ isBuilding }) => !isBuilding).length;
  const standing = hurt.filter(({ isBuilding }) => isBuilding).map(({ name, left }) => `${name} left at ${Math.ceil(left * 100)}%`);
  const destroyed = [...buildings > 0 ? [count(buildings, 'building')] : [], ...units > 0 ? [count(units, 'unit')] : []];
  return [
    ...destroyed.length > 0 ? [`${list(destroyed)} destroyed`] : [], ...damaged > 0 ? [`${count(damaged, 'unit')} damaged`] : [],
    ...standing.slice(0, NAMED), ...standing.length > NAMED ? [`${standing.length - NAMED} more damaged`] : [],
  ].join(', ');
}
