import * as THREE from 'three';
import { openPicture } from '../original/OriginalFiles';
import { SLACK } from '../Stage';
import type { Sight } from '../Sight';
import { SURROUNDINGS_GLSL, surroundings } from '../Surroundings';

/**
 * Bands in the air that always show the camera their broad side: the trails of missiles, tracers, lasers, lightning. One draw call.
 * A piece of a band lies between two points that stand one after the other in the buffer. The card turns it to the camera and moves it on.
 */
const PICTURES = ['systemmissiletrail_32', '!%Laser', '!%laserorange', '!%Bluelightning_128', '!%purplelightning_128', '!%lightning_128', '!%MGBullet'] as const;
export type Band = 'trail' | 'laser' | 'orangeLaser' | 'blueLightning' | 'purpleLightning' | 'whiteLightning' | 'tracer';
/** Pictures that run from left to right; the others run from top to bottom. */
const LIES_ALONG_X = 3;
const LAYER: Record<Band, number> = { trail: 0, laser: 1, orangeLaser: 2, blueLightning: 3, purpleLightning: 4, whiteLightning: 5, tracer: 6 };
const SIZE = 128;
const MOST = 8000;
/** Of a point: its place and half the width there; which way the band runs, and its picture; colour; where in the picture it is, and whether the band ends here; how far it goes until the next step, and how much more is then seen of it. */
const FLOATS = 20;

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
  /** Where its points are after the next step, if they move. */
  next?: ArrayLike<number>;
  /** How much of it is seen after the next step, as a share of now. */
  fades?: number;
}

/** Common to all ribbons */
let pictures: THREE.DataArrayTexture | null = null;

function loadPictures(): THREE.DataArrayTexture {
  if (pictures) return pictures;
  const texture = pictures = new THREE.DataArrayTexture(new Uint8Array(SIZE * SIZE * 4 * PICTURES.length), SIZE, SIZE, PICTURES.length);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapT = THREE.RepeatWrapping;
  void Promise.all(PICTURES.map(openPicture)).then(files => {
    const out = texture.image.data as Uint8Array;
    files.forEach((file, layer) => {
      if (!file) return;
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        const [u, v] = layer >= LIES_ALONG_X ? [y, x] : [x, y];
        const from = (Math.floor(v * file.height / SIZE) * file.width + Math.floor(u * file.width / SIZE)) * 4;
        out.set(file.pixels.subarray(from, from + 4), (layer * SIZE * SIZE + y * SIZE + x) * 4);
      }
    });
    texture.needsUpdate = true;
  });
  return texture;
}

export class Ribbons {
  readonly mesh: THREE.Mesh;
  private readonly data = new Float32Array(MOST * FLOATS);
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private sight: Sight | null = null;
  private count = 0;

  /** `time`: how far it is between two steps. */
  constructor(time: THREE.IUniform<number>) {
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, FLOATS);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    // Across the band, and from one point to the next
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0], 3));
    this.geometry.setIndex([0, 1, 2, 2, 1, 3]);
    ['place', 'way', 'tint', 'look', 'step'].forEach((name, i) => {
      this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
      this.geometry.setAttribute(`${name}2`, new THREE.InterleavedBufferAttribute(this.buffer, 4, FLOATS + i * 4));
    });
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      uniforms: { ...surroundings, pictures: { value: loadPictures() }, time },
      vertexShader: /* glsl */ `
        attribute vec4 place, way, tint, look, step, place2, way2, tint2, look2, step2;
        uniform float time;
        varying vec4 vPicture, vTint;
        varying vec3 vWorld;
        void main() {
          if (look.w > 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          bool isFirst = position.y < 0.5;
          vec4 at = isFirst ? place : place2, on = isFirst ? step : step2, picture = isFirst ? look : look2;
          vec3 along = isFirst ? way.xyz : way2.xyz, middle = at.xyz + on.xyz * time;
          vec3 side = cross(along, cameraPosition - middle);
          float size = length(side);
          vWorld = middle + (size > 0.0 ? side / size : side) * at.w * position.x;
          vTint = isFirst ? tint : tint2;
          vTint.a = min(vTint.a + on.w * time, 1.0);
          vPicture = vec4(position.x < 0.0 ? picture.y : picture.z, picture.x, floor(way.w * 0.5), mod(way.w, 2.0));
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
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
  }

  begin(sight: Sight): void {
    this.count = 0;
    this.sight = sight;
  }

  /** points: x, y, z one after another. */
  add(points: ArrayLike<number>, { band, width, endWidth = width, across = ACROSS, along = ALONG, color = WHITE, alpha = ALL, isGlow = band !== 'trail', next = points, fades = 1 }: BandLook): void {
    const count = points.length / 3;
    if (count < 2 || this.count + count > MOST || !this.isInView(points)) return;
    const d = this.data, code = LAYER[band] * 2 + (isGlow ? 1 : 0);
    for (let i = 0, to = this.count * FLOATS; i < count; i++, to += FLOATS) {
      const before = Math.max(0, i - 1) * 3, after = Math.min(count - 1, i + 1) * 3, at = i * 3, share = i / (count - 1), seen = alpha[0] + (alpha[1] - alpha[0]) * share;
      d[to] = points[at]; d[to + 1] = points[at + 1]; d[to + 2] = points[at + 2]; d[to + 3] = width + (endWidth - width) * share;
      d[to + 4] = points[after] - points[before]; d[to + 5] = points[after + 1] - points[before + 1]; d[to + 6] = points[after + 2] - points[before + 2]; d[to + 7] = code;
      d[to + 8] = color[0]; d[to + 9] = color[1]; d[to + 10] = color[2]; d[to + 11] = seen;
      d[to + 12] = along[0] + (along[1] - along[0]) * share; d[to + 13] = across[0]; d[to + 14] = across[1]; d[to + 15] = i === count - 1 ? 1 : 0;
      d[to + 16] = next[at] - points[at]; d[to + 17] = next[at + 1] - points[at + 1]; d[to + 18] = next[at + 2] - points[at + 2]; d[to + 19] = seen * (fades - 1);
    }
    this.count += count;
  }

  /** One of its points is, or one beside it. */
  private isInView(points: ArrayLike<number>): boolean {
    const last = points.length - 3, near = SLACK + Math.hypot(points[last] - points[0], points[last + 1] - points[1], points[last + 2] - points[2]) / 2 + 1;
    for (let i = 0; i <= last; i += 12) if (this.sight!.has(points[i], points[i + 1], points[i + 2], near)) return true;
    return this.sight!.has(points[last], points[last + 1], points[last + 2], near);
  }

  end(): void {
    // The last point ends its band, and nothing stands after it
    this.geometry.instanceCount = Math.max(0, this.count - 1);
    this.mesh.visible = this.count > 1;
    if (!this.count) return;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * FLOATS);
    this.buffer.needsUpdate = true;
  }
}
const ACROSS: [number, number] = [0, 1], ALONG: [number, number] = [0, 1], ALL: [number, number] = [1, 1], WHITE = [1, 1, 1] as const;
