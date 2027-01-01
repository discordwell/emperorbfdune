import * as THREE from 'three';
import type { Rules } from '../../core/GameContext';
import { Body as Size, Owner, Position, Rotation } from '../../core/ECS';
import { PLAYER } from '../../simulation/Diplomacy';
import { hunts, type Worm } from '../../simulation/SandwormSystem';
import type { Effects, Playing } from '../Effects';
import type { FogOfWar } from '../FogOfWar';
import type { Emitter } from '../original/FxData';
import { loadModel, type OriginalModel } from '../original/OriginalModel';
import { GroundRing } from '../GroundRing';
import { Performer } from '../Performer';
import type { SceneManager } from '../SceneManager';
import { sidePaint } from '../SideColors';
import { Figure } from '../Stage';
import type { UnitRenderer } from '../UnitRenderer';
import { Stain, type Marks } from './Marks';
import { own } from './Shapes';

/**
 * Shai-Hulud, as the rules have him (simulation/SandwormSystem.ts): lightning and a ridge of sand that runs over the
 * desert, the worm that breaks out of it and bites, the great mouth that comes up under its prey, and the worm that a
 * Fremen rides.
 */
type Beast = 'runner' | 'ridden' | 'mouth';
interface Body { beast: Beast; figure: Figure; performer: Performer; before: THREE.Matrix4; now: THREE.Matrix4; isGone: boolean }
interface Runner { x: number; z: number; turn: number; sign: number; body: Body | null }
/** Somebody on his way down the throat */
interface Morsel { figure: Figure; worm: Runner; isGreat: boolean; x: number; y: number; z: number; turn: number; age: number }

const RIDGE: Emitter = own({ mode: 'cone', cone: 55, count: 2, life: 26, lifeMore: 18, speed: 1.4, speedMore: 1.4, gravity: 0.02, size: 26, alpha: 190, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -4], colorAfter: 0, grow: 1.04, growAfter: 0 });
const SPRAY: Emitter = own({ mode: 'cone', cone: 35, count: 3, life: 20, lifeMore: 14, speed: 4, speedMore: 4, gravity: 0.3, size: 24, alpha: 220, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -4], colorAfter: 0, grow: 1.05, growAfter: 0 });
/** The frame at which the great mouth breaks out of the sand, and its speed before and after. */
const MOUTH_OUT = 50, MOUTH_COMES = 0.9, MOUTH_SPEED = 2.3;
/** Steps in which a crawler and the great worm swallow somebody */
const GULP = 22, GREAT_GULP = 55;
/** The ring round a worm that hunts: its colour, and how far from its middle it runs, outside the whole body */
const RING = 0xff8a1e, PREY = 0xff3020, RING_AT = 12, GREAT_RING_AT = 14;
const matrix = new THREE.Matrix4(), foot = new THREE.Matrix4(), upright = new THREE.Matrix4(), tumble = new THREE.Euler();

export class Worms {
  private readonly runners = new Map<Worm, Runner>();
  private readonly morsels: Morsel[] = [];
  /** Bodies that the rules have forgotten and that are still on their way down */
  private readonly leaving = new Set<Body>();
  private readonly rings: GroundRing[] = [];
  /** How high the hammer of each thumper was above its foot a tick ago */
  private readonly hammers = new Map<number, number>();
  private models: Record<Beast, OriginalModel> | null = null;
  private now = 0;

  constructor(
    private readonly ctx: Pick<Rules, 'sandwormSystem' | 'specials'>, private readonly scene: SceneManager, private readonly effects: Effects, private readonly marks: Marks,
    private readonly units: UnitRenderer, private readonly fog: FogOfWar, private readonly ground: (x: number, z: number) => number,
  ) {}

  async load(): Promise<void> {
    const [runner, ridden, mouth] = await Promise.all(['IN_SurfaceWorm_H0.xbf', 'worm_H0.XBF', 'IN_BigWorm_H0.xbf'].map(file => loadModel(file)));
    if (runner && ridden && mouth) this.models = { runner, ridden, mouth };
  }

  tick(): void {
    this.now++;
    const worms = this.ctx.sandwormSystem.getWorms();
    for (const worm of worms) {
      let runner = this.runners.get(worm);
      if (!runner) this.runners.set(worm, runner = { x: worm.x, z: worm.z, turn: worm.eid >= 0 ? Rotation.y[worm.eid] : Math.random() * 6, sign: this.now, body: null });
      if (worm.kind === 'great') this.rise(worm, runner); else this.run(worm, runner);
    }
    for (const [worm, runner] of this.runners) {
      if (worms.includes(worm)) continue;
      this.runners.delete(worm);
      if (runner.body) { runner.body.isGone = true; this.leaving.add(runner.body); }
    }
    for (const body of this.leaving) {
      body.before.copy(body.now);
      body.performer.tick(body.figure.visible);
      if (!body.performer.isOver && body.beast === 'mouth') continue;
      this.leaving.delete(body);
      this.drop(body);
    }
    for (let i = this.morsels.length - 1; i >= 0; i--) if (!this.gulp(this.morsels[i])) this.morsels.splice(i, 1);
    this.hammer();
    this.encircle(worms.filter(hunts));
  }

  /** Also under the shroud: whoever has units on the sand must see where it is. */
  private encircle(hunting: readonly Worm[]): void {
    const beat = Math.sin(this.now * 0.2);
    let used = 0;
    const mark = (x: number, z: number, radius: number, color: number, width: number): void => {
      const ring = this.rings[used++] ??= new GroundRing(this.scene.scene, this.ground, RING, true);
      ring.paint(color);
      ring.show(x, z, radius, width);
    };
    for (const { x, z, kind, target } of hunting) {
      mark(x, z, (kind === 'great' ? GREAT_RING_AT : RING_AT) + beat, RING, 1.5);
      if (target >= 0 && Owner.playerId[target] === PLAYER && Position.x[target] >= 0) mark(Position.x[target], Position.z[target], Size.radius[target] + 1.2 + 0.4 * beat, PREY, 0.6);
    }
    for (const ring of this.rings.slice(used)) ring.hide();
  }

  /** Comes out of the sand. */
  private body(runner: Runner, beast: Beast, eid: number): Body | null {
    if (runner.body?.beast === beast) return runner.body;
    if (!this.models) return null;
    if (runner.body) this.drop(runner.body);
    const model = this.models[beast], figure = new Figure(model), performer = new Performer(figure, this.effects.particles);
    const now = new THREE.Matrix4().makeRotationY(runner.turn).setPosition(runner.x, this.ground(runner.x, runner.z), runner.z);
    figure.place.copy(now);
    this.scene.stage.add(figure);
    if (eid >= 0) this.units.lend(eid, figure);
    if (beast === 'mouth') performer.play(model.clip('Stationary'), { loop: false, speed: MOUTH_COMES });
    else performer.play(beast === 'ridden' ? model.clip('Move Start', 'Move') : model.clip('Surface', 'Move Start'), { loop: false });
    return runner.body = { beast, figure, performer, before: now.clone(), now, isGone: false };
  }

  private drop({ figure, performer }: Body): void { performer.end(); this.scene.stage.remove(figure); }

  /** A crawler, or one with a rider. */
  private run(worm: Worm, runner: Runner): void {
    const dx = worm.x - runner.x, dz = worm.z - runner.z, speed = Math.hypot(dx, dz);
    if (worm.eid >= 0) runner.turn = Rotation.y[worm.eid];
    else if (speed > 0.02 && speed < 5) {
      const off = ((Math.atan2(dx, dz) - runner.turn + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      runner.turn += THREE.MathUtils.clamp(off, -0.12, 0.12);
    }
    runner.x = worm.x; runner.z = worm.z;
    const isSeen = worm.kind === 'ridden' && Owner.playerId[worm.eid] === 0 || this.fog.sees(worm.x, worm.z);
    const body = worm.state === 'sign' ? null : this.body(runner, worm.kind === 'ridden' || runner.body?.beast === 'ridden' ? 'ridden' : 'runner', worm.eid);
    if (body) this.crawl(worm, runner, body, isSeen, speed > 0.02);
    if (!isSeen) return;

    const sin = Math.sin(runner.turn), cos = Math.cos(runner.turn);
    if (speed > 0.02 || this.now % 3 === 0) {
      this.throwSand(worm.x + sin * 1.5, worm.z + cos * 1.5, 1.4, RIDGE);
      if (this.now % 2 === 0) this.throwSand(worm.x - sin * 3, worm.z - cos * 3, 2, RIDGE);
      if (speed > 0.02 && this.now % 5 === 0) this.marks.lay(Stain.Dust, worm.x - sin * 2, worm.z - cos * 2, 4.4, { turn: runner.turn, length: 4.6, seconds: 14, fadesFrom: 0.9, alpha: 0.45, color: [0.62, 0.45, 0.33] });
    }
    if (worm.state === 'sinking' && this.now % 2 === 0) this.throwSand(worm.x, worm.z, 1.5, SPRAY);
    if (this.now < runner.sign || worm.kind === 'ridden') return;
    runner.sign = this.now + 28 + Math.floor(Math.random() * 40);
    this.sign(worm.x + (Math.random() - 0.5) * 5 + sin * 4, worm.z + (Math.random() - 0.5) * 5 + cos * 4, worm.state === 'sign' ? 1 : 2);
  }

  private crawl(worm: Worm, runner: Runner, { beast, figure, performer, before, now }: Body, isSeen: boolean, isMoving: boolean): void {
    const { model } = figure;
    if (worm.state === 'sinking') { const sink = model.clip('Sink'); if (sink) performer.play(sink, { loop: false, speed: 1.7 }); }
    else if (beast === 'ridden' && !isMoving) {
      // It lifts its head out of the sand while it waits, so that one sees what the rider stands on
      const isUp = performer.clip?.name.startsWith('Deploy Gun');
      if (!isUp) performer.play(model.clip('Deploy Gun'), { loop: false });
      else if (performer.isOver) performer.play(model.clip('Deploy Gun Hold'), { loop: true });
    } else if (performer.isOver || !performer.clip || performer.clip.name.startsWith('Deploy Gun')) performer.play(model.clip('Move', 'Stationary'), { loop: true });
    figure.visible = isSeen;
    figure.house.copy(sidePaint(Owner.playerId[worm.eid]));
    before.copy(now);
    // The model with a rider has no way down of its own
    const deep = worm.state === 'sinking' && beast === 'ridden' ? (this.ground(worm.x, worm.z) - Position.y[worm.eid]) * 2 : 0;
    now.makeRotationY(runner.turn).setPosition(worm.x, this.ground(worm.x, worm.z) - deep, worm.z);
    performer.tick(isSeen);
  }

  /** The great worm: first the ground shakes, then the mouth opens under its prey and goes down again. */
  private rise(worm: Worm, runner: Runner): void {
    const isSeen = this.fog.sees(worm.x, worm.z), body = this.body(runner, 'mouth', worm.eid);
    if (body) {
      const { figure, performer, before, now } = body;
      figure.visible = isSeen;
      if (worm.eid >= 0) this.units.lend(worm.eid, figure);
      if (worm.state !== 'sign' && performer.speed !== MOUTH_SPEED) { performer.speed = MOUTH_SPEED; performer.time = Math.max(performer.time, MOUTH_OUT); }
      before.copy(now);
      performer.tick(isSeen);
    }
    if (!isSeen) return;
    if (worm.state === 'sign') {
      if (this.now % 2 === 0) this.throwSand(worm.x, worm.z, 4, RIDGE);
      if (this.now % 20 === 0) this.scene.shake(0.15);
      if (this.now >= runner.sign) { runner.sign = this.now + 34; this.sign(worm.x + (Math.random() - 0.5) * 6, worm.z + (Math.random() - 0.5) * 6, 0); }
      return;
    }
    const angle = Math.random() * Math.PI * 2, out = 5 + Math.random() * 2.5;
    if (this.now % 2 === 0) this.throwSand(worm.x + Math.cos(angle) * out, worm.z + Math.sin(angle) * out, 1, worm.life > 90 ? SPRAY : RIDGE);
    if (this.now % 14 === 0) this.scene.shake(0.12);
  }

  private throwSand(x: number, z: number, spread: number, emitter: Emitter): void {
    const px = x + (Math.random() - 0.5) * spread * 2, pz = z + (Math.random() - 0.5) * spread * 2;
    this.effects.particles.burst(emitter, upright.makeRotationX(Math.PI / 2).setPosition(px, this.ground(px, pz) + 0.2, pz));
  }

  /** The violet lightning over the sand; 0 is the largest. */
  sign(x: number, z: number, size: number): Playing | null {
    this.effects.flash(x, this.ground(x, z) + 1.5, z, '#a050ff', 14 - size * 3, 20);
    return this.effects.playArt(`WormSign${size}`, x, this.ground(x, z), z, { rotation: Math.random() * Math.PI * 2 });
  }

  /** The nearest worm takes its prey down with it. */
  swallow(eid: number): void {
    const x = Position.x[eid], z = Position.z[eid];
    let nearest: [Worm, Runner] | null = null, gap = 20;
    for (const pair of this.runners) {
      const far = Math.hypot(pair[1].x - x, pair[1].z - z);
      if (far < gap) { gap = far; nearest = pair; }
    }
    const figure = this.units.handOver(eid);
    if (!figure) return;
    if (!nearest) { this.scene.stage.remove(figure); return; }
    const [worm, runner] = nearest, isGreat = worm.kind === 'great';
    this.morsels.push({ figure, worm: runner, isGreat, x, y: this.ground(x, z), z, turn: Rotation.y[eid], age: 0 });
    if (isGreat) return;
    const bite = runner.body?.figure.model.clip('Fire 0');
    if (bite) runner.body!.performer.play(bite, { loop: false, restart: true, speed: 1.4 });
    if (this.fog.sees(x, z)) for (let i = 0; i < 4; i++) this.throwSand(x, z, 1.5, SPRAY);
  }

  private gulp(morsel: Morsel): boolean {
    if (++morsel.age < (morsel.isGreat ? GREAT_GULP : GULP)) {
      if (!morsel.isGreat && morsel.age % 2 === 0 && morsel.figure.visible) this.throwSand(morsel.x, morsel.z, 1.2, SPRAY);
      return true;
    }
    this.scene.stage.remove(morsel.figure);
    return false;
  }

  private placeMorsel({ figure, worm, isGreat, x, y, z, turn, age }: Morsel, alpha: number): void {
    const t = (age + alpha) / (isGreat ? GREAT_GULP : GULP);
    // Up with the lips, a moment on the edge, then down the throat; a crawler only pulls down
    const up = isGreat ? THREE.MathUtils.smoothstep(t, 0, 0.5) : 0, down = THREE.MathUtils.smoothstep(t, isGreat ? 0.5 : 0, 1), in_ = THREE.MathUtils.smoothstep(t, 0, 0.7);
    tumble.set(Math.sin(t * 9) * 0.35 * (isGreat ? up : down) + down * 0.9, turn + t * 1.2, Math.cos(t * 8) * 0.3 * t);
    figure.place.makeRotationFromEuler(tumble).setPosition(x + (worm.x - x) * in_, y + up * 8 - down * (isGreat ? 14 : 4.5), z + (worm.z - z) * in_);
  }

  /** The Fedaykin's model has the thumper with it; the sand leaps each time its hammer comes down. */
  private hammer(): void {
    for (const eid of this.ctx.specials.calling.keys()) {
      if (!this.units.isShown(eid) || !this.units.nodeAt(eid, 'Box01~', foot) || !this.units.nodeAt(eid, 'Box02~', matrix)) continue;
      const [x, y, z] = foot.elements.slice(12, 15), hammer = matrix.elements[13] - y;
      if (hammer < 0.05 && (this.hammers.get(eid) ?? 0) >= 0.05 && y < this.ground(x, z) + 0.2) this.thump(x, z);
      this.hammers.set(eid, hammer);
    }
    for (const eid of this.hammers.keys()) if (!this.ctx.specials.calling.has(eid)) this.hammers.delete(eid);
  }

  thump(x: number, z: number): void {
    const floor = this.ground(x, z);
    for (let i = 0; i < 11; i++) {
      const angle = (i + Math.random()) / 11 * Math.PI * 2;
      matrix.makeTranslation(x + Math.cos(angle) * 0.3, floor + 0.15, z + Math.sin(angle) * 0.3);
      matrix.elements[8] = -Math.cos(angle); matrix.elements[9] = -0.05; matrix.elements[10] = -Math.sin(angle);
      this.effects.particles.burst({ ...RIDGE, mode: 'node', count: 1, size: 13, speed: 3.4, speedMore: 0.4, life: 16, lifeMore: 4, alpha: 210, gravity: 0 }, matrix);
    }
  }

  frame(alpha: number): void {
    const show = ({ figure, before, now, performer }: Body): void => {
      for (let i = 0; i < 16; i++) figure.place.elements[i] = before.elements[i] + (now.elements[i] - before.elements[i]) * alpha;
      performer.show(alpha);
    };
    for (const { body } of this.runners.values()) if (body) show(body);
    for (const body of this.leaving) show(body);
    for (const morsel of this.morsels) this.placeMorsel(morsel, alpha);
  }
}
