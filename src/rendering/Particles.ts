import * as THREE from 'three';
import { WIND } from './Air';
import { look } from './Look';
import { ONCE, type Emitter } from './original/FxData';
import { LEVELS } from './Quality';
import { MODEL_SCALE } from './original/OriginalModel';
import { NO_GROUND, type Picture, type Sprites } from './Sprites';

/**
 * Smoke, sparks, flames and dust as the original's emitters describe them. Time runs in frames, 25 a second.
 * There are thousands of them at once, so their numbers lie side by side in one array and not in objects.
 * Bx, By, Bz: what each tick takes from the speed, gravity included. Ground: its height under what a model sets off in the
 * air and lets fly. Rank: 0 to 1, who goes first when too many lie over each other.
 */
const enum At { X, Y, Z, Vx, Vy, Vz, Bx, By, Bz, Age, Life, Size, R, G, B, A, Ground, Rank, Count }
type Follow = (out: THREE.Vector3) => boolean;

const MOST = 4000;
/** From here on long-lived smoke is thinned, so that there is always room for the next explosion. */
const MANY = 1800;
/** With more lamps than this each is led in every second step, with twice as many in every third */
const THRONG = 600;
/** World units beside the picture, in which smoke rises already that will be seen when the view moves there */
const BESIDE = 15;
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
/** Over this share of the way between all and none a cloud fades when it has to go. */
const FADES = 0.15;
/** The share of each that stays changes by so much of the way in a step: nothing may flicker. */
const EASE = 0.15;
/** World units a second of the wind in which the smoke of the rich look leans, and how soon the wind has it */
const WIND_SPEED = 1.5, TAKES = 1.6;
/** By how many world units a step the wind makes a cloud of this age quicker */
const PUSHES = Float32Array.from({ length: 256 }, (_, age) => WIND_SPEED / 25 * (Math.exp(-TAKES * age / 25) - Math.exp(-TAKES * (age + 1) / 25)));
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
  /** So many clouds may lie over each point of the picture in the mean, with those that something hides: in a fight seen from near about two in five are left to paint. */
  most = LEVELS[0].clouds;
  /** How many of a hundred are drawn now, as a share */
  private share = 1;
  private born = 0;
  /** How many were led by a node in the last step */
  private led = 0;

  /** Hears of each turn of an emitter in a model: the rich look has long smoke over fires and chimneys (battle/Blasts.ts). */
  onTurn: ((emitter: Emitter, x: number, y: number, z: number) => void) | null = null;
  /** The height of the ground, set when there is one. */
  groundAt: (x: number, z: number) => number = () => NO_GROUND;

  constructor(private readonly sprites: Sprites) {}

  get count(): number { return this.emitters.length; }
  get isCrowded(): boolean { return this.count > MANY; }

  /** Does it stay at the node that sets it off? */
  private stays(emitter: Emitter): boolean { return emitter.wait === ONCE || isLamp(emitter) || emitter.speed === 0 && emitter.gravity === 0 && emitter.mode !== 'up'; }

  /** Is there room for what this one sets off? */
  takes(emitter: Emitter): boolean {
    const crowd = this.count;
    return !(crowd > MANY && emitter.life > 8 && !this.stays(emitter) && Math.random() < (crowd - MANY) / (MOST - MANY));
  }

  /** The room is for what one sees. */
  hasRoomAt(x: number, y: number, z: number): boolean { return !this.isCrowded || this.sprites.isInView(x, y, z, BESIDE); }

  /** One time of an emitter. place is the node in the world; a model's own emitters also say where the node is later, for what stays at it. */
  burst(emitter: Emitter, place: THREE.Matrix4, follow: Follow | null = null, house: THREE.Color = white): void {
    spot.setFromMatrixPosition(place);
    if (this.hasRoomAt(spot.x, spot.y, spot.z) && this.takes(emitter)) this.set(emitter, place, follow, house);
  }

  /** The same when it was asked already whether there is room. `given`: as its model has it, before `ofModel`. */
  set(emitter: Emitter, place: THREE.Matrix4, follow: Follow | null = null, house: THREE.Color = white, given = emitter): void {
    const isSteady = isLamp(emitter), stays = this.stays(emitter);
    spot.setFromMatrixPosition(place);
    const picture = this.sprites.picture(emitter.texture, emitter.pictures);
    if (follow) this.onTurn?.(given, spot.x, spot.y, spot.z);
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
      if (stays && follow) n[at + At.Vx] = n[at + At.Vy] = n[at + At.Vz] = 0;
      n[at + At.Bx] = way.x * brake; n[at + At.By] = way.y * brake + emitter.gravity * MODEL_SCALE; n[at + At.Bz] = way.z * brake;
      n[at + At.Age] = 0;
      n[at + At.Life] = isSteady ? Infinity : Math.max(1, emitter.life + Math.random() * emitter.lifeMore);
      // Lamps smaller than their makers' number: on today's sharp screens they looked like targets
      n[at + At.Size] = emitter.size * MODEL_SCALE / 2 * (isSteady || emitter.wait === ONCE && emitter.pictures === 1 ? 0.6 : 1);
      n[at + At.R] = emitter.color[0] / 255 * tint.r; n[at + At.G] = emitter.color[1] / 255 * tint.g; n[at + At.B] = emitter.color[2] / 255 * tint.b;
      n[at + At.A] = emitter.alpha / 255;
      n[at + At.Ground] = ground;
      n[at + At.Rank] = this.born++ * 0.618034 % 1;
      this.emitters.push(emitter);
      this.pictures.push(picture);
      this.follows.push(stays ? follow : null);
    }
  }

  /** As an emitter of a model is shown here. */
  ofModel(given: Emitter): Emitter { return this.soft.get(given) ?? this.soften(given); }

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
    const { emitters, pictures, follows } = this, count = emitters.length;
    const turns = 1 + Math.floor(this.led / THRONG);
    // Those that are left move together over the gaps of those that are over, a whole run of them at a time
    let kept = 0, run = 0;
    this.led = 0;
    for (let i = 0; i < count; i++) {
      if (this.goesOn(i, turns)) continue;
      kept = this.move(run, i, kept);
      run = i + 1;
    }
    kept = this.move(run, count, kept);
    emitters.length = pictures.length = follows.length = kept;
  }

  /** One step of one of them; false when it is over. */
  private goesOn(i: number, turns: number): boolean {
    const { numbers: n } = this, at = i * At.Count, follow = this.follows[i], age = ++n[at + At.Age];
    if (age >= n[at + At.Life]) return false;
    n[at + At.X] += n[at + At.Vx]; n[at + At.Y] += n[at + At.Vy]; n[at + At.Z] += n[at + At.Vz];
    if (follow) {
      this.led++;
      // From where it was led the last time to where that is now. Of a thousand lamps each is led only every second time, and goes on as before between
      if (age > 2 && age % turns) return true;
      // Outside the picture still more seldom
      if (turns > 1 && age > 2 && age % (turns * 4) && !this.sprites.isInView(n[at + At.X], n[at + At.Y], n[at + At.Z], 0)) return true;
      if (!follow(spot)) return false;
      n[at + At.Vx] = spot.x - n[at + At.X]; n[at + At.Vy] = spot.y - n[at + At.Y]; n[at + At.Vz] = spot.z - n[at + At.Z];
    } else {
      n[at + At.Vx] -= n[at + At.Bx]; n[at + At.Vy] -= n[at + At.By]; n[at + At.Vz] -= n[at + At.Bz];
      if (look.air.value > 0 && age < PUSHES.length && this.pictures[i]?.isSmoke) { const push = PUSHES[age] * look.air.value; n[at + At.Vx] += WIND.x * push; n[at + At.Vz] += WIND.y * push; }
      if (n[at + At.Ground] !== NO_GROUND && age % 4 === 0) n[at + At.Ground] = this.groundAt(n[at + At.X], n[at + At.Z]);
    }
    const { colorAfter, colorStep, growAfter, grow } = this.emitters[i];
    if (colorAfter >= 0 && age > colorAfter) {
      for (let c = 0; c < 4; c++) n[at + At.R + c] = fade(n[at + At.R + c], colorStep[c]);
      // A light that has gone out, or a cloud of which nothing is left
      if (n[at + At.A] <= 0 || this.pictures[i]?.isGlow && n[at + At.R] + n[at + At.G] + n[at + At.B] <= 0) return false;
    }
    if (growAfter >= 0 && age > growAfter) n[at + At.Size] *= grow;
    return true;
  }

  /** Those from `from` to `end` go to `to`. Returns where the next ones go. */
  private move(from: number, end: number, to: number): number {
    const { numbers, emitters, pictures, follows } = this;
    if (from === to) return end;
    numbers.copyWithin(to * At.Count, from * At.Count, end * At.Count);
    for (let i = from; i < end; i++, to++) { emitters[to] = emitters[i]; pictures[to] = pictures[i]; follows[to] = follows[i]; }
    return to;
  }

  /** As they are after this step, and how each goes on until the next. */
  draw(): void {
    const { numbers: n, emitters, sprites } = this;
    let cover = 0;
    for (let i = 0; i < emitters.length; i++) {
      const at = i * At.Count, emitter = emitters[i], { pictures, pictureTime } = emitter, size = n[at + At.Size], age = n[at + At.Age];
      const picture = this.pictures[i] ??= sprites.picture(emitter.texture, pictures);
      if (!picture || !sprites.isInView(n[at + At.X], n[at + At.Y], n[at + At.Z], size * 1.5 + 4)) continue;
      cover += sprites.shareOf(n[at + At.X], n[at + At.Y], n[at + At.Z], size);
      // A lamp burns on
      const seen = n[at + At.Life] === Infinity ? 1 : Math.min(1, (this.share * (1 + FADES) - n[at + At.Rank]) / FADES);
      if (seen <= 0) continue;
      sprites.addFrom(
        n, at + At.X, at + At.Vx, at + At.R, at + At.Size, at + At.Ground, seen, picture, pictures > 1 && pictureTime > 0 ? Math.floor(Math.max(0, age - 1) / pictureTime) % pictures : 0,
        emitter.shines ?? false, age, pictures > 1 ? pictureTime > 0 ? -1 / pictureTime : pictures / n[at + At.Life] : 0, emitter.rise ?? (picture.isSand ? DUST_RISES : 0),
      );
    }
    this.share += (Math.min(1, this.most / Math.max(cover, 1e-3)) - this.share) * EASE;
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
