import * as THREE from 'three';
import type { UnitDef } from '../../config/UnitDefs';
import type { World } from '../../config/Worlds';
import { Health, Owner, Position, Rotation } from '../../core/ECS';
import type { Effects, Playing } from '../Effects';
import type { Emitter } from '../original/FxData';
import { MODEL_SCALE } from '../original/OriginalModel';
import { sidePaint } from '../SideColors';
import type { DeathKind, UnitRenderer } from '../UnitRenderer';
import { Stain, type Marks } from './Marks';
import type { BandLook, Ribbons } from './Ribbons';
import { own } from './Shapes';

/** What shots do to the ground, to units and to buildings: craters, flying pieces, fire, smoke, wrecks. */

interface Crater { damage: number; take: (() => void) | null; at: number }
interface Piece { points: number[]; look: BandLook; isOver: boolean }
/** The trail of a piece that flies: the fourth column of the picture. */
const trailOf = (width: number): BandLook => ({ band: 'trail', width: width * 1.8, endWidth: width, across: [3 / 8 + 0.012, 3 / 8 + 0.113], along: [0.95, 0.1], alpha: [0, 0.45], isGlow: true });

const DUST: Emitter = own({ mode: 'cone', cone: 75, count: 4, life: 14, lifeMore: 10, speed: 1.6, speedMore: 1.6, gravity: -0.01, size: 20, alpha: 170, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -6], colorEvery: 1, grow: 1.05, growEvery: 1 });
const GRIT: Emitter = own({ mode: 'cone', cone: 50, count: 3, life: 12, lifeMore: 6, speed: 2.5, speedMore: 2, gravity: 0.28, size: 5, color: [150, 130, 112], texture: '!%@bSm', pictures: 11, alpha: 190, grow: 1.03, growEvery: 1 });
const SMOKE: Emitter = own({ mode: 'up', count: 1, life: 60, lifeMore: 35, speed: 1, speedMore: 0.8, gravity: -0.014, size: 20, color: [80, 74, 70], alpha: 210, texture: '!@HKsm', pictures: 11, grow: 1.02, growEvery: 1, colorStep: [1, 1, 1, -2], colorEvery: 1 });
const FIRE: Emitter = own({ mode: 'up', count: 1, life: 16, lifeMore: 12, speed: 0.8, speedMore: 0.8, gravity: -0.03, size: 20, texture: '!%01fire', pictures: 12, grow: 0.99, growEvery: 1 });
const TAIL: Emitter = own({ mode: 'up', count: 1, life: 9, lifeMore: 9, speed: 0.1, speedMore: 0.5, gravity: -0.01, size: 9, color: [255, 235, 205], alpha: 130, texture: '!@%Bru', pictures: 21, grow: 1.05, growEvery: 1, colorStep: [-3, -4, -5, -6], colorEvery: 1 });
/** Pieces fall a little slower than shells, so that one sees them. */
const FALL = 0.6 * MODEL_SCALE;
const CRATER_LIFE = 150;

const matrix = new THREE.Matrix4();
const turn = new THREE.Quaternion(), step = new THREE.Quaternion(), axis = new THREE.Vector3(), size = new THREE.Vector3();

export interface Fire { x: number; y: number; z: number; width: number; depth: number; age: number; life: number; strength: number }

export class Wounds {
  private readonly craters = new Map<number, Crater>();
  private readonly burning = new Map<number, Playing>();
  /** Who has lost his mind, with the lightning round him. */
  private readonly mad = new Map<number, Playing>();
  private fires: Fire[] = [];
  private pieces: Piece[] = [];
  private seconds = 0;

  constructor(
    private readonly effects: Effects, private readonly ribbons: Ribbons, private readonly marks: Marks, private readonly units: UnitRenderer,
    private readonly ground: (x: number, z: number) => number, private readonly isSand: (x: number, z: number) => boolean, private readonly world: () => World,
  ) {}

  /** The original counts the damage to each tile and shows one, two, three, then a cluster of craters. */
  crater(x: number, z: number, damage: number): void {
    const key = Math.floor(x / 2) * 4096 + Math.floor(z / 2);
    let crater = this.craters.get(key);
    if (!crater || this.seconds - crater.at > CRATER_LIFE) this.craters.set(key, crater = { damage: 0, take: null, at: this.seconds });
    const before = Math.min(3, Math.floor(crater.damage / 60));
    crater.damage += damage * (0.7 + Math.random() * 0.6);
    const level = Math.min(3, Math.floor(crater.damage / 60));
    if (crater.take && level === before) return;
    crater.take?.();
    crater.at = this.seconds;
    const made = crater;
    // The same place each time: the next picture of it holds the last one
    const jitter = (salt: number): number => { const s = Math.sin(key * 0.618 + salt) * 43758.5453; return s - Math.floor(s); };
    const cx = (Math.floor(x / 2) + 0.5) * 2 + (jitter(1) - 0.5) * 1.4, cz = (Math.floor(z / 2) + 0.5) * 2 + (jitter(2) - 0.5) * 1.4;
    crater.take = this.marks.lay(Stain.Crater1 + level, cx, cz, 2.1 + level * 0.35, { turn: jitter(3) * Math.PI * 2, seconds: CRATER_LIFE, alpha: 0.95 }, () => { made.take = null; made.damage = 0; });
  }

  burn(x: number, z: number, width: number, alpha = 0.85, seconds = 110): void {
    this.marks.lay(Stain.Burnt, x, z, width, { turn: Math.random() * Math.PI * 2, seconds, alpha });
  }

  /** What a hit throws up: dust on sand or snow, grit on rock. */
  puff(at: THREE.Vector3, strength: number): void {
    const { dust, soil } = this.world(), isSand = dust > 0 && this.isSand(at.x, at.z), emitter = isSand ? DUST : GRIT;
    matrix.makeRotationX(Math.PI / 2).setPosition(at.x, at.y, at.z);
    this.effects.particles.burst({ ...emitter, count: Math.max(1, Math.round(emitter.count * strength)), size: emitter.size * (0.7 + strength * 0.4), ...(soil && !isSand ? { color: [soil[0] * 150, soil[1] * 150, soil[2] * 150] as Emitter['color'] } : {}) }, matrix);
  }

  /** Pieces that fly, smoke and stay where they fall for a moment. */
  debris(name: string, at: THREE.Vector3, count: number, { speed = 7, from = null, owner = -1, spread = 0 }: { speed?: number; from?: THREE.Vector3 | null; owner?: number; spread?: number } = {}): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2, out = (0.35 + Math.random() * 0.65) * speed * MODEL_SCALE;
      const velocity = new THREE.Vector3(Math.cos(angle) * out * 0.7, (0.8 + Math.random() * 0.7) * speed * MODEL_SCALE, Math.sin(angle) * out * 0.7);
      if (from) velocity.addScaledVector(from, -out * 0.4);
      const x = at.x + (Math.random() - 0.5) * spread, z = at.z + (Math.random() - 0.5) * spread;
      const here = new THREE.Vector3(x, at.y + 0.3, z);
      turn.random();
      const attitude = turn.clone();
      axis.randomDirection();
      const spin = step.setFromAxisAngle(axis, 0.15 + Math.random() * 0.3).clone();
      const share = 0.5 + Math.random() * 0.5;
      let rests = 0;
      const piece: Piece = { points: [here.x, here.y, here.z], look: trailOf(name === 'DebrisSmall' ? 0.1 : 0.17), isOver: false };
      this.pieces.push(piece);
      this.effects.playArt(name, x, here.y, z, {
        loop: false, clip: 'Move', isQuiet: true, scale: share, house: owner >= 0 ? sidePaint(owner) : undefined,
        move: (place) => {
          if (rests > 0) return ++rests < 24;
          velocity.y -= FALL;
          here.add(velocity);
          attitude.premultiply(spin);
          const floor = this.ground(here.x, here.z);
          if (here.y <= floor + 0.1) {
            here.y = floor + 0.1;
            rests = 1;
            piece.isOver = true;
            if (Math.random() < 0.5) this.puff(here, 0.5);
          }
          // Its own smoke comes once a tick, which at this speed is a string of pearls.
          const puffs = Math.min(5, Math.ceil(velocity.length() / 0.3));
          for (let i = 0; i < puffs; i++) { const back = (i + Math.random() * 0.6) / puffs; this.effects.particles.burst(TAIL, matrix.makeTranslation(here.x - velocity.x * back, here.y - velocity.y * back, here.z - velocity.z * back)); }
          piece.points.push(here.x, here.y, here.z);
          if (piece.points.length > 21) piece.points.splice(0, 3);
          place.compose(here, attitude, size.setScalar(share));
          return true;
        },
        onEnd: () => { piece.isOver = true; },
      });
    }
  }

  /** Smoke and flames over a place, for so many ticks. */
  blaze(x: number, z: number, width: number, depth: number, ticks: number, strength = 1): void {
    this.fires.push({ x, y: this.ground(x, z), z, width, depth, age: 0, life: ticks, strength });
  }

  explode(name: string, x: number, y: number, z: number, scale = 1): void {
    const at = Math.max(y, this.ground(x, z));
    this.effects.playArt(name || 'Explosion', x, at + 0.3, z, { rotation: Math.random() * Math.PI * 2, scale });
    const reach = { SmExplosion: 8, MidExplosion: 14, BigExplosion: 20, DHBigExplosion: 26, AerialExplosion: 12 }[name] ?? 11;
    this.effects.flash(x, at + 1.5, z, '#ffb060', reach * scale, 14);
  }

  /** A unit is gone. Soldiers fall by themselves; machines burst. */
  unitDied(eid: number, def: UnitDef | null, kind: DeathKind): void {
    const at = new THREE.Vector3(Position.x[eid], Position.y[eid], Position.z[eid]);
    this.quench(eid);
    if (def?.infantry) {
      if (kind === 'explode' || kind === 'bigExplosion') { this.puff(at, 1.5); this.burn(at.x, at.z, 1.6, 0.5, 60); }
      if (kind === 'burn') this.burn(at.x, at.z, 1.4, 0.6, 60);
      return;
    }
    const weight = Math.max(1, def?.size ?? 1), isHigh = at.y > this.ground(at.x, at.z) + 2;
    const middle = at.clone().setY(at.y + 0.6);
    this.explode(def?.explosionType || 'Explosion', at.x, middle.y, at.z);
    this.debris(def?.debris || 'DebrisSmall', middle, 2 + weight, { owner: Owner.playerId[eid], speed: 6 + weight });
    if (isHigh) return;
    this.puff(at, 1 + weight * 0.7);
    this.burn(at.x, at.z, 2.6 + weight * 0.9);
    // What is left of it burns out.
    this.blaze(at.x, at.z, weight * 0.9, weight * 0.9, 130 + weight * 40, 0.35 + weight * 0.14);
  }

  /** Smoke and fire that go with a badly damaged machine, and lightning round one that has lost its mind. */
  watch(eids: ArrayLike<number>, defOf: (eid: number) => UnitDef | null, isMad: (eid: number) => boolean): void {
    for (let i = 0; i < eids.length; i++) {
      const eid = eids[i], health = Health.current[eid] / (Health.max[eid] || 1);
      if (health <= 0) continue;
      this.keep(this.burning, eid, health < 0.4, () => { const effect = defOf(eid)?.damageEffect; return effect && !/blood/i.test(effect) ? effect : null; });
      this.keep(this.mad, eid, isMad(eid), () => defOf(eid)?.chaosEffect || null);
    }
  }

  private keep(list: Map<number, Playing>, eid: number, isWanted: boolean, effectOf: () => string | null): void {
    if (isWanted === list.has(eid)) return;
    if (!isWanted) { this.stop(list, eid); return; }
    const effect = this.units.isShown(eid) ? effectOf() : null;
    if (effect) list.set(eid, this.follow(effect, eid));
  }

  private follow(effect: string, eid: number): Playing {
    const place = (out: THREE.Matrix4): void => { out.makeRotationY(Rotation.y[eid]).setPosition(Position.x[eid], Position.y[eid] + 0.7, Position.z[eid]); };
    const playing = this.effects.playArt(effect, Position.x[eid], Position.y[eid], Position.z[eid], {
      loop: true, move: spot => { if (!(Health.current[eid] > 0) || !this.units.isShown(eid)) { this.burning.delete(eid); this.mad.delete(eid); return false; } place(spot); return true; },
    });
    return playing ?? { performer: null, stop: () => {} };
  }

  private stop(from: Map<number, Playing>, eid: number): void { from.get(eid)?.stop(); from.delete(eid); }

  quench(eid: number): void { this.stop(this.burning, eid); this.stop(this.mad, eid); }

  tick(): void {
    this.seconds += 0.04;
    for (const fire of this.fires) {
      fire.age++;
      const share = 1 - fire.age / fire.life;
      const somewhere = (): THREE.Matrix4 => matrix.makeTranslation(fire.x + (Math.random() - 0.5) * fire.width, fire.y + 0.2, fire.z + (Math.random() - 0.5) * fire.depth);
      const area = Math.max(1, fire.width * fire.depth / 14);
      if (Math.random() < 0.34 * fire.strength * area * (0.35 + 0.65 * share)) this.effects.particles.burst({ ...SMOKE, size: SMOKE.size * (0.8 + fire.strength * 0.9) }, somewhere());
      if (share > 0.45 && Math.random() < 0.5 * fire.strength * area * share) this.effects.particles.burst({ ...FIRE, size: FIRE.size * (0.8 + fire.strength * 0.9) }, somewhere());
      if (share > 0.45 && fire.age % 12 === 0) this.effects.flash(fire.x, fire.y + 1, fire.z, '#c05818', 4 + fire.strength * 4, 14);
    }
    this.fires = this.fires.filter(fire => fire.age < fire.life);
    for (const piece of this.pieces) if (piece.isOver) piece.points.splice(0, 3);
    this.pieces = this.pieces.filter(piece => !piece.isOver || piece.points.length >= 6);
  }

  draw(): void {
    for (const { points, look } of this.pieces) this.ribbons.add(points, look);
  }
}
