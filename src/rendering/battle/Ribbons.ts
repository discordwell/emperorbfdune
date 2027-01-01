import * as THREE from 'three';
import { openPicture } from '../original/OriginalFiles';
import { SURROUNDINGS_GLSL, surroundings } from '../Surroundings';

/** Bands in the air that always show the camera their broad side: the trails of missiles, tracers, lasers, lightning. One draw call. */
const PICTURES = ['systemmissiletrail_32', '!%Laser', '!%laserorange', '!%Bluelightning_128', '!%purplelightning_128', '!%lightning_128', '!%MGBullet'] as const;
export type Band = 'trail' | 'laser' | 'orangeLaser' | 'blueLightning' | 'purpleLightning' | 'whiteLightning' | 'tracer';
/** Pictures that run from left to right; the others run from top to bottom. */
const LIES_ALONG_X = 3;
const LAYER: Record<Band, number> = { trail: 0, laser: 1, orangeLaser: 2, blueLightning: 3, purpleLightning: 4, whiteLightning: 5, tracer: 6 };
const SIZE = 128;
const MOST = 16000;
const FLOATS = 11;

export interface BandLook {
  band: Band;
  /** Half the width in world units, at the first point and at the last. */
  width: number;
  endWidth?: number;
  /** The part of the picture across the band. */
  across?: [number, number];
  /** Where in the picture the band begins and ends along its length. */
  along?: [number, number];
  color?: readonly [number, number, number];
  /** How much of it is seen at each end. */
  alpha?: [number, number];
  /** Adds light instead of covering. */
  isGlow?: boolean;
}

const side = new THREE.Vector3(), way = new THREE.Vector3(), look = new THREE.Vector3();

export class Ribbons {
  readonly mesh: THREE.Mesh;
  private readonly data = new Float32Array(MOST * FLOATS);
  private readonly index = new Uint16Array(MOST * 3);
  private readonly buffer: THREE.InterleavedBuffer;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly eye = new THREE.Vector3();
  private count = 0;
  private corners = 0;

  constructor() {
    this.buffer = new THREE.InterleavedBuffer(this.data, FLOATS);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    ([['position', 3, 0], ['picture', 4, 3], ['tint', 4, 7]] as const).forEach(([name, size, from]) => this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, size, from)));
    const index = new THREE.BufferAttribute(this.index, 1);
    index.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setIndex(index);
    const pictures = new THREE.DataArrayTexture(new Uint8Array(SIZE * SIZE * 4 * PICTURES.length), SIZE, SIZE, PICTURES.length);
    pictures.magFilter = pictures.minFilter = THREE.LinearFilter;
    pictures.wrapT = THREE.RepeatWrapping;
    this.mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      uniforms: { ...surroundings, pictures: { value: pictures } },
      vertexShader: /* glsl */ `
        attribute vec4 picture, tint;
        varying vec4 vPicture, vTint;
        varying vec3 vWorld;
        void main() {
          vWorld = position;
          vPicture = picture;
          vTint = tint;
          gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp sampler2DArray;
        ${SURROUNDINGS_GLSL}
        uniform sampler2DArray pictures;
        varying vec4 vPicture, vTint;
        varying vec3 vWorld;
        void main() {
          vec4 color = texture(pictures, vPicture.xyz) * vTint;
          color.rgb *= color.a * seen(vWorld);
          gl_FragColor = vec4(color.rgb, vPicture.w > 0.5 ? 0.0 : color.a);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.name = 'ribbons';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 6;
    this.mesh.raycast = () => {};
    void Promise.all(PICTURES.map(openPicture)).then(files => {
      const out = pictures.image.data as Uint8Array;
      files.forEach((file, layer) => {
        if (!file) return;
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
          const [u, v] = layer >= LIES_ALONG_X ? [y, x] : [x, y];
          const from = (Math.floor(v * file.height / SIZE) * file.width + Math.floor(u * file.width / SIZE)) * 4;
          out.set(file.pixels.subarray(from, from + 4), (layer * SIZE * SIZE + y * SIZE + x) * 4);
        }
      });
      pictures.needsUpdate = true;
    });
  }

  begin(camera: THREE.Camera): void {
    this.count = this.corners = 0;
    this.eye.setFromMatrixPosition(camera.matrixWorld);
  }

  /** points: x, y, z one after another. */
  add(points: ArrayLike<number>, { band, width, endWidth = width, across = [0, 1], along = [0, 1], color = [1, 1, 1], alpha = [1, 1], isGlow = band !== 'trail' }: BandLook, count = points.length / 3): void {
    if (count < 2 || this.count + count * 2 > MOST) return;
    for (let i = 0; i < count; i++) {
      const before = Math.max(0, i - 1) * 3, after = Math.min(count - 1, i + 1) * 3, at = i * 3;
      way.set(points[after] - points[before], points[after + 1] - points[before + 1], points[after + 2] - points[before + 2]);
      look.set(this.eye.x - points[at], this.eye.y - points[at + 1], this.eye.z - points[at + 2]);
      const share = i / (count - 1);
      side.crossVectors(way, look).normalize().multiplyScalar(width + (endWidth - width) * share);
      const v = along[0] + (along[1] - along[0]) * share, a = alpha[0] + (alpha[1] - alpha[0]) * share;
      for (let edge = 0; edge < 2; edge++) {
        const d = this.data, to = this.count * FLOATS, sign = edge * 2 - 1;
        d[to] = points[at] + side.x * sign; d[to + 1] = points[at + 1] + side.y * sign; d[to + 2] = points[at + 2] + side.z * sign;
        d[to + 3] = across[edge]; d[to + 4] = v; d[to + 5] = LAYER[band]; d[to + 6] = isGlow ? 1 : 0;
        d[to + 7] = color[0]; d[to + 8] = color[1]; d[to + 9] = color[2]; d[to + 10] = a;
        this.count++;
      }
      if (i > 0) {
        const last = this.count - 4, { index } = this;
        index[this.corners++] = last; index[this.corners++] = last + 1; index[this.corners++] = last + 2;
        index[this.corners++] = last + 2; index[this.corners++] = last + 1; index[this.corners++] = last + 3;
      }
    }
  }

  end(): void {
    this.geometry.setDrawRange(0, this.corners);
    this.mesh.visible = this.corners > 0;
    if (!this.corners) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * FLOATS);
    this.buffer.needsUpdate = true;
    const index = this.geometry.getIndex()!;
    index.clearUpdateRanges();
    index.addUpdateRange(0, this.corners);
    index.needsUpdate = true;
  }
}
