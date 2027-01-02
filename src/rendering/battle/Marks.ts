import * as THREE from 'three';
import { later, pause } from '../../utils/Later';
import { grain, Grain } from '../ground/Grain';
import { form } from '../ground/Form';
import { openPicture } from '../original/OriginalFiles';
import { SURROUNDINGS_GLSL, surroundings } from '../Surroundings';

/**
 * What a battle leaves on the ground: craters, burnt ground, stains and tracks. Each mark lies on the shape of the
 * ground, is written once and fades by itself in the shader, so a thousand of them cost one draw call and no time.
 */
export const enum Stain { Crater1, Crater2, Crater3, Crater4, Burnt, Tracks, Inkvine, Fallout, Dust }
const LAYERS = 9;
/** Share of a picture in which it fades out towards its edge, with round corners: some reach it, and ended there in a straight line */
const RIM = 0.24;
const SIZE = 128;
const SIDE = 3;
const VERTICES = SIDE * SIDE;
const INDICES = (SIDE - 1) ** 2 * 6;
/** A big mark is made of several patches, so that none spans more than this. */
const LARGEST = 4;
const LIFT = 0.07;
/** World units that a mark lies nearer to the eye than it is: the drawn ground stands above its heights by up to so much, and stuck through as a splinter. */
const NEARER = 0.3;

const vertexShader = /* glsl */ `
  attribute vec3 picture;
  attribute vec4 tint;
  attribute vec3 span; // begins, ends, both in seconds; share of its life in which it fades
  uniform float now;
  varying vec3 vWorld, vPicture;
  varying vec4 vTint;
  void main() {
    if (now >= span.y || now < span.x) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    vWorld = position;
    vPicture = picture;
    float left = (span.y - now) / max(0.001, span.y - span.x);
    vTint = vec4(tint.rgb, tint.a * smoothstep(0.0, span.z, left) * smoothstep(0.0, 0.12, now - span.x));
    vec4 eye = viewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * eye;
    vec4 nearer = projectionMatrix * (eye + vec4(0.0, 0.0, ${NEARER}, 0.0));
    gl_Position.z = nearer.z / nearer.w * gl_Position.w;
  }
`;
const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  ${SURROUNDINGS_GLSL}
  uniform sampler2DArray pictures;
  uniform sampler2DArray grain;
  uniform sampler2D land;
  uniform vec4 sandTone, rockTone;
  varying vec3 vWorld, vPicture;
  varying vec4 vTint;

  /** Pressed or blown into the ground, and not laid on it as a sheet: torn by noise, with the grain of the ground, and brighter where its hollow looks to the sun. */
  vec4 pressed(vec4 color, vec3 wx, vec3 wy, vec2 slope) {
    vec2 rough = textureGrad(grain, vec3(vWorld.xz / 13.0, ${Grain.Noise}.0), wx.xz / 13.0, wy.xz / 13.0).ba - 0.5;
    vec4 fine = textureGrad(grain, vec3(vWorld.zx / 5.0, ${Grain.Sand}.0), wx.zx / 5.0, wy.zx / 5.0) - 0.5;
    vec2 sunward = normalize(sunDirection.xz + vec2(1e-4, 0.0));
    float turned = wx.x * wy.z - wx.z * wy.x, falls = dot(slope, vec2(sunward.x * wy.z - sunward.y * wy.x, wx.x * sunward.y - wx.z * sunward.x)) / (abs(turned) > 1e-9 ? turned : 1.0);
    color.a = clamp(color.a * (1.0 + rough.x * 1.5 + fine.g * 0.5), 0.0, 1.0);
    color.rgb *= 1.0 + fine.b * 0.5 + rough.y * 0.4 + clamp(falls * 0.25, -0.3, 0.6);
    return color;
  }

  /** The hollows of the four pictures of craters, three at most in each: where the middle is, and how far it is to the rim. */
  const vec3 BOWLS[12] = vec3[12](
    vec3(0.43, 0.37, 0.27), vec3(0.0), vec3(0.0),
    vec3(0.42, 0.34, 0.25), vec3(0.79, 0.42, 0.18), vec3(0.0),
    vec3(0.5, 0.36, 0.25), vec3(0.2, 0.77, 0.17), vec3(0.78, 0.4, 0.15),
    vec3(0.28, 0.74, 0.22), vec3(0.6, 0.55, 0.23), vec3(0.38, 0.28, 0.2));

  /** How far the ground stands out of its place, in world units: pressed or blown away in the middle, and pushed up at the rim. size: world units across the mark. */
  float heightOf(vec2 at, vec2 size) {
    if (vPicture.z > ${Stain.Tracks}.0 - 0.5) {
      float side = abs(abs(at.x - 0.5) * 2.0 - 0.7) * size.x * 0.5, wide = 0.13 * size.x;
      return 0.07 * exp(-pow((side - wide * 1.25) / (wide * 0.45), 2.0)) - 0.09 * smoothstep(wide * 1.1, wide * 0.6, side) * (0.85 + 0.15 * sin(at.y * 37.7));
    }
    float height = 0.0;
    int first = int(vPicture.z + 0.5) * 3;
    for (int i = first; i < first + 3; i++) {
      if (BOWLS[i].z == 0.0) break;
      float reach = BOWLS[i].z * size.x, away = length(at - BOWLS[i].xy) / BOWLS[i].z;
      height += reach * (0.24 * exp(-pow((away - 1.0) / 0.26, 2.0)) - 0.42 * max(0.0, 1.0 - away * away));
    }
    return height;
  }

  /** How much of the low sun its form gets, 1 where it is level: the side of the hollow that looks away from it lies in the dark, the other and the rim shine. */
  float sunOnForm(vec3 wx, vec3 wy) {
    float turned = wx.x * wy.z - wx.z * wy.x;
    if (abs(turned) < 1e-9) return 1.0;
    vec2 px = dFdx(vPicture.xy), py = dFdy(vPicture.xy), sunward = normalize(sunDirection.xz + vec2(1e-4, 0.0));
    vec2 across = vec2(px.x * wy.z - py.x * wx.z, py.x * wx.x - px.x * wy.x) / turned, along = vec2(px.y * wy.z - py.y * wx.z, py.y * wx.x - px.y * wy.x) / turned;
    vec2 size = 1.0 / max(vec2(length(across), length(along)), vec2(1e-4)), rough = (texture(grain, vec3(vWorld.xz / 7.0, ${Grain.Noise}.0)).ba - 0.5) * (vPicture.z > ${Stain.Tracks}.0 - 0.5 ? 0.12 : 0.7) / size;
    vec2 at = vPicture.xy + rough, toSun = vec2(dot(across, sunward), dot(along, sunward));
    float high = sunDirection.y, flatly = length(sunDirection.xz), step = 0.08, here = heightOf(at, size), dark = 0.0;
    float slope = (heightOf(at + toSun * step, size) - heightOf(at - toSun * step, size)) / (2.0 * step);
    for (int i = 1; i < 5; i++) {
      float far = float(i) * float(i) * 0.09;
      dark = max(dark, (heightOf(at + toSun * far, size) - here - far * high / flatly) / (0.05 + 0.2 * far));
    }
    return clamp((high - slope * flatly) / (high * sqrt(1.0 + slope * slope)), 0.0, 2.0) * (1.0 - clamp(dark, 0.0, 1.0));
  }

  /** How much of its form a crater shows. With all of it a field of them after a fight was a heap of bright rings in which one lost the soldiers */
  const float CRATERS = 0.55;
  vec4 inRelief(vec4 color, float gets, float fade) {
    vec3 tone = (sandTone.a > 0.5 ? mix(rockTone.rgb, sandTone.rgb, texture2D(land, vWorld.xz / mapSize).a) : groundTone) * (groundAmbient * (gets > 1.0 ? 1.0 : 0.6) + groundSun * (gets > 1.0 ? 1.35 : 0.0));
    float much = clamp(abs(gets - 1.0) * (gets > 1.0 ? 0.75 : 0.85), 0.0, 0.8) * fade * lookRelief, all = 1.0 - (1.0 - color.a) * (1.0 - much);
    return vec4((color.rgb * color.a * (1.0 - much) + tone * much) / max(all, 0.001), all);
  }

  void main() {
    vec4 color = texture(pictures, vPicture) * vTint;
    vec3 wx = dFdx(vWorld), wy = dFdy(vWorld);
    vec2 slope = vec2(dFdx(color.a), dFdy(color.a));
    bool isCrater = vPicture.z < ${Stain.Crater4}.5, hasForm = better > 0.5 && lookRelief > 0.0 && textureSize(grain, 0).x > 1 && (isCrater || abs(vPicture.z - ${Stain.Tracks}.0) < 0.5);
    float form = hasForm ? sunOnForm(wx, wy) : 1.0;
    // Round a crater most of its square is level ground
    if (color.a < 0.01 && abs(form - 1.0) < 0.02) discard;
    bool isPlant = vPicture.z > ${Stain.Inkvine}.0 - 0.5 && vPicture.z < ${Stain.Fallout}.5;
    if (better > 0.5 && !isPlant && textureSize(grain, 0).x > 1) color = pressed(color, wx, wy, slope);
    float open = isCrater && !hasForm ? 1.0 : sunlit(vWorld, vec3(0.0, 1.0, 0.0));
    // As in the original no light falls on craters: their brown rims are all that one sees of them on the dark rock of a night
    vec3 light = isCrater ? vec3(1.0) : lightUp(groundAmbient + groundSun * 0.8 * open, vWorld, vec3(0.0, 1.0, 0.0));
    // Fallout shines by itself: on the dark worlds too one sees where it lies
    if (abs(vPicture.z - ${Stain.Fallout}.0) < 0.5) light = max(light, vec3(1.0)) * 1.35;
    color.rgb *= light;
    if (hasForm) {
      vec2 rim = smoothstep(0.0, 0.12, 0.5 - abs(vPicture.xy - 0.5));
      color = inRelief(color, mix(1.0, form, open * 0.85 + 0.15), vTint.a * (isCrater ? CRATERS * rim.x * rim.y : rim.x * 1.5));
    }
    gl_FragColor = vec4(aired(color.rgb, vWorld, 1.0) * seen(vWorld), color.a);
  }
`;

export interface MarkOptions { turn?: number; seconds?: number; alpha?: number; color?: readonly [number, number, number]; length?: number; fadesFrom?: number }

let painted: THREE.DataArrayTexture | null = null;

/** The pictures of all kinds of marks. They are painted when the battle runs: nothing has left a mark before that. */
function stains(): THREE.DataArrayTexture {
  if (painted) return painted;
  const texture = painted = new THREE.DataArrayTexture(new Uint8Array(SIZE * SIZE * 4 * LAYERS), SIZE, SIZE, LAYERS);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  later(() => paint(texture));
  return texture;
}

async function paint(texture: THREE.DataArrayTexture): Promise<void> {
  const data = texture.image.data as Uint8Array;
  const put = (layer: number, color: (u: number, v: number) => [number, number, number, number]): void => {
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) data.set(color((x + 0.5) / SIZE, (y + 0.5) / SIZE), (layer * SIZE * SIZE + y * SIZE + x) * 4);
  };
  const grain = (x: number, y: number): number => { const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return s - Math.floor(s); };
  const cloud = (x: number, y: number): number => {
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const top = grain(x0, y0) * (1 - sx) + grain(x0 + 1, y0) * sx, bottom = grain(x0, y0 + 1) * (1 - sx) + grain(x0 + 1, y0 + 1) * sx;
    return top * (1 - sy) + bottom * sy;
  };
  put(Stain.Burnt, (u, v) => {
    const x = u * 2 - 1, y = v * 2 - 1, far = Math.hypot(x, y);
    const rough = cloud(u * 7, v * 7) * 0.5 + cloud(u * 17, v * 17) * 0.3 + cloud(u * 41, v * 41) * 0.2;
    // Brown and torn at the edge, darkest in the middle: a black disc would look like a hole in the map
    const a = Math.max(0, Math.min(1, (1 - far * (0.8 + 0.7 * rough)) * 1.5)) ** 1.3 * (0.35 + 0.65 * rough);
    return [46 + rough * 26, 32 + rough * 18, 23 + rough * 12, a * 235];
  });
  await pause();
  put(Stain.Tracks, (u, v) => {
    const side = Math.abs(u - 0.5) * 2;
    const band = Math.max(0, 1 - Math.abs(side - 0.7) / 0.24);
    const cleat = 0.78 + 0.22 * Math.sin(v * Math.PI * 2 * 6);
    return [40, 26, 16, Math.min(1, band * 1.6) * cleat * 165];
  });
  await pause();
  put(Stain.Dust, (u, v) => {
    const far = Math.hypot(u * 2 - 1, v * 2 - 1);
    const rough = cloud(u * 9, v * 9) * 0.6 + cloud(u * 23, v * 23) * 0.4;
    return [255, 255, 255, Math.max(0, 1 - far) * rough * 190];
  });
  const copy = (layer: number, picture: { width: number; height: number; pixels: Uint8Array } | null, [x0, y0, w, h] = [0, 0, 1, 1]): void => {
    if (!picture) return;
    const left = Math.round(x0 * picture.width), top = Math.round(y0 * picture.height), wide = Math.round(w * picture.width), high = Math.round(h * picture.height);
    const point = (x: number, y: number, k: number): number => picture.pixels[((top + Math.max(0, Math.min(high - 1, y))) * picture.width + left + Math.max(0, Math.min(wide - 1, x))) * 4 + k];
    put(layer, (u, v) => {
      // Between its points, or the squares of a small picture are seen from near
      const x = u * wide - 0.5, y = v * high - 0.5, px = Math.floor(x), py = Math.floor(y), fx = x - px, fy = y - py;
      const mixed = (k: number): number => (point(px, py, k) * (1 - fx) + point(px + 1, py, k) * fx) * (1 - fy) + (point(px, py + 1, k) * (1 - fx) + point(px + 1, py + 1, k) * fx) * fy;
      const rim = Math.min(1, Math.max(0, 1 - Math.hypot((u * 2 - 1) ** 2, (v * 2 - 1) ** 2) ** 0.5) / RIM);
      return [mixed(0), mixed(1), mixed(2), mixed(3) * rim];
    });
  };
  const [craters, inkvine, fallout] = await Promise.all(['@craters_64', '@inkvine', 'deathhandhit2'].map(openPicture));
  [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]].forEach(([x, y], index) => copy(Stain.Crater1 + index, craters, [x, y, 0.5, 0.5]));
  copy(Stain.Inkvine, inkvine);
  copy(Stain.Fallout, fallout);
  texture.needsUpdate = true;
}

export class Marks {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly arrays = { position: new Float32Array(0), picture: new Float32Array(0), tint: new Float32Array(0), span: new Float32Array(0) };
  private readonly attributes: THREE.BufferAttribute[] = [];
  private readonly uniforms = { ...surroundings, grain, land: form.land, sandTone: form.sandTone, rockTone: form.rockTone, pictures: { value: null as THREE.Texture | null }, now: { value: 0 } };
  private next = 0;
  private used = 0;
  private now = 0;
  /** Which mark lies in a place of the ring, so that its owner hears when another takes it. */
  private readonly owners: ((() => void) | null)[];

  constructor(private readonly ground: (x: number, z: number) => number, private readonly capacity: number) {
    const count = capacity * VERTICES;
    const add = (name: 'position' | 'picture' | 'tint' | 'span', size: number): void => {
      this.arrays[name] = new Float32Array(count * size);
      const attribute = new THREE.BufferAttribute(this.arrays[name], size);
      attribute.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute(name, attribute);
      this.attributes.push(attribute);
    };
    add('position', 3); add('picture', 3); add('tint', 4); add('span', 3);
    const index = new Uint32Array(capacity * INDICES);
    let at = 0;
    for (let patch = 0; patch < capacity; patch++) for (let row = 0; row < SIDE - 1; row++) for (let column = 0; column < SIDE - 1; column++) {
      const a = patch * VERTICES + row * SIDE + column, b = a + 1, c = a + SIDE, d = c + 1;
      for (const corner of [a, c, b, b, c, d]) index[at++] = corner;
    }
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.geometry.setDrawRange(0, 0);
    this.owners = Array.from({ length: capacity }, () => null);
    this.uniforms.pictures.value = stains();
    this.mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, side: THREE.DoubleSide,
    }));
    this.mesh.name = 'marks';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 1;
    this.mesh.raycast = () => {};
  }

  /** Lays a mark; width and length in world units. Returns how to take it away before its time. */
  lay(stain: Stain, x: number, z: number, width: number, { turn = 0, seconds = 60, alpha = 1, color = [1, 1, 1], length = width, fadesFrom = 0.4 }: MarkOptions = {}, onLost: (() => void) | null = null): () => void {
    const across = Math.ceil(width / LARGEST), along = Math.ceil(length / LARGEST);
    const cos = Math.cos(turn), sin = Math.sin(turn);
    const taken: number[] = [];
    for (let row = 0; row < along; row++) for (let column = 0; column < across; column++) {
      const patch = this.next;
      this.next = (this.next + 1) % this.capacity;
      this.used = Math.max(this.used, patch + 1);
      this.owners[patch]?.();
      this.owners[patch] = taken.length ? null : onLost;
      taken.push(patch);
      for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
        const u = (column + i / (SIDE - 1)) / across, v = (row + j / (SIDE - 1)) / along;
        const dx = (u - 0.5) * width, dz = (v - 0.5) * length;
        const px = x + dx * cos + dz * sin, pz = z - dx * sin + dz * cos;
        const vertex = patch * VERTICES + j * SIDE + i;
        const { position, picture, tint, span } = this.arrays, at = vertex * 3, paint = vertex * 4;
        position[at] = px; position[at + 1] = this.ground(px, pz) + LIFT; position[at + 2] = pz;
        picture[at] = u; picture[at + 1] = v; picture[at + 2] = stain;
        tint[paint] = color[0]; tint[paint + 1] = color[1]; tint[paint + 2] = color[2]; tint[paint + 3] = alpha;
        span[at] = this.now; span[at + 1] = this.now + seconds; span[at + 2] = fadesFrom;
      }
      this.touch(patch);
    }
    this.geometry.setDrawRange(0, this.used * INDICES);
    return () => {
      for (const patch of taken) {
        this.owners[patch] = null;
        for (let i = 0; i < VERTICES; i++) this.arrays.span[(patch * VERTICES + i) * 3 + 1] = Math.min(this.arrays.span[(patch * VERTICES + i) * 3 + 1], this.now + 0.5);
        this.touch(patch);
      }
    };
  }

  /** Somebody builds here: what lay on the ground is gone, and fades in towards it over `soft` world units. */
  wipe(x: number, z: number, width: number, depth: number, soft: number): void {
    const { position, span, tint } = this.arrays;
    for (let patch = 0; patch < this.used; patch++) {
      if (span[patch * VERTICES * 3 + 1] <= this.now) continue;
      let isCut = false, isGone = true;
      for (let i = patch * VERTICES; i < (patch + 1) * VERTICES; i++) {
        const away = Math.hypot(Math.max(0, Math.abs(position[i * 3] - x) - width / 2), Math.max(0, Math.abs(position[i * 3 + 2] - z) - depth / 2));
        if (away < soft) { tint[i * 4 + 3] *= away / soft; isCut = true; }
        if (tint[i * 4 + 3] > 0) isGone = false;
      }
      if (!isCut) continue;
      if (isGone) {
        for (let i = patch * VERTICES; i < (patch + 1) * VERTICES; i++) span[i * 3 + 1] = this.now;
        this.owners[patch]?.();
        this.owners[patch] = null;
      }
      this.touch(patch);
    }
  }

  private touch(patch: number): void {
    for (const attribute of this.attributes) {
      attribute.addUpdateRange(patch * VERTICES * attribute.itemSize, VERTICES * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }

  /** seconds of the game, which stand still in a pause. */
  frame(seconds: number): void {
    this.now = seconds;
    this.uniforms.now.value = seconds;
    this.mesh.visible = this.used > 0;
  }
}
