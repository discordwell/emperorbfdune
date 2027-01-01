export const TILE_SIZE = 2; // World units per tile
/** The game's models and ground share one measure: 32 units to a tile. */
export const MODEL_SCALE = TILE_SIZE / 32;
/** World units a second for each 1 of `Speed` in rules.txt: it is model units in each of the 25 steps of a second. Proof: docs/UNIT_SPEED.md */
export const SPEED_SCALE = MODEL_SCALE * 25;
/** How far the view is from the ground at the original's zoom factor 1.0 (Distance in its CAMERA.INI) */
export const USUAL_DISTANCE = 1290 * MODEL_SCALE;

export function tileToWorld(tileX: number, tileZ: number): { x: number; z: number } {
  return { x: tileX * TILE_SIZE, z: tileZ * TILE_SIZE };
}

export function worldToTile(worldX: number, worldZ: number): { tx: number; tz: number } {
  return { tx: Math.floor(worldX / TILE_SIZE), tz: Math.floor(worldZ / TILE_SIZE) };
}

export function angleBetween(x1: number, z1: number, x2: number, z2: number): number {
  return Math.atan2(x2 - x1, z2 - z1);
}

export function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Rotate angle `a` toward angle `b` by at most `maxStep` radians per call.
 * Unlike lerpAngle, this provides constant angular velocity (matching the
 * original Emperor: BFD engine where TurnRate = radians per tick).
 */
export function stepAngle(a: number, b: number, maxStep: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  if (Math.abs(diff) <= maxStep) return b;
  return a + Math.sign(diff) * maxStep;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}
