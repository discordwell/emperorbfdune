import * as THREE from 'three';
import { openPicture } from './original/OriginalFiles';
import { LayeredPictures, resize } from './original/Shelf';
import { solids, SURROUNDINGS_GLSL, surroundings } from './Surroundings';

/**
 * All flat pictures in the air and on the ground: smoke, sparks, flashes, dust, selection rings, rank signs.
 * They are one draw call. Each frame everything is added anew.
 */
const LAYER_SIZE = 64;
const LAYERS = 160;
/** 17 numbers are needed; an even one can be moved in pairs */
const FLOATS = 18, PAIRS = FLOATS / 2;
/** For what is not cut by the ground that it stands on. */
export const NO_GROUND = -1e4;
const MOST = 6000;
/** Sorted by depth in so many steps, which is fine enough for smoke. */
const BUCKETS = 2048;

const frustum = new THREE.Frustum();
const view = new THREE.Matrix4();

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
}

/** Rings and signs of the chosen. They run up to the border of their picture, and are seen whole. */
const SIGN = /^@?!(health|shield|harv|empty|halo|guard|veteran)/i;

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
    // The ring where a Devastator hits is raw blue in its file, and looked like a mistake beside fire and smoke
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
  /** The six sides of what the camera sees, if nobody else looks. */
  private readonly planes = new Float64Array(24);
  private isCut = false;

  constructor() {
    this.buffer = new THREE.InstancedInterleavedBuffer(this.sorted, FLOATS);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geometry.setIndex([0, 1, 2, 0, 2, 3]);
    ['place', 'tint', 'look', 'more'].forEach((name, index) => this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, index * 4)));
    this.geometry.setAttribute('ground', new THREE.InterleavedBufferAttribute(this.buffer, 1, 16));
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      uniforms: { ...surroundings, ...solids, pictures: this.pictures.uniform },
      vertexShader: /* glsl */ `
        attribute vec4 place, tint, look, more; // more: glow, lit by the sun, share of the circle, seen through the shroud
        attribute float ground; // its height under the middle
        ${SURROUNDINGS_GLSL}
        varying vec4 vTint;
        varying vec3 vPicture, vWorld, vLight;
        varying vec2 vCorner;
        varying float vRises, vSoft;
        flat varying vec4 vMore;
        void main() {
          float c = cos(look.y), s = sin(look.y);
          vec2 corner = mat2(c, s, -s, c) * position.xy * place.w * vec2(1.0, look.w);
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vWorld = place.xyz + (look.z > 0.5 ? vec3(corner.x, 0.0, -corner.y) : right * corner.x + up * corner.y);
          vPicture = vec3(position.x * 0.5 + 0.5, 0.5 - position.y * 0.5, look.x);
          vCorner = position.xy;
          vTint = tint;
          vLight = vec3(1.0);
          if (more.y > 0.5) {
            vec3 light = ambient + sun * 0.75;
            if (more.y > 1.5) {
              // Flying sand is paler than the sand that lies, or nobody would see it against the ground.
              light = groundAmbient + groundSun * 0.85;
              light = mix(light, vec3(dot(light, vec3(0.35, 0.45, 0.2))), 0.45) * 1.12;
            }
            vLight = lightUp(light, place.xyz, vec3(0.0, 1.0, 0.0));
          }
          vMore = more;
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
          // What a model sets off stands at its own depth, as in the original: walls and loose pieces before the middle of a flame or a
          // blast are seen before it, and only where it dips into the ground it fades, or one would see a straight cut.
          bool stands = ground > -5000.0;
          vRises = stands ? (vWorld.y - ground) / min(place.w * 0.5, 1.2) : 1.0;
          vSoft = stands ? min(place.w * 0.5, 0.8) : 0.0;
          // Dust and lamps would lose their lower half: that half is drawn as if it stood on the ground.
          vec3 back = normalize(cameraPosition - vWorld);
          vec3 near = vWorld + back * (stands ? 0.0 : look.z > 0.5 ? 2.5 : min(place.w * 0.5, 1.5) + max(place.y - vWorld.y, 0.0) / max(back.y, 0.3));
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
        flat varying vec4 vMore;
        void main() {
          vec4 color = texture(pictures, vPicture) * vTint;
          // On other worlds than Arrakis what flies up is no sand
          if (vMore.y > 1.5) color.rgb = mix(color.rgb, soil.rgb * max(color.r, max(color.g, color.b)), soil.a);
          color.rgb *= vLight;
          if (vMore.z < 1.0 && atan(-vCorner.x, -vCorner.y) / 6.2831853 + 0.5 > vMore.z) discard;
          float shown = clamp(vRises, 0.0, 1.0);
          // Nor does one see a straight cut where it comes through a roof or a wall
          if (vSoft > 0.0 && lens.x > 0.0) shown *= clamp((far(texture2D(solids, gl_FragCoord.xy * pixel).r) - far(gl_FragCoord.z)) / vSoft, 0.0, 1.0);
          float visible = (vMore.w > 0.5 ? 1.0 : seen(vWorld)) * shown;
          gl_FragColor = vMore.x > 0.5 ? vec4(color.rgb * visible, softness * visible * max(color.r, max(color.g, color.b))) : vec4(color.rgb * color.a * visible, color.a * shown);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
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
    const picture: Picture = { layer: this.used++, count: 1, isGlow: false, isSelfLit: true, isHouse: false, isSand: false };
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
    this.known.set(`${name}*${count}`, { layer, count, isGlow, isSelfLit: isGlow || marks.includes('%') && !isSand, isHouse, isSand });
  }

  /** After the browser has lost the graphics card and got it back. */
  async refill(): Promise<void> {
    await Promise.all([...this.known].map(([key, picture]) => picture && (key.startsWith('digit') ? this.writeDigit(+key[5], picture.layer) : this.fetch(key.slice(0, key.lastIndexOf('*')), picture.count, picture))));
  }

  /** isAlone: no other camera looks at the same sprites. */
  begin(camera: THREE.Camera, isAlone: boolean): void {
    this.count = 0;
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.isCut = isAlone;
    if (!isAlone) return;
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    frustum.planes.forEach(({ normal, constant }, i) => { this.planes[i * 4] = normal.x; this.planes[i * 4 + 1] = normal.y; this.planes[i * 4 + 2] = normal.z; this.planes[i * 4 + 3] = constant; });
  }

  isInView(x: number, y: number, z: number, radius: number): boolean {
    if (!this.isCut) return true;
    const p = this.planes;
    for (let i = 0; i < 24; i += 4) if (p[i] * x + p[i + 1] * y + p[i + 2] * z + p[i + 3] < -radius) return false;
    return true;
  }

  /** size is half the width in world units. */
  add(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number, picture: Picture, index = 0, { turn = 0, isFlat = false, height = 1, share = 1, aboveShroud = false, isGlow = picture.isGlow } = {}): void {
    if (this.count >= MOST) return;
    const d = this.data, at = this.count * FLOATS;
    this.addCloud(x, y, z, size, r, g, b, a, picture, index);
    d[at + 9] = turn; d[at + 10] = isFlat ? 1 : 0; d[at + 11] = height; d[at + 12] = isGlow ? 1 : 0; d[at + 14] = share; d[at + 15] = aboveShroud ? 1 : 0;
  }

  /** The same without any wishes, for thousands of particles. */
  addCloud(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number, picture: Picture, index: number, shines = false, ground = NO_GROUND): void {
    if (this.count >= MOST) return;
    const d = this.data;
    const at = this.count * FLOATS;
    d[at] = x; d[at + 1] = y; d[at + 2] = z; d[at + 3] = size;
    d[at + 4] = r; d[at + 5] = g; d[at + 6] = b; d[at + 7] = a;
    d[at + 8] = picture.layer + Math.min(index, picture.count - 1); d[at + 9] = 0; d[at + 10] = 0; d[at + 11] = 1;
    d[at + 12] = picture.isGlow ? 1 : 0; d[at + 13] = shines || picture.isSelfLit ? 0 : picture.isSand ? 2 : 1; d[at + 14] = 1; d[at + 15] = 0; d[at + 16] = ground;
    const dx = x - this.eye.x, dy = y - this.eye.y, dz = z - this.eye.z;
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
