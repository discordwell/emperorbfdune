const DIRECTIONS = ['north-west', 'north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west'];

/** Which way that is on the map. The view begins with north up, across the map: both axes count upwards, x to the left and z to the right. */
export function directionOf(dx: number, dz: number): string {
  return DIRECTIONS[Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) & 7];
}
