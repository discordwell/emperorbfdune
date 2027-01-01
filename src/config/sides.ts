/** All sides of a battle alike: side 0 is in the setup as its `house`, the others are its `opponents`. */
import type { HouseChoice, OpponentConfig } from '../ui/HouseSelect';

export type SideSetup = OpponentConfig;

/** The objects of the opponents are the setup's own: the game fills in the side house of a computer player there. */
export function sidesOf(house: HouseChoice): SideSetup[] {
  const { prefix, difficulty, subhouse, person, team, colour, startPlace, opponents } = house;
  return [{ prefix, difficulty, subhouse: subhouse?.prefix ?? '', person, team, colour, startPlace }, ...opponents ?? [{ prefix: house.enemyPrefix, difficulty }]];
}

/** Played together: sides have persons by name, and each side of them a computer that can stand in. Else the battle is that of one person, who leads side 0. */
export const isShared = (sides: readonly SideSetup[]): boolean => sides.some(({ person }) => person !== undefined);

/** One number for each side, the same for allies. Who has no team is an enemy of all. */
export const teamsOf = (sides: readonly SideSetup[]): number[] => sides.map(({ team }, side) => team ?? -1 - side);
