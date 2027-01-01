import * as THREE from 'three';
import type { Rules } from '../../core/GameContext';
import { Position, Rotation } from '../../core/ECS';
import type { Effects } from '../Effects';
import type { Emitter } from '../original/FxData';
import { loadModel, type OriginalModel } from '../original/OriginalModel';
import { Performer } from '../Performer';
import type { SceneManager } from '../SceneManager';
import type { Sprites } from '../Sprites';
import { Figure } from '../Stage';
import type { UnitRenderer } from '../UnitRenderer';
import { surroundings } from '../Surroundings';
import { own } from './Shapes';
import { WHIRL_HEIGHT, Whirlwind, funnel } from './Whirlwind';

/**
 * The sandstorm, where the rules have it (simulation/Sandstorm.ts): a funnel of sand with the wreckage that flies round in
 * the original's whirlwind, and sand that it drives before it. Near it the light is brown and dim. Whom it picks up it carries round and away.
 */
interface Load { figure: Figure; x: number; y: number; z: number; age: number; turn: number }

/** Steps until somebody is gone in the sand above */
const RISES = 70;
/** World units from the middle of the picture within which the storm darkens it */
const NEAR = 20, FAR = 64;
/** The flying sand reaches so far out. */
const HAZE = 17;
/** Lumps of sand that go round with the whirlwind, and steps until it has its full strength. */
const LUMPS = 44, GATHERS = 55;
const GUST: Emitter = own({ mode: 'node', count: 1, life: 24, lifeMore: 12, speed: 9, speedMore: 5, gravity: -0.03, size: 120, color: [330, 262, 190], alpha: 235, texture: '!@sm', pictures: 11, colorStep: [0, 0, 0, -7], colorEvery: 1, grow: 1.02, growEvery: 1 });
const GRAIN: Emitter = own({ mode: 'node', count: 1, life: 20, lifeMore: 10, speed: 15, speedMore: 9, gravity: 0, size: 2.6, color: [460, 400, 320], alpha: 230, texture: '!@sdust', pictures: 1 });
const SKIRT: Emitter = own({ mode: 'node', count: 1, life: 30, lifeMore: 14, speed: 5, speedMore: 3, gravity: -0.02, size: 62, color: [300, 262, 225], alpha: 220, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -6], colorEvery: 1, grow: 1.02, growEvery: 1 });
/** What is left of the map's light in the middle of it, for models and ground */
const INSIDE = { sun: 0.62, ambient: 1.12, tint: new THREE.Color(1, 0.9, 0.74) };
const LIGHTS = ['ambient', 'sun', 'groundAmbient', 'groundSun'] as const;

const matrix = new THREE.Matrix4(), tilt = new THREE.Euler(), spot = { x: 0, z: 0, radius: 0 };

export class Storm {
  private whirl: { figure: Figure; performer: Performer; before: THREE.Vector3; now: THREE.Vector3; leaves: boolean; seed: number; strength: number } | null = null;
  private readonly funnels = new Whirlwind();
  private seconds = 0;
  private loads: Load[] = [];
  private model: OriginalModel | null = null;
  /** 0 clear, 1 in the middle of it */
  private strength = 0;
  private daylight: Record<typeof LIGHTS[number], THREE.Color> | null = null;

  constructor(
    private readonly ctx: Pick<Rules, 'sandstorm'>, private readonly scene: SceneManager, private readonly effects: Effects, private readonly units: UnitRenderer,
    private readonly ground: (x: number, z: number) => number,
  ) {
    scene.scene.add(this.funnels.mesh);
    effects.onDraw(sprites => this.drawLumps(sprites));
  }

  /** Of the original's whirlwind the wreckage that flies round; its skin of a few flat faces and its ball of dust are replaced. */
  async load(): Promise<void> {
    const model = await loadModel('IN_Tornado_H0.xbf');
    if (model) model.fx.events = model.fx.events.filter(event => event.kind !== 'emit' && event.kind !== 'emitStop');
    this.model = model;
  }

  tick(): void {
    this.seconds += 0.04;
    const { at } = this.ctx.sandstorm;
    if (at && (!this.whirl || this.whirl.leaves)) this.raise(at);
    if (this.whirl && !this.walk(at)) this.whirl = null;
    const middle = this.scene.getCameraTarget();
    const wanted = at ? 1 - THREE.MathUtils.smoothstep(Math.hypot(middle.x - at.x, middle.z - at.z), NEAR, FAR) : 0;
    this.strength += THREE.MathUtils.clamp(wanted - this.strength, -0.02, 0.02);
    if (at) this.blow(at);
    this.loads = this.loads.filter(load => {
      if (++load.age < RISES) return true;
      this.scene.stage.remove(load.figure);
      return false;
    });
  }

  private raise(at: { x: number; z: number }): void {
    if (!this.model) return;
    if (this.whirl) this.drop();
    const figure = new Figure(this.model), performer = new Performer(figure, this.effects.particles);
    performer.play(this.model.clip('Move Start', 'Surface'), { loop: false });
    const now = new THREE.Vector3(at.x, this.ground(at.x, at.z), at.z);
    // Its wreckage flies nearer to the smaller funnel
    figure.place.makeScale(0.6, 0.7, 0.6).setPosition(now);
    this.scene.stage.add(figure);
    this.whirl = { figure, performer, before: now.clone(), now, leaves: false, seed: Math.random() * 20, strength: 0 };
  }

  private drop(): void {
    this.whirl!.performer.end();
    this.scene.stage.remove(this.whirl!.figure);
  }

  private walk(at: { x: number; z: number } | null): boolean {
    const whirl = this.whirl!, { performer, before, now, figure } = whirl;
    before.copy(now);
    whirl.strength = THREE.MathUtils.clamp(whirl.strength + (whirl.leaves ? -1 : 1) / GATHERS, 0, 1);
    if (at) now.set(at.x, this.ground(at.x, at.z), at.z);
    else if (!whirl.leaves) {
      whirl.leaves = true;
      performer.play(figure.model.clip('Move Stop', 'Sink'), { loop: false, restart: true });
    }
    if (performer.isOver) {
      if (whirl.leaves) { this.drop(); return false; }
      performer.play(figure.model.clip('Move'), { loop: true });
    }
    performer.tick();
    return true;
  }

  /** Sand that the wind drives round the whirlwind and up. */
  private blow(at: { x: number; z: number }): void {
    const middle = this.scene.getCameraTarget();
    if (Math.hypot(middle.x - at.x, middle.z - at.z) > 110) return;
    const fling = (emitter: Emitter, least: number, most: number, high: number, lift: number): void => {
      const angle = Math.random() * Math.PI * 2, out = least + Math.random() * (most - least), x = at.x + Math.cos(angle) * out, z = at.z + Math.sin(angle) * out;
      matrix.makeTranslation(x, this.ground(x, z) + 0.4 + Math.random() * high, z);
      // Along the circle, a little inwards and up. An emitter's own way is its -z side.
      matrix.elements[8] = Math.sin(angle) + Math.cos(angle) * 0.35; matrix.elements[9] = -lift; matrix.elements[10] = -Math.cos(angle) + Math.sin(angle) * 0.35;
      this.effects.particles.burst(emitter, matrix);
    };
    for (let i = 0; i < 2; i++) fling(SKIRT, 2, 7, 1, 0.15);
    if (Math.random() < 0.7) fling(GUST, 5, HAZE, 4, 0.1);
    for (let i = 0; i < 4; i++) fling(GRAIN, 4, HAZE, 5, 0.05);
  }

  /** Soft lumps of sand climb round the funnel, and a low ring of them is torn from the ground. */
  private drawLumps(sprites: Sprites): void {
    const picture = this.whirl && sprites.picture('!@sdust', 11);
    if (!picture) return;
    const { figure, seed, strength } = this.whirl!, [fx, fy, fz] = figure.place.elements.slice(12, 15);
    for (let i = 0; i < LUMPS; i++) {
      const own = i * 0.618034 % 1, isFoot = i % 3 === 0;
      const share = isFoot ? 0.02 : (own + this.seconds * (0.16 + 0.07 * (i % 5) / 5)) % 1 * 0.72;
      const { x, z, radius } = funnel(share, this.seconds, seed, spot);
      const angle = i * 2.4 + this.seconds * (isFoot ? 2.6 : 5.2 - 3.4 * share), breath = (own * 3 + this.seconds * 0.7) % 1;
      const out = isFoot ? radius * (0.7 + breath) : radius * (0.86 + 0.24 * own);
      const size = isFoot ? 1.5 + 2.2 * breath : 0.75 + 2.5 * share, alpha = strength * (isFoot ? 0.85 * Math.sin(Math.PI * breath) : 0.5 * Math.sin(Math.PI * Math.min(1, share / 0.72)) ** 0.7);
      sprites.add(fx + x + Math.sin(angle) * out, fy + share * WHIRL_HEIGHT + (isFoot ? 0.4 + breath * 0.8 : 0), fz + z + Math.cos(angle) * out, size, 1, 0.93, 0.84, alpha, picture, 2 + i % 7, { turn: angle });
    }
  }

  /** It picks somebody up. */
  take(eid: number): void {
    const figure = this.units.handOver(eid);
    if (figure) this.loads.push({ figure, x: Position.x[eid], y: Position.y[eid], z: Position.z[eid], age: 0, turn: Rotation.y[eid] });
  }

  /** Up and round, faster and faster, until the sand hides it. */
  private lift({ figure, x, y, z, age, turn }: Load, alpha: number): void {
    const t = (age + alpha) / RISES, out = 2.6 + t * 1.5, round = t * t * 26 + 1, middle = this.whirl?.now, pull = Math.min(1, t * 2.5);
    const cx = middle ? x + (middle.x - x) * pull : x, cz = middle ? z + (middle.z - z) * pull : z;
    figure.place.makeRotationFromEuler(tilt.set(Math.sin(t * 9) * 0.7 * t, turn + round, Math.cos(t * 7) * 0.6 * t))
      .setPosition(cx + Math.cos(round) * out * pull, y + t * t * 22, cz + Math.sin(round) * out * pull);
    figure.opacity = Math.min(1, (1 - t) * 4);
  }

  private light(): void {
    if (this.strength <= 0) {
      if (this.daylight) for (const name of LIGHTS) surroundings[name].value.copy(this.daylight[name]);
      this.daylight = null;
      return;
    }
    this.daylight ??= Object.fromEntries(LIGHTS.map(name => [name, surroundings[name].value.clone()])) as Record<typeof LIGHTS[number], THREE.Color>;
    for (const name of LIGHTS) {
      const color = surroundings[name].value.copy(this.daylight[name]), { strength } = this;
      const share = 1 + ((name.toLowerCase().includes('sun') ? INSIDE.sun : INSIDE.ambient) - 1) * strength;
      color.r *= share * (1 + (INSIDE.tint.r - 1) * strength); color.g *= share * (1 + (INSIDE.tint.g - 1) * strength); color.b *= share * (1 + (INSIDE.tint.b - 1) * strength);
    }
  }

  frame(alpha: number): void {
    this.light();
    this.funnels.begin(this.seconds + alpha * 0.04);
    if (this.whirl) {
      const { figure, performer, before, now, strength, seed } = this.whirl;
      figure.place.setPosition(before.x + (now.x - before.x) * alpha, before.y + (now.y - before.y) * alpha, before.z + (now.z - before.z) * alpha);
      performer.show(alpha);
      const [x, y, z] = figure.place.elements.slice(12, 15);
      this.funnels.add(x, y, z, strength, seed);
    }
    this.funnels.end();
    for (const load of this.loads) this.lift(load, alpha);
  }
}
