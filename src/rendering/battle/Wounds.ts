import * as THREE from 'three';
import type { UnitDef } from '../../config/UnitDefs';
import type { World } from '../../config/Worlds';
import { Health, Owner, Position, Rotation } from '../../core/ECS';
import type { Effects, Playing } from '../Effects';
import type { Emitter } from '../original/FxData';
import { MODEL_SCALE } from '../original/OriginalModel';
import { throwScrap } from '../original/Pieces';
import { sidePaint } from '../SideColors';
import type { DeathKind, UnitRenderer } from '../UnitRenderer';
import type { Blasts } from './Blasts';
import { Stain, type Marks } from './Marks';
import type { BandLook, Ribbons } from './Ribbons';
import { aimed, own } from './Shapes';

/** What shots do to the ground, to units and to buildings: craters, flying pieces, fire, smoke, wrecks. */

interface Crater { damage: number; take: (() => void) | null }
interface Piece { points: number[]; look: BandLook; isOver: boolean }
/** The trail of a piece that flies: the fourth column of the picture. */
const trailOf = (width: number): BandLook => ({ band: 'trail', width: width * 1.8, endWidth: width, across: [3 / 8 + 0.012, 3 / 8 + 0.113], along: [0.95, 0.1], alpha: [0, 0.45], isGlow: true });

const DUST: Emitter = own({ mode: 'cone', cone: 75, count: 4, life: 14, lifeMore: 10, speed: 1.6, speedMore: 1.6, gravity: -0.01, size: 20, alpha: 170, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -6], colorAfter: 0, grow: 1.05, growAfter: 0 });
const GRIT: Emitter = own({ mode: 'cone', cone: 50, count: 3, life: 12, lifeMore: 6, speed: 2.5, speedMore: 2, gravity: 0.28, size: 5, color: [150, 130, 112], texture: '!%@bSm', pictures: 11, alpha: 190, grow: 1.03, growAfter: 0 });
/** Black smoke that gets grey as it rises, like that of the Harkonnen's engines. Over a wreck it is ours: the original takes a dead machine away with its blast. */
const SMOKE: Emitter = own({ mode: 'cone', cone: 7, life: 52, lifeMore: 26, speed: 1.6, speedMore: 0.6, gravity: 0.01, size: 13, color: [14, 13, 12], alpha: 360, texture: '!@sm', pictures: 11, pictureTime: 2, colorStep: [1.8, 1.7, 1.6, -5], colorAfter: 8, grow: 1.024, growAfter: 1 });
/** Against the way that it takes */
const DOWN = new THREE.Vector3(-0.3, -1, -0.15).normalize();
/** Ticks from one cloud of it to the next */
const SMOKES = 2, RICH_SMOKES = 9;
/** So many scraps fly off a machine or a building, in the original too. */
export const SCRAPS = 10;
/** Seconds. What a fight leaves on the ground stays, as in the original: one sees where the front was. */
const STAYS = 3600;
/** World units: a crater is wider than its tile. */
const CRATER = 3.5;
/** Of the brown of burnt sand */
const SOOT = [0.4, 0.45, 0.5] as const;

/** The makers let a machine burn so far behind its middle, and so far under that of the model of the fire; and it burns so far over the hull. */
const BEHIND = 1.04, UNDER = 0.67, OVER = 0.3;

const matrix = new THREE.Matrix4();
const room = new THREE.Box3();
const here = new THREE.Vector3();

interface Smoulder { x: number; y: number; z: number; smoke: Emitter; age: number; life: number }

export class Wounds {
  private readonly craters = new Map<number, Crater>();
  private readonly burning = new Map<number, Playing>();
  /** Who has lost his mind, with the lightning round him. */
  private readonly mad = new Map<number, Playing>();
  private readonly smoulders: Smoulder[] = [];
  private pieces: Piece[] = [];
  private seconds = 0;

  constructor(
    private readonly blasts: Blasts, private readonly effects: Effects, private readonly ribbons: Ribbons, private readonly marks: Marks, private readonly units: UnitRenderer,
    private readonly ground: (x: number, z: number) => number, private readonly isSand: (x: number, z: number) => boolean, private readonly world: () => World,
  ) {}

  /** Each explosion adds up to `damage` to its tile (DamageToTile in rules.txt), which shows one, two, three, then a cluster of craters, for good. */
  crater(x: number, z: number, damage: number): void {
    const key = Math.floor(x / 2) * 4096 + Math.floor(z / 2);
    let crater = this.craters.get(key);
    if (!crater) this.craters.set(key, crater = { damage: 0, take: null });
    const before = crater.damage >> 6;
    crater.damage = Math.min(255, crater.damage + Math.floor(Math.random() * (damage + 1)));
    const level = crater.damage >> 6;
    if (!crater.damage || crater.take && level === before) return;
    crater.take?.();
    const made = crater;
    // The same place each time: the next picture of it holds the last one
    const chance = (salt: number): number => { const s = Math.sin(key * 0.618 + salt) * 43758.5453; return s - Math.floor(s); };
    const cx = (Math.floor(x / 2) + 0.5) * 2 + chance(1) - chance(2), cz = (Math.floor(z / 2) + 0.5) * 2 + chance(3) - chance(4);
    crater.take = this.marks.lay(Stain.Crater1 + level, cx, cz, CRATER, { turn: chance(5) * Math.PI * 2, seconds: STAYS }, () => { made.take = null; made.damage = 0; });
  }

  /** Rock is dark itself: there the soot is blacker, or nobody would see it. */
  burn(x: number, z: number, width: number, alpha = 0.85, seconds = STAYS): void {
    const isSand = this.isSand(x, z);
    this.marks.lay(Stain.Burnt, x, z, width, { turn: Math.random() * Math.PI * 2, seconds, alpha: isSand ? alpha : Math.min(1, alpha * 1.3), color: isSand ? undefined : SOOT });
  }

  /** What a hit throws up: dust on sand or snow, grit on rock. */
  puff(at: THREE.Vector3, strength: number): void {
    if (this.blasts.isOn) { this.blasts.hit(at.x, at.z, strength); return; }
    const { dust, soil } = this.world(), isSand = dust > 0 && this.isSand(at.x, at.z), emitter = isSand ? DUST : GRIT;
    matrix.makeRotationX(Math.PI / 2).setPosition(at.x, at.y, at.z);
    this.effects.particles.burst({ ...emitter, count: Math.max(1, Math.round(emitter.count * strength)), size: emitter.size * (0.7 + strength * 0.4), ...(soil && !isSand ? { color: [soil[0] * 150, soil[1] * 150, soil[2] * 150] as Emitter['color'] } : {}) }, matrix);
  }

  /** Scraps that fly off in all directions, each with a trail, and are gone before or when they come down. */
  debris(name: string, at: THREE.Vector3, count: number, { force = 1, owner = -1, spread = 0 }: { force?: number; owner?: number; spread?: number } = {}): void {
    if (this.effects.spares(at.x, at.y, at.z)) return;
    for (let i = 0; i < count; i++) {
      const x = at.x + (Math.random() - 0.5) * spread, y = at.y, z = at.z + (Math.random() - 0.5) * spread;
      const flight = throwScrap(Math.max(0, y - this.ground(x, z)) / MODEL_SCALE, force);
      const piece: Piece = { points: [x, y, z], look: trailOf(name === 'DebrisSmall' ? 0.1 : 0.17), isOver: false };
      this.pieces.push(piece);
      this.effects.playArt(name, x, y, z, {
        loop: false, clip: 'Move', isQuiet: true, house: owner >= 0 ? sidePaint(owner) : undefined,
        move: (place, age) => {
          if (age >= flight.life) return false;
          here.set(x, y, z).addScaledVector(flight.ways[age], MODEL_SCALE);
          piece.points.push(here.x, here.y, here.z);
          if (piece.points.length > 24) piece.points.splice(0, 3);
          place.copy(flight.turns[age]).setPosition(here);
          return true;
        },
        onEnd: () => { piece.isOver = true; },
      });
    }
  }

  /** A thin column of black smoke, for so many ticks. */
  smoulder(x: number, z: number, size: number, ticks: number): void {
    this.smoulders.push({ x, y: this.ground(x, z) + 0.3, z, smoke: { ...SMOKE, size: SMOKE.size * size }, age: 0, life: ticks });
  }

  explode(name: string, x: number, y: number, z: number, scale = 1): void {
    const at = Math.max(y, this.ground(x, z));
    this.effects.playArt(name || 'Explosion', x, at + 0.3, z, { rotation: Math.random() * Math.PI * 2, scale, isBlast: true });
  }

  /** A unit is gone. Soldiers fall by themselves; machines burst. */
  unitDied(eid: number, def: UnitDef | null, kind: DeathKind): void {
    const at = new THREE.Vector3(Position.x[eid], Position.y[eid], Position.z[eid]);
    this.quench(eid);
    if (def?.infantry) {
      if (kind === 'explode' || kind === 'bigExplosion') { this.puff(at, 1.5); this.burn(at.x, at.z, 1.6, 0.5); }
      if (kind === 'burn') this.burn(at.x, at.z, 1.4, 0.6);
      return;
    }
    const weight = Math.max(1, def?.size ?? 1), isHigh = at.y > this.ground(at.x, at.z) + 2;
    const middle = at.clone().setY(at.y + 0.6);
    this.explode(def?.explosionType || 'Explosion', at.x, middle.y, at.z);
    this.debris(def?.debris || 'DebrisSmall', middle, SCRAPS, { owner: Owner.playerId[eid] });
    if (isHigh) return;
    this.puff(at, 1 + weight * 0.7);
    this.burn(at.x, at.z, 2.6 + weight * 0.9);
    this.smoulder(at.x, at.z, 0.7 + weight * 0.15, 300 + weight * 50);
  }

  /** Smoke and fire that go with a badly damaged machine, and lightning round one that has lost its mind. */
  watch(eids: ArrayLike<number>, defOf: (eid: number) => UnitDef | null, isMad: (eid: number) => boolean): void {
    for (let i = 0; i < eids.length; i++) {
      const eid = eids[i], health = Health.current[eid] / (Health.max[eid] || 1);
      if (health <= 0) continue;
      // Of hundreds nearly all go on as they are
      if (health < 0.4 !== this.burning.has(eid)) this.keep(this.burning, eid, health < 0.4, () => { const effect = defOf(eid)?.damageEffect; return effect && !/blood/i.test(effect) ? effect : null; }, () => this.hearth(eid));
      if (isMad(eid) !== this.mad.has(eid)) this.keep(this.mad, eid, isMad(eid), () => defOf(eid)?.chaosEffect || null, () => here.set(0, Math.max(0.7, this.units.roomOf(eid, room) ? room.max.y : 0), 0));
    }
  }

  private keep(list: Map<number, Playing>, eid: number, isWanted: boolean, effectOf: () => string | null, spotOf: () => THREE.Vector3): void {
    if (!isWanted) { this.stop(list, eid); return; }
    const effect = this.units.isShown(eid) ? effectOf() : null;
    if (effect) list.set(eid, this.follow(effect, eid, spotOf()));
  }

  /** The fire stands on the hull, as far behind the middle as the makers chose, or as far as there is a hull. */
  private hearth(eid: number): THREE.Vector3 {
    const roof = (back: number): number => this.units.roofOf(eid, 0, -back), least = roof(0) / 2;
    const back = BEHIND * ([1, 0.6, 0.3].find(share => roof(BEHIND * share) > least) ?? 0);
    return here.set(0, roof(back) + UNDER + OVER, BEHIND - back);
  }

  /** At this spot of its own room, wherever it goes. */
  private follow(effect: string, eid: number, { x, y, z }: THREE.Vector3): Playing {
    const place = (out: THREE.Matrix4): void => { out.makeRotationY(Rotation.y[eid]).multiply(matrix.makeTranslation(x, y, z)); out.elements[12] += Position.x[eid]; out.elements[13] += Position.y[eid]; out.elements[14] += Position.z[eid]; };
    const playing = this.effects.playArt(effect, Position.x[eid], Position.y[eid], Position.z[eid], {
      loop: true, move: spot => { if (!(Health.current[eid] > 0) || !this.units.isShown(eid)) { this.burning.delete(eid); this.mad.delete(eid); return false; } place(spot); return true; },
    });
    return playing ?? { performer: null, stop: () => {} };
  }

  private stop(from: Map<number, Playing>, eid: number): void { from.get(eid)?.stop(); from.delete(eid); }

  quench(eid: number): void { this.stop(this.burning, eid); this.stop(this.mad, eid); }

  tick(): void {
    this.seconds += 0.04;
    let burning = 0;
    for (const smoulder of this.smoulders) {
      const { x, y, z, smoke, life } = smoulder, age = smoulder.age++;
      if (age + 1 < life) this.smoulders[burning++] = smoulder;
      if (this.blasts.isOn) { if (age % RICH_SMOKES === 0) this.blasts.smoulder(x, y, z, smoke.size / SMOKE.size, 1 - age / life); continue; }
      // At the end it comes in puffs
      if (age % SMOKES === 0 && Math.random() < 2 * (1 - age / life) && this.effects.particles.hasRoomAt(x, y, z)) this.effects.particles.burst(smoke, aimed(here.set(x, y, z), DOWN, matrix));
    }
    this.smoulders.length = burning;
    for (const piece of this.pieces) if (piece.isOver) piece.points.splice(0, 3);
    this.pieces = this.pieces.filter(piece => !piece.isOver || piece.points.length >= 6);
  }

  draw(): void {
    for (const { points, look } of this.pieces) this.ribbons.add(points, look);
  }
}
