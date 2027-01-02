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

/** fade: at a distance d it is 1 / (x + y * d + z * d * d) as strong, and beyond its range it is gone. */
export interface PointGlow { position: THREE.Vector3; color: THREE.Color; range: number; fade: THREE.Vector3 }

const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;

export const surroundings = {
  sunDirection: { value: new THREE.Vector3(0.5, 0.7, 0.4).normalize() },
  ambient: { value: new THREE.Color(0.35, 0.3, 0.3) },
  sun: { value: new THREE.Color(0.9, 0.7, 0.5) },
  /** The ground has a pair of colours of its own. */
  groundAmbient: { value: new THREE.Color(0.25, 0.2, 0.2) },
  groundSun: { value: new THREE.Color(0.9, 0.6, 0.45) },
  /** On dark maps the edges of all models shine a little, so that one finds a soldier on dark rock. */
  outline: { value: 0 },
  /** How much the paint of the houses shines by itself, and the edges in its colour: the darker the shade of the map, the more. */
  paintGlow: { value: 0 },
  shadowMap: { value: null as THREE.Texture | null },
  shadowMatrix: { value: new THREE.Matrix4() },
  /** Four looks at the shadow map for each point, or one */
  softShadows: { value: true },
  /** Red: how much of the ground is seen, over the whole map. */
  shroud: { value: white as THREE.Texture },
  /** World units that it covers */
  shroudSize: { value: new THREE.Vector2(256, 256) },
  mapSize: { value: new THREE.Vector2(256, 256) },
  lightPlaces: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector4()) },
  lightColors: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  lightFades: { value: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()) },
  lightCount: { value: 0 },
  /** The colour of dust that flies up; its last number is 0 where that is sand and keeps its own. */
  soil: { value: new THREE.Vector4(1, 1, 1, 0) },
};

/** How deep in the picture the models are, drawn by SceneManager. pixel: one as a share of the picture. lens: the nearest and the farthest that the camera sees, or 0 when there are no depths. */
export const solids = { solids: { value: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) }, pixel: { value: new THREE.Vector2() }, lens: { value: new THREE.Vector2() } };

export function noShroud(): THREE.Texture { return white; }

const color = (rgb: readonly number[], out: THREE.Color): THREE.Color => out.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.LinearSRGBColorSpace);

const brightnessOf = ({ r, g, b }: THREE.Color): number => r * 0.299 + g * 0.587 + b * 0.114;

/** On average the ground is at least so bright (0 to 1), or nearly */
const DIM = 0.28, MOST_LIFT = 1.7, OUTLINE = 1;
/** In shade that is brighter than this the paint of the houses does not shine; and so much for what is missing. */
const BRIGHT_SHADE = 0.32, GLOW = 2.4;
/** How much brighter than the original draws it the ground of a dark map is: a night stays a night, but one sees where one drives. */
export let groundLift = 1;
let mapLight: MapLighting | null = null;
let bare: readonly [all: THREE.Color, sunny: THREE.Color] | null = null;

/** The mean colour of the ground without light, and as much of it as the sun meets; null for ground that nobody painted. */
export function setGroundColor(colors: typeof bare): void {
  bare = colors;
  lightGround();
}

function lightGround(): void {
  if (!mapLight) return;
  const { groundAmbient: { value: shade }, groundSun: { value: sun } } = surroundings;
  color(mapLight.groundColor, shade);
  color(mapLight.skyColor ?? mapLight.sunColor, sun);
  const mean = bare ? shade.clone().multiply(bare[0]).add(sun.clone().multiply(bare[1])) : null;
  const brightness = mean ? brightnessOf(mean) : 1;
  groundLift = THREE.MathUtils.clamp((DIM / brightness) ** 0.8, 1, MOST_LIFT);
  surroundings.outline.value = (groundLift - 1) * OUTLINE;
  shade.multiplyScalar(groundLift);
  sun.multiplyScalar(groundLift);
}

/** The map's test.lit: sun, then ambient and sunlight for the models, then the same two for the ground. */
export function setMapLight(light: MapLighting): void {
  const [x, y, z] = light.sunDirection;
  surroundings.sunDirection.value.set(x, y, -z).normalize();
  color(light.ambientColor, surroundings.ambient.value);
  color(light.sunColor, surroundings.sun.value);
  surroundings.paintGlow.value = Math.max(0, BRIGHT_SHADE - brightnessOf(surroundings.ambient.value)) * GLOW;
  mapLight = light;
  lightGround();
}

export function setSoil(soil: readonly [number, number, number] | null): void { surroundings.soil.value.set(...(soil ?? [1, 1, 1] as const), soil ? 1 : 0); }

export function setLights(lights: readonly PointGlow[]): void {
  const count = Math.min(MAX_LIGHTS, lights.length);
  for (let i = 0; i < count; i++) {
    const { position, color: c, range, fade } = lights[i];
    surroundings.lightPlaces.value[i].set(position.x, position.y, position.z, range);
    surroundings.lightColors.value[i].set(c.r, c.g, c.b);
    surroundings.lightFades.value[i].copy(fade);
  }
  surroundings.lightCount.value = count;
}

export const SURROUNDINGS_GLSL = /* glsl */ `
  uniform vec3 sunDirection, ambient, sun, groundAmbient, groundSun;
  uniform highp sampler2DShadow shadowMap;
  uniform mat4 shadowMatrix;
  uniform bool softShadows;
  uniform sampler2D shroud;
  uniform vec2 mapSize, shroudSize;
  uniform vec4 lightPlaces[${MAX_LIGHTS}];
  uniform vec3 lightColors[${MAX_LIGHTS}], lightFades[${MAX_LIGHTS}];
  uniform int lightCount;

  /** 1 in the sun, 0 in the shadow of a model. */
  float sunlit(vec3 world, vec3 normal) {
    vec4 at = shadowMatrix * vec4(world + normal * 0.06, 1.0);
    if (any(lessThan(at.xy, vec2(0.001))) || any(greaterThan(at.xy, vec2(0.999))) || at.z > 1.0) return 1.0;
    vec2 texel = 0.6 / vec2(textureSize(shadowMap, 0));
    float z = at.z - 0.0006;
    if (!softShadows) return texture(shadowMap, vec3(at.xy, z));
    return 0.25 * (texture(shadowMap, vec3(at.xy + texel * vec2(-1.0, -1.0), z)) + texture(shadowMap, vec3(at.xy + texel * vec2(1.0, -1.0), z))
      + texture(shadowMap, vec3(at.xy + texel * vec2(-1.0, 1.0), z)) + texture(shadowMap, vec3(at.xy + texel * vec2(1.0, 1.0), z)));
  }

  /**
   * The light of the day with that of shots, fires and lamps. Near by theirs is many times too much, and the original's
   * graphics cards cut all light off where a picture is as bright as it was painted: that makes the flat pools round its blasts.
   */
  vec3 lightUp(vec3 light, vec3 world, vec3 normal) {
    vec3 sum = light;
    for (int i = 0; i < lightCount; i++) {
      vec3 way = lightPlaces[i].xyz - world;
      float square = dot(way, way), range = lightPlaces[i].w;
      if (square >= range * range) continue;
      float far = sqrt(square);
      float strength = max(dot(normal, way), 0.0) / max(far, 0.001) / max(dot(lightFades[i], vec3(1.0, far, far * far)), 0.001);
      sum += lightColors[i] * strength * smoothstep(1.0, 0.75, far / range);
    }
    return max(light, min(sum, vec3(1.0)));
  }

  float seen(vec3 world) {
    return texture2D(shroud, world.xz / shroudSize).r;
  }
`;
