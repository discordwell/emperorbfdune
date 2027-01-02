import * as THREE from 'three';
import { grain, Grain } from '../ground/Grain';
import { look } from '../Look';
import { solids, SURROUNDINGS_GLSL, surroundings } from '../Surroundings';

/**
 * Dust, standing smoke and clods of the rich look: soft bodies of noise that hang in the air for seconds, lit from the side of the sun and by
 * fires and shots. Each is written once, when it is born; the graphics card works out from the time where it has gone and how large it
 * is, so a cloud costs the script nothing while it lives. All are one draw call, and their shade on the ground a second one.
 */
export const enum Puff { Dust, Clod, Smoke }

export interface Cast {
  /** Dust: y is how high over the ground. Else in the world. */
  x: number; y: number; z: number;
  /** World units a second at first; the air takes them away, at `drag` a second. */
  vx?: number; vy?: number; vz?: number; drag?: number;
  /** Seconds. A clod lies on the ground from `lands` on. */
  life: number; lands?: number;
  /** Half the width in world units, at first and at last */
  size: number; grows: number;
  alpha: number;
  /** Dust: of the colour of the ground there. Else its own. */
  color?: readonly [number, number, number];
  /** World units a second that it climbs all the time, and the share of the wind that it takes */
  climbs?: number; drifts?: number;
  /** Light of its own from fire, which goes out soon */
  heat?: number;
}

/** So many of each there are at once. In the order in which they are drawn: who looks from above has smoke before dust. */
const ROOM: Record<Puff, number> = { [Puff.Dust]: 420, [Puff.Clod]: 160, [Puff.Smoke]: 260 };
const FIRST: Record<Puff, number> = { [Puff.Dust]: 0, [Puff.Clod]: ROOM[Puff.Dust], [Puff.Smoke]: ROOM[Puff.Dust] + ROOM[Puff.Clod] };
const ALL = ROOM[Puff.Dust] + ROOM[Puff.Clod] + ROOM[Puff.Smoke];
/** The share of them on a machine that draws the look with `fine` 0, 1 and 2 */
const SHARES = [0.25, 0.55, 1];
const FLOATS = 20;
/** World units a second of dust in the wind; smoke higher up goes faster. */
const WIND_SPEED = 1.5;
export const GRAVITY = 15;

export const vertexShader = /* glsl */ `
  attribute vec4 place, way, form, tint, more; // place and birth; way and life; sizes, strength, kind; colour and climb (or when it lands); drag, drift, heat, chance
  ${SURROUNDINGS_GLSL}
  uniform float now;
  uniform sampler2D tones;
  uniform vec4 soil;
  varying vec2 vCorner, vPlane, vSunward;
  varying vec3 vTone, vShine, vWorld;
  varying vec4 vBody; // strength, age as a share of its life, heat, depth
  flat varying float vKind;

  void main() {
    float age = now - place.w, share = age / way.w;
    if (age < 0.0 || share >= 1.0 || lookAir <= 0.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
    bool isDust = form.w < 0.5, isClod = form.w > 0.5 && form.w < 1.5;
    float size = mix(form.x, form.y, (1.0 - exp(-2.4 * share)) / 0.9093);
    vec3 at = place.xyz;
    if (isClod) {
      float flown = min(age, tint.w);
      at += way.xyz * flown - vec3(0.0, ${(GRAVITY / 2).toFixed(2)} * flown * flown, 0.0);
    } else {
      float gone = (1.0 - exp(-more.x * age)) / more.x;
      at += way.xyz * gone + vec3(0.0, tint.w * age, 0.0);
      at.xz += wind.xy * (age - gone) * more.y * ${WIND_SPEED.toFixed(2)};
      if (isDust) at.y += textureLod(airLand, at.xz / mapSize, 0.0).r + size * 0.4;
    }
    vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    #ifdef SHADE
      // Where the sun would throw it
      float ground = textureLod(airLand, at.xz / mapSize, 0.0).r;
      vec2 off = sunDirection.xz / max(sunDirection.y, 0.35) * max(at.y - ground, 0.0);
      vWorld = vec3(at.x - off.x + position.x * size * 1.1, 0.0, at.z - off.y + position.y * size * 1.1);
      vWorld.y = textureLod(airLand, vWorld.xz / mapSize, 0.0).r + 0.12;
      vPlane = vWorld.xz;
    #else
      vWorld = at + right * position.x * size + up * position.y * size * (isDust ? 0.78 : 1.0);
      vPlane = isClod ? vec2(more.w, fract(more.w * 7.0)) : vec2(dot(vWorld, right), dot(vWorld, up)) - vec2(dot(vec3(wind.x, 0.0, wind.y), right), dot(vec3(wind.x, 0.0, wind.y), up)) * now * ${WIND_SPEED.toFixed(2)} * more.y - vec2(0.0, isDust ? 0.0 : tint.w * now * 0.75);
    #endif
    vCorner = position.xy;
    vSunward = vec2(dot(sunDirection, right), dot(sunDirection, up));
    vKind = form.w;
    vTone = tint.rgb;
    if (form.w < 1.5) {
      vec3 bare = textureLod(tones, at.xz / mapSize, isClod ? 0.0 : 1.5).rgb;
      vTone *= isClod ? bare * 0.55 : mix(vec3(dot(bare, vec3(0.3, 0.55, 0.15))), bare, 0.65) * 0.8 + 0.27;
      if (isDust && soil.a > 0.0) vTone = mix(vTone, soil.rgb * max(vTone.r, max(vTone.g, vTone.b)), 0.5);
    }
    // Smoke is black over the fire and grey higher up, where the sun gets into it
    else vTone += 0.24 * share;
    vShine = shoneOn(at, size);
    float fades = isClod ? 1.0 - smoothstep(0.8, 1.0, share) : smoothstep(0.0, isDust ? 0.07 : 0.1, share) * pow(1.0 - share, isDust ? 1.25 : 1.1);
    vec2 edge = smoothstep(vec2(0.0), vec2(6.0), min(at.xz, mapSize - at.xz)); // over the black beyond the map nothing hangs
    vBody = vec4(form.z * fades * seen(at) * edge.x * edge.y, share, more.z * exp(-age * 2.2), -(viewMatrix * vec4(vWorld, 1.0)).z);
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
    // It would lose its lower half in the ground: that half is drawn as if it stood on it
    vec3 back = normalize(cameraPosition - vWorld);
    #ifdef SHADE
      vec3 near = vWorld + back * 0.8;
    #else
      vec3 near = vWorld + back * (isClod ? 0.2 : size * 0.6 + max(at.y - vWorld.y, 0.0) / max(back.y, 0.3));
    #endif
    vec4 front = projectionMatrix * viewMatrix * vec4(near, 1.0);
    gl_Position.z = front.z / front.w * gl_Position.w;
  }
`;

export const fragmentShader = /* glsl */ `
  precision highp sampler2DArray;
  ${SURROUNDINGS_GLSL}
  uniform sampler2DArray grain;
  uniform highp sampler2D solids;
  uniform vec2 pixel, lens;
  varying vec2 vCorner, vPlane, vSunward;
  varying vec3 vTone, vShine, vWorld;
  varying vec4 vBody;
  flat varying float vKind;
  float far(float depth) { return lens.x * lens.y / (lens.y - depth * (lens.y - lens.x)); }

  void main() {
    float out2 = dot(vCorner, vCorner);
    if (out2 > 1.0) discard;
    #ifdef SHADE
      float torn = texture(grain, vec3(vPlane / 12.0, ${Grain.Noise}.0), 1.0).b;
      // Only of the sun's light: what lamps and fires light up stays bright
      float dark = vBody.x * smoothstep(0.0, 1.0, (1.0 - out2) * (0.6 + torn)) * 0.3 * (1.0 - min(vShine.g * 9.0, 1.0));
      gl_FragColor = vec4(groundTone * groundAmbient * 0.25 * dark, dark);
    #else
    if (vKind > 0.5 && vKind < 1.5) {
      // A lump of earth, no two alike
      float turn = atan(vCorner.y, vCorner.x) + vPlane.x * 9.0, lit = 0.35 + 0.7 * dot(vCorner, normalize(vSunward + 1e-4));
      float solid = smoothstep(0.0, 0.2, 0.72 + 0.16 * sin(turn * 2.0) + 0.12 * sin(turn * 3.0 + vPlane.y * 7.0) - sqrt(out2)) * vBody.x;
      gl_FragColor = vec4(vTone * (groundAmbient + groundSun * max(lit, 0.0) + vShine) * solid, solid);
      return;
    }
    // All clouds have the same noise, so that they become one mass and not a heap of discs; how it changes towards the sun is their form
    vec2 spot = vPlane / 15.0;
    vec4 rough = texture(grain, vec3(spot, ${Grain.Noise}.0), 1.2), further = texture(grain, vec3(spot + vSunward * 0.045, ${Grain.Noise}.0), 2.0);
    float inside = 1.0 - out2, alpha = vBody.x * smoothstep(0.0, 0.9, inside * (1.0 + (rough.b - 0.5) * 1.1 + (rough.r - 0.5) * 1.5));
    if (alpha < 0.004) discard;
    float lit = clamp(0.8 + dot(vCorner, vSunward) * 0.42 + ((rough.r - further.r) * 1.1 + (rough.b - further.b) * 0.6) * (1.0 - 0.7 * vBody.y), 0.2, 1.35);
    vec3 day = groundAmbient * 1.3 + groundSun * lit;
    // Paler than the ground, which has all of the colour of sun and moon
    day = mix(day, vec3(dot(day, vec3(0.35, 0.5, 0.15))), 0.28) * (groundSun.b > groundSun.r ? 0.82 : 1.0);
    vec3 color = vTone * (day + vShine * (0.55 + 0.45 * lit));
    // Fire inside of it shows where it is thin and below
    color += vBody.z * vec3(1.0, 0.42, 0.1) * clamp(0.75 - vCorner.y * 0.5 + (rough.a - 0.5) * 1.6, 0.0, 1.6);
    // A unit in it is seen much better than the ground: only what stands far behind vanishes
    if (lens.x > 0.0) {
      float there = texture2D(solids, gl_FragCoord.xy * pixel).r;
      if (there < 1.0) alpha *= vKind > 1.5 ? 0.28 + 0.6 * smoothstep(1.0, 7.0, far(there) - vBody.w) : 0.14 + 0.42 * smoothstep(1.5, 9.0, far(there) - vBody.w);
    } else alpha *= 0.7;
    gl_FragColor = vec4(color * alpha, alpha);
    gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0 * smoothstep(0.0, 0.05, alpha);
    #endif
  }
`;

export class Puffs {
  readonly mesh: THREE.Mesh;
  readonly shade: THREE.Mesh;
  private readonly data = new Float32Array(ALL * FLOATS);
  private readonly buffer = new THREE.InstancedInterleavedBuffer(this.data, FLOATS);
  private readonly now = { value: 0 };
  private readonly next: Record<Puff, number> = { [Puff.Dust]: 0, [Puff.Clod]: 0, [Puff.Smoke]: 0 };
  /** When each is gone, and the last of all */
  private readonly ends = new Float32Array(ALL);
  private last = 0;
  private readonly crowds: Record<Puff, number> = { [Puff.Dust]: 0, [Puff.Clod]: 0, [Puff.Smoke]: 0 };

  constructor(tones: { value: THREE.Texture }) {
    const geometry = new THREE.InstancedBufferGeometry();
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    ['place', 'way', 'form', 'tint', 'more'].forEach((name, i) => geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4)));
    geometry.instanceCount = ALL;
    const make = (order: number, defines: Record<string, number>): THREE.Mesh => {
      const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        uniforms: { ...surroundings, ...solids, grain, tones, now: this.now }, vertexShader, fragmentShader, defines, transparent: true, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      }));
      mesh.name = 'air';
      mesh.frustumCulled = mesh.matrixAutoUpdate = mesh.visible = false;
      mesh.renderOrder = order;
      mesh.raycast = () => {};
      return mesh;
    };
    this.mesh = make(4.5, {});
    this.shade = make(4, { SHADE: 1 });
  }

  /** So many of them can be there at once on this machine. */
  room(kind: Puff): number { return Math.round(ROOM[kind] * SHARES[look.fine.value]); }

  /** How much of the room was taken at the last picture, 0 to 1 */
  crowd(kind: Puff): number { return this.crowds[kind]; }

  /** Another one, in the place of one that is gone. When there is none, nothing: who vanished before his time would be seen to. */
  cast(kind: Puff, { x, y, z, vx = 0, vy = 0, vz = 0, drag = 1.6, life, lands = 0, size, grows, alpha, color = [1, 1, 1], climbs = 0, drifts = 1, heat = 0 }: Cast): void {
    const room = this.room(kind), first = FIRST[kind], now = this.now.value, d = this.data;
    let tried = 0, place = this.next[kind] % room;
    while (this.ends[first + place] > now) { if (++tried >= room) return; place = (place + 1) % room; }
    this.next[kind] = place + 1;
    const index = first + place, at = index * FLOATS;
    this.ends[index] = now + life;
    this.last = Math.max(this.last, now + life);
    d[at] = x; d[at + 1] = y; d[at + 2] = z; d[at + 3] = now;
    d[at + 4] = vx; d[at + 5] = vy; d[at + 6] = vz; d[at + 7] = life;
    d[at + 8] = size; d[at + 9] = grows; d[at + 10] = alpha; d[at + 11] = kind;
    d[at + 12] = color[0]; d[at + 13] = color[1]; d[at + 14] = color[2]; d[at + 15] = kind === Puff.Clod ? lands : climbs;
    d[at + 16] = drag; d[at + 17] = drifts; d[at + 18] = heat; d[at + 19] = Math.random();
    this.buffer.addUpdateRange(at, FLOATS);
    this.buffer.needsUpdate = true;
  }

  /** seconds of the battle, which stand still in a pause. */
  frame(seconds: number): void {
    // A battle that is loaded again begins at another time
    if (seconds < this.now.value - 1) { this.ends.fill(0); this.last = 0; }
    this.now.value = seconds;
    for (const kind of [Puff.Dust, Puff.Clod, Puff.Smoke]) {
      let count = 0;
      for (let i = FIRST[kind], end = i + ROOM[kind]; i < end; i++) if (this.ends[i] > seconds) count++;
      this.crowds[kind] = Math.min(1, count / this.room(kind));
    }
    this.mesh.visible = look.air.value > 0 && seconds < this.last;
    this.shade.visible = this.mesh.visible && look.fine.value > 1;
  }
}
