import * as THREE from 'three';
import { ONCE, type Clip, type LightSpec, type Stretch } from './original/FxData';
import { MODEL_SCALE, Turn, type ModelNode } from './original/OriginalModel';
import { isLamp, type Particles } from './Particles';
import type { Figure } from './Stage';

/**
 * Plays a model's named movements, and with them what the makers put on the same timeline: smoke, sparks, lamps,
 * lights and sounds. Time runs in frames, 25 a second, one each tick of the game.
 */
interface Running { emitter: number; node: number; wait: number; isStopping: boolean; isGone: boolean }
export interface NodeLight { light: LightSpec; node: number }

const flip = new THREE.Matrix4().makeScale(MODEL_SCALE, MODEL_SCALE, -MODEL_SCALE);
const place = new THREE.Matrix4();
const turn = new THREE.Matrix4();
const joint = new THREE.Vector3();
const bends = [{ joint: -1, angle: 0 }, { joint: -1, angle: 0 }];

export class Performer {
  clip: Clip | null = null;
  /** Frames since the clip began. */
  time = 0;
  speed = 1;
  isLooping = true;
  isOver = false;
  readonly lights: NodeLight[] = [];
  onSound: ((sound: string) => void) | null = null;
  /** It goes from frame to frame without anything between. */
  isStepped = false;
  private running: Running[] = [];
  /** Which stretch of the movement is played, and for the how manieth time. */
  private stretch = 0;
  private round = 0;
  /** It has begun since the last tick. */
  isFresh = true;
  /** The figure is gone; nothing may follow it. */
  private isGone = false;

  constructor(readonly figure: Figure, private readonly particles: Particles) {}

  get smokes(): boolean { return this.running.length > 0; }

  play(clip: Clip | null, { loop = true, speed = 1, restart = false } = {}): void {
    if (clip === this.clip && !restart) { this.speed = speed; this.isLooping = loop; return; }
    this.clip = clip;
    this.time = this.stretch = this.round = 0;
    this.at = Performer.step;
    this.speed = speed;
    this.isLooping = loop;
    this.isOver = false;
    this.isFresh = true;
    this.stopAll();
    this.lights.length = 0;
  }

  /** On to this part of the movement, 0 to 1, with all that would burn and smoke by then. */
  skip(part: number): void {
    if (!this.clip) return;
    const { start, end } = this.range(this.clip), time = Math.floor((end - start) * part);
    if (time < 1) return;
    this.isFresh = false;
    this.events(start, start + time, false);
    this.time = time;
  }

  private stopAll(): void {
    for (const run of this.running) run.isGone = true;
    this.running = [];
  }

  private range(clip: Clip): { start: number; end: number } { return clip.stretches?.[this.stretch] ?? clip; }

  /** The stretch is played: is there another round or another stretch to follow? */
  private goesOn(stretches: Stretch[]): boolean {
    if (++this.round < stretches[this.stretch].times) return true;
    this.round = 0;
    if (++this.stretch < stretches.length) return true;
    this.stretch = this.isLooping ? 0 : stretches.length - 1;
    return this.isLooping;
  }

  /** Of the battle: whoever shows one counts on */
  static step = 0;
  /** In a crowd each has its turn only every second time or less. All others have it in each step. */
  hasTurns = false;
  /** The step of its last tick */
  private at = Performer.step;
  /** Steps that have gone by since then */
  private get lag(): number { return this.hasTurns ? Performer.step - this.at : 0; }

  /** One tick of the game, with those before it that were left out. isSeen false spares the effects of what nobody sees. */
  tick(isSeen = true): void {
    const steps = Math.max(1, this.lag);
    this.at = Performer.step;
    // Who lies dead has nothing more to do
    if (!this.clip || this.isOver && !this.running.length) return;
    const { start, end } = this.range(this.clip);
    const length = end - start;
    if (this.isFresh) {
      this.isFresh = false;
      this.events(start, start, isSeen);
    } else if (!this.isOver) {
      const before = this.time;
      this.time += this.speed * steps;
      if (this.time > length) {
        if (this.clip.stretches ? this.goesOn(this.clip.stretches) : this.isLooping && length > 0) {
          this.events(start + Math.floor(before) + 1, end, isSeen);
          this.time = length > 0 ? this.time % length : 0;
          const next = this.range(this.clip);
          this.events(next.start, next.start + Math.floor(this.time), isSeen);
        } else {
          this.events(start + Math.floor(before) + 1, end, isSeen);
          this.time = length;
          this.isOver = true;
          if (!this.isLooping) this.stopAll();
        }
      } else this.events(start + Math.floor(before) + 1, start + Math.floor(this.time), isSeen);
    }
    if (!isSeen) return;
    for (const run of this.running) {
      if ((run.wait -= steps) >= 0) continue;
      const emitter = this.figure.model.fx.emitters[run.emitter], isOnlyOne = emitter.wait === ONCE || isLamp(emitter);
      run.wait = isOnlyOne ? Infinity : emitter.wait;
      const soft = this.particles.ofModel(emitter);
      if (!this.particles.takes(soft)) continue;
      // A lamp goes out when it stops: the next movement lights it again
      this.particles.set(soft, this.nodePlace(run.node, place), out => !(isOnlyOne && run.isGone) && this.nodePoint(run.node, out), this.figure.house, emitter);
    }
    let kept = 0;
    for (const run of this.running) if (!(run.isGone = run.isStopping)) this.running[kept++] = run;
    this.running.length = kept;
  }

  private events(from: number, to: number, isSeen: boolean): void {
    if (to < from) return;
    const { model } = this.figure;
    const { events } = model.fx;
    if (!events.length) return;
    for (let i = model.firstEvent(from); i < events.length && events[i].frame <= to; i++) {
      const event = events[i];
      if (event.chance < 1 && Math.random() > event.chance) continue;
      if (event.kind === 'emit') {
        const node = model.node(event.node);
        const already = this.running.find(run => run.emitter === event.emitter && run.node === node);
        // Stopped at the end of a round and begun again with the next: it goes on.
        if (already) already.isStopping = false;
        else if (node >= 0) this.running.push({ emitter: event.emitter, node, wait: 0, isStopping: false, isGone: false });
      } else if (event.kind === 'emitStop') {
        const node = model.node(event.node);
        // It has its turn first if it began in this very tick.
        for (const run of this.running) if (run.emitter === event.emitter && run.node === node) run.isStopping = true;
      } else if (event.kind === 'light') {
        const node = model.node(event.node);
        // A light that swells is written as one after the other
        const old = this.lights.find(light => light.node === node);
        if (old) old.light = event.light;
        else if (node >= 0) this.lights.push({ light: event.light, node });
      } else if (event.kind === 'sound' && isSeen) this.onSound?.(event.sound);
    }
  }

  /** Between two ticks: what the figure shows. */
  show(alpha: number): void {
    const { clip, figure } = this;
    if (!clip) { figure.frame = figure.nextFrame = 0; figure.blend = 0; return; }
    const { start, end } = this.range(clip);
    const length = end - start;
    let time = this.time + (this.isOver || this.isFresh ? 0 : (alpha + this.lag) * this.speed);
    if (time >= length) time = this.isLooping && length > 0 ? time % length : length;
    else if (time < 0) time = this.isLooping ? time + length : 0;
    const whole = Math.floor(time);
    figure.frame = Math.min(start + whole, figure.model.frameCount - 1);
    figure.nextFrame = Math.min(figure.frame + 1, figure.model.frameCount - 1, end);
    figure.blend = time - whole;
  }

  /** The same for the graphics card, which then finds the frames of each picture by itself: see ROW in Stage.ts. */
  tell(out: Float32Array, at: number): void {
    const { clip } = this;
    if (!clip) { out[at] = out[at + 1] = out[at + 2] = out[at + 3] = 0; return; }
    const { start, end } = this.range(clip), length = end - start;
    out[at] = start;
    out[at + 1] = this.isLooping && length > 0 ? -1 - length : length;
    const pace = this.isOver || this.isFresh || this.isStepped ? 0 : this.speed;
    out[at + 2] = this.time + this.lag * pace;
    out[at + 3] = pace;
  }

  /** The angles by which a node is turned with its turrets, each round a joint; the inner one first. */
  private turns(node: ModelNode): number {
    const { turret, turret2, model } = this.figure;
    bends[0].joint = node.joint;
    bends[0].angle = node.turn === Turn.First ? turret : node.turn === Turn.Second ? turret2 : turret2 - turret;
    if (node.turn === Turn.None) return 0;
    if (node.turn !== Turn.SecondOnFirst) return 1;
    bends[1].joint = model.baseOf(node);
    bends[1].angle = turret;
    return 2;
  }

  /** A node of the model in the world, with the model's scale. */
  nodePlace(node: number, out: THREE.Matrix4): THREE.Matrix4 {
    const { figure } = this, { model } = figure;
    figure.settle();
    model.nodeMatrix(node, figure.frame, out);
    for (let i = 0, count = this.turns(model.nodes[node]); i < count; i++) {
      const { x, y, z } = model.nodeSpot(bends[i].joint, figure.frame, joint);
      out.premultiply(turn.makeTranslation(-x, -y, -z)).premultiply(turn.makeRotationY(-bends[i].angle)).premultiply(turn.makeTranslation(x, y, z));
    }
    return out.premultiply(flip).premultiply(figure.place);
  }

  nodePoint(node: number, out: THREE.Vector3): boolean {
    const { figure } = this;
    if (this.isGone || !figure.visible) return false;
    figure.settle();
    const { model, frame } = figure;
    model.nodeSpot(node, frame, out);
    for (let i = 0, count = this.turns(model.nodes[node]); i < count; i++) {
      const { x, z } = model.nodeSpot(bends[i].joint, frame, joint);
      const c = Math.cos(-bends[i].angle), s = Math.sin(-bends[i].angle), dx = out.x - x, dz = out.z - z;
      out.set(x + c * dx + s * dz, out.y, z - s * dx + c * dz);
    }
    out.set(out.x * MODEL_SCALE, out.y * MODEL_SCALE, -out.z * MODEL_SCALE).applyMatrix4(figure.place);
    return true;
  }

  end(): void {
    this.isGone = true;
    this.stopAll();
    this.lights.length = 0;
  }
}
