import * as THREE from 'three';
import { grain, Grain } from './ground/Grain';
import { openPicture } from './original/OriginalFiles';
import { resize } from './original/resize';
import { LayeredPictures } from './original/Shelf';
import { SLACK } from './Stage';
import type { Sight } from './Sight';
import { solids, SURROUNDINGS_GLSL, surroundings } from './Surroundings';

/**
 * All flat pictures in the air and on the ground: smoke, sparks, flashes, dust, selection rings, rank signs.
 * They are one draw call. After each step everything is added anew, with the way that it goes until the next one; on that the card moves it.
 */
const LAYER_SIZE = 64;
const LAYERS = 160;
/** An even number of them can be moved in pairs */
const FLOATS = 20, PAIRS = FLOATS / 2;
/**
 * What is said of a picture in one number: it adds its light, the sun or the sand's light falls on it, it lies flat, the shroud does not fall on it, it is a cloud (Picture.isCloud), it is cut off at its border;
 * and from there on the last picture of its row.
 */
const GLOWS = 1, IN_SUN = 2, IS_SAND = 4, LIES_FLAT = 8, ABOVE_SHROUD = 16, IS_CLOUD = 32, IS_CUT = 64, ROW = 128;
/** For what is not cut by the ground that it stands on. */
export const NO_GROUND = -1e4;
const MOST = 6000;
/** Sorted by depth in so many steps, which is fine enough for smoke. */
const BUCKETS = 2048;

export interface Picture {
  layer: number;
  count: number;
  /** Adds its light to what is behind, or covers it. */
  isGlow: boolean;
  isSelfLit: boolean;
  /** Pure blue in the file: to be tinted with the player's colour. */
  isHouse: boolean;
  /** It is the ground that flies there, and has the ground's light. */
  isSand: boolean;
  /** Smoke, fire or dust, and no lamp, flash or sign: the better look gives it more body. */
  isCloud: boolean;
  /** It hangs in the air and goes with the wind. */
  isSmoke: boolean;
  /** It runs on over the border of its picture. */
  isCut: boolean;
}

/** Pictures in a row that are more than the few of a flash */
const MOVES = 10;

/** Rings and signs of the chosen. They run up to the border of their picture, and are seen whole. */
const SIGN = /^@?!(health|shield|harv|empty|halo|guard|veteran)/i;

const STILL = new THREE.Vector3();

const rise = (share: number): number => share >= 1 ? 1 : share * share * (3 - 2 * share);

/**
 * Some clouds run on over the border of their picture, and a straight line shows where it ends. How wide each such side fades, as a share
 * of the picture. What can hardly be seen counts as well: a fire lays forty clouds of smoke over each other, and together they had a flat foot.
 */
function cutSides(pixels: Uint8Array, width: number, height: number, isClear: boolean): { left: number; right: number; top: number; bottom: number } | null {
  const fade = (count: number, pixel: (i: number) => number): number => {
    let most = 0;
    for (let i = 0; i < count; i++) { const at = pixel(i) * 4; most = Math.max(most, isClear ? pixels[at + 3] : Math.max(pixels[at], pixels[at + 1], pixels[at + 2])); }
    return most > 12 ? 0.35 : most > 2 ? 0.2 : 1e-3;
  };
  const sides = {
    left: fade(height, i => i * width), right: fade(height, i => i * width + width - 1),
    top: fade(width, i => i), bottom: fade(width, i => (height - 1) * width + i),
  };
  return Math.max(...Object.values(sides)) > 0.01 ? sides : null;
}

/** One picture of a cloud, flame or sign in the size of its layer. */
export function paint(picture: { width: number; height: number; pixels: Uint8Array }, { isGlow, isClear, isCover, isHouse, isSand, isSign }: { isGlow: boolean; isClear: boolean; isCover: boolean; isHouse: boolean; isSand: boolean; isSign: boolean }): Uint8Array {
  const { width, height } = picture, pixels = new Uint8Array(picture.pixels), out = new Uint8Array(LAYER_SIZE * LAYER_SIZE * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    // Its ground is not quite black, and would be seen as a square
    if (isSign && isGlow) for (let k = 0; k < 3; k++) pixels[i + k] = Math.max(0, pixels[i + k] - 20) * 1.08;
    if (isHouse && pixels[i] < 9 && pixels[i + 1] < 9) pixels[i] = pixels[i + 1] = pixels[i + 2];
    // Light without any red or green in it looks like a mistake beside fire and smoke
    else if (!isSign && pixels[i] < 9 && pixels[i + 1] < 9) { pixels[i] = pixels[i + 2] * 0.4; pixels[i + 1] = pixels[i + 2] * 0.6; }
    // Its colour is that of the ground it comes from, and most of that is in the map's light.
    if (isSand) { const grey = (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3; for (let k = 0; k < 3; k++) pixels[i + k] += (grey - pixels[i + k]) * 0.55; }
  }
  resize(pixels, width, height, out, LAYER_SIZE, false);
  const cut = (isGlow || isCover || isClear) && !isSign ? cutSides(pixels, width, height, isClear) : null;
  if (!cut && !isCover) return out;
  for (let y = 0, at = 0; y < LAYER_SIZE; y++) for (let x = 0; x < LAYER_SIZE; x++, at += 4) {
    const u = x / (LAYER_SIZE - 1), v = y / (LAYER_SIZE - 1);
    let strength = cut ? rise(u / cut.left) * rise((1 - u) / cut.right) * rise(v / cut.top) * rise((1 - v) / cut.bottom) : 1;
    if (isClear) { out[at + 3] *= strength; continue; }
    if (!isCover) { for (let k = 0; k < 3; k++) out[at + k] *= strength; continue; }
    const bright = Math.max(out[at], out[at + 1], out[at + 2]);
    // The lumps of sand are drawn large, many over each other, and have no soft rim of their own.
    if (isSand) strength *= 0.75 * Math.max(0, 1 - Math.hypot(u - 0.48, v - 0.48) * 2.1);
    for (let k = 0; k < 3; k++) out[at + k] *= 255 / Math.max(1, bright);
    out[at + 3] = bright * (isSign ? 1 : 0.6) * strength;
  }
  return out;
}

export class Sprites {
  readonly mesh: THREE.Mesh;
  private readonly pictures = new LayeredPictures(LAYER_SIZE, LAYERS, texture => { texture.magFilter = texture.minFilter = THREE.LinearFilter; });
  private readonly known = new Map<string, Picture | null>();
  private used = 0;
  private readonly data = new Float32Array(MOST * FLOATS);
  private readonly sorted = new Float32Array(MOST * FLOATS);
  /** The same numbers, two at a time: faster to move. */
  private readonly dataPairs = new Float64Array(this.data.buffer);
  private readonly sortedPairs = new Float64Array(this.sorted.buffer);
  private readonly depths = new Float32Array(MOST);
  private readonly places = new Uint16Array(MOST);
  private readonly starts = new Uint32Array(BUCKETS + 1);
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private count = 0;
  private readonly eye = new THREE.Vector3();
  private sight: Sight | null = null;
  /** How much of the picture a square of one unit covers from one unit away */
  private nearness = 1;

  /** `time`: how far it is between two steps. */
  constructor(time: THREE.IUniform<number>) {
    this.buffer = new THREE.InstancedInterleavedBuffer(this.sorted, FLOATS);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    ['place', 'tint', 'way', 'look', 'more'].forEach((name, index) => this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, index * 4)));
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      uniforms: { ...surroundings, ...solids, pictures: this.pictures.uniform, grain, time },
      vertexShader: /* glsl */ `
        attribute vec4 place, tint;
        attribute vec4 way; // until the next step, and the height of the ground under the middle
        attribute vec4 look; // picture, turn, share of the circle, height against the width
        attribute vec4 more; // the code, its age, how many pictures of the row go by in a step (below 0: so many, but the next one comes only with a step), steps until it has its full strength
        uniform float time;
        ${SURROUNDINGS_GLSL}
        varying vec4 vTint;
        varying vec3 vPicture, vWorld, vLight;
        varying vec2 vCorner;
        varying float vRises, vSoft;
        varying vec3 vBody; // the place in the plane of the picture, and how far it looks to the sun
        flat varying float vNext, vWhole; // the share of the next picture, or -1 if it is no cloud, and how far from its middle a cloud is as thick as it was painted
        flat varying vec4 vMore; // glow, lit by the sun (1) or as sand (2), share of the circle, above the shroud
        void main() {
          int code = int(more.x);
          float age = max(more.y + time, 0.0), ground = way.w;
          vec3 middle = place.xyz + way.xyz * time;
          float c = cos(look.y), s = sin(look.y);
          bool isCloud = (code & ${IS_CLOUD}) != 0, isCut = isCloud && (code & ${IS_CUT}) != 0, isDust = better > 0.5 && isCloud && (code & ${IS_SAND}) != 0;
          vec2 corner = mat2(c, s, -s, c) * position.xy * place.w * vec2(1.0, look.w) * (isDust ? 1.4 : better > 0.5 && isCut ? 1.15 : 1.0);
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          bool isFlat = (code & ${LIES_FLAT}) != 0;
          vWorld = middle + (isFlat ? vec3(corner.x, 0.0, -corner.y) : right * corner.x + up * corner.y);
          float last = float(code / ${ROW}), passed = min(floor(age * max(more.z, 0.0)), last);
          vPicture = vec3(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5, look.x + passed);
          vCorner = position.xy;
          vTint = vec4(tint.rgb, tint.a * (more.w > 0.0 ? min(age / more.w, 1.0) : 1.0));
          vLight = vec3(1.0);
          if ((code & ${IN_SUN | IS_SAND}) != 0) {
            vec3 light = ambient + sun * 0.75;
            if ((code & ${IS_SAND}) != 0) {
              // Flying sand is paler than the sand that lies, or nobody would see it against the ground.
              light = groundAmbient + groundSun * 0.85;
              light = mix(light, vec3(dot(light, vec3(0.35, 0.45, 0.2))), isDust ? 0.36 : 0.45) * (isDust ? 1.16 : 1.12);
            }
            vLight = lookAir > 0.0 ? light + lookAir * shoneOn(middle, place.w) : lightUp(light, middle, vec3(0.0, 1.0, 0.0));
          }
          vMore = vec4((code & ${GLOWS}) != 0 ? 1.0 : 0.0, (code & ${IS_SAND}) != 0 ? 2.0 : (code & ${IN_SUN}) != 0 ? 1.0 : 0.0, look.z, (code & ${ABOVE_SHROUD}) != 0 ? 1.0 : 0.0);
          vNext = !isCloud ? -1.0 : passed >= last ? 0.0 : more.z >= 0.0 ? fract(age * more.z) : clamp(fract(max(more.y - 1.0, 0.0) * -more.z + 0.001) - time * more.z, 0.0, 0.999);
          vWhole = !isCut ? 0.6 : vMore.x > 0.5 ? 0.3 : 0.5;
          vBody = vec3(dot(vWorld, right), dot(vWorld, up), dot(normalize(mat2(c, s, -s, c) * position.xy), vec2(dot(sunDirection, right), dot(sunDirection, up))));
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
          // What a model sets off stands at its own depth, as in the original: walls and loose pieces before the middle of a flame or a
          // blast are seen before it, and only where it dips into the ground it fades, or one would see a straight cut.
          bool stands = ground > -5000.0;
          vRises = stands ? (vWorld.y - ground) / min(place.w * 0.5, 1.2) : 1.0;
          vSoft = stands ? min(place.w * 0.5, 0.8) : 0.0;
          // Dust and lamps would lose their lower half: that half is drawn as if it stood on the ground.
          vec3 back = normalize(cameraPosition - vWorld);
          vec3 near = vWorld + back * (stands ? 0.0 : isFlat ? 2.5 : min(place.w * 0.5, 1.5) + max(middle.y - vWorld.y, 0.0) / max(back.y, 0.3));
          vec4 front = projectionMatrix * viewMatrix * vec4(near, 1.0);
          gl_Position.z = front.z / front.w * gl_Position.w;
        }`,
      fragmentShader: /* glsl */ `
        precision highp sampler2DArray;
        ${SURROUNDINGS_GLSL}
        uniform sampler2DArray pictures;
        uniform vec4 soil;
        uniform highp sampler2D solids;
        uniform vec2 pixel, lens;
        float far(float depth) { return lens.x * lens.y / (lens.y - depth * (lens.y - lens.x)); }
        // A flame takes the place of some of the light behind it: thirty flames in one place would be a flat white ball.
        const float softness = 0.7;
        varying vec4 vTint;
        varying vec3 vPicture, vWorld, vLight;
        varying vec2 vCorner;
        varying float vRises, vSoft;
        varying vec3 vBody;
        flat varying float vNext, vWhole;
        flat varying vec4 vMore;
        uniform sampler2DArray grain;

        /**
         * A cloud with more body: one of its pictures runs over into the next, and rough noise that stands still in the air makes it denser here
         * and thinner there. Clouds over each other have the same noise and so become one mass in place of a heap of discs. The side to the sun is brighter.
         */
        vec4 bodied(vec4 color) {
          if (vNext > 0.5) color = mix(color, texture(pictures, vPicture + vec3(0.0, 0.0, 1.0)), vNext * 2.0 - 1.0);
          vec2 rough = texture(grain, vec3(vBody.xy / 9.0, ${Grain.Noise}.0), 1.5).ba - 0.5;
          float rim = length(vCorner), left = smoothstep(1.0, vWhole, rim + rough.x * 0.6);
          // In the rich look it is hottest inside
          if (vMore.x > 0.5) return vec4(color.rgb * (1.0 + rough.y * 0.9) * left * (1.0 + lookAir * 0.5 * smoothstep(0.85, 0.1, rim)), color.a);
          // What is nearly grey has specks of all colours, for its makers had few to choose from
          float most = max(color.r, max(color.g, color.b)), least = min(color.r, min(color.g, color.b));
          if (vMore.y < 1.5) color.rgb = mix(color.rgb, dot(color.rgb, vec3(0.3, 0.59, 0.11)) * vec3(1.12, 0.97, 0.9), 0.5 * smoothstep(0.45, 0.15, most - least));
          // Sand in the air is a wide thin haze, a little paler than what it comes from
          if (vMore.y > 1.5) { color.rgb = mix(vec3(dot(color.rgb, vec3(0.333))), color.rgb, 1.2); color.a *= 1.35; }
          float lit = vMore.y > 0.5 ? vBody.z * min(1.0, rim * 1.4) * 0.28 : 0.0;
          return vec4(color.rgb * (1.0 + lit + rough.y * 0.35), min(1.0, color.a * (1.0 + rough.x * 1.3)) * left);
        }

        void main() {
          vec4 color = texture(pictures, vPicture);
          bool isBodied = better > 0.5 && vNext >= 0.0 && textureSize(grain, 0).x > 1;
          if (isBodied) color = bodied(color);
          color *= vTint;
          // On other worlds than Arrakis what flies up is no sand
          if (vMore.y > 1.5) color.rgb = mix(color.rgb, soil.rgb * max(color.r, max(color.g, color.b)), soil.a);
          color.rgb *= vLight;
          if (vMore.z < 1.0 && atan(-vCorner.x, -vCorner.y) / 6.2831853 + 0.5 > vMore.z) discard;
          float shown = clamp(vRises, 0.0, 1.0);
          // Nor does one see a straight cut where it comes through a roof or a wall
          if (vSoft > 0.0 && lens.x > 0.0) shown *= clamp((far(texture2D(solids, gl_FragCoord.xy * pixel).r) - far(gl_FragCoord.z)) / vSoft, 0.0, 1.0);
          float visible = (vMore.w > 0.5 ? 1.0 : seen(vWorld)) * shown;
          gl_FragColor = vMore.x > 0.5 ? vec4(color.rgb * visible, softness * visible * max(color.r, max(color.g, color.b))) : vec4(color.rgb * color.a * visible, color.a * shown);
          // Thin smoke has fewer shades than it takes to run out without steps
          if (isBodied) gl_FragColor += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0 * smoothstep(0.0, 0.02, gl_FragColor.a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.name = 'air';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 5;
    this.mesh.raycast = () => {};
  }

  /**
   * A picture or a row of them (name0, name1, ...). Null until it is loaded.
   * '!' adds light; '@' covers by its alpha, or by its brightness if the file has no alpha.
   */
  picture(name: string, count = 1): Picture | null {
    const key = `${name}*${count}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;
    this.known.set(key, null);
    void this.fetch(name, count);
    return null;
  }

  /** A number of one figure, for the group of a unit. */
  digit(number: number): Picture {
    const key = `digit${number}*1`, known = this.known.get(key);
    if (known) return known;
    const picture: Picture = { layer: this.used++, count: 1, isGlow: false, isSelfLit: true, isHouse: false, isSand: false, isCloud: false, isSmoke: false, isCut: false };
    this.known.set(key, picture);
    this.writeDigit(number, picture.layer);
    return picture;
  }

  private writeDigit(number: number, layer: number): void {
    // Painted in memory: to read it back from the graphics card the game would halt until all that is drawn is finished
    const canvas = new OffscreenCanvas(LAYER_SIZE, LAYER_SIZE), pen = canvas.getContext('2d', { willReadFrequently: true })!;
    pen.font = `bold ${LAYER_SIZE * 0.8}px sans-serif`;
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.lineWidth = LAYER_SIZE / 8;
    pen.strokeStyle = '#201008';
    pen.fillStyle = '#ffe9a0';
    pen.strokeText(`${number}`, LAYER_SIZE / 2, LAYER_SIZE * 0.54);
    pen.fillText(`${number}`, LAYER_SIZE / 2, LAYER_SIZE * 0.54);
    this.pictures.put(layer, new Uint8Array(pen.getImageData(0, 0, LAYER_SIZE, LAYER_SIZE).data.buffer));
  }

  /** Reads them into layers of their own, or again into those that they had. */
  private async fetch(name: string, count: number, again?: Picture): Promise<void> {
    const marks = /^[^a-z]*/i.exec(name)![0];
    const isHouse = marks.includes('=');
    const files = count > 1 ? Array.from({ length: count }, (_, i) => openPicture(`${name}${i}`)) : [openPicture(name).then(picture => picture ?? openPicture(`${name}0`))];
    const pictures = await Promise.all(files);
    let last = pictures.find(each => each !== null);
    if (!last) return;
    const layer = again?.layer ?? this.used;
    if (!again) this.used += count;
    const hasAlpha = pictures.some(each => each?.pixels.some((value, i) => i % 4 === 3 && value < 255));
    const isGlow = marks.includes('!') && !marks.includes('@');
    // '@' without an alpha channel: what is bright covers what is behind
    const isCover = marks.includes('@') && !hasAlpha, isClear = hasAlpha && !isGlow;
    const isSand = /sand|dust/i.test(name), isSign = SIGN.test(name);
    for (let index = 0; index < count; index++) {
      last = pictures[index] ?? last;
      this.pictures.put(layer + index, paint(last, { isGlow, isClear, isCover, isHouse, isSand, isSign }));
    }
    const isCut = pictures.some(each => each !== null && cutSides(each.pixels, each.width, each.height, isClear) !== null);
    this.known.set(`${name}*${count}`, { layer, count, isGlow, isSelfLit: isGlow || marks.includes('%') && !isSand, isHouse, isSand, isCloud: count >= MOVES, isSmoke: count >= MOVES && /sm$/i.test(name), isCut });
  }

  /** After the browser has lost the graphics card and got it back. */
  async refill(): Promise<void> {
    await Promise.all([...this.known].map(([key, picture]) => picture && (key.startsWith('digit') ? this.writeDigit(+key[5], picture.layer) : this.fetch(key.slice(0, key.lastIndexOf('*')), picture.count, picture))));
  }

  /** So many of them stand at their own depth, and fade where they come through a wall */
  standing = 0;

  /** From now on everything is added anew. */
  begin(camera: THREE.Camera, sight: Sight): void {
    this.count = this.standing = 0;
    this.nearness = camera.projectionMatrix.elements[0] * camera.projectionMatrix.elements[5];
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.sight = sight;
  }

  isInView(x: number, y: number, z: number, radius: number): boolean { return this.sight?.has(x, y, z, radius + SLACK) ?? true; }

  /** How much of the picture one of this size covers there. */
  shareOf(x: number, y: number, z: number, size: number): number {
    const dx = x - this.eye.x, dy = y - this.eye.y, dz = z - this.eye.z;
    return Math.min(1, size * size * this.nearness / (dx * dx + dy * dy + dz * dz));
  }

  /** size is half the width in world units. `way`: how far it goes until the next step. */
  add(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number, picture: Picture, index = 0, { turn = 0, isFlat = false, height = 1, share = 1, aboveShroud = false, way = STILL } = {}): void {
    if (this.count >= MOST) return;
    const d = this.data, at = this.count * FLOATS;
    this.addCloud(x, y, z, size, r, g, b, a, picture, index, way.x, way.y, way.z);
    d[at + 13] = turn; d[at + 14] = share; d[at + 15] = height;
    d[at + 16] += (isFlat ? LIES_FLAT : 0) + (aboveShroud ? ABOVE_SHROUD : 0);
  }

  /**
   * One of thousands of clouds, from eleven numbers that lie together: its place, where it goes until the next step, colour and alpha, and
   * its size. Handed over one by one they would have to be wrapped up each time. For the others see addCloud; `seen`: how much of it, 0 to 1.
   */
  addFrom(n: Float32Array, place: number, way: number, color: number, sizeAt: number, groundAt: number, seen: number, picture: Picture, index: number, shines: boolean, age: number, pace: number, rise: number): void {
    if (this.count >= MOST) return;
    const d = this.data, at = this.count * FLOATS, first = Math.min(index, picture.count - 1), light = picture.isGlow ? seen : 1;
    for (let i = 0; i < 3; i++) { d[at + i] = n[place + i]; d[at + 4 + i] = n[color + i] * light; d[at + 8 + i] = n[way + i]; }
    // What adds light takes its strength from its colour, the others from alpha
    d[at + 3] = n[sizeAt]; d[at + 7] = n[color + 3] * seen; d[at + 11] = n[groundAt];
    this.finish(at, picture, first, shines, age, pace, rise);
  }

  /** The same as `add` without any wishes. `age` in steps; `pace`: how many pictures of its row go by in one, beginning at `index`; `rise`: steps until it has its full strength. */
  addCloud(
    x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number, picture: Picture, index: number,
    wayX = 0, wayY = 0, wayZ = 0, ground = NO_GROUND, shines = false, age = 0, pace = 0, rise = 0,
  ): void {
    if (this.count >= MOST) return;
    const d = this.data, at = this.count * FLOATS, first = Math.min(index, picture.count - 1);
    d[at] = x; d[at + 1] = y; d[at + 2] = z; d[at + 3] = size;
    d[at + 4] = r; d[at + 5] = g; d[at + 6] = b; d[at + 7] = a;
    d[at + 8] = wayX; d[at + 9] = wayY; d[at + 10] = wayZ; d[at + 11] = ground;
    this.finish(at, picture, first, shines, age, pace, rise);
  }

  private finish(at: number, picture: Picture, first: number, shines: boolean, age: number, pace: number, rise: number): void {
    const d = this.data, { eye } = this;
    d[at + 12] = picture.layer + first; d[at + 13] = 0; d[at + 14] = 1; d[at + 15] = 1;
    d[at + 16] = (picture.isGlow ? GLOWS : 0) + (shines || picture.isSelfLit ? 0 : picture.isSand ? IS_SAND : IN_SUN) + (picture.isCloud ? IS_CLOUD : 0) + (picture.isCut ? IS_CUT : 0) + (picture.count - 1 - first) * ROW;
    d[at + 17] = age; d[at + 18] = pace; d[at + 19] = rise;
    if (d[at + 11] > NO_GROUND) this.standing++;
    const dx = d[at] + d[at + 8] / 2 - eye.x, dy = d[at + 1] + d[at + 9] / 2 - eye.y, dz = d[at + 2] + d[at + 10] / 2 - eye.z;
    // A flame shines through its own smoke, which comes from the same place and would lie on it as a grey blot.
    this.depths[this.count++] = Math.sqrt(dx * dx + dy * dy + dz * dz) - (picture.isGlow ? 1.5 : 0);
  }

  /** The farthest first. */
  private sort(): void {
    const { count, depths, places, starts, dataPairs: data, sortedPairs: sorted } = this;
    let near = Infinity, far = 0;
    for (let i = 0; i < count; i++) { const depth = depths[i]; if (depth < near) near = depth; if (depth > far) far = depth; }
    const step = (BUCKETS - 1) / Math.max(1e-3, far - near);
    starts.fill(0);
    for (let i = 0; i < count; i++) { const place = ((far - depths[i]) * step) | 0; places[i] = place; starts[place + 1]++; }
    for (let i = 0; i < BUCKETS; i++) starts[i + 1] += starts[i];
    for (let i = 0; i < count; i++) {
      const from = i * PAIRS, to = starts[places[i]]++ * PAIRS;
      for (let k = 0; k < PAIRS; k++) sorted[to + k] = data[from + k];
    }
  }

  end(): void {
    this.sort();
    this.geometry.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * FLOATS);
    this.buffer.needsUpdate = true;
  }
}
