import * as THREE from 'three';
import type { ArtEntry } from '../config/ArtIniParser';
import { loadModel, MODEL_SCALE } from './original/OriginalModel';
import { Particles } from './Particles';
import { Performer } from './Performer';
import type { SceneManager } from './SceneManager';
import { Sprites } from './Sprites';
import { Figure } from './Stage';
import { MAX_LIGHTS, setLights, type PointGlow } from './Surroundings';

export interface PlayOptions {
  /** Radians; 0 looks to +z. */
  rotation?: number;
  scale?: number;
  house?: THREE.Color;
  /** Goes on until stop() is called. */
  loop?: boolean;
  speed?: number;
  clip?: string;
  /** Without the smoke and sparks of its own timeline. */
  isQuiet?: boolean;
  /** From frame to frame without anything between: a flash of lightning is another one in each, and halfway between two stood sheets of light. */
  isStepped?: boolean;
  /** An explosion, large or small: it lights up what is round it. */
  isBlast?: boolean;
  /** Called each tick; returns false when it is over. */
  move?: (place: THREE.Matrix4, age: number) => boolean;
  onEnd?: () => void;
}

export interface Playing { readonly performer: Performer | null; stop(): void }

interface Act extends Playing { performer: Performer | null; options: PlayOptions; place: THREE.Matrix4; before: THREE.Matrix4; age: number; isStopped: boolean }

/** A light that shrinks and is gone, e.g. of sparks. */
interface Flash { position: THREE.Vector3; color: THREE.Color; range: number; age: number; life: number }

/**
 * The light that the original's program gives to every explosion, whatever its size: so far over the ground, yellow,
 * and in so many ticks it has swollen to its range and shrunk again.
 */
const BLAST = { height: 50 * MODEL_SCALE, color: new THREE.Color(1, 180 / 255, 39 / 255), range: 410 * MODEL_SCALE, swells: 4, shrinks: 28 };
/** At its range a light has this share of its strength. */
const LAST = 0.03;
/** Of two lights that are as near to each other as this share of their range only the larger one counts. */
const SAME_PLACE = 0.12;

/**
 * Effects that belong to no unit: the original's own explosion, hit, muzzle and debris models, single particles,
 * and lights. Units play theirs through a Performer of their own.
 */
const here = new THREE.Vector3();

export class Effects {
  readonly sprites = new Sprites();
  readonly particles = new Particles(this.sprites);
  private readonly acts = new Set<Act>();
  private flashes: Flash[] = [];
  private readonly glows: PointGlow[] = [];
  private readonly spareGlows: PointGlow[] = [];
  private readonly chosen: PointGlow[] = [];
  private readonly drawers: ((sprites: Sprites, alpha: number) => void)[] = [];
  onSound: ((sound: string, x: number, z: number) => void) | null = null;

  constructor(private readonly scene: SceneManager, private readonly art: Map<string, ArtEntry>) {
    scene.scene.add(this.sprites.mesh);
  }

  /** Plays what ArtIni.txt gives for a name of rules.txt, e.g. BigExplosion, Muzzle1, DebrisLarge. */
  playArt(name: string, x: number, y: number, z: number, options: PlayOptions = {}): Playing | null {
    const file = this.art.get(name)?.xaf;
    return file ? this.play(file, x, y, z, { isStepped: /lightning|wormsign/i.test(name), ...options }) : null;
  }

  /** Plays a model file once at a place. */
  play(file: string, x: number, y: number, z: number, options: PlayOptions = {}): Playing {
    const place = new THREE.Matrix4().makeRotationY(options.rotation ?? 0).scale(new THREE.Vector3().setScalar(options.scale ?? 1)).setPosition(x, y, z);
    return this.playAt(file, place, options);
  }

  playAt(file: string, place: THREE.Matrix4, options: PlayOptions = {}): Playing {
    const act: Act = {
      performer: null, options, place: place.clone(), before: place.clone(), age: 0, isStopped: false,
      stop: () => { act.isStopped = true; },
    };
    const name = file.replace(/\.x[ab]f$/i, '');
    void loadModel(`${name}.xbf`).then(model => {
      if (!model || act.isStopped) return;
      const figure = new Figure(model);
      figure.place.copy(act.place);
      if (options.house) figure.house.copy(options.house);
      act.performer = new Performer(figure, this.particles);
      act.performer.onSound = sound => this.onSound?.(sound, act.place.elements[12], act.place.elements[14]);
      act.performer.play(model.clip(options.clip ?? 'Stationary', 'Stationary', 'Move', 'Fire 0') ?? { name: 'All', start: 0, end: model.frameCount - 1 }, { loop: options.loop ?? false, speed: options.speed ?? 1 });
      this.scene.stage.add(figure);
      this.acts.add(act);
    });
    return act;
  }

  /** A light that goes out within so many ticks. It is bright up to about a fifth of its range. */
  flash(x: number, y: number, z: number, color: THREE.ColorRepresentation, range: number, life = 8): void {
    this.flashes.push({ position: new THREE.Vector3(x, y, z), color: new THREE.Color().set(color).convertLinearToSRGB(), range, age: 0, life });
  }

  /** For what draws sprites each frame, e.g. selection rings. */
  onDraw(draw: (sprites: Sprites, alpha: number) => void): void { this.drawers.push(draw); }

  tick(): void {
    for (const act of this.acts) {
      const performer = act.performer!;
      act.age++;
      if (act.options.move) act.before.copy(act.place);
      const goesOn = !act.isStopped && (act.options.move ? act.options.move(act.place, act.age) : !performer.isOver);
      if (!goesOn) {
        performer.end();
        this.scene.stage.remove(performer.figure);
        this.acts.delete(act);
        act.options.onEnd?.();
        continue;
      }
      performer.tick(!act.options.isQuiet);
    }
    this.particles.tick();
    this.flashes = this.flashes.filter(flash => ++flash.age < flash.life);
  }

  /** The lights of these performers and of all effects, the nearest to the middle of the picture. */
  frame(alpha: number, performers: Iterable<Performer>): void {
    for (const act of this.acts) {
      const { figure } = act.performer!;
      // Most of them stand where they began
      if (act.options.move) for (let i = 0; i < 16; i++) figure.place.elements[i] = act.before.elements[i] + (act.place.elements[i] - act.before.elements[i]) * alpha;
      act.performer!.show(act.options.isStepped ? 0 : alpha);
    }
    this.glows.length = 0;
    for (const { position, color, range, age, life } of this.flashes) this.shine(position, color, range * (1 - (age + alpha) / life));
    for (const act of this.acts) {
      this.collect(act.performer!);
      if (!act.options.isBlast) continue;
      const { elements: e } = act.place, age = act.age + alpha, { swells, shrinks, range, color, height } = BLAST;
      this.shine(here.set(e[12], e[13] + height, e[14]), color, range * Math.min(age / swells, 1 - (age - swells) / shrinks));
    }
    for (const performer of performers) this.collect(performer);
    setLights(this.brightest());

    this.sprites.begin(this.scene.camera, !this.scene.getPIPRenderer()?.visible);
    this.particles.draw(alpha);
    for (const draw of this.drawers) draw(this.sprites, alpha);
    this.sprites.end();
  }

  /** These are used again for each picture. */
  private nextGlow(): PointGlow {
    return this.spareGlows[this.glows.length] ??= { position: new THREE.Vector3(), color: new THREE.Color(), range: 0, fade: new THREE.Vector3() };
  }

  private shine(position: THREE.Vector3, color: THREE.Color, range: number): void {
    if (range <= 0.5) return;
    const glow = this.nextGlow();
    glow.position.copy(position);
    glow.color.copy(color);
    glow.range = range;
    glow.fade.set(0, 0.001 / MODEL_SCALE, 1 / LAST / (range * range));
    this.glows.push(glow);
  }

  private collect(performer: Performer): void {
    for (const { light: { color, range, attenuation: [still, far, farther] }, node } of performer.lights) {
      // The lightning of the palace and of the worms has a light that never gets weaker. It lies in the ground and would only colour its hollows
      if (far <= 0 && farther <= 0) continue;
      const glow = this.nextGlow();
      if (!performer.nodePoint(node, glow.position)) continue;
      glow.color.setRGB(color[0], color[1], color[2]);
      glow.range = range * MODEL_SCALE;
      glow.fade.set(still, far / MODEL_SCALE, farther / (MODEL_SCALE * MODEL_SCALE));
      this.glows.push(glow);
    }
  }

  /** As many as the shaders take: the widest, and of several in one place only one. */
  private brightest(): PointGlow[] {
    const { glows, chosen } = this, middle = this.scene.cameraTarget;
    if (glows.length <= MAX_LIGHTS) return glows;
    const weight = ({ position, range }: PointGlow): number => range / (20 + position.distanceTo(middle));
    glows.sort((a, b) => weight(b) - weight(a));
    chosen.length = 0;
    for (const glow of glows) {
      if (chosen.some(other => other.position.distanceTo(glow.position) < SAME_PLACE * Math.max(other.range, glow.range))) continue;
      chosen.push(glow);
      if (chosen.length === MAX_LIGHTS) break;
    }
    return chosen;
  }

  clear(): void {
    for (const act of this.acts) { act.performer!.end(); this.scene.stage.remove(act.performer!.figure); }
    this.acts.clear();
    this.flashes = [];
    this.particles.clear();
  }
}
