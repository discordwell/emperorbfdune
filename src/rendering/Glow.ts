import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { look } from './Look';
import { pass, translatePasses } from './Pass';
import { isNight } from './Surroundings';

/**
 * Light around what is really bright: flames, flashes, lamps, the sun on polished metal. The battlefield is drawn into a picture in memory,
 * what is bright in it is made soft in small, and both go onto the screen together. Where the look does without glow nothing of this runs,
 * and the battlefield is drawn onto the screen at once.
 *
 * Never by copying from the screen: when the card was behind, Chromium then showed a black picture now and then.
 */
/** The small pictures are this many times smaller than the screen. */
const SMALLER = [4, 16] as const;
/** From this brightness on something glows, by day and by night. Sunny sand stays below it, and so do pale roofs under the moon. */
const BRIGHT = { day: 0.86, night: 0.8 };
const STRENGTH = { day: 0.55, night: 1 };
/** A screen with more points than this is so dense that two samples of each are enough for its edges, and four would take half a gigabyte. */
const MANY_POINTS = 5e6;

const small = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });

export class Glow {
  private picture: THREE.WebGLRenderTarget | null = null;
  private readonly size = new THREE.Vector2();
  /** Of each size what is ready, and one for the way. */
  private readonly soft = SMALLER.map(() => [small(), small()] as const);
  private readonly quad = new FullScreenQuad();
  private readonly pick = pass({ from: { value: null }, bright: { value: 0.8 }, pixel: { value: new THREE.Vector2() } }, /* glsl */ `
    uniform sampler2D from;
    uniform float bright;
    uniform vec2 pixel;
    varying vec2 at;
    vec3 over(vec2 by) {
      vec3 color = texture2D(from, at + by * pixel).rgb;
      float light = dot(color, vec3(0.3, 0.5, 0.2));
      return color * smoothstep(bright, bright + 0.16, light);
    }
    void main() { gl_FragColor = vec4((over(vec2(-1.0)) + over(vec2(1.0, -1.0)) + over(vec2(-1.0, 1.0)) + over(vec2(1.0))) * 0.25, 1.0); }`);
  private readonly spread = pass({ from: { value: null }, stride: { value: new THREE.Vector2() } }, /* glsl */ `
    uniform sampler2D from;
    uniform vec2 stride;
    varying vec2 at;
    void main() {
      gl_FragColor = texture2D(from, at) * 0.2270 + (texture2D(from, at + stride * 1.3846) + texture2D(from, at - stride * 1.3846)) * 0.3162
        + (texture2D(from, at + stride * 3.2308) + texture2D(from, at - stride * 3.2308)) * 0.0703;
    }`);
  /** Bright places fill up and never burn out. */
  private readonly lay = pass({ from: { value: null }, wide: { value: null }, picture: { value: null }, strength: { value: 0 } }, /* glsl */ `
    uniform sampler2D from, wide, picture;
    uniform float strength;
    varying vec2 at;
    void main() {
      vec3 color = texture2D(picture, at).rgb;
      gl_FragColor = vec4(color + min((texture2D(from, at).rgb * 0.6 + texture2D(wide, at).rgb * 0.9) * strength, vec3(1.0)) * (1.0 - color), 1.0);
    }`);

  async translate(renderer: THREE.WebGLRenderer): Promise<void> { await Promise.all([translatePasses(renderer, [this.pick, this.spread]), translatePasses(renderer, [this.lay], true)]); }

  /** Where the battlefield is to be drawn now: null is the screen. */
  begin(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget | null {
    if (look.glow.value === 0 || look.fine.value < 1) { this.picture?.dispose(); return this.picture = null; }
    const { x, y } = renderer.getDrawingBufferSize(this.size);
    if (this.picture?.width !== x || this.picture.height !== y) {
      this.picture?.dispose();
      this.picture = new THREE.WebGLRenderTarget(x, y, { samples: x * y > MANY_POINTS ? 2 : 4, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' });
      // For three.js a target like that of a headset, with the numbers as the screen has them: the shaders for it are then the same as for the screen
      (this.picture as { isXRRenderTarget?: boolean }).isXRRenderTarget = true;
      SMALLER.forEach((by, i) => this.soft[i].forEach(target => target.setSize(Math.max(1, x / by | 0), Math.max(1, y / by | 0))));
    }
    return this.picture;
  }

  /** What was drawn there goes onto the screen. */
  finish(renderer: THREE.WebGLRenderer): void {
    if (!this.picture) return;
    const { texture: picture } = this.picture, { x, y } = this.size, when = isNight() ? 'night' : 'day', [near, wide] = this.soft;
    this.pick.uniforms.bright.value = BRIGHT[when];
    this.pick.uniforms.pixel.value.set(1 / x, 1 / y);
    this.run(renderer, this.pick, picture, near[0]);
    this.blur(renderer, near[0].texture, near);
    this.blur(renderer, near[0].texture, wide);
    this.blur(renderer, wide[0].texture, wide);
    this.lay.uniforms.wide.value = wide[0].texture;
    this.lay.uniforms.picture.value = picture;
    this.lay.uniforms.strength.value = STRENGTH[when] * look.glow.value;
    this.run(renderer, this.lay, near[0].texture, null);
  }

  private blur(renderer: THREE.WebGLRenderer, from: THREE.Texture, [done, onTheWay]: readonly [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]): void {
    const { stride } = this.spread.uniforms;
    stride.value.set(1 / done.width, 0);
    this.run(renderer, this.spread, from, onTheWay);
    stride.value.set(0, 1 / done.height);
    this.run(renderer, this.spread, onTheWay.texture, done);
  }

  private run(renderer: THREE.WebGLRenderer, material: THREE.ShaderMaterial, from: THREE.Texture, to: THREE.WebGLRenderTarget | null): void {
    material.uniforms.from.value = from;
    this.quad.material = material;
    renderer.setRenderTarget(to);
    this.quad.render(renderer);
  }

  dispose(): void {
    this.picture?.dispose();
    for (const pair of this.soft) for (const target of pair) target.dispose();
    for (const material of [this.pick, this.spread, this.lay]) material.dispose();
    this.quad.dispose();
  }
}
