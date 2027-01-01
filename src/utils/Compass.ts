const DIRECTIONS = ['south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east'];

/** Which way that is on the map. The view begins with north up, across the map: both axes count downwards, x to the right and z to the left. */
export function directionOf(dx: number, dz: number): string {
  return DIRECTIONS[Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) & 7];
}
