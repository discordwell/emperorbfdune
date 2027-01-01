import * as THREE from 'three';
import type { MapLighting } from '../config/MapLoader';

/**
 * What lies round everything on the battlefield: the map's sun and shade, the shadow of the models, the shroud,
 * and the lights of shots and lamps. All materials share these uniforms.
 *
 * The original multiplies in display colours, not in linear light: picture * (ambient + sun * angle). The colours of
 * its maps are made for that, so the shaders do the same and write to the screen without a conversion.
 */
export const MAX_LIGHTS = 8;

export interface PointGlow { position: THREE.Vector3; color: THREE.Color; range: number }

const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;

export const surroundings = {
  sunDirection: { value: new THREE.Vector3(0.5, 0.7, 0.4).normalize() },
  ambient: { value: new THREE.Color(0.35, 0.3, 0.3) },
  sun: { value: new THREE.Color(0.9, 0.7, 0.5) },
  /** The ground has a pair of colours of its own. */
  groundAmbient: { value: new THREE.Color(0.25, 0.2, 0.2) },
  groundSun: { value: new THREE.Color(0.9, 0.6, 0.45) },
  shadowMap: { value: null as THREE.Texture | null },
  shadowMatrix: { value: new THREE.Matrix4() },
  /** Red: how much of the ground is seen, over the whole map. */
  shroud: { value: white as THREE.Texture },
  /** World units that it covers */
  shroudSize: { value: new THREE.Vector2(256, 256) },
  mapSize: { value: new THREE.Vector2(256, 256) },
  lightPlaces: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
  lightColors: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  lightCount: { value: 0 },
  /** The colour of dust that flies up; its last number is 0 where that is sand and keeps its own. */
  soil: { value: new THREE.Vector4(1, 1, 1, 0) },
};

export function noShroud(): THREE.Texture { return white; }

const color = (rgb: readonly number[], out: THREE.Color): THREE.Color => out.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.LinearSRGBColorSpace);

/** The map's test.lit: sun, then ambient and sunlight for the models, then the same two for the ground. */
export function setMapLight(light: MapLighting): void {
  const [x, y, z] = light.sunDirection;
  surroundings.sunDirection.value.set(x, y, -z).normalize();
  color(light.ambientColor, surroundings.ambient.value);
  color(light.sunColor, surroundings.sun.value);
  color(light.groundColor, surroundings.groundAmbient.value);
  color(light.skyColor ?? light.sunColor, surroundings.groundSun.value);
}

export function setSoil(soil: readonly [number, number, number] | null): void { surroundings.soil.value.set(...(soil ?? [1, 1, 1] as const), soil ? 1 : 0); }

export function setLights(lights: readonly PointGlow[]): void {
  const count = Math.min(MAX_LIGHTS, lights.length);
  for (let i = 0; i < count; i++) {
    const { position, color: c, range } = lights[i];
    surroundings.lightPlaces.value[i].set(position.x, position.y, position.z, range);
    surroundings.lightColors.value[i].set(c.r, c.g, c.b);
  }
  surroundings.lightCount.value = count;
}

export const SURROUNDINGS_GLSL = /* glsl */ `
  uniform vec3 sunDirection, ambient, sun, groundAmbient, groundSun;
  uniform highp sampler2DShadow shadowMap;
  uniform mat4 shadowMatrix;
  uniform sampler2D shroud;
  uniform vec2 mapSize, shroudSize;
  uniform vec4 lightPlaces[${MAX_LIGHTS}];
  uniform vec3 lightColors[${MAX_LIGHTS}];
  uniform int lightCount;

  /** 1 in the sun, 0 in the shadow of a model. */
  float sunlit(vec3 world, vec3 normal) {
    vec4 at = shadowMatrix * vec4(world + normal * 0.06, 1.0);
    if (any(lessThan(at.xy, vec2(0.001))) || any(greaterThan(at.xy, vec2(0.999))) || at.z > 1.0) return 1.0;
    vec2 texel = 0.6 / vec2(textureSize(shadowMap, 0));
    float z = at.z - 0.0006;
    return 0.25 * (texture(shadowMap, vec3(at.xy + texel * vec2(-1.0, -1.0), z)) + texture(shadowMap, vec3(at.xy + texel * vec2(1.0, -1.0), z))
      + texture(shadowMap, vec3(at.xy + texel * vec2(-1.0, 1.0), z)) + texture(shadowMap, vec3(at.xy + texel * vec2(1.0, 1.0), z)));
  }

  /** Light of shots, fires and lamps. */
  vec3 glows(vec3 world, vec3 normal) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < lightCount; i++) {
      vec3 way = lightPlaces[i].xyz - world;
      float far = length(way);
      float near = clamp(1.0 - far / lightPlaces[i].w, 0.0, 1.0);
      sum += lightColors[i] * near * near * (0.35 + 0.65 * max(dot(normal, way) / max(far, 0.001), 0.0));
    }
    return sum;
  }

  float seen(vec3 world) {
    return texture2D(shroud, world.xz / shroudSize).r;
  }
`;
