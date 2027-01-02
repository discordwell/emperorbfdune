import * as THREE from 'three';
import type { World } from '../config/Worlds';
import { grain, Grain } from './ground/Grain';
import { look } from './Look';

/**
 * The air over the battlefield: one wind, haze that grows with distance and lies in hollows, and veils of sand that run low over the
 * plain in gusts. What is hazed asks aired() with its own colour, so nothing is drawn twice. Only the rich look has it (`air` in Look.ts).
 */

/** Where the wind blows to, over the map. From the usual corner it goes across the picture and a little away from the viewer; what the light comes from is the other side. */
export const WIND = new THREE.Vector2(0.43, -0.9).normalize();

/** What the ground is like, a point for each tile: its height, how deep it lies below what is round it (0 to 1), and how much of it is loose sand or snow. */
const noLand = new THREE.DataTexture(new Uint8Array(4), 1, 1);
noLand.needsUpdate = true;

export const air = {
  airLand: { value: noLand as THREE.Texture },
  /** Over the map, and the seconds of the battle */
  wind: { value: new THREE.Vector3(WIND.x, WIND.y, 0) },
  /** How much haze far away, how much in hollows, and how much is blown over the ground */
  hazes: { value: new THREE.Vector3() },
  airNoise: grain,
};

/** So many tiles to each side count when a place is a hollow, and so many world units lower it is wholly one. */
const ROUND = 11, DEEP = 5;

/** The mean of so many neighbours along one axis, and of itself. */
function blurred(field: Float32Array, width: number, depth: number, reach: number, isAcross: boolean): Float32Array {
  const out = new Float32Array(field.length), [rows, length, next, row] = isAcross ? [depth, width, 1, width] : [width, depth, width, 1];
  for (let r = 0; r < rows; r++) {
    const at = (i: number): number => field[r * row + Math.max(0, Math.min(length - 1, i)) * next];
    let sum = 0;
    for (let i = -reach; i <= reach; i++) sum += at(i);
    for (let i = 0; i < length; i++) { out[r * row + i * next] = sum / (reach * 2 + 1); sum += at(i + reach + 1) - at(i - reach); }
  }
  return out;
}

/** Once the map is there. width and depth in tiles; height and isLoose at the middle of a tile. */
export function layLand(width: number, depth: number, height: (x: number, z: number) => number, isLoose: (tx: number, tz: number) => boolean): void {
  const heights = new Float32Array(width * depth), loose = new Float32Array(width * depth);
  for (let z = 0, i = 0; z < depth; z++) for (let x = 0; x < width; x++, i++) { heights[i] = height(x * 2 + 1, z * 2 + 1); loose[i] = Number(isLoose(x, z)); }
  const smooth = (field: Float32Array, reach: number): Float32Array => blurred(blurred(field, width, depth, reach, true), width, depth, reach, false);
  // An abyss is no hollow in which something could lie
  const wide = smooth(heights.map(each => Math.max(-4, each)), ROUND), sand = smooth(loose, 1), data = new Uint16Array(width * depth * 4), half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < heights.length; i++) {
    data[i * 4] = half(heights[i]);
    data[i * 4 + 1] = half(Math.max(0, Math.min(1, (wide[i] - heights[i]) / DEEP)));
    data[i * 4 + 2] = half(sand[i]);
  }
  const texture = new THREE.DataTexture(data, width, depth, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  forgetLand();
  air.airLand.value = texture;
}

/** Another battle begins. */
export function forgetLand(): void {
  if (air.airLand.value !== noLand) air.airLand.value.dispose();
  air.airLand.value = noLand;
}

/** The look has air, and it is known over what land it lies. */
export const hasAir = (): boolean => look.air.value > 0 && air.airLand.value !== noLand;

export function setAir({ haze }: World, seconds: number): void {
  air.wind.value.z = seconds;
  if (hasAir()) air.hazes.value.set(...haze); else air.hazes.value.setScalar(0);
}

/** Only for a picture of the bare ground: none of it. Returns how to have it again. */
export function clearAir(): () => void {
  const { value } = look.air;
  look.air.value = 0;
  return () => { look.air.value = value; };
}

/** Follows the uniforms of Surroundings.ts, whose light it takes. */
export const AIR_GLSL = /* glsl */ `
  uniform sampler2D airLand;
  uniform vec3 wind, hazes;
  uniform highp sampler2DArray airNoise;

  /** The colour of dust or mist that hangs in the light of the day: that of the ground, much paler. */
  vec3 hazeColor() {
    float even = dot(groundTone, vec3(0.3, 0.55, 0.15));
    vec3 tone = mix(vec3(even), groundTone, 0.5) * 0.72 + 0.26, light = groundAmbient * 1.15 + groundSun * 0.88;
    // By day it has the gold of the low sun; a blue night would be a bright blue fog
    float night = step(groundSun.r, groundSun.b);
    return tone * mix(light * vec3(1.04, 1.0, 0.9), vec3(dot(light, vec3(0.35, 0.5, 0.15))) * 0.85, mix(0.2, 0.34, night));
  }

  /** How much of a gust is over this place, 0 to 1: long fronts that come with the wind, and calm between them. */
  float gustAt(vec2 along) {
    float wide = texture(airNoise, vec3(along.x / 170.0 - wind.z * 0.042, along.y / 88.0, ${Grain.Noise}.0)).r;
    return smoothstep(0.52, 0.8, wide);
  }

  /** Sand that runs along the wind at this height over the ground: thin streaks, each torn into pieces. */
  float streaksAt(vec2 along, float quick) {
    float thin = texture(airNoise, vec3(along.x / 120.0 - wind.z * quick, along.y / 9.0, ${Grain.Noise}.0)).b, torn = texture(airNoise, vec3(along.x / 37.0 - wind.z * quick * 1.6, along.y / 21.0, ${Grain.Noise}.0)).r;
    return smoothstep(0.36, 0.86, thin * 0.6 + torn * 0.4);
  }

  /** What shots, fires and lamps give to a cloud of this size: from all sides, for light goes into it. Near by the original's are many times too bright. */
  vec3 shoneOn(vec3 at, float size) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < lightCount; i++) {
      float range = lightPlaces[i].w, far = max(length(lightPlaces[i].xyz - at) - size * 0.3, 0.5);
      if (far < range) sum += lightColors[i] / max(dot(lightFades[i], vec3(1.0, far, far * far)), 0.6) * smoothstep(1.0, 0.6, far / range);
    }
    // That of blasts is of a yellow that turns sand to sulphur
    return min(mix(vec3(dot(sum, vec3(0.333))), sum, 0.6) * 0.5, vec3(0.5));
  }

  /** color at this place in the world, seen through the air. much: how much of it may hide, less for a unit than for the ground. */
  vec3 aired(vec3 color, vec3 world, float much) {
    if (lookAir <= 0.0 || hazes.x + hazes.y + hazes.z <= 0.0) return color;
    vec3 lies = texture2D(airLand, world.xz / mapSize).rgb, back = cameraPosition - world, haze = hazeColor();
    float far = length(back);
    back /= far;
    // Measured by the middle of the picture, or a view from high up would be all haze
    float middle = (cameraPosition.y - lies.x) / max(viewMatrix[1][2], 0.3), away = smoothstep(1.12, 1.8, far / middle), high = max(world.y - lies.x, 0.0);
    vec2 over = mat2(wind.x, -wind.y, wind.y, wind.x) * world.xz;
    // Only what lies behind the middle of the picture is far: a veil over the base takes the light out of it
    float veil = hazes.x * away;
    // Over hot sand far off the air is never quite still
    if (veil * hazes.z * lies.z > 0.1 && fine > 0.5) veil *= 1.0 + 0.5 * lies.z * (texture(airNoise, vec3((world.x + world.z) / 46.0 + wind.z * 0.05, (world.x - world.z) / 190.0, ${Grain.Noise}.0)).r - 0.5);
    veil += hazes.y * 0.55 * lies.y * (1.0 - veil) * exp(-high * 0.3);
    if (hazes.z * lies.z > 0.01 && high < 1.9 && fine > 0.5) {
      // Under the moon pale sand in the air would be white strokes
      float gust = gustAt(over) * lies.z * hazes.z * (groundSun.r < groundSun.b ? 0.35 : 1.0);
      if (gust > 0.01) {
        // Two sheets of it, one on the ground and one at the height of a wheel; the line of sight meets each at another place
        vec2 slant = mat2(wind.x, -wind.y, wind.y, wind.x) * (back.xz / max(back.y, 0.25));
        float low = streaksAt(over + slant * 0.3, 0.1) * (1.0 - smoothstep(0.0, 0.7, high));
        float upper = streaksAt(over * 0.8 + slant * 1.3 + 17.0, 0.14) * (1.0 - smoothstep(0.5, 1.9, high));
        float sand = gust * (0.16 * (1.0 - smoothstep(0.3, 1.6, high)) + 0.42 * low + 0.36 * upper);
        veil += (1.0 - veil) * sand;
        haze *= 1.0 + sand * 0.3;
      }
    }
    return mix(color, haze, min(veil * lookAir * much, 0.85));
  }
  /*END OF AIR*/
`;
