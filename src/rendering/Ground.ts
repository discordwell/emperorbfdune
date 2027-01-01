import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fillHoles, openMapFile, openPicture } from './original/OriginalFiles';
import { handOver, pictureArray } from './original/Shelf';
import { worldOf } from '../config/Worlds';
import { SURROUNDINGS_GLSL, setSoil, surroundings } from './Surroundings';

/**
 * The ground of a map in one draw call: the original mesh with its pictures, the light and shade that the makers baked
 * for it (texture.dat, 8 points a tile), spice, scorch marks, the shadow of the models and the shroud.
 */
const LIGHT_PER_TILE = 8;
const LIGHT_WIDTH = 2048;
const PICTURE_SIZE = 256;
/** So much spice covers the sand altogether. At the start of a battle 1.2 lie on a tile. */
const THICKEST = 1.5;

const vertexShader = /* glsl */ `
  attribute float layer;
  attribute vec3 cell;
  varying vec3 vWorld, vNormal, vPicture;
  flat varying vec3 vCell;
  void main() {
    vWorld = position;
    vNormal = normal;
    vPicture = vec3(uv, layer);
    vCell = cell;
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  ${SURROUNDINGS_GLSL}
  uniform sampler2DArray pictures;
  uniform sampler2D bakedShade, spice, spicePicture;
  uniform bool hasBakedShade;
  uniform float glint;
  // dustbowl.ini and sea.ini: seconds of the two swings, and how far they go
  const vec4 DUST_BOWL = vec4(3.0, 4.0, 0.06, 0.06), SEA = vec4(2.0, 4.0, 0.03, 0.06);
  varying vec3 vWorld, vNormal, vPicture;
  flat varying vec3 vCell; // the repetition of the picture that the triangle lies in, and whether it lies in one only

  float streaks(vec2 at) { return texture2D(spicePicture, at).a; }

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
    vec3 normal = normalize(vNormal);
    float lit = hasBakedShade ? 1.0 - texture2D(bakedShade, map).r : max(dot(normal, sunDirection), 0.0);

    // The original strews 35 thin pictures over each other on a tile
    float amount = texture2D(spice, map).r;
    float shine = 0.0;
    if (amount > 0.01) {
      vec2 at = vWorld.xz;
      float thick = streaks(at * 0.31) + streaks(at.yx * 0.23 + 0.37) + streaks(vec2(at.x + at.y, at.x - at.y) * 0.13 + 0.71) + streaks(vec2(at.x - at.y, at.x + at.y) * 0.47 + 0.19);
      float cover = 1.0 - exp(-amount * amount * (0.5 + thick * 11.0));
      vec3 dust = texture2D(spicePicture, at * 0.37, 3.0).rgb * vec3(1.05, 1.3, 1.2) * (0.85 + thick * 1.1);
      color.rgb = mix(color.rgb, dust, cover);
      vec2 grain = floor(at * 7.0);
      float dice = fract(sin(dot(grain, vec2(12.9898, 78.233))) * 43758.5453);
      shine = cover * step(0.985, dice) * max(0.0, sin(glint * 2.0 + dice * 900.0));
    }
    // Large soft patches, so that the eye does not find the repeating picture
    vec2 wide = vWorld.xz * 0.021;
    if (vCell.z > 1.5) {
      // Rock has no direction: in some places it lies a quarter turned
      float where = sin(vWorld.x * 0.23 + sin(vWorld.z * 0.19) * 2.1) + sin(vWorld.z * 0.27 + sin(vWorld.x * 0.17 + 2.0) * 2.3);
      vec3 turned = textureGrad(pictures, vec3(0.37 - spot.y, spot.x + 0.21, vPicture.z), vec2(-dx.y, dx.x), vec2(-dy.y, dy.x)).rgb;
      color.rgb = mix(color.rgb, turned, smoothstep(-0.12, 0.12, where));
    }
    float patchy = 0.5 + 0.25 * (sin(wide.x * 3.1 + sin(wide.y * 2.3) * 1.7) + sin(wide.y * 3.7 + sin(wide.x * 2.9 + 1.3) * 1.9)) * 0.5 + 0.25 * sin(wide.x * 9.7 + wide.y * 7.3 + sin(wide.y * 8.1) * 1.5) * 0.5;
    color.rgb *= 0.88 + 0.24 * patchy;
    float open = lit > 0.02 ? sunlit(vWorld, normal) : 0.0;
    vec3 light = groundAmbient + groundSun * lit * open + glows(vWorld, normal);
    color.rgb = color.rgb * light + shine * groundSun * 0.5;

    vec2 edge = smoothstep(vec2(0.0), vec2(5.0), min(vWorld.xz, mapSize - vWorld.xz));
    gl_FragColor = vec4(color.rgb * seen(vWorld) * edge.x * edge.y, 1.0);
  }
`;

/** For each corner of a triangle: which repetition of the picture the triangle lies in, and 1 if it lies in one only (2: plain rock). Below 0: ground that moves. */
function cellsOf(uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, swing: number, isRock: boolean): THREE.BufferAttribute {
  const cells = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i += 3) {
    const u = [uv.getX(i), uv.getX(i + 1), uv.getX(i + 2)], v = [uv.getY(i), uv.getY(i + 1), uv.getY(i + 2)];
    const x = Math.floor(Math.min(...u) + 0.01), y = Math.floor(Math.min(...v) + 0.01);
    const isInOne = Math.max(...u) <= x + 1.01 && Math.max(...v) <= y + 1.01;
    for (let j = 0; j < 3; j++) cells.set([x, y, swing || (isInOne ? isRock ? 2 : 1 : 0)], (i + j) * 3);
  }
  return new THREE.BufferAttribute(cells, 3);
}

/** The graphics card has the numbers now. */
function forget(this: { array: unknown }): void { this.array = null; }

/** The ground from above, one colour a tile: the mean of the pictures that lie on it, and how much sun it gets. */
function fromAbove(parts: THREE.BufferGeometry[], pictures: Uint8Array, shade: Uint8Array | null, width: number, depth: number): Float32Array {
  const size = PICTURE_SIZE * PICTURE_SIZE * 4, step = 4 * 37;
  const colors = parts.map((_, layer) => {
    const sum = [0, 0, 0];
    let count = 0;
    for (let i = layer * size; i < (layer + 1) * size; i += step, count++) for (let c = 0; c < 3; c++) sum[c] += pictures[i + c];
    return sum.map(each => each / count);
  });
  const tiles = new Float32Array(width * depth * 4), counts = new Uint8Array(width * depth);
  parts.forEach(({ attributes: { position } }, layer) => {
    for (let i = 0; i < position.count; i += 3) {
      const [ax, bx, cx] = [0, 1, 2].map(j => position.getX(i + j) / 2), [az, bz, cz] = [0, 1, 2].map(j => position.getZ(i + j) / 2);
      // Every tile whose middle lies under the triangle
      for (let tz = Math.max(0, Math.ceil(Math.min(az, bz, cz) - 0.5)); tz < depth && tz + 0.5 <= Math.max(az, bz, cz); tz++) {
        for (let tx = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)); tx < width && tx + 0.5 <= Math.max(ax, bx, cx); tx++) {
          const x = tx + 0.5, z = tz + 0.5;
          const sides = [(bx - ax) * (z - az) - (bz - az) * (x - ax), (cx - bx) * (z - bz) - (cz - bz) * (x - bx), (ax - cx) * (z - cz) - (az - cz) * (x - cx)];
          if (sides.some(side => side < -1e-4) && sides.some(side => side > 1e-4)) continue;
          const at = tz * width + tx;
          counts[at]++;
          for (let c = 0; c < 3; c++) tiles[at * 4 + c] += colors[layer][c];
        }
      }
    }
  });
  for (let tz = 0; tz < depth; tz++) for (let tx = 0; tx < width; tx++) {
    const at = tz * width + tx;
    for (let c = 0; c < 3; c++) tiles[at * 4 + c] /= counts[at] || 1;
    tiles[at * 4 + 3] = shade ? 1 - shade[(tz + 0.5) * LIGHT_PER_TILE * LIGHT_WIDTH + (tx + 0.5) * LIGHT_PER_TILE] / 255 : 0.8;
  }
  return tiles;
}

export class Ground {
  private tiles: Float32Array | null = null;
  private mesh: THREE.Mesh | null = null;
  private spice: THREE.DataTexture | null = null;
  private readonly uniforms = {
    ...surroundings,
    pictures: { value: null as THREE.Texture | null },
    bakedShade: { value: null as THREE.Texture | null },
    hasBakedShade: { value: false },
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
    const [gltf, shade] = await Promise.all([
      new GLTFLoader().loadAsync(`/assets/maps/terrain/${mapId}.terrain.glb`),
      openMapFile(mapId, 'texture.dat'),
      this.loadSpicePicture(),
    ]);
    const parts: THREE.BufferGeometry[] = [];
    const images: CanvasImageSource[] = [];
    gltf.scene.traverse(node => {
      if (!(node instanceof THREE.Mesh)) return;
      const material = node.material as THREE.MeshStandardMaterial;
      const image = material.map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
      if (!image) return;
      const geometry = (node.geometry as THREE.BufferGeometry).toNonIndexed();
      const swing = /^sea/i.test(material.name) ? -2 : /^dustbowl$/i.test(material.name) ? -1 : 0;
      const isRock = /^(systembigrock|flattoprock)$/i.test(material.name);
      geometry.setAttribute('cell', cellsOf(geometry.attributes.uv, swing, isRock));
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

    this.tiles = fromAbove(parts, data, shade, width, depth);
    if (shade) this.bakeShade(shade, width, depth);
    const geometry = mergeGeometries(parts);
    geometry.computeBoundingSphere();
    for (const attribute of Object.values(geometry.attributes)) (attribute as THREE.BufferAttribute).onUpload(forget);
    this.show(geometry, pictures);
  }

  private bakeShade(shade: Uint8Array, width: number, depth: number): void {
    const w = width * LIGHT_PER_TILE, h = depth * LIGHT_PER_TILE;
    const cut = new Uint8Array(w * h);
    for (let row = 0; row < h; row++) cut.set(shade.subarray(row * LIGHT_WIDTH, row * LIGHT_WIDTH + w), row * w);
    const texture = new THREE.DataTexture(cut, w, h, THREE.RedFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.unpackAlignment = 1;
    texture.needsUpdate = true;
    handOver(texture);
    this.uniforms.bakedShade.value?.dispose();
    this.uniforms.bakedShade.value = texture;
    this.uniforms.hasBakedShade.value = true;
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
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    this.uniforms.hasBakedShade.value = false;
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
    this.scene.add(this.mesh);
  }

  /** Red, green and blue of each tile in the light of the map, 0 to 255; null for a ground that was laid by hand. */
  overview(): Float32Array | null {
    if (!this.tiles) return null;
    const { groundAmbient: { value: ambient }, groundSun: { value: sun } } = surroundings;
    const light = [[ambient.r, sun.r], [ambient.g, sun.g], [ambient.b, sun.b]];
    return this.tiles.map((value, i) => i % 4 === 3 ? 255 : value * (light[i % 4][0] + light[i % 4][1] * this.tiles![i - i % 4 + 3]));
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
    const data = this.spice.image.data as Uint8Array;
    for (let i = 0; i < data.length; i++) data[i] = Math.min(1, amounts[i] / THICKEST) * 255;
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
    for (const uniform of [this.uniforms.pictures, this.uniforms.bakedShade, this.uniforms.spice, this.uniforms.spicePicture]) {
      uniform.value?.dispose();
      uniform.value = null;
    }
    this.spice = null;
  }
}
