/** Whose something is, in the player's words: "Harkonnen", "Fremen", and how they stand to him. */
import type { GameContext } from '../core/GameContext';
import { getFactionName } from '../config/DisplayNames';
import type { SideSetup } from '../config/sides';
import { BuildingType, Health, Owner, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { PLAYER, WATCHES } from '../core/Me';
import { plain } from '../net/roomRules';
import { NEUTRAL, type Relation } from '../simulation/Diplomacy';

/** Names in rules.txt that the player knows by another one */
const IN_PLAIN_WORDS: Record<string, string> = { Imperial: 'Sardaukar', Incidental: 'Civilians', '': 'Strangers' };

/** House, side house and colour of who sits at this screen */
export const ownSide = ({ sides }: GameContext): SideSetup => sides[PLAYER];

/** The houses against which he fights, people and computers, also those who are beaten */
export const enemiesOf = ({ sides, diplomacy }: GameContext): number[] => sides.flatMap((_, side) => (side !== PLAYER && diplomacy.isEnemy(PLAYER, side) ? [side] : []));

export function relationOf({ diplomacy }: GameContext, side: number): Relation {
  return diplomacy.isEnemy(PLAYER, side) || diplomacy.isEnemy(side, PLAYER) ? 'enemy' : diplomacy.get(PLAYER, side);
}

/** Of a person what he calls himself, of a computer its house, with a number where two have the same. */
export function nameIn(sides: readonly SideSetup[], side: number): string {
  const one = sides[side];
  if (one.person !== undefined) return plain(one.person) || 'Player';
  const same = sides.slice(1).filter(({ prefix, person }) => prefix === one.prefix && person === undefined), name = getFactionName(one.prefix);
  return same.length > 1 ? `${name} ${same.indexOf(one) + 1}` : name;
}

/** Nobody fights for him any more, neither he himself nor an ally: he sees the whole map and watches. */
export const onlyWatches = ({ house, sides, diplomacy, victorySystem }: GameContext): boolean => WATCHES || house.gameMode === 'observer'
  || victorySystem.isBeaten(PLAYER) && sides.every((_, side) => victorySystem.isBeaten(side) || !diplomacy.isFriend(PLAYER, side));

export function sideName(ctx: GameContext, side: number): string {
  if (side === PLAYER && !WATCHES) return 'You';
  if (ctx.sides[side]) return nameIn(ctx.sides, side);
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

/** Who has lost his Construction Yards is beaten, whatever else he has. */
export const isForYards = ({ house }: GameContext): boolean => house.skirmishOptions?.victoryCondition === 'conyard';
/** What an enemy must lose, in a word */
export const buildingToFall = (ctx: GameContext): string => isForYards(ctx) ? 'Construction Yard' : 'building';
