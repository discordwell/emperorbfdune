import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { openFile } from '../import/files';
import { layWash, readWash, washParts } from '../import/formats/wash';
import { fillHoles, openMapFile, openPicture } from './original/OriginalFiles';
import { handOver, pictureArray, takesDxt } from './original/Shelf';
import { worldOf } from '../config/Worlds';
import { SURROUNDINGS_GLSL, setGroundColor, setSoil, surroundings } from './Surroundings';

/**
 * The ground of a map in one draw call: the original mesh with its small pictures, over them the large one that the makers
 * painted for the whole map (test.CPT), all in the light and shade that they baked for it (texture.dat), then spice, the
 * shadow of the models and the shroud. The original does the same: mix(tile, painted, its alpha) * (ambient + sun * light).
 */
/** Points of the painted picture and of the baked light on a tile */
const PER_TILE = 8;
const LIGHT_WIDTH = 2048;
const PICTURE_SIZE = 256;
/** So much spice covers the sand altogether. At the start of a battle 1.2 lie on a tile. */
const THICKEST = 1.5;

const vertexShader = /* glsl */ `
  attribute float layer;
  attribute vec3 cell;
  attribute vec2 cliff;
  varying vec3 vWorld, vNormal, vPicture;
  varying vec2 vCliff;
  flat varying vec3 vCell;
  void main() {
    vWorld = position;
    vNormal = normal;
    vPicture = vec3(uv, layer);
    vCell = cell;
    vCliff = cliff;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  ${SURROUNDINGS_GLSL}
  uniform sampler2DArray pictures;
  uniform sampler2D painted, bakedShade, spice, spicePicture;
  uniform bool isOriginal;
  uniform float glint;
  // dustbowl.ini and sea.ini: seconds of the two swings, and how far they go
  const vec4 DUST_BOWL = vec4(3.0, 4.0, 0.06, 0.06), SEA = vec4(2.0, 4.0, 0.03, 0.06);
  varying vec3 vWorld, vNormal, vPicture;
  flat varying vec3 vCell; // the repetition of the picture that the triangle lies in, and whether it lies in one only
  varying vec2 vCliff; // how much of it is cliff, and how much of that its upper part

  void main() {
    vec2 dx = dFdx(vPicture.xy), dy = dFdy(vPicture.xy);
    vec2 spot = vPicture.xy;
    if (vCell.z > 0.5) {
      // Not across the edge of the picture: the opposite edge would shine through as a line between two pieces
      float rim = clamp(max(length(dx), length(dy)) * 0.5, 0.5 / ${PICTURE_SIZE}.0, 0.4);
      spot = vCell.xy + clamp(spot - vCell.xy, rim, 1.0 - rim);
    } else if (vCell.z < -0.5) {
      vec4 swing = vCell.z < -1.5 ? SEA : DUST_BOWL;
      spot += swing.zw * sin(6.2831853 * (glint / (swing.xy * 2.0) + vWorld.zx * 0.03));
    }
    vec4 color = textureGrad(pictures, vec3(spot, vPicture.z), dx, dy);
    if (color.a < 0.5) discard;
    vec2 map = vWorld.xz / mapSize;
    if (isOriginal) {
      vec4 wash = texture2D(painted, map);
      color.rgb = mix(color.rgb, wash.rgb, wash.a);
    }
    vec3 normal = normalize(vNormal);
    float lit = isOriginal ? 1.0 - texture2D(bakedShade, map).r : max(dot(normal, sunDirection), 0.0);

    if (vCliff.x > 0.0) {
      // More than the original does: a cliff stands out from ground that one can drive on. Its upper edge is brighter, above all
      // on the side without sun, and its wall darker.
      float tilt = 1.0 - normal.y;
      float edge = vCliff.y * smoothstep(0.01, 0.1, tilt) * (1.0 - smoothstep(0.2, 0.45, tilt));
      color.rgb *= 1.0 + vCliff.x * (0.5 * edge * (1.15 - lit) - 0.3 * smoothstep(0.3, 0.7, tilt));
    }
    float open = lit > 0.02 ? sunlit(vWorld, normal) : 0.0;
    color.rgb *= lightUp(groundAmbient + groundSun * lit * open, vWorld, normal);

    // The original strews thin pictures over each other, which no light touches: a stain in streaks that one finds at night too
    float amount = texture2D(spice, map).r;
    if (amount > 0.01) {
      vec2 at = vWorld.xz;
      vec4 thick = texture2D(spicePicture, at * 0.31) + texture2D(spicePicture, at.yx * 0.23 + 0.37) + texture2D(spicePicture, vec2(at.x + at.y, at.x - at.y) * 0.13 + 0.71);
      // In its pictures about 0.4 of the sand is hidden in the middle of a field, and streaks of sand are left
      float cover = 1.0 - exp(-amount * (0.12 + thick.a * 4.5));
      vec2 grain = floor(at * 7.0);
      float dice = fract(sin(dot(grain, vec2(12.9898, 78.233))) * 43758.5453);
      float shine = step(0.985, dice) * max(0.0, sin(glint * 2.0 + dice * 900.0));
      color.rgb = mix(color.rgb, thick.rgb / 3.0 * (0.6 + 0.4 * open) + shine * 0.3, cover);
    }

    vec2 edge = smoothstep(vec2(0.0), vec2(5.0), min(vWorld.xz, mapSize - vWorld.xz));
    gl_FragColor = vec4(color.rgb * seen(vWorld) * edge.x * edge.y, 1.0);
  }
`;

type Corners = Pick<THREE.BufferAttribute, 'count' | 'getX' | 'getY' | 'getZ'>;

/** For each corner of a triangle what the shader has in vCell. */
function cellsOf({ attributes: { uv } }: THREE.BufferGeometry, swing: number): THREE.BufferAttribute {
  const cells = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i += 3) {
    const corners = [i, i + 1, i + 2], u = corners.map(at => uv.getX(at)), v = corners.map(at => uv.getY(at));
    const x = Math.floor(Math.min(...u) + 0.01), y = Math.floor(Math.min(...v) + 0.01);
    const isInOne = Math.max(...u) <= x + 1.01 && Math.max(...v) <= y + 1.01;
    for (const at of corners) cells.set([x, y, swing || Number(isInOne)], at * 3);
  }
  return new THREE.BufferAttribute(cells, 3);
}

/** A triangle that leans so far is a slope and not a floor: 1 minus the height of its normal. */
const LEANS = 0.03;

/**
 * For each corner of a triangle what the shader has in vCliff. All triangles that meet in a point have the same there, or one
 * sees their edges: none where the slope goes on as something else, as beside a ramp, and the mean of what each is of the cliff.
 */
export function cliffsOf(position: Corners, normal: Corners, isCliff: (corner: number) => boolean): Float32Array {
  const points = new Map<number, { uppers: number; count: number; isCliff: boolean }>();
  const pointAt = (at: number): number => (Math.round(position.getX(at) * 16) * 16384 + Math.round(position.getZ(at) * 16)) * 16384 + Math.round(position.getY(at) * 16);
  for (let i = 0; i < position.count; i += 3) if (isCliff(i)) {
    const corners = [i, i + 1, i + 2], height = corners.reduce((sum, at) => sum + position.getY(at), 0) / 3;
    // Where a cliff is flatter above than below it bends over from the plateau, else it runs out into the ground at its foot
    const isUpper = corners.reduce((sum, at) => sum + (position.getY(at) - height) * normal.getY(at), 0) > 0;
    for (const at of corners) {
      const key = pointAt(at), point = points.get(key) ?? { uppers: 0, count: 0, isCliff: true };
      point.uppers += Number(isUpper);
      point.count++;
      points.set(key, point);
    }
  }
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], triangle = new THREE.Triangle(a, b, c), way = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 3) if (!isCliff(i)) {
    [a, b, c].forEach((corner, k) => corner.set(position.getX(i + k), position.getY(i + k), position.getZ(i + k)));
    if (1 - Math.abs(triangle.getNormal(way).y) <= LEANS) continue;
    for (const at of [i, i + 1, i + 2]) { const point = points.get(pointAt(at)); if (point) point.isCliff = false; }
  }
  const cliffs = new Float32Array(position.count * 2);
  for (let at = 0; at < position.count; at++) if (isCliff(at)) {
    const point = points.get(pointAt(at))!;
    cliffs.set([Number(point.isCliff), point.uppers / point.count], at * 2);
  }
  return cliffs;
}

/** The graphics card has the numbers now. */
function forget(this: { array: unknown }): void { this.array = null; }

/** The mean colour of the ground that one can stand on, without light and then as much of it as the sun meets. */
function colorsOf(geometry: THREE.BufferGeometry, pictures: Uint8Array, wash: Uint8Array, light: Uint8Array, width: number, height: number): [THREE.Color, THREE.Color] {
  const { position, normal, layer } = geometry.attributes, size = PICTURE_SIZE * PICTURE_SIZE * 4;
  const means = Array.from({ length: pictures.length / size }, (_, i) => {
    const sum = [0, 0, 0];
    for (let at = i * size; at < (i + 1) * size; at += 52) for (let k = 0; k < 3; k++) sum[k] += pictures[at + k];
    return sum.map(each => each / (size / 52));
  });
  const all = [0, 0, 0], sunny = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < position.count; i += 3) {
    const mean = means[layer.getX(i)];
    // Not the walls, nor the black of an abyss
    if (normal.getY(i) < 0.9 || mean[0] + mean[1] + mean[2] < 24) continue;
    const x = Math.floor(position.getX(i) / 2 * PER_TILE), y = Math.floor(position.getZ(i) / 2 * PER_TILE);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const block = ((y >> 2) * (width >> 2) + (x >> 2)) * 16, paint = readWash(wash.subarray(block, block + 16), 4, 4), at = ((y & 3) * 4 + (x & 3)) * 4;
    const cover = paint[at + 3] / 255, lit = 1 - light[y * width + x] / 255;
    for (let k = 0; k < 3; k++) {
      const color = (mean[k] + (paint[at + k] - mean[k]) * cover) / 255;
      all[k] += color;
      sunny[k] += color * lit;
    }
    count++;
  }
  const color = (sum: number[]): THREE.Color => new THREE.Color().fromArray(sum.map(each => each / Math.max(1, count)));
  return [color(all), color(sunny)];
}

/** One picture for the whole map */
function overTheMap(data: Uint8Array<ArrayBuffer>, width: number, height: number, format: THREE.PixelFormat): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, height, format);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  handOver(texture);
  return texture;
}

/** The painted picture as it is on the disc. It has eight points on a tile and never lies so far away that it would need smaller copies. */
function compressed(blocks: Uint8Array<ArrayBuffer>, width: number, height: number): THREE.CompressedTexture {
  const texture = new THREE.CompressedTexture([{ data: blocks, width, height }], width, height, THREE.RGBA_S3TC_DXT3_Format);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.onUpdate = () => { texture.mipmaps = []; };
  texture.needsUpdate = true;
  return texture;
}

export class Ground {
  private mesh: THREE.Mesh | null = null;
  private spice: THREE.DataTexture | null = null;
  private readonly uniforms = {
    ...surroundings,
    pictures: { value: null as THREE.Texture | null },
    painted: { value: null as THREE.Texture | null },
    bakedShade: { value: null as THREE.Texture | null },
    /** Not in the editor, where new ground has neither a painted picture nor baked light */
    isOriginal: { value: false },
    spice: { value: null as THREE.Texture | null },
    spicePicture: { value: null as THREE.Texture | null },
    glint: { value: 0 },
  };

  /** How it was loaded. What the graphics card has is not kept here. */
  private again: (() => Promise<void>) | null = null;

  constructor(private readonly scene: THREE.Scene) {}

  /** After the browser has lost the graphics card and got it back. */
  async refill(): Promise<void> {
    if (!this.again || !this.mesh) return;
    this.mesh.visible = false;
    await this.again();
    this.mesh.visible = true;
  }

  async load(mapId: string, width: number, depth: number): Promise<void> {
    this.again = () => this.load(mapId, width, depth);
    surroundings.mapSize.value.set(width * 2, depth * 2);
    setSoil(worldOf(mapId).soil);
    const [gltf, wash, shade] = await Promise.all([
      openFile(`/assets/maps/terrain/${mapId}.terrain.glb`).then(file => {
        if (!file) throw new Error(`No ground for map ${mapId}`);
        return new GLTFLoader().parseAsync(file.buffer, '');
      }),
      openMapFile(mapId, 'test.CPT', washParts(width * PER_TILE, depth * PER_TILE)),
      openMapFile(mapId, 'texture.dat', [[0, LIGHT_WIDTH * depth * PER_TILE]]),
      this.loadSpicePicture(),
    ]);
    const parts: THREE.BufferGeometry[] = [];
    const images: CanvasImageSource[] = [], cliffs: boolean[] = [];
    gltf.scene.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const material = node.material as THREE.MeshStandardMaterial;
      const image = material.map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
      if (!image) return;
      const geometry = (node.geometry as THREE.BufferGeometry).toNonIndexed();
      const swing = /^sea/i.test(material.name) ? -2 : /^dustbowl$/i.test(material.name) ? -1 : 0;
      geometry.setAttribute('cell', cellsOf(geometry, swing));
      cliffs.push(/cliff/i.test(material.name) && !/ramp/i.test(material.name));
      geometry.setAttribute('layer', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(images.length), 1));
      parts.push(geometry);
      images.push(image);
    });

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = PICTURE_SIZE;
    const pen = canvas.getContext('2d', { willReadFrequently: true })!;
    const data = new Uint8Array(PICTURE_SIZE * PICTURE_SIZE * 4 * images.length);
    images.forEach((image, layer) => {
      pen.clearRect(0, 0, PICTURE_SIZE, PICTURE_SIZE);
      pen.drawImage(image, 0, 0, PICTURE_SIZE, PICTURE_SIZE);
      const pixels = new Uint8Array(pen.getImageData(0, 0, PICTURE_SIZE, PICTURE_SIZE).data);
      fillHoles(pixels, PICTURE_SIZE, PICTURE_SIZE);
      data.set(pixels, layer * pixels.length);
    });
    const pictures = new THREE.DataArrayTexture(data, PICTURE_SIZE, PICTURE_SIZE, images.length);
    pictures.wrapS = pictures.wrapT = THREE.RepeatWrapping;
    pictures.magFilter = THREE.LinearFilter;
    pictures.minFilter = THREE.LinearMipmapLinearFilter;
    pictures.generateMipmaps = true;
    pictures.anisotropy = 8;
    pictures.needsUpdate = true;
    handOver(pictures);

    const geometry = mergeGeometries(parts), { position, normal, layer } = geometry.attributes as Record<string, THREE.BufferAttribute>;
    geometry.setAttribute('cliff', new THREE.BufferAttribute(cliffsOf(position, normal, at => cliffs[layer.getX(at)]), 2));
    if (wash && shade) this.paint(wash, shade, width * PER_TILE, depth * PER_TILE, geometry, data);
    geometry.computeBoundingSphere();
    for (const attribute of Object.values(geometry.attributes)) (attribute as THREE.BufferAttribute).onUpload(forget);
    this.show(geometry, pictures);
  }

  private paint(file: Uint8Array, shade: Uint8Array, width: number, height: number, geometry: THREE.BufferGeometry, pictures: Uint8Array): void {
    const wash = layWash(file, width, height), light = new Uint8Array(width * height);
    for (let row = 0; row < height; row++) light.set(shade.subarray(row * LIGHT_WIDTH, row * LIGHT_WIDTH + width), row * width);
    setGroundColor(colorsOf(geometry, pictures, wash, light, width, height));
    const { painted, bakedShade, isOriginal } = this.uniforms;
    painted.value?.dispose();
    painted.value = takesDxt() ? compressed(wash, width, height) : overTheMap(readWash(wash, width, height), width, height, THREE.RGBAFormat);
    bakedShade.value?.dispose();
    bakedShade.value = overTheMap(light, width, height, THREE.RedFormat);
    isOriginal.value = true;
  }

  private async loadSpicePicture(): Promise<void> {
    if (this.uniforms.spicePicture.value) return;
    const picture = await openPicture('spicetga_32');
    const texture = new THREE.DataTexture(new Uint8Array(picture?.pixels ?? [190, 70, 5, 8]), picture?.width ?? 1, picture?.height ?? 1);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    this.uniforms.spicePicture.value = texture;
  }

  /** Bare ground for a new map in the editor: sand or rock on every tile. */
  async lay(width: number, depth: number, height: (x: number, z: number) => number, isRock: (x: number, z: number) => boolean): Promise<void> {
    surroundings.mapSize.value.set(width * 2, depth * 2);
    await this.loadSpicePicture();
    const names = ['systembigsand', 'systembigrock'];
    const pictures = pictureArray(names, await Promise.all(names.map(openPicture)));
    const positions: number[] = [], uvs: number[] = [], layers: number[] = [], indices: number[] = [];
    for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) {
      const at = positions.length / 3;
      for (const [dx, dz] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const wx = (x + dx) * 2, wz = (z + dz) * 2;
        positions.push(wx, height(wx, wz), wz);
        uvs.push(wx / 8, wz / 8);
        layers.push(isRock(x, z) ? 1 : 0);
      }
      indices.push(at, at + 2, at + 1, at + 1, at + 2, at + 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('layer', new THREE.Float32BufferAttribute(layers, 1));
    geometry.setAttribute('cell', new THREE.Float32BufferAttribute(new Float32Array(positions.length), 3));
    geometry.setAttribute('cliff', new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3 * 2), 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    this.uniforms.isOriginal.value = false;
    setGroundColor(null);
    this.show(geometry, pictures);
  }

  private show(geometry: THREE.BufferGeometry, pictures: THREE.DataArrayTexture): void {
    this.uniforms.pictures.value?.dispose();
    this.uniforms.pictures.value = pictures;
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.geometry = geometry;
      return;
    }
    this.mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader, fragmentShader, side: THREE.DoubleSide }));
    this.mesh.name = 'ground';
    this.mesh.frustumCulled = false;
    // After the models: it is the dearest thing in the picture for the card, and what they hide of it is then not painted
    this.mesh.renderOrder = 3;
    this.scene.add(this.mesh);
  }

  /** amounts: spice on each tile, as the rules count it. */
  setSpice(amounts: Float32Array, width: number, depth: number): void {
    if (!this.spice || this.spice.image.width !== width || this.spice.image.height !== depth) {
      this.spice?.dispose();
      this.spice = new THREE.DataTexture(new Uint8Array(width * depth), width, depth, THREE.RedFormat);
      this.spice.magFilter = this.spice.minFilter = THREE.LinearFilter;
      this.spice.unpackAlignment = 1;
      this.uniforms.spice.value = this.spice;
    }
    // Each tile shares with its eight neighbours, so that a field has no corners
    const data = this.spice.image.data as Uint8Array;
    for (let z = 0, i = 0; z < depth; z++) {
      const up = z > 0 ? -width : 0, down = z < depth - 1 ? width : 0;
      for (let x = 0; x < width; x++, i++) {
        const left = x > 0 ? -1 : 0, right = x < width - 1 ? 1 : 0;
        const sum = amounts[i] * 4 + (amounts[i + up] + amounts[i + down] + amounts[i + left] + amounts[i + right]) * 2
          + amounts[i + up + left] + amounts[i + up + right] + amounts[i + down + left] + amounts[i + down + right];
        data[i] = Math.min(1, sum / 16 / THICKEST) * 255;
      }
    }
    this.spice.needsUpdate = true;
  }

  /** The spice glitters. */
  setTime(seconds: number): void { this.uniforms.glint.value = seconds; }

  dispose(): void {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      (this.mesh.material as THREE.Material).dispose();
      this.mesh = null;
    }
    for (const uniform of [this.uniforms.pictures, this.uniforms.painted, this.uniforms.bakedShade, this.uniforms.spice, this.uniforms.spicePicture]) {
      uniform.value?.dispose();
      uniform.value = null;
    }
    this.spice = null;
  }
}
