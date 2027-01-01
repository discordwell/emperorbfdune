import * as THREE from 'three';
import type { Emitter } from './original/FxData';
import { MODEL_SCALE } from './original/OriginalModel';
import type { Picture, Sprites } from './Sprites';

/**
 * Smoke, sparks, flames and dust as the original's emitters describe them. Time runs in frames, 25 a second.
 * There are thousands of them at once, so their numbers lie side by side in one array and not in objects.
 */
const enum At { X, Y, Z, Vx, Vy, Vz, Age, Life, Size, R, G, B, A, Count }

const MOST = 4000;
/** From here on long-lived smoke is thinned, so that there is always room for the next explosion. */
const MANY = 1800;
const DUST: Partial<Emitter> = { texture: '!@sdust', pictures: 11, alpha: 120, speedMore: 1, gravity: 0.01, colorStep: [0, 0, 0, -3], colorEvery: 1, grow: 1.035, growEvery: 1 };
const GAS: Partial<Emitter> = { color: [70, 235, 60], alpha: 150, texture: '!@sm', pictures: 11, colorStep: [0, -2, 0, -4], colorEvery: 1, grow: 1.03, growEvery: 1 };
const GAS_CLOUD: Partial<Emitter> = { ...GAS, mode: 'cone', cone: -3, life: 24, lifeMore: 16, speed: 1.2, speedMore: 1.6, gravity: -0.02, attached: false };
/** Ticks until a cloud of dust has its full strength; at once it would be a white clod. */
const DUST_RISES = 6;
/** Life, in ticks, of smoke that stands over a vent */
const VENT = 150;
/** How bright the clouds of one emitter together become; they never lie all on one spot */
const VENT_LIGHT = 3.6, VAPOUR_LIGHT = 3;
const white = new THREE.Color(1, 1, 1);
const way = new THREE.Vector3();
const spot = new THREE.Vector3();
const axis = new THREE.Vector3();

export class Particles {
  private readonly numbers = new Float32Array(MOST * At.Count);
  private readonly emitters: Emitter[] = [];
  /** Null until it is loaded. */
  private readonly pictures: (Picture | null)[] = [];
  /** For those that stay with a node that moves. */
  private readonly follows: (((out: THREE.Vector3) => boolean) | null)[] = [];
  private readonly soft = new WeakMap<Emitter, Emitter>();

  constructor(private readonly sprites: Sprites) {}

  get count(): number { return this.emitters.length; }

  /** One time of an emitter. place is the node in the world; follow gives the node's place later for what stays at it. */
  burst(given: Emitter, place: THREE.Matrix4, follow: ((out: THREE.Vector3) => boolean) | null = null, house: THREE.Color = white): void {
    const emitter = this.soft.get(given) ?? this.soften(given);
    const crowd = this.count;
    if (crowd > MANY && !emitter.attached && emitter.life > 8 && Math.random() < (crowd - MANY) / (MOST - MANY)) return;
    const picture = this.sprites.picture(emitter.texture, emitter.pictures);
    spot.setFromMatrixPosition(place);
    const tint = emitter.texture.includes('=') ? house : white;
    // A node's own way is its -z side, like the front of the models.
    axis.set(place.elements[8], place.elements[9], place.elements[10]).normalize().negate();
    for (let i = 0; i < emitter.count && this.count < MOST; i++) {
      if (emitter.mode === 'up') {
        way.set(0, 1, 0);
        // Several at once would lie on top of each other.
        if (emitter.count > 1) { const angle = Math.random() * Math.PI * 2, out = (1 - 1 / emitter.count) * Math.random(); way.x = Math.cos(angle) * out; way.z = Math.sin(angle) * out; }
      }
      else if (emitter.mode === 'node') way.copy(axis);
      else if (emitter.cone < 0) way.randomDirection();
      else {
        const spread = Math.tan(Math.min(80, emitter.cone) * Math.PI / 180);
        way.randomDirection().multiplyScalar(spread * Math.random()).add(axis).normalize();
      }
      const speed = (emitter.speed + Math.random() * emitter.speedMore) * MODEL_SCALE;
      const n = this.numbers, at = this.count * At.Count;
      n[at + At.X] = spot.x; n[at + At.Y] = spot.y; n[at + At.Z] = spot.z;
      n[at + At.Vx] = way.x * speed; n[at + At.Vy] = way.y * speed; n[at + At.Vz] = way.z * speed;
      n[at + At.Age] = 0;
      n[at + At.Life] = Math.max(1, emitter.life + Math.random() * emitter.lifeMore);
      // Lamps smaller than their makers' number: on today's sharp screens they looked like targets
      n[at + At.Size] = emitter.size * MODEL_SCALE / 2 * (emitter.attached && emitter.pictures === 1 ? 0.6 : 1);
      n[at + At.R] = emitter.color[0] / 255 * tint.r; n[at + At.G] = emitter.color[1] / 255 * tint.g; n[at + At.B] = emitter.color[2] / 255 * tint.b;
      n[at + At.A] = startAlpha(emitter);
      this.emitters.push(emitter);
      this.pictures.push(picture);
      this.follows.push(emitter.attached ? follow : null);
    }
  }

  /** Three kinds of clouds the makers drew as hard pictures, which on today's sharp screens look cut out. The rows of soft ones take their place. */
  private soften(given: Emitter): Emitter {
    const { texture, pictures, count, growEvery, colorEvery, color, attached, size } = given;
    let emitter = given;
    // The sand under the walkers' feet and round a new Construction Yard: one lump that neither grows nor fades.
    if (pictures === 1 && !growEvery && !colorEvery && /sandy?$/i.test(texture)) emitter = { ...given, ...DUST, count: Math.min(5, count), size: size * 1.3 };
    // The Deviator's gas is an explosion in plain green: behind its rocket, and thirty times on the same spot where that lands.
    else if (color[1] > 0 && !color[0] && !color[2] && /sess|cexp/i.test(texture)) emitter = attached ? { ...given, ...GAS_CLOUD, size: size * 0.3 } : { ...given, ...GAS, size: size * 1.5 };
    // The vapour of a carryall, which circles over its refinery all day, and smoke that stands over a vent for eight seconds: clouds
    // that add their light. At full strength a carryall drags a white blot behind it, and a whole hall turned white.
    else if (texture === '!sm' && (color[0] === 177 || given.life >= VENT)) emitter = shareLight(given, color[0] === 177 ? VAPOUR_LIGHT : VENT_LIGHT);
    this.soft.set(given, emitter);
    return emitter;
  }

  tick(): void {
    const { numbers: n, emitters, pictures, follows } = this;
    let kept = 0;
    for (let i = 0; i < emitters.length; i++) {
      const at = i * At.Count, emitter = emitters[i], follow = follows[i];
      const age = ++n[at + At.Age];
      if (age >= n[at + At.Life]) continue;
      if (follow) {
        if (!follow(spot)) continue;
        n[at + At.X] = spot.x; n[at + At.Y] = spot.y; n[at + At.Z] = spot.z;
      } else {
        n[at + At.X] += n[at + At.Vx]; n[at + At.Y] += n[at + At.Vy]; n[at + At.Z] += n[at + At.Vz];
        n[at + At.Vy] -= emitter.gravity * MODEL_SCALE;
      }
      const { colorEvery, growEvery } = emitter;
      if (colorEvery && age % colorEvery === 0) {
        const step = emitter.colorStep;
        n[at + At.R] = clamp(n[at + At.R] + step[0] / 255); n[at + At.G] = clamp(n[at + At.G] + step[1] / 255); n[at + At.B] = clamp(n[at + At.B] + step[2] / 255);
        if (emitter.alpha > 0 || step[3] > 0) n[at + At.A] = clamp(n[at + At.A] + step[3] / 255);
      }
      if (growEvery && age % growEvery === 0) n[at + At.Size] *= emitter.grow;
      if (kept !== i) {
        n.copyWithin(kept * At.Count, at, at + At.Count);
        emitters[kept] = emitter; pictures[kept] = pictures[i]; follows[kept] = follow;
      }
      kept++;
    }
    emitters.length = pictures.length = follows.length = kept;
  }

  /** alpha: how far the time is into the next frame. */
  draw(alpha: number): void {
    const { numbers: n, emitters, pictures, follows, sprites } = this;
    for (let i = 0; i < emitters.length; i++) {
      const at = i * At.Count, emitter = emitters[i], follow = follows[i], size = n[at + At.Size];
      const picture = pictures[i] ??= sprites.picture(emitter.texture, emitter.pictures);
      if (!picture || !sprites.isInView(n[at], n[at + At.Y], n[at + At.Z], size * 1.5 + 4)) continue;
      const age = n[at + At.Age] + alpha, a = n[at + At.A];
      const index = Math.min(emitter.pictures - 1, Math.floor(age / n[at + At.Life] * emitter.pictures));
      const on = follow ? 0 : alpha;
      if (follow?.(spot)) { n[at + At.X] = spot.x; n[at + At.Y] = spot.y; n[at + At.Z] = spot.z; }
      sprites.addCloud(
        n[at + At.X] + n[at + At.Vx] * on, n[at + At.Y] + n[at + At.Vy] * on, n[at + At.Z] + n[at + At.Vz] * on, size,
        n[at + At.R], n[at + At.G], n[at + At.B], picture.isSand ? a * Math.min(1, age / DUST_RISES) : a, picture, index,
      );
    }
  }

  clear(): void { this.emitters.length = this.pictures.length = this.follows.length = 0; }
}

/** Light-adding pictures take their strength from their colour alone: each cloud gets its part of the light, and fades to nothing. */
function shareLight(given: Emitter, all: number): Emitter {
  const overlap = given.count * (given.life + given.lifeMore / 2) / Math.max(1, given.interval + given.intervalMore / 2), light = Math.min(1, all / overlap);
  const [r, g, b] = given.color.map(part => part * light), every = Math.max(1, Math.round(given.life / 20));
  const fades = (part: number): number => -part * every / given.life;
  return { ...given, color: [r, g, b], colorStep: [fades(r), fades(g), fades(b), 0], colorEvery: every };
}

/** The makers left 0 where they did not care: such smoke is seen whole. */
const startAlpha = ({ alpha, colorStep }: Emitter): number => alpha === 0 && colorStep[3] <= 0 ? 1 : alpha / 255;
const clamp = (value: number): number => value < 0 ? 0 : value > 1 ? 1 : value;
