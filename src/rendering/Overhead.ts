import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { look } from './Look';
import { pass, translatePasses } from './Pass';
import { surroundings } from './Surroundings';

/**
 * The battlefield from straight above: for each spot whether something stands there, from which height to which. Made soft, it says
 * how much of the sky a place near by sees, and where it sees little it is darker: under a tank, at the foot of a wall, between
 * two houses. It belongs to the ground and not to the picture, so nothing of it swims when the view moves.
 */
const POINTS = 1024, SOFT = 512, WIDE = 128;
/** World units that the soft map reaches past a wall, and the wide one. */
const SOFT_REACH = 0.34, WIDE_REACH = 1.5;
/** The map is 64, 90, 128 ... world units wide. */
const STEPS = 2;

const half = (size: number, filter: THREE.MagnificationTextureFilter): THREE.WebGLRenderTarget =>
  new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: filter, minFilter: filter });

export class Overhead {
  private readonly points = half(POINTS, THREE.NearestFilter);
  /** What is ready lies in the first, the second is for the way. */
  private readonly soft = [half(SOFT, THREE.LinearFilter), half(SOFT, THREE.LinearFilter)] as const;
  private readonly wide = [half(WIDE, THREE.LinearFilter), half(WIDE, THREE.LinearFilter)] as const;
  private readonly quad = new FullScreenQuad();
  private readonly camera = new THREE.OrthographicCamera();
  private size = 0;
  /** For each spot how much of it is covered, and that times both heights: what lies between two spots may be taken from both. */
  private readonly gather = pass({ from: { value: null } }, /* glsl */ `
    uniform sampler2D from;
    void main() {
      ivec2 first = ivec2(gl_FragCoord.xy) * 2;
      vec3 sum = vec3(0.0);
      for (int i = 0; i < 4; i++) {
        vec2 heights = texelFetch(from, first + ivec2(i & 1, i >> 1), 0).rg;
        if (heights.x > 0.0) sum += vec3(0.25, 0.25 * heights);
      }
      gl_FragColor = vec4(sum, 1.0);
    }`);
  private readonly spread = pass({ from: { value: null }, stride: { value: new THREE.Vector2() } }, /* glsl */ `
    uniform sampler2D from;
    uniform vec2 stride;
    varying vec2 at;
    void main() {
      gl_FragColor = texture2D(from, at) * 0.375 + (texture2D(from, at + stride) + texture2D(from, at - stride)) * 0.25
        + (texture2D(from, at + stride * 2.0) + texture2D(from, at - stride * 2.0)) * 0.0625;
    }`);

  constructor() {
    surroundings.overheadSoft.value = this.soft[0].texture;
    surroundings.overheadWide.value = this.wide[0].texture;
  }

  translate(renderer: THREE.WebGLRenderer): Promise<void> { return translatePasses(renderer, [this.gather, this.spread]); }

  /** `scene`: Stage.overhead. `boxNow` holds what is in the picture, and `height` is that of its middle. */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, boxNow: () => THREE.Box3, height: number): void {
    const { value: place } = surroundings.overhead;
    place.z = 0;
    if (look.better.value === 0 || look.fine.value < 1 || !canDraw(renderer)) return;
    const { min, max } = boxNow();
    const needed = Math.max(max.x - min.x, max.z - min.z) + 2 * WIDE_REACH;
    // Kept while it is not much too large: where the view needs now a little more and now less, the shade would tremble
    if (needed > this.size || needed < this.size * 0.6) this.size = 2 ** (Math.ceil(Math.log2(needed) * STEPS) / STEPS);
    const { size } = this;
    // In steps of the coarsest map, so that every edge lies between the same points while the view moves
    const step = size / WIDE, corner = (a: number, b: number): number => Math.round(((a + b) / 2 - size / 2) / step) * step;
    place.set(corner(min.x, max.x), corner(min.z, max.z), 1 / size, Math.round(height));
    renderer.setRenderTarget(this.points);
    renderer.render(scene, this.camera);
    this.run(renderer, this.gather, this.points, this.soft[0]);
    this.blur(renderer, this.soft[0], this.soft, SOFT_REACH / size);
    // In two steps, each so short that one does not see the five places it takes from
    this.blur(renderer, this.soft[0], this.wide, WIDE_REACH * 0.5 / size);
    this.blur(renderer, this.wide[0], this.wide, WIDE_REACH * 0.87 / size);
  }

  private blur(renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, [done, onTheWay]: readonly [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget], reach: number): void {
    const { stride } = this.spread.uniforms;
    stride.value.set(reach, 0);
    this.run(renderer, this.spread, from, onTheWay);
    stride.value.set(0, reach);
    this.run(renderer, this.spread, onTheWay, done);
  }

  private run(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget): void {
    material.uniforms.from.value = from.texture;
    this.quad.material = material;
    renderer.setRenderTarget(to);
    this.quad.render(renderer);
  }

  dispose(): void {
    for (const target of [this.points, ...this.soft, ...this.wide]) target.dispose();
    this.gather.dispose();
    this.spread.dispose();
    this.quad.dispose();
  }
}

/** Nearly all cards draw into half numbers; the others do without this shade. */
const canDraw = ({ extensions }: THREE.WebGLRenderer): boolean => extensions.has('EXT_color_buffer_float') || extensions.has('EXT_color_buffer_half_float');
