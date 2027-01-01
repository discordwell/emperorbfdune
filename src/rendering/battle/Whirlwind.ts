import * as THREE from 'three';
import { SURROUNDINGS_GLSL, surroundings } from '../Surroundings';

/**
 * The funnel of a whirlwind: sand that turns and climbs, thick at the foot, wider and thinner above, without an edge
 * anywhere. Three skins inside each other for each, all in one draw call.
 */
const MOST = 8, SKINS = [1, 0.72, 0.42];
/** In world units. The original's reaches past the camera, and then its sides are straight lines through the picture. */
export const WHIRL_HEIGHT = 19;

/** Where the middle of the funnel is at a height between 0 and 1, and how wide it is; the same as in the shader. */
export function funnel(share: number, seconds: number, seed: number, out: { x: number; z: number; radius: number }): typeof out {
  const bend = share * share * 2.6 + share * 0.5;
  out.x = Math.sin(seconds * 1.1 + share * 3.1 + seed) * bend;
  out.z = Math.cos(seconds * 0.83 + share * 2.3 + seed * 1.7) * bend;
  out.radius = 1.3 + 1.5 * Math.exp(-share * 14) + 6.6 * share ** 1.6;
  return out;
}

export class Whirlwind {
  readonly mesh: THREE.Mesh;
  private readonly places: THREE.InstancedBufferAttribute;
  private readonly looks: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly time = { value: 0 };
  private count = 0;

  constructor() {
    const form = new THREE.CylinderGeometry(1, 1, 1, 44, 26, true);
    this.geometry.setIndex(form.getIndex());
    this.geometry.setAttribute('position', form.getAttribute('position'));
    this.geometry.setAttribute('uv', form.getAttribute('uv'));
    const numbers = (): THREE.InstancedBufferAttribute => new THREE.InstancedBufferAttribute(new Float32Array(MOST * SKINS.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('place', this.places = numbers());
    this.geometry.setAttribute('look', this.looks = numbers());
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, new THREE.ShaderMaterial({
      uniforms: { ...surroundings, time: this.time },
      vertexShader: /* glsl */ `
        attribute vec4 place, look; // where its foot is and how strong; seed and share of the width
        uniform float time;
        varying vec3 vWorld, vOut;
        varying vec2 vAt;
        varying vec3 vLook;
        void main() {
          float share = uv.y, seed = look.x;
          float bend = share * share * 2.6 + share * 0.5;
          vec2 middle = vec2(sin(time * 1.1 + share * 3.1 + seed), cos(time * 0.83 + share * 2.3 + seed * 1.7)) * bend;
          float angle = uv.x * 6.2831853;
          float radius = (1.3 + 1.5 * exp(-share * 14.0) + 6.6 * pow(share, 1.6)) * look.y;
          radius *= 1.0 + 0.12 * sin(angle * 3.0 - time * 7.0 + share * 9.0) + 0.07 * sin(angle * 5.0 - time * 11.0 - share * 14.0);
          vOut = vec3(sin(angle), 0.0, cos(angle));
          vWorld = place.xyz + vec3(middle.x, share * ${WHIRL_HEIGHT.toFixed(1)}, middle.y) + vOut * radius;
          vAt = vec2(uv.x, share);
          vLook = vec3(place.w, seed, look.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${SURROUNDINGS_GLSL}
        uniform float time;
        varying vec3 vWorld, vOut;
        varying vec2 vAt;
        varying vec3 vLook;
        float dot2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        // Clouds that close round the funnel: 'round' of them side by side
        float cloud(vec2 p, float round) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float left = mod(i.x, round), right = mod(i.x + 1.0, round);
          return mix(mix(dot2(vec2(left, i.y)), dot2(vec2(right, i.y)), f.x), mix(dot2(vec2(left, i.y + 1.0)), dot2(vec2(right, i.y + 1.0)), f.x), f.y);
        }
        void main() {
          float u = vAt.x, share = vAt.y, seed = vLook.y + vLook.z * 9.0;
          // It turns fast at the foot and slowly above; its bands climb
          float turned = u - time * (0.95 - 0.5 * vLook.z) + share * 1.3;
          float bands = cloud(vec2(turned * 5.0, share * 11.0 - time * 1.6 + seed), 5.0) * 0.5
            + cloud(vec2(turned * 11.0, share * 24.0 - time * 2.6 + seed), 11.0) * 0.32
            + cloud(vec2(turned * 23.0, share * 46.0 - time * 3.6 + seed), 23.0) * 0.18;
          float facing = abs(dot(normalize(vOut), normalize(vec3(cameraPosition.x - vWorld.x, 0.0, cameraPosition.z - vWorld.z))));
          float cover = smoothstep(0.24, 0.78, bands) * smoothstep(0.02, 0.85, facing);
          cover *= smoothstep(0.0, 0.05, share) * pow(1.0 - share, 1.25) * (1.0 - smoothstep(0.55, 1.0, share));
          cover *= 1.15 * vLook.x * smoothstep(5.0, 20.0, distance(cameraPosition, vWorld));
          vec3 light = groundAmbient + groundSun * 0.85;
          light = mix(light, vec3(dot(light, vec3(0.35, 0.45, 0.2))), 0.35);
          vec3 color = light * vec3(0.98, 0.84, 0.68) * (0.45 + 0.9 * bands) + glows(vWorld, vOut) * 0.5;
          cover = clamp(cover, 0.0, 0.92);
          gl_FragColor = vec4(color * cover * seen(vWorld), cover);
        }`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 4;
    this.mesh.raycast = () => {};
  }

  begin(seconds: number): void { this.time.value = seconds; this.count = 0; }

  add(x: number, y: number, z: number, strength: number, seed: number): void {
    for (const width of SKINS) {
      if (this.count >= MOST * SKINS.length) return;
      this.places.setXYZW(this.count, x, y, z, strength);
      this.looks.setXYZW(this.count++, seed, width, 0, 0);
    }
  }

  end(): void {
    this.geometry.instanceCount = this.count;
    this.places.needsUpdate = this.looks.needsUpdate = this.count > 0;
  }
}
