import * as THREE from 'three';
import type { MapLighting } from '../config/MapLoader';
import { air, AIR_GLSL } from './Air';
import { look, onLook } from './Look';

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
  /** 1: the better look, 0: the original's */
  better: look.better,
  /** How much of it: 2 all, 1 without wide rims of shadows, 0 also without the shade of what stands near by */
  fine: look.fine,
  lookSun: look.sun, lookBounce: look.bounce, lookNooks: look.nooks, lookEdge: look.edge, lookGlow: look.glow, lookRelief: look.relief, lookAir: look.air,
  /** By night lamps, windows and furnaces are warm beside the cold moon: how much */
  lampWarmth: { value: 0 },
  /** The mean colour of the ground, without light: what it throws back */
  groundTone: { value: new THREE.Color(0.6, 0.4, 0.3) },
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
  /** World units across the shadow map, and from its nearest to its farthest */
  shadowSpan: { value: new THREE.Vector2(1, 1) },
  /** What stands where, from straight above, made soft and very soft (Overhead.ts). */
  overheadSoft: { value: null as THREE.Texture | null },
  overheadWide: { value: null as THREE.Texture | null },
  /** Its corner in the world (x, z), 1 / its size or 0 when there is none, and the height from which its heights are counted */
  overhead: { value: new THREE.Vector4() },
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
  ...air,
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
  if (colors) surroundings.groundTone.value.copy(colors[0]);
  light();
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

/** The sun of the richer look stands at most so high above the horizon: long shadows, and light that rakes. */
const LOW_SUN = THREE.MathUtils.degToRad(33);
/** What a low sun and a clear sky do to the light of a day, and the moon to that of a night: of the sun and of the shade, red, green, blue. */
const DAY = { sun: [1.3, 1.13, 0.9], shade: [0.72, 0.88, 1.24] }, NIGHT = { sun: [0.98, 1.1, 1.26], shade: [0.76, 0.9, 1.18] };

const ON_GROUND = 0.86;
/** Sun and shade together, the mean of the three colours, may become so much in the better looks: as in the afternoon of most maps. Where the map has more by itself, that. */
const BRIGHTEST = 1.07;

/** The moon is bluer than any sun. */
export const isNight = (): boolean => !!mapLight && mapLight.sunColor[2] > mapLight.sunColor[0];

/** How high the sun of the map stands in the original look: its y */
export const usualSun = { value: 1 };
export const toSun = ({ sunDirection: [x, y, z] }: MapLighting, out = new THREE.Vector3()): THREE.Vector3 => out.set(x, y, -z).normalize();

/** The light of the map as the look that is on wants it. */
function light(): void {
  if (!mapLight) return;
  const { sunDirection: { value: way }, ambient, sun, groundAmbient, groundSun } = surroundings, much = look.sun.value;
  toSun(mapLight, way);
  usualSun.value = way.y;
  const high = Math.asin(way.y), low = high + (Math.min(high, LOW_SUN) - high) * much, flat = Math.hypot(way.x, way.z);
  if (much > 0 && flat > 1e-3) way.set(way.x / flat * Math.cos(low), Math.sin(low), way.z / flat * Math.cos(low));
  color(mapLight.ambientColor, ambient.value);
  color(mapLight.sunColor, sun.value);
  surroundings.paintGlow.value = Math.max(0, BRIGHT_SHADE - brightnessOf(ambient.value)) * GLOW;
  const kind = isNight() ? NIGHT : DAY;
  surroundings.lampWarmth.value = isNight() ? much : 0;
  lightGround();
  const allLight = (): number => (sun.value.r + sun.value.g + sun.value.b + ambient.value.r + ambient.value.g + ambient.value.b) / 3, before = allLight();
  const tint = (to: THREE.Color, by: readonly number[]): void => { to.r *= 1 + (by[0] - 1) * much; to.g *= 1 + (by[1] - 1) * much; to.b *= 1 + (by[2] - 1) * much; };
  tint(sun.value, kind.sun);
  // The ground gets less of it than what stands on it, and is a little greyer: a soldier has to be found before anything else
  tint(groundSun.value, kind.sun.map(part => part * ON_GROUND));
  for (const each of [ambient.value, groundAmbient.value]) tint(each, kind.shade);
  // At dusk and over snow both together would burn out every pale wall
  const dims = Math.min(1, Math.max(BRIGHTEST, before) / allLight());
  for (const each of [sun.value, groundSun.value, ambient.value, groundAmbient.value]) each.multiplyScalar(dims);
}
onLook(light);

/** The map's test.lit: sun, then ambient and sunlight for the models, then the same two for the ground. */
export function setMapLight(of: MapLighting): void {
  mapLight = of;
  light();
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

/** In the map from above the heights are so far from 0, which is where nothing stands. */
export const DEEPEST = 16, TALLEST = 48;

/** World units from the middle of a shadow's rim to where it ends. */
const RIM = 0.22;

export const SURROUNDINGS_GLSL = /* glsl */ `
  uniform float better, fine, lookSun, lookBounce, lookNooks, lookEdge, lookGlow, lookRelief, lookAir;
  uniform vec3 groundTone;
  uniform vec3 sunDirection, ambient, sun, groundAmbient, groundSun;
  uniform highp sampler2DShadow shadowMap;
  uniform mat4 shadowMatrix;
  uniform bool softShadows;
  uniform vec2 shadowSpan;
  uniform sampler2D overheadSoft, overheadWide;
  uniform vec4 overhead;
  uniform sampler2D shroud;
  uniform vec2 mapSize, shroudSize;
  uniform vec4 lightPlaces[${MAX_LIGHTS}];
  uniform vec3 lightColors[${MAX_LIGHTS}], lightFades[${MAX_LIGHTS}];
  uniform int lightCount;

  /**
   * sunlit() of the better look, with a rim that is as wide on the ground wherever one looks from. Most points are wholly in the sun or in the shade, which five
   * looks tell; only at a rim there are twelve more. What lies slanting to the sun is compared along its own slant, or it would shade itself.
   */
  float softlySunlit(vec3 world, vec3 normal) {
    vec3 at = (shadowMatrix * vec4(world + normal * 0.06, 1.0)).xyz;
    if (any(lessThan(at.xy, vec2(0.002))) || any(greaterThan(at.xy, vec2(0.998))) || at.z > 1.0) return 1.0;
    // Not less than what lies between two points of the map, nor so far that one sees the single looks
    float texel = 1.0 / float(textureSize(shadowMap, 0).x), reach = clamp(${RIM} / shadowSpan.x, 1.2 * texel, 4.0 * texel);
    vec3 facing = mat3(shadowMatrix) * normal * vec3(shadowSpan.xx, -shadowSpan.y);
    vec2 tilt = clamp(facing.xy / max(facing.z, 0.2), -3.0, 3.0) * shadowSpan.x / shadowSpan.y;
    float z = at.z - 0.0006;
    #define LOOK(x, y) texture(shadowMap, vec3(at.xy + reach * vec2(x, y), z + reach * dot(tilt, vec2(x, y))))
    float few = LOOK(0.0, 0.0) + LOOK(-0.75, -0.75) + LOOK(0.75, -0.75) + LOOK(-0.75, 0.75) + LOOK(0.75, 0.75);
    if (few < 0.001 || few > 4.999) return few * 0.2;
    float more = LOOK(-0.25, -0.25) + LOOK(0.25, -0.25) + LOOK(-0.25, 0.25) + LOOK(0.25, 0.25);
    float rim = LOOK(-0.75, -0.25) + LOOK(-0.75, 0.25) + LOOK(0.75, -0.25) + LOOK(0.75, 0.25) + LOOK(-0.25, -0.75) + LOOK(0.25, -0.75) + LOOK(-0.25, 0.75) + LOOK(0.25, 0.75);
    return (few + more * 2.0 + rim) / 21.0;
  }

  /** 1 in the sun, 0 in the shadow of a model. */
  float sunlit(vec3 world, vec3 normal) {
    if (better > 0.5 && fine > 1.5) return softlySunlit(world, normal);
    vec4 at = shadowMatrix * vec4(world + normal * 0.06, 1.0);
    if (any(lessThan(at.xy, vec2(0.001))) || any(greaterThan(at.xy, vec2(0.999))) || at.z > 1.0) return 1.0;
    vec2 texel = 0.6 / vec2(textureSize(shadowMap, 0));
    float z = at.z - 0.0006;
    if (!softShadows) return texture(shadowMap, vec3(at.xy, z));
    return 0.25 * (texture(shadowMap, vec3(at.xy + texel * vec2(-1.0, -1.0), z)) + texture(shadowMap, vec3(at.xy + texel * vec2(1.0, -1.0), z))
      + texture(shadowMap, vec3(at.xy + texel * vec2(-1.0, 1.0), z)) + texture(shadowMap, vec3(at.xy + texel * vec2(1.0, 1.0), z)));
  }

  /** How much of the sky is hidden by what stands there, from a place at this height. above: so high it is that it hides all it can. */
  float hides(vec3 stands, float height, float above) {
    if (stands.x < 0.004) return 0.0;
    float top = stands.y / stands.x - ${DEEPEST}.0, bottom = ${TALLEST}.0 - stands.z / stands.x;
    // Most of it already at the foot of a wall, where half is covered. What flies hides little.
    return stands.x * (1.7 - 0.7 * stands.x) * smoothstep(0.0, above, top - height) * (1.0 - smoothstep(0.5, 3.0, bottom - height));
  }

  /** 0 under the open sky, to 1 where nothing of it is seen. */
  float tucked(vec3 world, vec3 normal) {
    vec2 at = (world.xz + normal.xz * 0.3 - overhead.xy) * overhead.z;
    if (overhead.z == 0.0 || any(lessThan(at, vec2(0.0))) || any(greaterThan(at, vec2(1.0)))) return 0.0;
    float height = world.y - overhead.w;
    return 1.0 - (1.0 - (0.42 + 0.26 * lookNooks) * hides(texture2D(overheadSoft, at).rgb, height, 0.8)) * (1.0 - (0.34 + 0.28 * lookNooks) * hides(texture2D(overheadWide, at).rgb, height, 3.0));
  }

  /**
   * Some of the light is lost where things stand close, and all others get what that takes out of the whole picture. The sun reaches
   * places that see little of the sky: so more is lost of light that is mostly shade.
   */
  vec3 inNooks(vec3 light, vec3 world, vec3 normal, float much) {
    if (overhead.z == 0.0) return light;
    float shade = clamp(dot(groundAmbient, vec3(1.0)) / max(dot(light, vec3(1.0)), 0.001), 0.0, 1.0);
    return light * 1.015 * (1.0 - much * tucked(world, normal) * mix(0.45, 1.0, shade));
  }

  /**
   * The light of the day with that of shots, fires and lamps. Near by theirs is many times too much, and the original's
   * graphics cards cut all light off where a picture is as bright as it was painted: that makes the flat pools round its blasts.
   * much: how much of the shade of what stands near by falls on it.
   */
  vec3 lightUp(vec3 day, vec3 world, vec3 normal, float much) {
    vec3 light = day;
    #ifndef attribute // three.js defines it where corners are placed: there smoke and dust are lit, which stand in no nook
      if (better > 0.5) light = inNooks(day, world, normal, much);
    #endif
    vec3 sum = light;
    for (int i = 0; i < lightCount; i++) {
      vec3 way = lightPlaces[i].xyz - world;
      float square = dot(way, way), range = lightPlaces[i].w;
      if (square >= range * range) continue;
      float far = sqrt(square);
      float strength = max(dot(normal, way), 0.0) / max(far, 0.001) / max(dot(lightFades[i], vec3(1.0, far, far * far)), 0.001);
      sum += lightColors[i] * strength * smoothstep(1.0, 0.75, far / range) * (1.0 + 0.5 * lookGlow);
    }
    return max(light, min(sum, vec3(1.0 + 0.3 * lookGlow)));
  }
  vec3 lightUp(vec3 day, vec3 world, vec3 normal) { return lightUp(day, world, normal, 1.0); }

  float seen(vec3 world) {
    return texture2D(shroud, world.xz / shroudSize).r;
  }
  ${AIR_GLSL}
`;
