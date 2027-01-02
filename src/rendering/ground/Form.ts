import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { pass, translatePasses } from '../Pass';
import { surroundings } from '../Surroundings';

/**
 * The form of the ground in the rich look, made by rule on the graphics card: how it slopes, what the low sun does not reach, and
 * what lies over it. There are two of it. FORMS are the same for all maps: slabs, ripples, cushions, beds of a cliff and rubble, each
 * with its own shadows, laid out towards the sun. LAND is one map's own and knows its cliffs: dunes and hollows over many tiles, no two
 * alike, sand that has drifted, and how far a cliff throws its shadow. It is light and picture only: no rule of the game reads it.
 */
export const enum Form { Rock, Sand, Soft, Cliff, Rubble }
/** World units that each form covers before it begins again, and the steepest slope that its picture can hold. */
const SPANS = [40, 40, 40, 20, 16], STEEPEST = [1.6, 0.8, 1, 2.4, 1.8];
const LAYERS = SPANS.length;
/** Points along each side of a form, and of the map's own land */
const SIZE = 1024, LAND_SIZE = 1024;
/** Heights of the map reach from 0 to about 60; what the land adds is a few units. */
const list = (numbers: readonly number[]): string => `float[${numbers.length}](${numbers.map(each => each.toFixed(1)).join(', ')})`;

/** Chance that is the same on every card, and what is made of it. `times`: after so many cells all begins again. */
const CHANCE_GLSL = /* glsl */ `
  precision highp int;
  vec2 roll(ivec2 cell, ivec2 times, int seed) {
    uvec2 v = uvec2(((cell % times) + times) % times) + uvec2(seed * 7919, seed * 10473);
    v = v * 1664525u + 1013904223u;
    v.x += v.y * 1664525u; v.y += v.x * 1664525u;
    v ^= v >> 16u;
    v.x += v.y * 1664525u; v.y += v.x * 1664525u;
    v ^= v >> 16u;
    return vec2(v >> 8u) / 16777216.0;
  }
  /** Smooth hills, one to a cell, about -1 to 1 */
  float noise(vec2 at, ivec2 times, int seed) {
    ivec2 cell = ivec2(floor(at));
    vec2 f = at - vec2(cell), s = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    #define HILL(x, y) dot(roll(cell + ivec2(x, y), times, seed) * 2.0 - 1.0, f - vec2(x, y))
    return mix(mix(HILL(0, 0), HILL(1, 0), s.x), mix(HILL(0, 1), HILL(1, 1), s.x), s.y) * 1.7;
  }
  float clouds(vec2 at, ivec2 times, int steps, float falls, int seed) {
    float sum = 0.0, strength = 1.0;
    for (int i = 0; i < steps; i++) { sum += noise(at, times, seed + i * 31) * strength; at *= 2.0; times *= 2; strength *= falls; }
    return sum;
  }
  /** Cells like those of dried mud. x, y: the way from the middle of its own cell. z: how far its border is, in cells. */
  vec3 cells(vec2 at, ivec2 times, int seed, out ivec2 own) {
    ivec2 cell = ivec2(floor(at));
    vec2 f = at - vec2(cell), nearest = vec2(0.0);
    float least = 9.0;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec2 way = vec2(x, y) + 0.1 + 0.8 * roll(cell + ivec2(x, y), times, seed) - f;
      float far = dot(way, way);
      if (far < least) { least = far; nearest = way; own = ivec2(x, y); }
    }
    ivec2 first = own;
    least = 9.0;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      ivec2 to = first + ivec2(x, y);
      vec2 way = vec2(to) + 0.1 + 0.8 * roll(cell + to, times, seed) - f, apart = way - nearest;
      if (dot(apart, apart) > 0.0001) least = min(least, dot(0.5 * (way + nearest), normalize(apart)));
    }
    own += cell;
    return vec3(-nearest, least);
  }
  /** A ripple that the wind has made: it rises slowly and falls away quickly behind its crest. 0 to 1 */
  float crest(float phase, float from) {
    float x = fract(phase);
    return x < from ? smoothstep(0.0, 1.0, x / from * 0.72 + 0.14) * 1.12 - 0.06 : 1.0 - smoothstep(0.0, 1.0, (x - from) / (1.0 - from));
  }
`;

/** How high the forms are, in world units. `at` goes from 0 to 1 over the span of the form; the sun stands towards +x, over a cliff towards +y. */
const HEIGHTS_GLSL = /* glsl */ `
  /** Large slabs that lie askew, each a step higher or lower than the next, long ledges, and places where the rock is whole. */
  float rockAt(vec2 at) {
    vec2 bend = vec2(clouds(at * 6.0, ivec2(6), 5, 0.5, 11), clouds(at * 6.0, ivec2(6), 5, 0.5, 12));
    float broken = smoothstep(-0.4, 0.35, clouds(at * 4.0, ivec2(4), 2, 0.5, 13));
    float rise = clouds(at * 3.0 + bend * 0.06, ivec2(3), 3, 0.42, 14) * 1.5 + 0.3, height = (floor(rise) + smoothstep(0.5 - 0.05 - 0.2 * (1.0 - broken), 0.55, fract(rise))) * 0.15;
    ivec2 own;
    vec3 slab = cells(at * vec2(6.0, 9.0) + bend * 0.2, ivec2(6, 9), 15, own);
    vec2 dice = roll(own, ivec2(6, 9), 16), lean = roll(own, ivec2(6, 9), 17) - 0.5;
    height += ((dice.x - 0.5) * 0.5 + dot(slab.xy, lean) * 1.3) * (0.2 + 0.8 * broken);
    // With its shadow a crack is never as wide as a soldier, and many are hardly open
    height -= (1.0 - smoothstep(0.0, 0.012 + 0.03 * dice.y * dice.y, slab.z)) * (0.015 + 0.075 * broken * dice.y * dice.y);
    vec3 plate = cells(at * vec2(19.0, 23.0) + bend * 0.35, ivec2(19, 23), 18, own);
    vec2 small = roll(own, ivec2(19, 23), 19);
    height += ((small.x - 0.5) * 0.07 + dot(plate.xy, small.yx - 0.5) * 0.1) * broken * smoothstep(0.5, 0.8, dice.y);
    // Little of it is as large as a soldier: he has to be found on it
    return height + clouds(at * 6.0, ivec2(6), 2, 0.4, 21) * 0.22 + clouds(at * 64.0, ivec2(64), 2, 0.6, 20) * 0.012;
  }

  /** Long ripples that fork and end, and in places small ones between them. */
  float sandAt(vec2 at) {
    float bend = clouds(at * 5.0, ivec2(5), 3, 0.4, 31), calm = clouds(at * 4.0, ivec2(4), 2, 0.5, 32), other = clouds(at * 6.0, ivec2(6), 2, 0.5, 33);
    float large = crest(-dot(at, vec2(9.0, 3.0)) + bend * 0.6, 0.6) * (0.1 + 0.9 * smoothstep(-0.25, 0.7, calm)) * 0.22;
    // Only in patches, and bent so much that no two run beside each other for long: evenly spaced they look like the lines of a map
    float inPatches = smoothstep(0.1, 0.8, other - calm * 0.4) * smoothstep(-0.1, 0.5, clouds(at * 13.0, ivec2(13), 3, 0.5, 34));
    float small = crest(-dot(at, vec2(31.0, -6.0)) + bend * 2.6 + other * 1.4 + clouds(at * 17.0, ivec2(17), 3, 0.5, 35) * 0.9, 0.6) * inPatches * 0.011;
    return large + small + other * 0.16;
  }

  /** Cushions of grass and moss, large and small, that run into each other. */
  float softAt(vec2 at) {
    vec2 bend = vec2(clouds(at * 8.0, ivec2(8), 4, 0.5, 41), clouds(at * 8.0, ivec2(8), 4, 0.5, 42));
    float height = clouds(at * 7.0 + bend * 0.1, ivec2(7), 3, 0.38, 48) * 0.48;
    ivec2 own;
    vec3 tuft = cells(at * 24.0 + bend * 0.6, ivec2(24), 45, own);
    height += (1.0 - smoothstep(0.0, 0.75, length(tuft.xy))) * (0.02 + 0.12 * roll(own, ivec2(24), 46).x) * smoothstep(-0.2, 0.5, bend.y);
    return height + clouds(at * 60.0, ivec2(60), 2, 0.6, 47) * 0.03;
  }

  /** How far a wall stands out: thick beds that are split into blocks, overhang in places and have crumbled in others. */
  float cliffAt(vec2 at) {
    float sway = clouds(at * 3.0, ivec2(3), 3, 0.5, 51), rough = clouds(at * 9.0, ivec2(9), 5, 0.55, 52), height = 0.0;
    for (int k = 0; k < 2; k++) {
      int beds = k == 0 ? 7 : 15, many = k == 0 ? 6 : 11;
      float up = (at.y + sway * 0.02) * float(beds) + noise(vec2(at.y * float(beds), 0.5), ivec2(beds, 1), 53 + k) * 0.6 + rough * 0.06;
      int bed = int(floor(up));
      float into = up - float(bed), stand = roll(ivec2(bed, 3), ivec2(beds, 9), 55 + k).x;
      // Blocks of this bed, each as wide as it likes
      float along = at.x * float(many) + roll(ivec2(bed, 5), ivec2(beds, 9), 57 + k).x + rough * 0.1 + noise(vec2(at.x * float(many), float(bed) + 0.5), ivec2(many, beds), 59 + k) * 0.5;
      float gap = min(fract(along), 1.0 - fract(along)) / float(many), block = roll(ivec2(int(floor(along)), bed), ivec2(many, beds), 61 + k).x;
      // Broken off in a slant above, and washed out below
      float edge = smoothstep(0.0, 0.3, 1.0 - into) * smoothstep(0.0, 0.16, into);
      height += ((stand * 0.5 + block * 0.5) * edge - (1.0 - smoothstep(0.0, 0.012, gap)) * 0.1) * (k == 0 ? 0.9 : 0.12) * smoothstep(-1.1, 0.3, sway + rough * 0.4);
    }
    return height + rough * 0.12;
  }

  /** Stones with flat faces that lie in groups, a few of them large; between them the ground is at 0. */
  float rubbleAt(vec2 at) {
    float height = 0.0;
    vec2 bend = vec2(noise(at * 40.0, ivec2(40), 78), noise(at * 40.0, ivec2(40), 79)) * 0.12;
    for (int k = 0; k < 2; k++) {
      ivec2 times = ivec2(k == 0 ? 7 : 19);
      vec2 p = at * vec2(times);
      ivec2 cell = ivec2(floor(p));
      for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        ivec2 to = cell + ivec2(x, y);
        vec2 dice = roll(to, times, 71 + k), way = (p - vec2(to) - 0.2 - 0.6 * roll(to, times, 73 + k)) / float(times.x) * ${SPANS[Form.Rubble].toFixed(1)};
        float group = smoothstep(-0.25, 0.3, noise((vec2(to) + 0.5) / float(times.x) * 5.0, ivec2(5), 77));
        float size = mix(0.3, 1.0, dice.x * dice.x) * (k == 0 ? 0.95 : 0.36) * group, turn = dice.y * 6.2832, top = size * (0.5 + 0.35 * dice.y);
        way += bend * size;
        if (dot(way, way) > size * size * 2.0) continue;
        for (int side = 0; side < 7; side++) {
          float a = turn + float(side) * 0.8976 + (roll(to + ivec2(side * 7, 0), times, 75).x - 0.5) * 0.5, leans = 0.8 + 1.2 * roll(to + ivec2(0, side * 7), times, 76).x;
          top = min(top, (size - dot(way, vec2(cos(a), sin(a)))) * leans);
        }
        height = max(height, top);
      }
    }
    return height;
  }
`;

/** Across and down it is how steep, as 0.5 more or less; then how much of the sun reaches it, and how much higher it lies than what is round it, or for stones than the ground. */
const lightOfForms = (): THREE.ShaderMaterial => pass({ heights: { value: null }, layer: { value: 0 }, sunRise: { value: 0 } }, /* glsl */ `
  uniform highp sampler2D heights;
  uniform int layer;
  uniform float sunRise;
  const int SIZE = ${SIZE};
  float high(ivec2 at) { return texelFetch(heights, at & (SIZE - 1), 0).r; }
  void main() {
    const float SPANS[${LAYERS}] = ${list(SPANS)}, STEEPEST[${LAYERS}] = ${list(STEEPEST)};
    ivec2 at = ivec2(gl_FragCoord.xy), sunward = layer == ${Form.Cliff} ? ivec2(0, 1) : ivec2(1, 0);
    float here = high(at), unit = float(SIZE) / SPANS[layer], dark = 0.0, rest = 0.0;
    vec2 slope = vec2(high(at + ivec2(1, 0)) - high(at - ivec2(1, 0)), high(at + ivec2(0, 1)) - high(at - ivec2(0, 1))) * 0.5 * unit;
    for (int i = 1; i < 60; i++) {
      int far = i < 24 ? i : 24 + (i - 24) * 3;
      float way = float(far) / unit;
      dark = max(dark, (high(at + sunward * far) - here - way * sunRise) / (0.06 + 0.2 * way));
    }
    for (int i = 0; i < 24; i++) {
      float turn = float(i) * 2.39996, way = unit * (0.12 + 0.05 * float(i));
      rest += high(at + ivec2(round(vec2(cos(turn), sin(turn)) * way)));
    }
    gl_FragColor = vec4(slope / STEEPEST[layer] * 0.5 + 0.5, 1.0 - clamp(dark, 0.0, 1.0), clamp(0.5 + (layer == ${Form.Rubble} ? here * 0.5 : (here - rest / 24.0) * 1.6), 0.0, 1.0));
  }`);

/** Of a drawn map, where no picture says it: how much is sand and how much stone. Dust is half as much sand as sand is. */
export const DRAWN_NATURE_GLSL = /* glsl */ `
  vec2 natureOfDrawn(vec4 cover) { // rock, cliff, stones, dust bowl
    float bare = (1.0 - cover.x) * (1.0 - cover.y) * (1.0 - cover.z);
    return vec2(bare * (1.0 - 0.5 * cover.w), 1.0 - bare);
  }
`;

/** The map from straight above: how high it is, how much of it is sand and how much stone, and whether it is a wall. */
const fromAbove = (natures: THREE.IUniform, isDrawn: THREE.IUniform): THREE.ShaderMaterial => new THREE.ShaderMaterial({
  uniforms: { natures, isDrawn, mapSize: surroundings.mapSize }, side: THREE.DoubleSide,
  vertexShader: /* glsl */ `
    uniform vec2 mapSize;
    attribute float layer;
    attribute vec2 kind;
    attribute vec4 cover;
    varying vec4 vAbove, vCover;
    varying vec3 vPicture;
    void main() {
      vAbove = vec4(position.y, normal.y, kind);
      vPicture = vec3(uv, layer);
      vCover = cover;
      gl_Position = vec4(position.xz / mapSize * 2.0 - 1.0, 0.5 - position.y / 200.0, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    precision highp sampler2DArray;
    uniform sampler2DArray natures;
    uniform bool isDrawn;
    varying vec4 vAbove, vCover;
    varying vec3 vPicture;
    ${DRAWN_NATURE_GLSL}
    void main() {
      vec2 nature = isDrawn ? natureOfDrawn(vCover) : vAbove.w < 0.0 ? vec2(0.0) : textureLod(natures, vPicture, 3.0).rg;
      gl_FragColor = vec4(vAbove.x, nature, smoothstep(0.88, 0.6, abs(vAbove.y)));
    }`,
});

/** Red: how high the land of this map is over its floors. Green: sand that lies over rock. Blue: rubble. Alpha: how broken the rock is. */
const heightsOfLand = (): THREE.ShaderMaterial => pass({ above: { value: null }, mapSize: surroundings.mapSize, sunward: { value: new THREE.Vector2() } }, /* glsl */ `
  uniform sampler2D above;
  uniform vec2 mapSize, sunward;
  varying vec2 at;
  ${CHANCE_GLSL}
  const ivec2 NEVER = ivec2(4096);
  void main() {
    vec2 world = at * mapSize, way = vec2(dot(world, sunward), dot(world, vec2(-sunward.y, sunward.x))) + 4000.0;
    vec4 here = texture2D(above, at);
    float foot = 0.0, sandy = 0.0;
    for (int i = 0; i < 64; i++) {
      float turn = float(i) * 2.39996, far = 5.0 * sqrt((float(i) + 0.5) / 64.0);
      vec4 there = texture2D(above, at + vec2(cos(turn), sin(turn)) * far / mapSize);
      foot += smoothstep(0.5, 3.0, there.x - here.x) / 64.0;
      sandy += there.y / 64.0;
    }
    // What is half as much sand as sand is, is a bowl of dust, and that is smooth
    float isDust = (1.0 - smoothstep(0.1, 0.25, abs(here.y - 0.5))) * (1.0 - smoothstep(0.05, 0.2, here.z));
    foot = smoothstep(0.02, 0.38, foot) * (1.0 - isDust);
    float bend = clouds(way / 46.0, NEVER, 3, 0.45, 81), calm = clouds(way / 58.0, NEVER, 2, 0.5, 82), streak = clouds(way / vec2(17.0, 6.0), NEVER, 3, 0.55, 83);
    // Dunes: their crests stand across the wind, and that blows a little aside of the sun
    float dune = crest(-(way.x + way.y * 0.34) / 24.0 + bend * 0.62, 0.64) * (0.3 + 1.1 * smoothstep(-0.6, 0.6, calm)) * 1.75;
    float cushion = clouds(way / 19.0, NEVER, 3, 0.45, 84), open = smoothstep(0.7, 0.98, sandy) * (1.0 - foot) * (1.0 - foot);
    float drift = foot * smoothstep(-0.5, 0.25, clouds(way / 11.0, NEVER, 2, 0.5, 85));
    float height = mix(cushion * mix(1.2, 0.3, isDust), dune + cushion * 0.35, open) + drift * 0.9;
    float cover = clamp(0.28 - cushion * 0.75 + streak * 0.5, 0.0, 1.0) * 0.75 + drift * 0.9;
    float rubble = foot * smoothstep(0.5, -0.2, clouds(way / 9.0, NEVER, 2, 0.5, 86));
    gl_FragColor = vec4(height, clamp(cover, 0.0, 1.0), rubble, clamp(0.5 + clouds(way / 31.0, NEVER, 2, 0.5, 87) * 0.8, 0.0, 1.0));
  }`);

/** Along the sun and across it how steep the land is, how much of the low sun comes past the cliffs, and how much of the ground is sand. */
const lightOfLand = (): THREE.ShaderMaterial => pass({ above: { value: null }, heights: { value: null }, mapSize: surroundings.mapSize, sunward: { value: new THREE.Vector2() }, sunRise: { value: 0 } }, /* glsl */ `
  uniform sampler2D above;
  uniform highp sampler2D heights;
  uniform vec2 mapSize, sunward;
  uniform float sunRise;
  varying vec2 at;
  float high(ivec2 to) { return texelFetch(heights, clamp(to, ivec2(0), ivec2(${LAND_SIZE - 1})), 0).r; }
  void main() {
    ivec2 here = ivec2(gl_FragCoord.xy);
    vec2 slope = vec2(high(here + ivec2(1, 0)) - high(here - ivec2(1, 0)), high(here + ivec2(0, 1)) - high(here - ivec2(0, 1))) * 0.5 * ${LAND_SIZE.toFixed(1)} / mapSize;
    vec2 level = texture2D(above, at).xy;
    float dark = 0.0;
    for (int i = 1; i < 44; i++) {
      float far = float(i) * 0.45;
      dark = max(dark, (texture2D(above, at + sunward * far / mapSize).x - level.x - 0.35 - far * sunRise) / (0.5 + 0.1 * far));
    }
    gl_FragColor = vec4(dot(slope, sunward), dot(slope, vec2(-sunward.y, sunward.x)), 1.0 - clamp(dark, 0.0, 1.0), level.y);
  }`);

/** Each point with what lies round it: a crack of one point would be a row of steps. */
const softened = (): THREE.ShaderMaterial => pass({ sharp: { value: null } }, /* glsl */ `
  uniform sampler2D sharp;
  varying vec2 at;
  void main() {
    const float HALF = ${(0.5 / SIZE).toFixed(8)};
    gl_FragColor = (texture2D(sharp, at + vec2(-HALF, -HALF)) + texture2D(sharp, at + vec2(HALF, -HALF)) + texture2D(sharp, at + vec2(-HALF, HALF)) + texture2D(sharp, at + vec2(HALF, HALF))) * 0.25;
  }`);

const copy = (): THREE.ShaderMaterial => pass({ heights: { value: null } }, 'uniform highp sampler2D heights; void main() { gl_FragColor = texelFetch(heights, ivec2(gl_FragCoord.xy), 0); }');

const exact = (size: number, type: THREE.TextureDataType): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(size, size, { type, depthBuffer: false, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });

/**
 * For the shaders. isFormed: 0 until all of it is painted, and on a card that cannot draw into numbers, then up to 1. sandTone, rockTone: the mean
 * colours of the map's own sand and rock, and 0 at the end where it has none.
 */
export const form = {
  sandTone: { value: new THREE.Vector4() }, rockTone: { value: new THREE.Vector4() },
  forms: { value: null as THREE.Texture | null }, land: { value: null as THREE.Texture | null }, lies: { value: null as THREE.Texture | null }, isFormed: { value: 0 } };

/** In so many strips a picture is painted, one before each picture of the battle: the whole of it at once would hold one up. */
const STRIPS = 4;
/** Seconds in which the form rises out of the ground when it is ready, and for which ground that is being drawn has to be left alone */
const RISES = 0.6, CALM = 0.4;

/** The ground as Ground.ts draws it, whole */
type DrawWhole = (renderer: THREE.WebGLRenderer, geometry: THREE.BufferGeometry) => void;

export class GroundForm {
  private readonly quad = new FullScreenQuad();
  private readonly forms = new THREE.WebGLArrayRenderTarget(SIZE, SIZE, LAYERS, { depthBuffer: false, generateMipmaps: true, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 4 });
  private readonly land = new THREE.WebGLRenderTarget(LAND_SIZE, LAND_SIZE, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
  private readonly lies = new THREE.WebGLRenderTarget(LAND_SIZE, LAND_SIZE, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
  private readonly shapes = pass({ layer: { value: 0 } }, /* glsl */ `
    uniform int layer;
    varying vec2 at;
    ${CHANCE_GLSL}
    ${HEIGHTS_GLSL}
    void main() {
      float height = layer == ${Form.Rock} ? rockAt(at) : layer == ${Form.Sand} ? sandAt(at) : layer == ${Form.Soft} ? softAt(at) : layer == ${Form.Cliff} ? cliffAt(at) : rubbleAt(at);
      gl_FragColor = vec4(height, 0.0, 0.0, 1.0);
    }`);
  private readonly lit = lightOfForms();
  private readonly soft = softened();
  private readonly above: THREE.ShaderMaterial;
  private readonly landShapes = heightsOfLand();
  private readonly landLit = lightOfLand();
  private readonly copies = copy();
  /** How steeply the sun fell on the forms when they were painted, and where it stood for the land */
  private formsFor = NaN;
  private landFor: THREE.Vector3 | null = null;
  private translated: Promise<void> | null = null;
  private isTranslated = false;
  private work: Generator<void, void> | null = null;
  private calm = 0;

  constructor(natures: THREE.IUniform, isDrawn: THREE.IUniform, private readonly drawWhole: DrawWhole) {
    this.above = fromAbove(natures, isDrawn);
    const { texture } = this.forms;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    form.forms.value = texture;
    form.land.value = this.land.texture;
    form.lies.value = this.lies.texture;
  }

  translate(renderer: THREE.WebGLRenderer): Promise<void> {
    return this.translated ??= translatePasses(renderer, [this.shapes, this.lit, this.soft, this.above, this.landShapes, this.landLit, this.copies]).then(() => { this.isTranslated = true; });
  }

  /** Another ground lies there. `isLike`: the same with a stroke more, for which the old form does until the new one is there. */
  forgetLand(isLike = false): void {
    this.work?.return();
    this.landFor = this.work = null;
    this.calm = isLike ? CALM : 0;
    if (!isLike) form.isFormed.value = 0;
  }

  /** The graphics card has lost everything. */
  forget(): void { this.formsFor = NaN; this.forgetLand(); }

  /** Before a picture in which the ground may have form: paints the next strip of what is missing, and then lets it rise. */
  step(renderer: THREE.WebGLRenderer, geometry: THREE.BufferGeometry, seconds: number): void {
    const sun = surroundings.sunDirection.value, { extensions } = renderer;
    void this.translate(renderer);
    if (!this.isTranslated || (this.calm -= seconds) > 0) return;
    if (!this.landFor?.equals(sun)) {
      const type = extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType;
      this.landFor = sun.clone();
      this.work = type === THREE.HalfFloatType && !extensions.has('EXT_color_buffer_half_float') ? null : this.paint(renderer, type, geometry);
      if (!this.work) return;
    }
    if (this.work) {
      const before = renderer.getRenderTarget();
      if (this.work.next().done) this.work = null;
      renderer.setRenderTarget(before);
    } else if (form.isFormed.value < 1 && !Number.isNaN(this.formsFor)) form.isFormed.value = Math.min(1, form.isFormed.value + seconds / RISES);
  }

  private *paint(renderer: THREE.WebGLRenderer, type: THREE.TextureDataType, geometry: THREE.BufferGeometry): Generator<void, void> {
    const sun = this.landFor!, flat = Math.max(0.05, Math.hypot(sun.x, sun.z)), sunRise = sun.y / flat, sunward = new THREE.Vector2(sun.x, sun.z).divideScalar(flat);
    if (sunRise !== this.formsFor) {
      this.formsFor = NaN;
      form.isFormed.value = 0;
      yield* this.paintForms(renderer, type, sunRise);
      this.formsFor = sunRise;
    }
    yield* this.paintLand(renderer, type, sunRise, sunward, geometry);
  }

  private *paintForms(renderer: THREE.WebGLRenderer, type: THREE.TextureDataType, sunRise: number): Generator<void, void> {
    const { shapes, lit, soft, forms } = this, heights = exact(SIZE, type);
    const sharp = new THREE.WebGLRenderTarget(SIZE, SIZE, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping });
    try {
      soft.uniforms.sharp.value = sharp.texture;
      lit.uniforms.heights.value = heights.texture;
      for (let layer = 0; layer < LAYERS; layer++) {
        shapes.uniforms.layer.value = lit.uniforms.layer.value = layer;
        // On a wall the light comes from above, whichever way it looks
        lit.uniforms.sunRise.value = layer === Form.Cliff ? 1.6 : sunRise;
        yield* this.run(renderer, shapes, heights);
        yield* this.run(renderer, lit, sharp);
        // The smaller copies are of all layers at once
        forms.texture.generateMipmaps = layer === LAYERS - 1;
        this.fill(renderer, soft, forms, layer);
        yield;
      }
    } finally { heights.dispose(); sharp.dispose(); }
  }

  private *paintLand(renderer: THREE.WebGLRenderer, type: THREE.TextureDataType, sunRise: number, sunward: THREE.Vector2, geometry: THREE.BufferGeometry): Generator<void, void> {
    const { landShapes, landLit, copies } = this, heights = exact(LAND_SIZE, type), camera = new THREE.OrthographicCamera(), mesh = new THREE.Mesh(geometry, this.above);
    const above = new THREE.WebGLRenderTarget(LAND_SIZE, LAND_SIZE, { type: THREE.HalfFloatType, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
    try {
      mesh.frustumCulled = false;
      mesh.onAfterRender = renderer => this.drawWhole(renderer, geometry);
      renderer.setRenderTarget(above);
      renderer.render(mesh, camera);
      yield;
      Object.assign(landShapes.uniforms, { above: { value: above.texture }, sunward: { value: sunward } });
      yield* this.run(renderer, landShapes, heights);
      Object.assign(landLit.uniforms, { above: { value: above.texture }, heights: { value: heights.texture }, sunward: { value: sunward }, sunRise: { value: sunRise } });
      yield* this.run(renderer, landLit, this.land);
      copies.uniforms.heights.value = heights.texture;
      this.fill(renderer, copies, this.lies);
      yield;
    } finally { above.dispose(); heights.dispose(); }
  }

  /** In strips */
  private *run(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget): Generator<void, void> {
    to.scissorTest = true;
    for (let strip = 0; strip < STRIPS; strip++) {
      to.scissor.set(0, strip * to.height / STRIPS, to.width, to.height / STRIPS);
      this.fill(renderer, material, to);
      yield;
    }
    to.scissorTest = false;
  }

  private fill(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget, layer = 0): void {
    this.quad.material = material;
    renderer.setRenderTarget(to, layer);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.forget();
    for (const each of [this.forms, this.land, this.lies, this.quad, this.shapes, this.lit, this.soft, this.above, this.landShapes, this.landLit, this.copies]) each.dispose();
  }
}

/** What the shader of the ground reads of it. */
export const FORM_GLSL = /* glsl */ `
  uniform sampler2DArray forms;
  uniform sampler2D land, lies;
  uniform float isFormed;

  /** slope: along the way to the sun, and across it. sun: how much of it is not in its own shadow. rise: how much higher it is than what is round it, -1 to 1. */
  struct Form { vec2 slope; float sun, rise; };

  Form formOf(int layer, vec2 at, vec2 dx, vec2 dy) {
    const float SPANS[${LAYERS}] = ${list(SPANS)}, STEEPEST[${LAYERS}] = ${list(STEEPEST)};
    float span = SPANS[layer];
    vec4 form = textureGrad(forms, vec3(at / span, float(layer)), dx / span, dy / span);
    return Form((form.rg - 0.5) * 2.0 * STEEPEST[layer], form.b, form.a * 2.0 - 1.0);
  }
`;
