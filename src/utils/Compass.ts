const DIRECTIONS = ['west', 'north-west', 'north', 'north-east', 'east', 'south-east', 'south', 'south-west'];

/** Which way that is on the map. The view begins with north up, and then low numbers on both axes lie at the lower right. */
export function directionOf(dx: number, dz: number): string {
  return DIRECTIONS[Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) & 7];
}
