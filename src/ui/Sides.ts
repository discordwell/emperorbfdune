/** Whose something is, in the player's words: "Harkonnen", "Fremen", and how they stand to him. */
import type { GameContext } from '../core/GameContext';
import { getFactionName } from '../config/DisplayNames';
import { BuildingType, Health, Owner, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { NEUTRAL, PLAYER, type Relation } from '../simulation/Diplomacy';

/** Names in rules.txt that the player knows by another one */
const IN_PLAIN_WORDS: Record<string, string> = { Imperial: 'Sardaukar', Incidental: 'Civilians', '': 'Strangers' };

export function relationOf({ diplomacy }: GameContext, side: number): Relation {
  return diplomacy.isEnemy(PLAYER, side) || diplomacy.isEnemy(side, PLAYER) ? 'enemy' : diplomacy.get(PLAYER, side);
}

export function sideName(ctx: GameContext, side: number): string {
  if (side === PLAYER) return 'You';
  const opponent = ctx.opponents[side - 1];
  if (opponent) {
    // With a number where two have the same house
    const same = ctx.opponents.filter(other => other.prefix === opponent.prefix), name = getFactionName(opponent.prefix);
    return same.length > 1 ? `${name} ${same.indexOf(opponent) + 1}` : name;
  }
  const house = mostOf(ctx, side);
  return IN_PLAIN_WORDS[house] ?? house;
}

/** "Fremen, friend" */
export function sideLabel(ctx: GameContext, side: number): string {
  if (side === PLAYER) return 'You';
  const relation = relationOf(ctx, side);
  return side === NEUTRAL && relation === 'neutral' ? 'Neutral' : `${sideName(ctx, side)}, ${relation}`;
}

/**
 * The house most of a side's people come from, without the civilians who go with them; of its buildings only when it has
 * nobody. The barrels beside them belong to no house: a base whose men had fallen became one of "Civilians".
 */
function mostOf(ctx: GameContext, side: number): string {
  const world = ctx.game.getWorld(), { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
  const own = (query: ArrayLike<number>) => Array.from(query).filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0);
  const people = own(unitQuery(world)).map(eid => ctx.gameRules.units.get(unitTypeNames[UnitType.id[eid]] ?? '')?.house ?? '');
  const places = own(buildingQuery(world)).map(eid => ctx.gameRules.buildings.get(buildingTypeNames[BuildingType.id[eid]] ?? '')?.house ?? '');
  const houses = [people.filter(Boolean), places.filter(house => house && house !== 'Incidental'), places].find(list => list.length > 0) ?? [];
  const count = new Map<string, number>();
  for (const house of houses) count.set(house, (count.get(house) ?? 0) + 1);
  const isCivil = (house: string) => Number(house === 'Incidental');
  return [...count].sort((a, b) => isCivil(a[0]) - isCivil(b[0]) || b[1] - a[1])[0]?.[0] ?? '';
}
