import * as THREE from 'three';
import type { ArtEntry } from '../config/ArtIniParser';
import { look } from './Look';
import { loadModel, MODEL_SCALE } from './original/OriginalModel';
import { Particles } from './Particles';
import { Performer } from './Performer';
import type { SceneManager } from './SceneManager';
import { Sprites } from './Sprites';
import { Figure } from './Stage';
import { Lamps, type Glow } from './Lamps';
import { setLights } from './Surroundings';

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
  /** Ticks that it stays where it is, however long its movement: Infinity until stop() is called. */
  stays?: number;
  /** Called each tick; returns false when it is over. */
  move?: (place: THREE.Matrix4, age: number) => boolean;
  onEnd?: () => void;
}

export interface Playing { readonly performer: Performer | null; stop(): void }

interface Act extends Playing { performer: Performer | null; options: PlayOptions; place: THREE.Matrix4; before: THREE.Matrix4; age: number; isStopped: boolean }
/** Of the last column of a matrix, where it stands */
const X = 12, Y = 13, Z = 14;

/** A light that shrinks and is gone, e.g. of sparks. */
interface Flash { position: THREE.Vector3; color: THREE.Color; glow: Glow; age: number; life: number }

/**
 * The light that the original's program gives to every explosion, whatever its size: so far over the ground, yellow,
 * and in so many ticks it has swollen to its range and shrunk again.
 */
const BLAST = { height: 50 * MODEL_SCALE, color: new THREE.Color(1, 180 / 255, 39 / 255), glow: { range: 410 * MODEL_SCALE, swells: 4, shrinks: 28 } };
/** In the rich look it is the orange of fire, and not so many times too bright that sand turns to sulphur for yards around. */
const RICH_BLAST = { color: new THREE.Color(1, 0.4, 0.09), glow: { ...BLAST.glow, dims: 1.3 } };

/** World units beside the picture, and how many effects at once are many. */
const BESIDE = 20, MANY_ACTS = 250;

/**
 * Effects that belong to no unit: the original's own explosion, hit, muzzle and debris models, single particles,
 * and lights. Units play theirs through a Performer of their own.
 */
export class Effects {
  readonly sprites: Sprites;
  readonly particles: Particles;
  private readonly acts = new Set<Act>();
  /** Those among them that move, and near the picture: they go on their way in each picture. */
  private readonly moving: Act[] = [];
  private readonly flashes: Flash[] = [];
  private readonly lamps = new Lamps();
  private readonly drawers: ((sprites: Sprites) => void)[] = [];
  onSound: ((sound: string, x: number, z: number) => void) | null = null;

  constructor(private readonly scene: SceneManager, private readonly art: Map<string, ArtEntry>) {
    this.sprites = new Sprites(scene.stage.time);
    scene.hasSoft = () => this.sprites.standing > 0;
    this.particles = new Particles(this.sprites);
    scene.scene.add(this.sprites.mesh);
  }

  /** In a large battle nothing begins that nobody sees: there is enough to do in the picture. So far beside it nothing is seen of a blast or a cloud. */
  spares(x: number, y: number, z: number): boolean {
    return (this.acts.size > MANY_ACTS || this.particles.isCrowded) && !this.scene.stage.sight.has(x, y, z, BESIDE);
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
    if (!options.move && this.spares(place.elements[X], place.elements[Y], place.elements[Z])) return act;
    const name = file.replace(/\.x[ab]f$/i, '');
    void loadModel(`${name}.xbf`).then(model => {
      if (!model || act.isStopped) return;
      const figure = new Figure(model);
      figure.place.copy(act.place);
      if (options.house) figure.house.copy(options.house);
      act.performer = new Performer(figure, this.particles);
      act.performer.hasTurns = true;
      act.performer.isStepped = options.isStepped ?? false;
      // Most of them stand where they began, and the card plays their movement
      if (!options.move) { figure.isLive = false; figure.performer = act.performer; }
      act.performer.onSound = sound => this.onSound?.(sound, act.place.elements[12], act.place.elements[14]);
      act.performer.play(model.clip(options.clip ?? 'Stationary', 'Stationary', 'Move', 'Fire 0') ?? { name: 'All', start: 0, end: model.frameCount - 1 }, { loop: options.loop ?? false, speed: options.speed ?? 1 });
      this.scene.stage.add(figure);
      this.acts.add(act);
    });
    return act;
  }

  /** A light that goes out within so many ticks. It is bright up to about a fifth of its range. */
  flash(x: number, y: number, z: number, color: THREE.ColorRepresentation, range: number, life = 8): void {
    this.flashes.push({ position: new THREE.Vector3(x, y, z), color: new THREE.Color().set(color).convertLinearToSRGB(), glow: { range, swells: 0, shrinks: life }, age: 0, life });
  }

  /** For what draws sprites, e.g. selection rings: after each step, and when the view has moved far. */
  onDraw(draw: (sprites: Sprites) => void): void { this.drawers.push(draw); }

  tick(): void {
    const { stage } = this.scene, { sight } = stage, turns = Math.min(3, 1 + Math.floor(this.acts.size / MANY_ACTS));
    this.moving.length = 0;
    for (const act of this.acts) {
      const performer = act.performer!;
      act.age++;
      // Some steps at once, as with the units: the card draws what lies between
      if (turns > 1 && !act.options.move && act.age % turns && !performer.isFresh && !act.isStopped) continue;
      if (act.options.move) act.before.copy(act.place);
      const { move, stays } = act.options, goesOn = !act.isStopped && (move ? move(act.place, act.age) : stays !== undefined ? act.age < stays : !performer.isOver);
      if (!goesOn) {
        performer.end();
        this.scene.stage.remove(performer.figure);
        this.acts.delete(act);
        act.options.onEnd?.();
        continue;
      }
      // What it leaves behind, it leaves where it is now
      const { elements: e } = act.place, isNear = sight.has(e[X], e[Y], e[Z], BESIDE);
      if (act.options.move) {
        performer.figure.place.copy(act.place);
        if (isNear) this.moving.push(act);
      }
      performer.tick(!act.options.isQuiet && (isNear || !this.particles.isCrowded));
    }
    this.particles.tick();
    let burning = 0;
    for (const flash of this.flashes) if (++flash.age < flash.life) this.flashes[burning++] = flash;
    this.flashes.length = burning;
    stage.touch();
  }

  /** The lights of these performers and of all effects, the nearest to the middle of the picture. */
  frame(alpha: number, performers: Iterable<Performer>): void {
    for (const act of this.moving) {
      const { figure } = act.performer!;
      for (let i = 0; i < 16; i++) figure.place.elements[i] = act.before.elements[i] + (act.place.elements[i] - act.before.elements[i]) * alpha;
      act.performer!.show(act.options.isStepped ? 0 : alpha);
    }
    const { stage } = this.scene;
    if (stage.isFresh) {
      this.choose(performers);
      this.sprites.begin(this.scene.camera, stage.sight);
      this.particles.most = this.scene.quality.clouds;
      this.particles.draw();
      for (const draw of this.drawers) draw(this.sprites);
      this.sprites.end();
    }
    setLights(this.lamps.shine(alpha));
  }

  /** Which lights count until the next step. */
  private choose(performers: Iterable<Performer>): void {
    const { lamps } = this;
    lamps.begin(this.scene.cameraTarget);
    for (const { position: { x, y, z }, color, glow, age } of this.flashes) lamps.add(x, y, z, glow, age, age, color);
    for (const act of this.acts) {
      if (act.performer!.lights.length) lamps.addThoseOf(act.performer!);
      if (!act.options.isBlast) continue;
      const { elements: e } = act.place, { glow, color } = look.air.value > 0 ? RICH_BLAST : BLAST;
      lamps.add(e[X], e[Y] + BLAST.height, e[Z], glow, act.age, act.age + 0.5, color);
    }
    for (const performer of performers) lamps.addThoseOf(performer);
    lamps.choose();
  }

  clear(): void {
    for (const act of this.acts) { act.performer!.end(); this.scene.stage.remove(act.performer!.figure); }
    this.acts.clear();
    this.flashes.length = 0;
    this.particles.clear();
  }
}
