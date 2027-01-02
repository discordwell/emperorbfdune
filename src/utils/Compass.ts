export const DIRECTIONS = ['south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east'];

/** Which way that is on the map. The view begins with north up, across the map: both axes count downwards, x to the right and z to the left. */
export function directionOf(dx: number, dz: number): string { return DIRECTIONS[sideOf(dx, dz)]; }

/** Its place among the eight of `DIRECTIONS`, those next to each other one apart */
export function sideOf(dx: number, dz: number): number { return Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) & 7; }
