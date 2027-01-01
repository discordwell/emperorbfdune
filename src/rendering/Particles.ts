import * as THREE from 'three';
import { ONCE, type Emitter } from './original/FxData';
import { MODEL_SCALE } from './original/OriginalModel';
import { NO_GROUND, type Picture, type Sprites } from './Sprites';

/**
 * Smoke, sparks, flames and dust as the original's emitters describe them. Time runs in frames, 25 a second.
 * There are thousands of them at once, so their numbers lie side by side in one array and not in objects.
 * Bx, By, Bz: what each tick takes from the speed, gravity included. Ground: its height under what a model sets off in the
 * air and lets fly.
 */
const enum At { X, Y, Z, Vx, Vy, Vz, Bx, By, Bz, Age, Life, Size, R, G, B, A, Ground, Count }
type Follow = (out: THREE.Vector3) => boolean;

const MOST = 4000;
/** From here on long-lived smoke is thinned, so that there is always room for the next explosion. */
const MANY = 1800;
const DUST: Partial<Emitter> = { texture: '!@sdust', pictures: 11, pictureTime: 0, alpha: 120, speedMore: 1, gravity: 0.01, colorStep: [0, 0, 0, -3], colorAfter: 0, grow: 1.035, growAfter: 0 };
/** Ticks until a cloud of dust has its full strength; at once it would be a white clod. */
const DUST_RISES = 6;
/** Born anew in each tick for so many ticks: a lamp that burns. One particle does, as long as it is on. */
const LAMP = 2;
/** Life, in ticks, of smoke that stands over a vent */
const VENT = 150;
/** How bright the clouds of one emitter together become; they never lie all on one spot, and those of a carryall lie in a long band, soft and white as in the pictures of the original */
const VENT_LIGHT = 3.6, VAPOUR_LIGHT = 10;
/** Nearer to the ground than this share of its size a cloud lies on it. */
const LIES = 0.12;
const white = new THREE.Color(1, 1, 1);
const way = new THREE.Vector3();
const spot = new THREE.Vector3();
const axis = new THREE.Vector3();

export const isLamp = ({ wait, life, lifeMore }: Emitter): boolean => wait === 0 && life + lifeMore <= LAMP;

export class Particles {
  private readonly numbers = new Float32Array(MOST * At.Count);
  private readonly emitters: Emitter[] = [];
  /** Null until it is loaded. */
  private readonly pictures: (Picture | null)[] = [];
  /** For those that stay with a node that moves. */
  private readonly follows: (Follow | null)[] = [];
  private readonly soft = new WeakMap<Emitter, Emitter>();

  /** The height of the ground, set when there is one. */
  groundAt: (x: number, z: number) => number = () => NO_GROUND;

  constructor(private readonly sprites: Sprites) {}

  get count(): number { return this.emitters.length; }

  /** One time of an emitter. place is the node in the world; a model's own emitters also say where the node is later, for what stays at it. */
  burst(given: Emitter, place: THREE.Matrix4, follow: Follow | null = null, house: THREE.Color = white): void {
    const emitter = this.soft.get(given) ?? this.soften(given), isSteady = isLamp(emitter);
    const stays = emitter.wait === ONCE || isSteady || emitter.speed === 0 && emitter.gravity === 0 && emitter.mode !== 'up';
    const crowd = this.count;
    if (crowd > MANY && !stays && emitter.life > 8 && Math.random() < (crowd - MANY) / (MOST - MANY)) return;
    const picture = this.sprites.picture(emitter.texture, emitter.pictures);
    spot.setFromMatrixPosition(place);
    const floor = follow && !stays ? this.groundAt(spot.x, spot.z) : NO_GROUND;
    // What is set off on the ground lies on it
    const ground = spot.y - floor > emitter.size * MODEL_SCALE * LIES ? floor : NO_GROUND;
    const tint = emitter.texture.includes('=') ? house : white;
    // A node's own way is its -z side, like the front of the models.
    axis.set(place.elements[8], place.elements[9], place.elements[10]).normalize().negate();
    for (let i = 0; i < emitter.count && this.count < MOST; i++) {
      setOff(emitter);
      const speed = (emitter.speed + Math.random() * emitter.speedMore) * MODEL_SCALE, brake = emitter.brake * MODEL_SCALE;
      const n = this.numbers, at = this.count * At.Count;
      n[at + At.X] = spot.x; n[at + At.Y] = spot.y; n[at + At.Z] = spot.z;
      n[at + At.Vx] = way.x * speed; n[at + At.Vy] = way.y * speed; n[at + At.Vz] = way.z * speed;
      n[at + At.Bx] = way.x * brake; n[at + At.By] = way.y * brake + emitter.gravity * MODEL_SCALE; n[at + At.Bz] = way.z * brake;
      n[at + At.Age] = 0;
      n[at + At.Life] = isSteady ? Infinity : Math.max(1, emitter.life + Math.random() * emitter.lifeMore);
      // Lamps smaller than their makers' number: on today's sharp screens they looked like targets
      n[at + At.Size] = emitter.size * MODEL_SCALE / 2 * (isSteady || emitter.wait === ONCE && emitter.pictures === 1 ? 0.6 : 1);
      n[at + At.R] = emitter.color[0] / 255 * tint.r; n[at + At.G] = emitter.color[1] / 255 * tint.g; n[at + At.B] = emitter.color[2] / 255 * tint.b;
      n[at + At.A] = emitter.alpha / 255;
      n[at + At.Ground] = ground;
      this.emitters.push(emitter);
      this.pictures.push(picture);
      this.follows.push(stays ? follow : null);
    }
  }

  /** The sand under the walkers' feet and round a new Construction Yard: one lump that neither grows nor fades, which on today's sharp screens looks cut out. */
  private soften(given: Emitter): Emitter {
    const isLump = given.pictures === 1 && given.growAfter < 0 && given.colorAfter < 0 && /sandy?$/i.test(given.texture);
    // The vapour of a carryall, which circles over its refinery all day, and smoke that stands over a vent for eight seconds: clouds
    // that add their light. At full strength a carryall drags a string of bright pearls behind it, and a whole hall turned white.
    const isBright = given.texture === '!sm' && (given.color[0] === 177 || given.life >= VENT);
    const emitter: Emitter = isBright ? shareLight(given, given.color[0] === 177 ? VAPOUR_LIGHT : VENT_LIGHT) : isLump ? { ...given, ...DUST, count: Math.min(5, given.count), size: given.size * 1.3 } : given;
    this.soft.set(given, emitter);
    return emitter;
  }

  tick(): void {
    const { numbers: n, emitters, pictures, follows } = this;
    let kept = 0;
    for (let i = 0; i < emitters.length; i++) {
      const at = i * At.Count, emitter = emitters[i], follow = follows[i], age = ++n[at + At.Age];
      if (age >= n[at + At.Life]) continue;
      if (follow) {
        if (!follow(spot)) continue;
        n[at + At.X] = spot.x; n[at + At.Y] = spot.y; n[at + At.Z] = spot.z;
      } else {
        n[at + At.X] += n[at + At.Vx]; n[at + At.Y] += n[at + At.Vy]; n[at + At.Z] += n[at + At.Vz];
        n[at + At.Vx] -= n[at + At.Bx]; n[at + At.Vy] -= n[at + At.By]; n[at + At.Vz] -= n[at + At.Bz];
        if (n[at + At.Ground] !== NO_GROUND && age % 4 === 0) n[at + At.Ground] = this.groundAt(n[at + At.X], n[at + At.Z]);
      }
      if (emitter.colorAfter >= 0 && age > emitter.colorAfter) {
        for (let c = 0; c < 4; c++) n[at + At.R + c] = fade(n[at + At.R + c], emitter.colorStep[c]);
        // A light that has gone out, or a cloud of which nothing is left
        if (n[at + At.A] <= 0 || pictures[i]?.isGlow && n[at + At.R] + n[at + At.G] + n[at + At.B] <= 0) continue;
      }
      if (emitter.growAfter >= 0 && age > emitter.growAfter) n[at + At.Size] *= emitter.grow;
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
    const { numbers: n, emitters, follows, sprites } = this;
    for (let i = 0; i < emitters.length; i++) {
      const at = i * At.Count, emitter = emitters[i], follow = follows[i], { pictures, pictureTime } = emitter, size = n[at + At.Size], age = n[at + At.Age], a = n[at + At.A];
      const picture = this.pictures[i] ??= sprites.picture(emitter.texture, pictures);
      if (!picture || !sprites.isInView(n[at + At.X], n[at + At.Y], n[at + At.Z], size * 1.5 + 4)) continue;
      const rise = emitter.rise ?? (picture.isSand ? DUST_RISES : 0);
      const index = pictures === 1 ? 0 : pictureTime > 0 ? Math.floor(Math.max(0, age - 1) / pictureTime) % pictures : Math.min(pictures - 1, Math.floor((age + alpha) / n[at + At.Life] * pictures));
      const on = follow ? 0 : alpha;
      if (follow?.(spot)) { n[at + At.X] = spot.x; n[at + At.Y] = spot.y; n[at + At.Z] = spot.z; }
      sprites.addCloud(
        n[at + At.X] + n[at + At.Vx] * on, n[at + At.Y] + n[at + At.Vy] * on, n[at + At.Z] + n[at + At.Vz] * on, size,
        n[at + At.R], n[at + At.G], n[at + At.B], rise ? a * Math.min(1, (age + alpha) / rise) : a, picture, index, emitter.shines, n[at + At.Ground],
      );
    }
  }

  clear(): void { this.emitters.length = this.pictures.length = this.follows.length = 0; }
}

/** Puts into `way` where the next particle goes. */
function setOff({ mode, cone, count }: Emitter): void {
  if (mode === 'node') way.copy(axis);
  else if (mode === 'any') way.randomDirection();
  else if (mode === 'cone') way.randomDirection().multiplyScalar(Math.tan(Math.min(80, cone) * Math.PI / 180) * Math.random()).add(axis).normalize();
  else {
    const angle = Math.random() * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
    if (mode === 'flat') way.set(c, 0, s);
    else if (mode === 'uprightX') way.set(0, c, s);
    else if (mode === 'uprightZ') way.set(c, s, 0);
    // Up; several at once would lie on top of each other
    else { const out = count > 1 ? (1 - 1 / count) * Math.random() : 0; way.set(c * out, 1, s * out); }
  }
}

/** Light-adding pictures take their strength from their colour alone: each cloud gets its part of the light, and fades to nothing. */
function shareLight(given: Emitter, all: number): Emitter {
  const life = given.life + given.lifeMore / 2, overlap = given.count * life / (given.wait + 1), light = Math.min(1, all / overlap);
  const [r, g, b] = given.color.map(part => part * light);
  return { ...given, color: [r, g, b], colorStep: [-r / life, -g / life, -b / life, 0], colorAfter: 0 };
}

/** What was made brighter than full fades from there. */
const fade = (value: number, step: number): number => step <= 0 ? Math.max(0, value + step / 255) : Math.max(value, Math.min(1, value + step / 255));
