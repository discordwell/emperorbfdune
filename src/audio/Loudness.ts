/** How loud the original plays something, read out of its program. */
import type { PerspectiveCamera } from 'three';

/** All its volumes are parts of 1 that are multiplied: of the sound, of its place, of the slider. Half of it is 10 dB less. */
export const amplitude = (volume: number): number => volume <= 0 ? 0 : volume ** (10 / (20 * Math.log10(2)));

/** Where its sliders stand before anybody moves them. */
export const FIRST_VOLUMES = { music: 0.45, effects: 0.8, voices: 0.8 };

/** `level` is a part of 1, `side` goes from -1, all on the left, to 1. */
export interface Heard { level: number; side: number }
export type Ear = (x: number, z: number) => Heard;

const SILENT = 0.05;
const NOWHERE: Heard = { level: 0, side: 0 };
/** Units of the models in one of the world. */
const UNIT = 16;
const clamp = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n));

/**
 * The ear is the camera. Everything on the screen is near; past its edge a sound loses 55 % for each half screen.
 * What lies far back in the picture, or under a camera that is high up, is quieter too.
 */
export function earAt(camera: PerspectiveCamera, groundHeight: (x: number, z: number) => number): Ear {
  return (x, z) => {
    const v = camera.matrixWorldInverse.elements, p = camera.projectionMatrix.elements, y = groundHeight(x, z);
    const right = v[0] * x + v[4] * y + v[8] * z + v[12];
    const up = v[1] * x + v[5] * y + v[9] * z + v[13];
    const depth = -(v[2] * x + v[6] * y + v[10] * z + v[14]);
    if (depth < 1) return NOWHERE;
    const beyondX = Math.max(0, Math.abs(p[0] * right / depth - p[8]) - 1);
    const beyondY = Math.max(0, Math.abs(p[5] * up / depth - p[9]) - 1);

    const at = camera.matrixWorld.elements, dx = x - at[12], dz = z - at[14], distance = Math.hypot(dx, dz);
    const level = (1 - 0.55 * Math.hypot(beyondX, beyondY))
      * (1 - 0.6 * clamp((distance * UNIT - 768) / 1024, 0, 1))
      * (1 - 0.3 * clamp((depth * UNIT - 1024) / 3000, 0, 1));
    // Sine of the angle between the direction of the view and the sound, seen from above
    const sine = distance < 1e-3 ? 0 : clamp((dx * at[0] + dz * at[2]) / distance, -1, 1);
    return { level: level < SILENT ? 0 : level, side: Math.sign(sine) * Math.sqrt(Math.abs(sine)) };
  };
}

/** The ear on the near side hears all, the other one as much less as the original takes away: for the browser's panner, which divides one sound between both. */
export function panned(side: number): { pan: number; gain: number } {
  const far = amplitude(1 - Math.abs(side));
  return { pan: Math.sign(side) * (1 - Math.atan(far) * 4 / Math.PI), gain: Math.hypot(1, far) };
}
