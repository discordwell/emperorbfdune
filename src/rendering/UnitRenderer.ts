import * as THREE from 'three';
import { EventBus, type DeathType } from '../core/EventBus';
import { TICK_MS } from '../core/Game';
import type { GameContext, Ground, Rules } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import {
  Body, BuildingType, Combat, Harvester, Health, MoveTarget, Owner, Position, Rotation, Selectable, Shield, TurretRotation, UnitType, Velocity, Veterancy, ViewRange,
  buildingQuery, hasComponent, renderEnter, renderExit, renderQuery, unitQuery, type World,
} from '../core/ECS';
import { worldOf } from '../config/Worlds';
import { padHeightAt } from '../simulation/Aircraft';
import { riseTicks } from '../simulation/Arrivals';
import { HarvesterState } from '../simulation/HarvestSystem';
import { later } from '../utils/Later';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Effects } from './Effects';
import type { FogOfWar } from './FogOfWar';
import { RememberedFigures, shapesOf, type Remembered, type SeenBuilding } from './Remembered';
import { openPicture } from './original/OriginalFiles';
import { expectModels, loadModel, MODEL_SCALE, type OriginalModel } from './original/OriginalModel';
import { pictureArray } from './original/Shelf';
import { Performer } from './Performer';
import type { SceneManager } from './SceneManager';
import { sidePaint } from './SideColors';
import type { Sprites } from './Sprites';
import { Seen } from './Sight';
import { Figure, setCloak, SLACK, WAY } from './Stage';
import { gunsOf } from './battle/Shapes';

/** Shows every unit and building with its original model, moving as its makers meant it. */

/** Worms are drawn by battle/Worms.ts, which lends its figure. */
export type Kind = 'infantry' | 'vehicle' | 'aircraft' | 'building' | 'worm';
type Pose = 'idle' | 'left' | 'right' | 'move' | 'lie' | 'crawl' | 'eat' | 'unload' | 'deployed' | 'mending' | 'buried' | 'asleep' | 'fly' | 'hover' | 'landed' | 'works' | 'grips' | 'cheers';

/** A way in, what goes on, a way out, and how one shoots so, by the makers' names. */
const POSES: Record<Pose, { enter?: string[]; hold: string[]; leave?: string[]; fire?: string[] }> = {
  idle: { hold: ['Stationary', 'Idle 0', 'Hover'] },
  left: { hold: ['Turn Left'] },
  right: { hold: ['Turn Right'] },
  move: { enter: ['Move Start'], hold: ['Move', 'Fly', 'Crawl'], leave: ['Move Stop'] },
  lie: { enter: ['StandToLayDown'], hold: ['Lay Down', 'Crouch', 'Stationary'], leave: ['LayDownToStand'], fire: ['Lay Down Fire', 'CrouchFire'] },
  crawl: { hold: ['Crawl', 'Move'] },
  eat: { enter: ['Harv Eat Start'], hold: ['Harv Eat Hold', 'Stationary'], leave: ['Harv Eat End'] },
  unload: { enter: ['Harv Unload Start'], hold: ['Harv Unload Hold', 'Stationary'], leave: ['Harv Unload End'] },
  deployed: { enter: ['Deploy Gun'], hold: ['Deploy Gun Hold', 'Stationary'], leave: ['Undeploy Gun'] },
  mending: { enter: ['Repair Arms Out'], hold: ['Repair Arms Hold', 'Stationary'], leave: ['Repair Arms In'] },
  buried: { enter: ['Sink'], hold: ['SinkHold', 'Stationary'], leave: ['Surface'] },
  asleep: { enter: ['Exit Portal'], hold: ['Deploy Gun Hold', 'Stationary'], leave: ['Undeploy Gun'] },
  fly: { enter: ['HoverToFly'], hold: ['Fly', 'Move', 'Stationary'] },
  hover: { enter: ['FlyToHover'], hold: ['Hover', 'Stationary'] },
  landed: { enter: ['Land'], hold: ['Stationary', 'Hover'], leave: ['Takeoff'] },
  grips: { enter: ['StartPickup'], hold: ['Pickup', 'Hover', 'Stationary'], leave: ['EndPickup'] },
  cheers: { hold: ['Win', 'Stationary'] },
  works: { enter: ['Move Start'], hold: ['Move', 'Stationary'], leave: ['Move Stop'] },
};
/** In these the whole body moves, and a shot is only seen at the barrel. */
const ON_THE_WAY: ReadonlySet<Pose> = new Set(['move', 'fly', 'crawl']);
/** Steps in which a big gun is set up or packed (simulation/abilities/bigGuns.ts) */
const SET_UP = 25;
/** So long a repair vehicle keeps its arms out after the last mend. */
const ARMS_OUT = 30;
/** Of a hidden unit of one's own, and of a hologram */
const VEILED = 0.35, HOLOGRAM = 0.6;
/** On rock the edges of units shine so much, those of men, whom one loses sooner, more. */
const EDGE = 0.45, EDGE_OF_MEN = 1.1;
/** Steps in which a refinery pad slides out. */
const SLIDE = 40;

/** How somebody goes down. Who is swallowed or blown away is moved by the worm or the storm. */
export type DeathKind = Exclude<DeathType, 'swallowed' | 'storm' | 'leeched'>;
const DEATHS: Record<DeathKind, string[]> = {
  normal: ['Shot 1', 'Shot 2', 'Explode'],
  dissolve: ['Gassed 1', 'Shot 1', 'Explode'],
  burn: ['Burnt 1', 'Shot 1', 'Explode'],
  electrify: ['Shot 2', 'Shot 1', 'Explode'],
  crush: ['Run Over 1', 'Shot 1', 'Explode'],
  explode: ['Blow Up 1', 'Blow Up 2', 'Explode'],
  wreck: ['Explode', 'Blow Up 1'],
  bigExplosion: ['Explode', 'Blow Up 2'],
};
/** Ticks that a body lies before it sinks into the sand. */
const LIES = 150;
const SINKS = 50;

/** Half the width of the rings' pictures: of a soldier, and of the others as a share of how broad they are. */
const RING_OF_MEN = 0.8, RING = 0.58, WIDEST_RING = 2, MOST_OF_A_SIGN = 1;
/** Seconds; `Velocity` is in world units a second */
const STEP = TICK_MS / 1000;
/** Radians a step, as the original has it */
const HALO_TURNS = -0.005;
/** World units */
const AT_POST = 2;

/** With more units than this those far from the picture sleep. With fewer one hears their steps and engines from beside it. */
const CROWD = 500;
/** With more than this in the picture each moves its limbs on only in every second step, two steps at once, and with twice as many in every third; the card draws what lies between as ever. */
const THRONG = 600, LONGEST_TURN = 4;
/** Steps from one look at its paint to the next */
const PAINTS = 5;
/** World units beside the picture in which nobody sleeps: as far as the view moves before all is written anew (SLACK), and a large tank. */
const BESIDE = SLACK + 4;
/** World units from the middle of a large machine to its edge */
const BROAD = 3;

/** So little further, in world units and radians, a vehicle still leans as before. */
const SAME_GROUND = 0.3, SAME_TURN = 0.1;

/** So much of a building stands at once when it is placed in a pause: nothing at all would look like a lost order */
const SCAFFOLD = 0.3;
/** World units in one tick that no unit can drive or fly. */
const LEAP = 3;
/** A circle of range leaves out what rises so much from one of its points to the next. */
const STEEP = 3;

/**
 * Where somebody was one step ago and is now: numbers in `Stage.ways`, from `Actor.at` on. They lie side by side, for they are touched in
 * each step for everybody in sight, and as objects that took most of the time.
 */
const enum Way { FromX, FromY, FromZ, FromTurn, X, Y, Z, Turn, UpX, UpY, UpZ, /** How high the ground is there */ Ground, FromTurret, Turret, FromTurret2, Turret2 }
/** The way up of the ground under a vehicle, where that was measured, and for how many steps it has not moved, by the number of its way */
const enum Slope { X, Y, Z, AtX, AtZ, AtTurn, Still, Count }
/** How somebody goes: a vehicle lies as the ground does, an aircraft leans into its turns */
const enum Gait { Plain, Vehicle, Aircraft, Building }
const GAITS: Partial<Record<Kind, Gait>> = { vehicle: Gait.Vehicle, aircraft: Gait.Aircraft, building: Gait.Building };
/** Which of its guns turn by themselves */
const enum Turning { First = 1, HasSecond = 2, Second = 4 }
const ROUND = 2 * Math.PI;

interface Actor {
  eid: number;
  kind: Kind;
  xaf: string;
  figure: Figure | null;
  performer: Performer | null;
  /** What the figure is now; a building also has damaged, rising and collapsing shapes. */
  variant: string;
  /** See Way */
  at: number;
  pose: Pose;
  queue: string[][];
  isFiring: boolean;
  opacity: number;
  /** Ticks since it fell, or -1. */
  dead: number;
  /** So many ticks the dead one lies still, and nothing burns or smokes on it. */
  rests: number;
  isPowered: boolean;
  /** Nobody sees it yet: its model has time. */
  isLate: boolean;
  /** Somebody else has its figure now. */
  isLent: boolean;
  /** In a crowd, and far from the picture: nothing is done for it until the view comes near. UnitRenderer.sleepers says the same. */
  isAsleep: boolean;
  /** Being built or sold: 0 to 1, and for a sale what each tick adds. */
  work: { kind: 'build' | 'sell'; progress: number; step: number; onEnd?: () => void } | null;
}

const tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), m: new THREE.Matrix4(), p: new THREE.Vector3(), s: new THREE.Vector3() };
/** Of a vehicle that fights for somebody else */
const MIND_GLOW = new THREE.Color(0.13, 0, 0.2);
const NO_GLOW = new THREE.Color(0, 0, 0);
/** It blinks so in the last seconds before the vehicle is its old master's again */
const TURN_GLOW = new THREE.Color(0.45, 0.05, 0), TURNS_SOON = 125;

export class UnitRenderer {
  private readonly actors = new Map<number, Actor>();
  /** The same by their numbers: in each step it is read for everybody */
  private readonly seats: (Actor | undefined)[] = [];
  /**
   * By the number of the unit, so that the actors of thousands need not be looked at: 1 for each that sleeps; its place in the ways; how it goes; 1 for each
   * with whom nothing has to be done until it has its turn; 1 for such a one with lights.
   */
  private readonly sleepers = new Uint8Array(Position.x.length);
  private readonly places = new Int32Array(Position.x.length);
  private readonly gaits = new Uint8Array(Position.x.length);
  private readonly calm = new Uint8Array(Position.x.length);
  private readonly shines = new Uint8Array(Position.x.length);
  /** See Turning, by the number of the loadout */
  private readonly turning: Uint8Array;
  private slopes = new Float32Array(512 * Slope.Count);
  /** In this step, without those who sleep. */
  private readonly awake: Actor[] = [];
  /** In the how manieth step each has his turn */
  private turns = 1;
  /** The numbers of the units among them. */
  readonly nearby: number[] = [];
  /** Of those who sleep a quarter, each in every fourth step: for the tracks that they leave all the same. */
  readonly distant: number[] = [];
  /** Names of all who came since somebody asked the last time. */
  readonly newcomers: string[] = [];
  /** Dead or gone from the game, still on the battlefield. */
  private readonly leaving = new Set<Actor>();
  private readonly memories: RememberedFigures;
  private readonly scene: SceneManager;
  private readonly files: ReadonlyMap<string, { xaf: string }>;
  private readonly ground: (x: number, z: number) => number;
  /** When a repair vehicle mended something last */
  private readonly mended = new Map<number, number>();
  private isRangeShown = true;
  private readonly ranges: THREE.LineSegments;
  private readonly missing = new Set<string>();
  /** Who has lights. */
  private readonly lit: Performer[] = [];

  constructor(private readonly ctx: Rules & Ground, private readonly effects: Effects, private readonly fog: FogOfWar, private readonly remembered: Remembered) {
    const { scene, terrain, artMap } = ctx;
    this.scene = scene;
    this.files = artMap;
    this.turning = Uint8Array.from(ctx.combatSystem.fighters.loadouts, ({ guns: [first, second] }) => (first?.turns ? Turning.First : 0) | (second ? Turning.HasSecond : 0) | (second?.turns ? Turning.Second : 0));
    this.ground = (x, z) => terrain.getHeightAt(x, z);
    this.memories = new RememberedFigures(remembered, scene.stage, artMap);
    this.ranges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x6a5cff, transparent: true, opacity: 0.7, depthWrite: false }));
    this.ranges.frustumCulled = false;
    this.ranges.renderOrder = 4;
    scene.scene.add(this.ranges);
    scene.onFrame(alpha => this.frame(alpha));
    effects.onDraw(sprites => this.drawMarks(sprites));
    // The rings of the chosen come and go at once, and not with the next step
    EventBus.on('unit:selected', () => scene.stage.touch());
    EventBus.on('unit:deselected', () => scene.stage.touch());
  }

  // --- What it is ------------------------------------------------------------

  /** Its name in rules.txt. Wild worms have no type among the units, only as fighters. */
  nameOf(eid: number): string {
    const { typeRegistry, game, combatSystem: { fighters: f } } = this.ctx;
    if (f.loadout[eid] >= 0) return f.of(eid).name;
    return (hasComponent(game.getWorld(), BuildingType, eid) ? typeRegistry.buildingTypeNames[BuildingType.id[eid]] : typeRegistry.unitTypeNames[UnitType.id[eid]]) ?? '';
  }

  kindOf(eid: number): Kind {
    if (hasComponent(this.ctx.game.getWorld(), BuildingType, eid)) return 'building';
    const def = this.ctx.gameRules.units.get(this.nameOf(eid));
    return def?.worm ? 'worm' : def?.canFly ? 'aircraft' : def?.infantry ? 'infantry' : 'vehicle';
  }

  private fileOf(eid: number): string { return this.files.get(this.nameOf(eid))?.xaf ?? ''; }

  setRangeCircleEnabled(isShown: boolean): void { this.isRangeShown = isShown; }

  /** A repair vehicle works on somebody. */
  mends(eid: number): void { this.mended.set(eid, this.ctx.game.getTickCount()); }

  /** Everybody whom the first picture shows is there when this is over. Who is hidden comes after it. */
  async enterAll(world: World, onProgress: (done: number, total: number) => void): Promise<void> {
    const isMine = (eid: number): boolean => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0;
    this.fog.begin([...unitQuery(world), ...buildingQuery(world)].filter(isMine).map(eid => ({ x: Position.x[eid], z: Position.z[eid], range: ViewRange.range[eid] })));
    this.remembered.update(world);
    const seen: Promise<void>[] = [];
    let done = 0;
    for (const eid of renderEnter(world)) {
      const load = this.enter(eid, actor => this.isSeen(actor));
      if (load) seen.push(load.then(() => onProgress(++done, seen.length)));
    }
    await Promise.all(seen);
    for (const actor of this.actors.values()) this.appear(actor);
    this.scene.stage.touch();
    await this.scene.warmUp();
  }

  /** Another state has taken the place of the one that was drawn: all numbers may belong to somebody else now. */
  async beginAgain(world: World): Promise<void> {
    const before = [...this.actors.values(), ...this.leaving];
    this.actors.clear();
    this.seats.length = 0;
    this.leaving.clear();
    this.mended.clear();
    await Promise.all(renderEnter(world).map(eid => this.enter(eid)));
    // Nobody sees the change: who stood there stays until the others stand
    for (const actor of this.actors.values()) this.appear(actor);
    for (const actor of before) this.drop(actor);
  }

  /** Before the next step says who is to be seen */
  private appear(actor: Actor): void {
    if (!actor.figure) return;
    actor.figure.visible = this.isSeen(actor);
    actor.figure.house.copy(sidePaint(Owner.playerId[actor.eid]));
  }

  /** Begins to load what will soon be asked for. */
  prefetch(typeNames: readonly string[]): void {
    for (const name of typeNames) {
      const xaf = this.files.get(name)?.xaf;
      if (xaf) void this.model(xaf, 'h0');
    }
  }

  /** It is being built, and will stand there in a moment: a building at first as a scaffold. */
  expect(typeName: string, isBuilding: boolean): void {
    this.prefetch([typeName]);
    const xaf = this.files.get(typeName)?.xaf;
    if (isBuilding && xaf) void this.model(xaf, 'hc');
  }

  /** Loads the models of these unit and building types while the battle runs, so that none of them is late. */
  loadLater(typeNames: readonly string[]): void {
    later(async () => {
      const cells = Array.from({ length: 8 }, (_, i) => `hackedstealth${i}`);
      setCloak(pictureArray(cells, await Promise.all(cells.map(openPicture))));
    });
    const wanted = [...new Set(typeNames.map(name => this.files.get(name)?.xaf))].filter((xaf): xaf is string => !!xaf);
    void expectModels(wanted.map(xaf => filesOf(xaf, 'h0')));
    for (const xaf of wanted) later(async () => {
      const model = await this.model(xaf, 'h0');
      if (model) await this.scene.prepareModel(model);
    });
  }

  /** Models that rules or missions name and the game files do not hold. */
  getMissingModels(): string[] { return [...this.missing]; }

  private async model(xaf: string, variant: string): Promise<OriginalModel | null> {
    const base = baseOf(xaf);
    // A damaged building may blow up soon, and then its pieces must be there
    if (variant === 'h1' || variant === 'h2') void this.model(xaf, 'h3');
    const model = await loadModel(...filesOf(xaf, variant)).catch(error => { console.error(`${base}_${variant}:`, error); return null; });
    if (!model && variant === 'h0' && !this.missing.has(base)) { this.missing.add(base); console.warn(`No original model for ${base}`); }
    return model;
  }

  /** Gives somebody his first figure, in the shape in which he is now. */
  private async cast(actor: Actor): Promise<void> {
    const { eid, xaf, variant } = actor;
    const model = await this.model(xaf, variant) ?? await this.model(xaf, 'h0');
    // Who fell before his model had come gets none: he would stand there, and never be gone
    if (model && this.actors.get(eid) === actor && !actor.figure && actor.xaf === xaf && actor.dead < 0) this.dress(actor, model);
  }

  private dress(actor: Actor, model: OriginalModel): void {
    if (actor.figure?.model === model) return;
    actor.performer?.end();
    if (actor.figure) this.scene.stage.recast(actor.figure, model);
    else {
      actor.figure = new Figure(model);
      actor.figure.visible = actor.figure.isLive = false;
      actor.figure.way = actor.at / WAY;
      actor.figure.stage = this.scene.stage;
      if (!actor.isAsleep) this.scene.stage.add(actor.figure);
    }
    actor.figure.performer = actor.performer = new Performer(actor.figure, this.effects.particles);
    actor.performer.hasTurns = true;
    this.calm[actor.eid] = 0;
    this.paint(actor, actor.figure);
    this.tell(actor);
    actor.performer.onSound = sound => { const { ways } = this.scene.stage; this.effects.onSound?.(sound, ways[actor.at + Way.X], ways[actor.at + Way.Z]); };
    actor.queue = [];
    actor.isFiring = false;
  }

  /** A building takes another shape as soon as that is loaded. */
  private change(actor: Actor, variant: string): void {
    if (actor.variant === variant) return;
    actor.variant = variant;
    void this.model(actor.xaf, variant).then(model => {
      if (model && actor.variant === variant && (this.actors.get(actor.eid) === actor || this.leaving.has(actor))) this.dress(actor, model);
    });
  }

  // --- Ticks -----------------------------------------------------------------

  /** After each step of the rules. `seen`: how much of the one before the last picture has shown, see Game.setOnlooker. */
  update(world: World, seen = 1): void {
    const { stage } = this.scene;
    // What a unit leaves behind in this step, it leaves where it is now
    stage.at(1);
    stage.touch();
    this.lit.length = 0;
    this.remembered.update(world);
    this.memories.update();
    // First who is gone: his number may have been given to somebody new in the same step
    for (const eid of renderExit(world)) this.exit(eid);
    for (const eid of renderEnter(world)) this.enter(eid);
    if (this.ctx.game.getTickCount() % 25 === 0) this.lookAtPower();

    const isCrowd = this.actors.size > CROWD, tick = this.ctx.game.getTickCount(), { awake } = this, turns = this.turns = Math.min(LONGEST_TURN, 1 + Math.floor(awake.length / THRONG));
    const { sleepers, places, gaits, calm, shines, seats, nearby, distant, lit } = this, { larvae, deviated } = this.ctx.specials;
    const { sight } = stage;
    awake.length = nearby.length = distant.length = 0;
    Performer.step++;
    for (const eid of renderQuery(world)) {
      const isAsleep = sleepers[eid] === 1;
      // Who sleeps is looked at in every second step: nobody is so fast that he would be in the picture by then
      if (isCrowd && isAsleep && ((eid + tick) % 2 !== 0 || !this.isInReach(eid))) { if ((eid + tick) % 4 === 0) distant.push(eid); continue; }
      const actor = seats[eid];
      if (!actor) continue;
      const gait = gaits[eid];
      if (isAsleep) this.wake(actor, world);
      else if (isCrowd && gait !== Gait.Building && !this.isInReach(eid) && !this.staysAwake(actor)) { this.sleep(actor); continue; }
      awake.push(actor);
      if (gait !== Gait.Building) nearby.push(eid);
      this.step(eid, places[eid], gait, 1 - seen);
      // In a large crowd most are only moved. Whoever stands beside the picture has his turn seldom
      if (calm[eid] === 1 && (tick + eid) % (isCrowd && !sight.has(Position.x[eid], Position.y[eid], Position.z[eid], BROAD) ? LONGEST_TURN : turns)) {
        if (shines[eid] === 1) lit.push(actor.performer!);
        continue;
      }
      const { kind, figure, performer } = actor;
      if (!figure || !performer) {
        if (actor.isLate && this.isSeen(actor)) { actor.isLate = false; void this.cast(actor); }
        continue;
      }
      if (actor.dead >= 0) actor.dead++;
      else {
        if (kind === 'building') this.keepBuilding(actor);
        else figure.hasLarva = larvae.size > 0 && larvae.has(eid);
        if (!actor.work) {
          const opacity = this.opacityOf(eid);
          if (opacity !== actor.opacity) actor.opacity += THREE.MathUtils.clamp(opacity - actor.opacity, -0.07, 0.07);
          this.choose(actor, world);
        }
        // Whose it is and on what it stands may be seen some steps later, but not that it is about to turn back
        if ((tick + eid) % (PAINTS * turns) === 0 || deviated.size > 0 && deviated.has(eid)) this.paint(actor, figure);
      }
      figure.visible = this.isSeen(actor) && actor.opacity > 0;
      this.tell(actor);
      performer.tick(figure.visible);
      const isLit = figure.visible && performer.lights.length > 0;
      if (isLit) lit.push(performer);
      calm[eid] = actor.dead < 0 && kind !== 'building' && performer.clip !== null ? 1 : 0;
      shines[eid] = isLit ? 1 : 0;
    }

    for (const actor of this.leaving) {
      const isVehicle = actor.kind !== 'infantry';
      const end = isVehicle ? 0 : LIES;
      actor.dead++;
      // Of hundreds who lie there most only wait
      if (actor.rests > 1 && actor.dead <= end) continue;
      const { ways } = stage, { at } = actor;
      const { performer } = actor, isNear = stage.sight.has(ways[at + Way.X], ways[at + Way.Y], ways[at + Way.Z], BESIDE);
      if (isNear || actor.rests > 0) { this.stay(at); this.tell(actor); }
      performer?.tick(isNear);
      if (isNear && performer?.lights.length) this.lit.push(performer);
      actor.rests = performer?.isOver && !performer.smokes && performer.lights.length === 0 ? actor.rests + 1 : 0;
      if (actor.dead > end) ways[at + Way.Y] -= 1.2 / SINKS;
      if (!actor.figure || (actor.performer?.isOver ?? true) && actor.dead > end + (isVehicle ? 0 : SINKS)) {
        this.leaving.delete(actor);
        this.drop(actor);
      }
    }
    this.drawRanges(world);
  }

  /** While the game stands still nobody moves a limb. What the player orders shows all the same: a building begins to rise, somebody is chosen. */
  updateStill(world: World): void {
    for (const eid of renderExit(world)) this.exit(eid);
    for (const eid of renderEnter(world)) this.enter(eid);
    const { awake } = this, known = new Set(awake);
    let count = 0;
    for (const actor of awake) if (this.actors.get(actor.eid) === actor) awake[count++] = actor;
    awake.length = count;
    for (const actor of this.actors.values()) {
      if (actor.isAsleep) continue;
      // Who has come in the pause
      if (!known.has(actor)) awake.push(actor);
      const { figure } = actor;
      if (!figure || actor.dead >= 0) continue;
      if (this.ctx.rising.has(actor.eid)) this.keepBuilding(actor, SCAFFOLD);
      this.paint(actor, figure);
      figure.visible = this.isSeen(actor) && actor.opacity > 0;
      this.tell(actor);
    }
    this.drawRanges(world);
  }

  /** The dead and who is in a worm never sleep, no more than buildings: they are few. */
  private staysAwake({ dead, isLent }: Actor): boolean { return dead >= 0 || isLent; }

  /** In the picture or beside it. What flies throws its shadow far. */
  private isInReach(eid: number): boolean {
    const { sight } = this.scene.stage, x = Position.x[eid], y = Position.y[eid], z = Position.z[eid];
    return this.ctx.combatSystem.fighters.flies[eid] ? sight.of(x, y, z, BESIDE) !== Seen.No : sight.has(x, y, z, BESIDE);
  }

  private sleep(actor: Actor): void {
    const { figure, performer } = actor;
    actor.isAsleep = true;
    this.sleepers[actor.eid] = 1;
    this.calm[actor.eid] = 0;
    actor.isFiring = false;
    actor.queue = [];
    if (figure) {
      figure.visible = false;
      // Of thousands who sleep the stage need not know
      this.scene.stage.remove(figure);
    }
    performer?.play(null, { restart: true });
  }

  /** As if it had gone on all the time. */
  private wake(actor: Actor, world: World): void {
    const { eid, at, figure, performer } = actor;
    actor.isAsleep = false;
    this.sleepers[eid] = 0;
    this.slopes[at / WAY * Slope.Count + Slope.Still] = 0;
    actor.opacity = this.opacityOf(eid);
    this.poseOf(eid, at);
    this.stay(at);
    const { ways } = this.scene.stage, dx = Velocity.x[eid] * STEP, dz = Velocity.z[eid] * STEP;
    if (Math.hypot(dx, dz) < LEAP) { ways[at + Way.FromX] -= dx; ways[at + Way.FromZ] -= dz; }
    this.lean(at, this.gaits[eid], 1);
    if (!figure || !performer) return;
    this.scene.stage.add(figure);
    actor.pose = this.poseFor(actor, world);
    this.next(actor);
    performer.skip(Math.random());
    this.paint(actor, figure);
    figure.visible = this.isSeen(actor) && actor.opacity > 0;
    this.tell(actor);
  }

  /** The view has gone where they sleep: they are there in this very picture. */
  private wakeAll(): void {
    const world = this.ctx.game.getWorld(), { sleepers } = this;
    for (const eid of renderQuery(world)) {
      if (!sleepers[eid] || !this.isInReach(eid)) continue;
      const actor = this.actors.get(eid)!;
      this.wake(actor, world);
      this.awake.push(actor);
    }
  }

  /** Somebody asks where it is, though it sleeps. */
  private find(actor: Actor): void {
    const { figure } = actor;
    if (!actor.isAsleep || !figure) return;
    this.poseOf(actor.eid, actor.at);
    this.stay(actor.at);
    this.scene.stage.stand(figure);
  }

  /** What may change of its looks from one step to the next. */
  private paint({ eid, kind, at }: Actor, figure: Figure): void {
    const paint = sidePaint(Owner.playerId[eid]), { deviated } = this.ctx.specials;
    if (figure.house.r !== paint.r || figure.house.g !== paint.g || figure.house.b !== paint.b) figure.house.copy(paint);
    if (kind !== 'building') figure.edge = this.isOnRock(this.scene.stage.ways[at + Way.X], this.scene.stage.ways[at + Way.Z]) ? kind === 'infantry' ? EDGE_OF_MEN : EDGE : 0;
    if (!deviated.size && !figure.glow.r) return;
    const gas = deviated.get(eid), left = gas ? gas.until - this.ctx.game.getTickCount() : 0;
    figure.glow.copy(!gas ? NO_GLOW : left < TURNS_SOON && left % 12 < 5 ? TURN_GLOW : MIND_GLOW);
  }

  private isOnRock(x: number, z: number): boolean { return !this.ctx.terrain.isSand(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)); }

  /** What is now was before. */
  private stay(at: number): void {
    const { ways } = this.scene.stage, turn = ways[at + Way.Turn], turret = ways[at + Way.Turret], turret2 = ways[at + Way.Turret2];
    // Who turns round and round does not count his turns
    if (turn > ROUND || turn < -ROUND) ways[at + Way.Turn] = turn % ROUND;
    if (turret >= ROUND || turret <= -ROUND) ways[at + Way.Turret] = turret % ROUND;
    if (turret2 >= ROUND || turret2 <= -ROUND) ways[at + Way.Turret2] = turret2 % ROUND;
    ways[at + Way.FromX] = ways[at + Way.X]; ways[at + Way.FromY] = ways[at + Way.Y]; ways[at + Way.FromZ] = ways[at + Way.Z];
    ways[at + Way.FromTurn] = ways[at + Way.Turn];
    ways[at + Way.FromTurret] = ways[at + Way.Turret];
    ways[at + Way.FromTurret2] = ways[at + Way.Turret2];
  }

  /** One step further. `left`: so much of its way was not seen yet, when this step comes before its time. Then it goes straight on from where it was seen last. */
  private step(eid: number, at: number, gait: Gait, left: number): void {
    const { ways } = this.scene.stage, x = ways[at + Way.X], z = ways[at + Way.Z];
    if (left > 0) this.between(at, Way.X, Way.FromX, left);
    this.stay(at);
    this.poseOf(eid, at);
    const dx = ways[at + Way.X] - x, dz = ways[at + Way.Z] - z;
    // Who folds space does not fly there
    if (dx * dx + dz * dz > LEAP * LEAP) this.stay(at);
    // The time begins at -left: from there through the place where it was seen
    else if (left > 0) this.between(at, Way.FromX, Way.X, left / (1 + left));
    if (gait === Gait.Vehicle || gait === Gait.Aircraft) this.lean(at, gait);
  }

  /** Moves the one end of its way, X for where it is or FromX for where it was, by this share towards the other. */
  private between(at: number, end: Way.X | Way.FromX, other: Way.X | Way.FromX, share: number): void {
    const { ways } = this.scene.stage;
    for (let i = 0; i < 4; i++) ways[at + end + i] += (ways[at + other + i] - ways[at + end + i]) * share;
    const turret = end === Way.X ? Way.Turret : Way.FromTurret, before = end === Way.X ? Way.FromTurret : Way.Turret;
    for (const i of [0, 2]) ways[at + turret + i] += (ways[at + before + i] - ways[at + turret + i]) * share;
  }

  /** Where the rules have it now. */
  private poseOf(eid: number, at: number): void {
    const { ways } = this.scene.stage, x = Position.x[eid], z = Position.z[eid], turn = Rotation.y[eid];
    if (x !== ways[at + Way.X] || z !== ways[at + Way.Z]) { ways[at + Way.X] = x; ways[at + Way.Z] = z; ways[at + Way.Ground] = this.ground(x, z); }
    ways[at + Way.Y] = Math.max(Position.y[eid], ways[at + Way.Ground]);
    ways[at + Way.Turn] = turnFrom(ways[at + Way.FromTurn], turn);
    const loadout = this.ctx.combatSystem.fighters.loadout[eid];
    if (loadout < 0) return; // the dead keep their guns where they were
    const turning = this.turning[loadout], turret = turning & Turning.First ? TurretRotation.y[eid] - turn : 0;
    const turret2 = !(turning & Turning.HasSecond) ? turret : turning & Turning.Second ? TurretRotation.y2[eid] - turn : 0;
    ways[at + Way.Turret] = turnFrom(ways[at + Way.FromTurret], turret);
    ways[at + Way.Turret2] = turnFrom(ways[at + Way.FromTurret2], turret2);
  }

  /** Resolves when it has its model. Without need its model waits for a better moment. */
  private enter(eid: number, isNeeded: (actor: Actor) => boolean = () => true): Promise<void> | null {
    if (this.actors.has(eid) || !hasComponent(this.ctx.game.getWorld(), Position, eid)) return null;
    const { stage } = this.scene, kind = this.kindOf(eid), at = stage.takeWay() * WAY;
    stage.ways.fill(0, at, at + WAY);
    stage.ways[at + Way.UpY] = 1;
    // Nobody stands there yet
    stage.ways[at + Way.X] = NaN;
    this.places[eid] = at;
    this.gaits[eid] = GAITS[kind] ?? Gait.Plain;
    this.sleepers[eid] = this.calm[eid] = 0;
    const slope = at / WAY * Slope.Count;
    if (slope + Slope.Count > this.slopes.length) { const old = this.slopes; this.slopes = new Float32Array(old.length * 2); this.slopes.set(old); }
    this.slopes.fill(NaN, slope, slope + Slope.Count);
    this.slopes[slope + Slope.Still] = 0;
    const actor: Actor = {
      eid, kind, xaf: kind === 'worm' ? '' : this.fileOf(eid), figure: null, performer: null, variant: kind === 'building' ? this.shapeOf(eid) : 'h0', at,
      pose: 'idle', queue: [], isFiring: false, opacity: this.opacityOf(eid), dead: -1, rests: 0, isPowered: true, isLate: false, isLent: false, isAsleep: false, work: null,
    };
    this.poseOf(eid, at);
    this.stay(at);
    this.actors.set(eid, actor);
    while (this.seats.length < eid) this.seats.push(undefined);
    this.seats[eid] = actor;
    this.newcomers.push(this.nameOf(eid));
    // A loaded game may hold somebody who was just dying
    if (!actor.xaf || Health.current[eid] <= 0) return null;
    if (isNeeded(actor)) return this.cast(actor);
    actor.isLate = true;
    later(() => this.cast(actor));
    return null;
  }

  private exit(eid: number): void {
    const actor = this.actors.get(eid);
    this.actors.delete(eid);
    this.seats[eid] = undefined;
    this.mended.delete(eid);
    this.sleepers[eid] = this.calm[eid] = 0;
    if (!actor) return;
    if (actor.dead >= 0 && actor.figure) this.leaving.add(actor);
    else this.drop(actor);
  }

  private drop(actor: Actor): void {
    actor.performer?.end();
    if (actor.figure && !actor.isLent) this.scene.stage.remove(actor.figure);
    this.scene.stage.giveWayBack(actor.at / WAY);
  }

  /** From now on somebody else moves its figure: the worm that has swallowed it, or the storm that carries it off. */
  handOver(eid: number): Figure | null {
    const actor = this.actors.get(eid);
    if (!actor?.figure || actor.isLent) return null;
    if (actor.isAsleep) this.wake(actor, this.ctx.game.getWorld());
    const { figure } = actor;
    figure.settle();
    this.scene.stage.release(figure);
    actor.performer?.end();
    actor.figure = actor.performer = null;
    actor.xaf = '';
    this.calm[eid] = 0;
    return figure;
  }

  /** It is no more, and leaves nothing behind. */
  takeAway(eid: number): void {
    const figure = this.handOver(eid);
    if (figure) this.scene.stage.remove(figure);
  }

  /** Dead already, or its figure is somebody else's. */
  isGone(eid: number): boolean {
    const actor = this.actors.get(eid);
    return actor !== undefined && (actor.dead >= 0 || (actor.kind !== 'worm' && actor.xaf === ''));
  }

  /** The other way round: this figure stands for the unit, but is moved and removed by whoever lends it. */
  lend(eid: number, figure: Figure | null): void {
    const actor = this.actors.get(eid);
    if (actor) { actor.figure = figure; actor.isLent = true; this.calm[eid] = 0; }
  }

  private isSeen({ eid, kind }: Actor): boolean {
    const x = Position.x[eid], z = Position.z[eid], owner = Owner.playerId[eid];
    // Who rides in a transport is kept far outside
    if (x < 0) return false;
    if (owner === PLAYER || !this.fog.isEnabled()) return true;
    if (kind === 'building') return this.remembered.isInSight(eid);
    const { fighters: f } = this.ctx.combatSystem;
    return f.shownTo(eid, PLAYER) && this.fog.sees(x, z, f.onRock[eid] === 1);
  }

  private opacityOf(eid: number): number {
    const { fighters: f } = this.ctx.combatSystem;
    // The model of a ridden worm has its rider on it
    if (f.aboard[eid]) return 0;
    if (f.hidden[eid]) return VEILED;
    return f.replica[eid] && Owner.playerId[eid] === PLAYER ? HOLOGRAM : 1;
  }

  /** Vehicles lie on the ground as it slopes, aircraft lean into a turn. */
  private lean(at: number, gait: Gait, part = 0.25): void {
    if (gait !== Gait.Vehicle && gait !== Gait.Aircraft) return;
    const { ways } = this.scene.stage, x = ways[at + Way.X], z = ways[at + Way.Z], turn = ways[at + Way.Turn], turned = turn - ways[at + Way.FromTurn];
    if (gait === Gait.Aircraft) {
      const bank = THREE.MathUtils.clamp(turned * 7, -0.6, 0.6);
      this.leanTo(at, Math.cos(turn) * bank, 1, -Math.sin(turn) * bank, 0.15);
      return;
    }
    // Who stands still lies as the ground does, after so many ticks
    const { slopes } = this, slope = at / WAY * Slope.Count;
    const still = slopes[slope + Slope.Still] = x === ways[at + Way.FromX] && z === ways[at + Way.FromZ] && turned === 0 ? slopes[slope + Slope.Still] + 1 : 0;
    if (still > 30) return;
    // On a rope it hangs straight
    if (ways[at + Way.Y] > ways[at + Way.Ground] + 1) { this.leanTo(at, 0, 1, 0, 0.15); return; }
    // The ground is not another one after a hand's breadth
    if (!(Math.abs(x - slopes[slope + Slope.AtX]) + Math.abs(z - slopes[slope + Slope.AtZ]) < SAME_GROUND && Math.abs(turn - slopes[slope + Slope.AtTurn]) < SAME_TURN)) this.measure(slope, x, z, turn);
    this.leanTo(at, slopes[slope + Slope.X], slopes[slope + Slope.Y], slopes[slope + Slope.Z], part);
  }

  /** So much of the way from how it stands to this way up. */
  private leanTo(at: number, x: number, y: number, z: number, part: number): void {
    const { ways } = this.scene.stage, rest = (1 - part) * Math.sqrt(x * x + y * y + z * z);
    x = x * part + ways[at + Way.UpX] * rest; y = y * part + ways[at + Way.UpY] * rest; z = z * part + ways[at + Way.UpZ] * rest;
    const length = Math.sqrt(x * x + y * y + z * z) || 1;
    ways[at + Way.UpX] = x / length; ways[at + Way.UpY] = y / length; ways[at + Way.UpZ] = z / length;
  }

  /** How the ground lies under its tracks. */
  private measure(slope: number, x: number, z: number, turn: number): void {
    const s = Math.sin(turn) * 1.6, c = Math.cos(turn) * 1.6;
    const front = this.ground(x + s, z + c), back = this.ground(x - s, z - c);
    const left = this.ground(x + c * 0.6, z - s * 0.6), right = this.ground(x - c * 0.6, z + s * 0.6);
    tmp.a.set(2 * s, front - back, 2 * c);
    tmp.b.set(1.2 * c, left - right, -1.2 * s);
    const up = tmp.a.cross(tmp.b).normalize(), { slopes } = this;
    slopes[slope + Slope.X] = up.x; slopes[slope + Slope.Y] = up.y; slopes[slope + Slope.Z] = up.z;
    slopes[slope + Slope.AtX] = x; slopes[slope + Slope.AtZ] = z; slopes[slope + Slope.AtTurn] = turn;
  }

  private poseFor(actor: Actor, world: World): Pose {
    const { eid, kind, at, figure } = actor;
    const { combatSystem: { fighters: f }, specials, popupTurrets, game } = this.ctx;
    if (kind === 'building') return popupTurrets.get(eid) ? 'deployed' : this.isAtWork(eid) ? 'works' : 'idle';
    const { ways } = this.scene.stage, x = ways[at + Way.X], z = ways[at + Way.Z], dx = x - ways[at + Way.FromX], dz = z - ways[at + Way.FromZ], isMoving = dx * dx + dz * dz > 0.004 ** 2 && hasComponent(world, MoveTarget, eid);
    if (kind === 'aircraft') {
      if (this.ctx.harvestSystem.carryalls.grips(eid)) return 'grips';
      if (isMoving) return 'fly';
      const floor = padHeightAt(this.ctx as GameContext, x, z) || this.ground(x, z);
      return ways[at + Way.Y] < floor + 0.7 ? 'landed' : 'hover';
    }
    if (specials.calling.size && specials.calling.has(eid)) return 'deployed';
    if (specials.asleep.size && specials.asleep.has(eid)) return 'asleep';
    if ((specials.settingUp.get(eid)?.to ?? f.deployed[eid]) === 1) return 'deployed';
    if (f.crawlsFor[eid] > 0 && kind === 'infantry') return isMoving ? 'crawl' : 'lie';
    if (isMoving) return 'move';
    if (this.cheers(actor)) return 'cheers';
    if (f.hidden[eid] && figure!.model.clip('Sink')) return 'buried';
    if (hasComponent(world, Harvester, eid)) {
      const state = Harvester.state[eid];
      return state === HarvesterState.Harvesting ? 'eat' : state === HarvesterState.Unloading ? 'unload' : 'idle';
    }
    return game.getTickCount() - (this.mended.get(eid) ?? -Infinity) < ARMS_OUT ? 'mending' : 'idle';
  }

  /** The battle is decided: the men of whoever has won throw up their arms, not all in the same moment. */
  private cheers({ eid, kind, pose }: Actor): boolean {
    if (kind !== 'infantry') return false;
    const { mission, victorySystem, diplomacy } = this.ctx, side = Owner.playerId[eid];
    const isWinner = !mission ? victorySystem.getOutcome(side) === 'victory' : mission.end.decided === 'won' ? side === 0 : mission.end.decided !== null && diplomacy.isEnemy(0, side);
    return isWinner && (pose === 'cheers' || Math.random() < 0.08);
  }

  /** The lamps of a barracks or a factory burn while its units are made, and a palace opens when its weapon is ready. */
  private isAtWork(eid: number): boolean {
    const { productionSystem, superweaponSystem, gameRules } = this.ctx, owner = Owner.playerId[eid], name = this.nameOf(eid), def = gameRules.buildings.get(name);
    if (!def || this.ctx.rising.has(eid)) return false;
    if (name.endsWith('Palace')) return superweaponSystem.isReady(owner);
    return (['infantry', 'vehicle'] as const).some(line => {
      const now = productionSystem.getQueueProgress(owner, false, line), unit = now && !now.waitsForMoney ? gameRules.units.get(now.typeName) : undefined;
      return unit !== undefined && (unit.primaryBuilding === name || !!unit.primaryBuildingAlts?.includes(name));
    });
  }

  private choose(actor: Actor, world: World): void {
    const { performer, figure } = actor;
    if (!performer || !figure) return;
    let pose = this.poseFor(actor, world);
    if (pose === 'idle' && actor.kind === 'vehicle') {
      const { ways } = this.scene.stage, turned = ways[actor.at + Way.Turn] - ways[actor.at + Way.FromTurn];
      const way = turned > 0.01 ? 'left' : turned < -0.01 ? 'right' : pose;
      if (way !== pose && lasts(figure.model, POSES[way].hold)) pose = way;
    }

    if (pose !== actor.pose) {
      if (ON_THE_WAY.has(pose) || pose === 'deployed' || actor.pose === 'deployed') actor.isFiring = false;
      const out = POSES[actor.pose].leave, into = POSES[pose].enter;
      actor.queue = actor.isFiring ? [] : [out, into].filter((names): names is string[] => !!names && lasts(figure.model, names));
      actor.pose = pose;
      if (!actor.isFiring) this.next(actor);
    } else if (performer.isOver || !performer.clip) {
      actor.isFiring = false;
      this.next(actor);
    } else if (!actor.isFiring && !this.takesAim(actor) && actor.kind === 'infantry' && pose === 'idle' && performer.isLooping && Math.random() < 1 / 400) {
      const fidget = figure.model.clip(Math.random() < 0.5 ? 'Idle 0' : 'Idle 1');
      if (fidget) performer.play(fidget, { loop: false });
    }
  }

  private next(actor: Actor): void {
    const { model } = actor.figure!, performer = actor.performer!;
    const names = actor.queue.shift();
    if (names) {
      const clip = model.clip(...names)!;
      const speed = /Deploy/.test(clip.name) ? Math.max(1, (clip.end - clip.start) / SET_UP) : 1;
      performer.play(clip, { loop: false, restart: true, speed });
    } else performer.play(model.clip(...POSES[actor.pose].hold) ?? this.whole(model), { loop: actor.pose !== 'lie' });
  }

  /** A model without names plays all it has. */
  private whole(model: OriginalModel): { name: string; start: number; end: number } | null {
    return model.fx.clips.length || model.frameCount < 2 ? null : wholes.get(model) ?? wholes.set(model, { name: 'All', start: 0, end: model.frameCount - 1 }).get(model)!;
  }

  /** Plays these movements one after the other, once, and then goes on as before. */
  perform(eid: number, ...names: string[]): void {
    const actor = this.actors.get(eid);
    if (!actor?.figure || !actor.performer || actor.dead >= 0) return;
    this.calm[eid] = 0;
    actor.isFiring = false;
    actor.queue = names.map(name => [name]).filter(each => actor.figure!.model.clip(...each));
    if (actor.queue.length) this.next(actor);
  }

  /** How it shoots with its gun n as it stands now. */
  private firing({ figure, pose }: Actor, n: number): Firing | null {
    if (!figure) return null;
    // Everybody who aims asks in each step
    let known = firings.get(figure.model);
    if (!known) firings.set(figure.model, known = [{}, {}]);
    const firing = known[n ? 1 : 0][pose];
    if (firing !== undefined) return firing;
    const clip = figure.model.clip(...POSES[pose].fire ?? [], `Fire ${n}`, 'Fire 0');
    return known[n ? 1 : 0][pose] = clip ? { clip, guns: gunsOf(figure.model, clip) } : null;
  }

  /** The movement for a shot begins before it, so that the barrel goes off when the rules fire. */
  private takesAim(actor: Actor): boolean {
    const { eid } = actor, { combatSystem } = this.ctx;
    if (ON_THE_WAY.has(actor.pose) || combatSystem.targetOf(eid) < 0) return false;
    const n = combatSystem.fighters.deployed[eid], left = n ? Combat.fireTimer2[eid] : Combat.fireTimer[eid];
    const firing = left > 0 ? this.firing(actor, n) : null;
    // Who does not have his turn in each step begins a little sooner rather than not at all
    if (!firing || firing.clip.stretches || left < firing.guns[0].wait || left >= firing.guns[0].wait + this.turns) return false;
    actor.isFiring = true;
    actor.performer!.play(firing.clip, { loop: false, restart: true });
    return true;
  }

  /** The unit has just shot with its gun n, for the how manieth time in this salvo. Returns the number of the barrel. */
  fired(eid: number, n: number, shot: number): number {
    const actor = this.actors.get(eid), performer = actor?.performer;
    if (!actor || !performer || actor.dead >= 0 || actor.isAsleep) return n;
    const firing = this.firing(actor, n);
    if (!firing) return n;
    const { clip, guns } = firing, { gun, wait } = guns[shot % guns.length];
    if (actor.work || ON_THE_WAY.has(actor.pose)) return gun;
    const isInIt = performer.clip === clip && !performer.isOver && (!!clip.stretches || Math.abs(performer.time - wait) < 5);
    if (!isInIt) {
      this.calm[eid] = 0;
      performer.play(clip, { loop: false, restart: true });
      if (!clip.stretches) performer.time = wait;
    }
    actor.isFiring = true;
    actor.queue = [];
    return gun;
  }

  /** The unit falls. It stays on the battlefield until its movement is over, also when the game has forgotten it. */
  die(eid: number, kind: DeathKind): void {
    const actor = this.actors.get(eid);
    if (!actor || actor.isLent) return;
    if (actor.isAsleep) this.wake(actor, this.ctx.game.getWorld());
    const { figure, performer } = actor;
    this.calm[eid] = 0;
    actor.dead = 0;
    actor.opacity = 1;
    if (!figure || !performer) return;
    figure.isFalling = true;
    figure.hasLarva = false;
    const clip = figure.model.clip(...actor.pose === 'deployed' && kind !== 'explode' && kind !== 'crush' ? ['Deployed Death 1'] : [], ...DEATHS[kind]);
    performer.play(clip ?? { name: 'Rest', start: figure.frame, end: figure.frame }, { loop: false, restart: true });
  }

  // --- Buildings -------------------------------------------------------------

  private keepBuilding(actor: Actor, least = 0): void {
    const { eid, figure } = actor, end = this.ctx.rising.get(eid);
    if (end !== undefined) {
      const ticks = riseTicks(this.ctx.gameRules.buildings.get(this.nameOf(eid))!);
      actor.work ??= { kind: 'build', progress: 0, step: 0 };
      actor.work.progress = THREE.MathUtils.clamp(1 - (end - this.ctx.game.getTickCount()) / ticks, least, 1);
      this.change(actor, 'hc');
      this.build(actor);
    } else if (actor.work?.kind === 'build') {
      actor.work = null;
      actor.opacity = 1;
      this.change(actor, 'h0');
    } else if (actor.work) this.takeApart(actor);
    else this.change(actor, this.shapeOf(eid));
    if (figure?.model.hasPads) this.slidePads(eid, figure);
  }

  /** It was sold or packed up. */
  startDeconstruction(eid: number, ticks: number, onEnd: () => void): void {
    const actor = this.actors.get(eid);
    if (!actor) { onEnd(); return; }
    actor.work = { kind: 'sell', progress: 0, step: 1 / Math.max(1, ticks), onEnd };
    this.change(actor, 'hc');
  }

  private takeApart(actor: Actor): void {
    const work = actor.work!;
    if (work.progress >= 1) return;
    work.progress = Math.min(1, work.progress + work.step);
    this.build(actor);
    if (work.progress < 1) return;
    actor.opacity = 0;
    work.onEnd?.();
  }

  /** Shows how far the work is. */
  private build(actor: Actor): void {
    const { work, figure, performer } = actor;
    if (!work || !figure || !performer) return;
    const isScaffold = figure.model.name.toLowerCase().endsWith('_hc.xbf');
    const sell = work.kind === 'sell' ? figure.model.clip('Sell', 'Deconstruct') : null;
    const clip = sell ?? figure.model.clip('Construct');
    if (!isScaffold || !clip) { actor.opacity = work.kind === 'build' ? 0.15 + 0.85 * work.progress : 1 - work.progress; return; }
    performer.play(clip, { loop: false, speed: 0 });
    performer.time = (work.kind === 'sell' && !sell ? 1 - work.progress : work.progress) * (clip.end - clip.start);
    actor.opacity = 1;
  }

  /** Buildings that are being built, for the dust round them */
  *rising(): Generator<number> {
    for (const eid of this.ctx.rising.keys()) if (this.isShown(eid)) yield eid;
  }

  /** A scaffold while it rises, and then the more broken the less is left of it */
  private shapeOf(eid: number): string {
    if (this.ctx.rising.has(eid)) return 'hc';
    return shapesOf(Health.max[eid] > 0 ? Health.current[eid] / Health.max[eid] : 1)[0].slice(1);
  }

  /** The pads that were bought come out of the refinery's floor, each at the side where the rules have it. */
  private slidePads(eid: number, { pads }: Figure): void {
    const refinery = this.ctx.harvestSystem.refineries.get(eid);
    [1, -1].forEach((side, i) => {
      const isBought = refinery?.docks.some(dock => dock.pad > 0 && Math.sign(dock.x - refinery.x) === side) ?? pads[i] > 0;
      pads[i] = THREE.MathUtils.clamp(pads[i] + (isBought ? 1 : -1) / SLIDE, 0, 1);
    });
  }

  /** What stands still without power is dark. */
  private lookAtPower(): void {
    for (const actor of this.actors.values()) {
      if (actor.kind !== 'building') continue;
      const { produced, consumed } = this.ctx.productionSystem.getPowerInfo(Owner.playerId[actor.eid]);
      actor.isPowered = produced >= consumed || !this.ctx.gameRules.buildings.get(this.nameOf(actor.eid))?.disableWithLowPower;
    }
  }

  /** The building breaks into its pieces, if its makers gave it some: as soon as they are loaded. */
  async collapse(eid: number): Promise<void> {
    const actor = this.actors.get(eid);
    if (!actor) return;
    actor.dead = 0;
    actor.work = null;
    actor.variant = 'h3';
    const model = await this.model(actor.xaf, 'h3');
    if (!model || !(this.actors.get(eid) === actor || this.leaving.has(actor))) return;
    this.dress(actor, model);
    actor.figure!.isFalling = true;
    actor.performer!.play(model.clip('Explode') ?? { name: 'All', start: 0, end: model.frameCount - 1 }, { loop: false, restart: true });
  }

  // --- Pictures --------------------------------------------------------------

  private frame(alpha: number): void {
    if (this.scene.stage.isFresh) this.wakeAll();
    this.effects.frame(alpha, this.lit);
    // While the battle stands still, no step brings what the player changes
    if (this.ctx.game.isPaused()) this.scene.stage.touch();
  }

  /** Writes down for the card how it looks. */
  private tell({ figure, opacity, isPowered }: Actor): void {
    if (!figure) return;
    if (figure.opacity !== opacity) figure.opacity = opacity;
    const paint = isPowered ? 1 : 0.55;
    if (figure.paint !== paint) figure.paint = paint;
  }

  /**
   * The original's own rings, which float over the heads of the chosen (3DDATA0001/Health/Script.txt): health, round it
   * the halo that turns and a shield, in it the load and the number of the group. Above stands the sign of who holds his
   * post, and in it his rank. All of them are the same square, and their pictures fit into each other.
   */
  private drawMarks(sprites: Sprites): void {
    const world = this.ctx.game.getWorld(), ticks = this.ctx.game.getTickCount();
    for (const actor of this.awake) {
      const { eid } = actor;
      // Most are neither chosen nor promoted
      if (Selectable.selected[eid] !== 1 && Veterancy.rank[eid] === 0) continue;
      const { figure } = actor;
      if (!figure?.visible || actor.dead >= 0) continue;
      const isSelected = hasComponent(world, Selectable, eid) && Selectable.selected[eid] === 1 && Health.max[eid] > 0;
      const rank = hasComponent(world, Veterancy, eid) ? Veterancy.rank[eid] : 0;
      if (!isSelected && rank <= 0) continue;
      const { ways } = this.scene.stage, { at } = actor, { box } = figure.model, x = ways[at + Way.FromX], z = ways[at + Way.FromZ], low = ways[at + Way.FromY];
      const way = tmp.a.set(ways[at + Way.X] - x, ways[at + Way.Y] - low, ways[at + Way.Z] - z);
      const size = actor.kind === 'infantry' ? RING_OF_MEN
        : actor.kind === 'building' ? RING * 2 * Math.min(Body.halfX[eid], Body.halfZ[eid])
        : THREE.MathUtils.clamp(RING * Math.min(box.max.x - box.min.x, box.max.z - box.min.z) * MODEL_SCALE, 1.3, WIDEST_RING);
      const y = low + Math.min(box.max.y * MODEL_SCALE, actor.kind === 'building' ? size * 1.6 : Infinity);
      const above = y + size * 1.3, sign = Math.min(MOST_OF_A_SIGN, size * 0.5), upright = { aboveShroud: true, way };
      if (isSelected && this.holdsPost(eid)) {
        const guard = sprites.picture('!Guard');
        if (guard) sprites.add(x, above, z, sign, 1, 1, 1, 1, guard, 0, upright);
      }
      if (rank > 0) {
        const chevrons = sprites.picture(`!veteran${Math.min(3, rank) - 1}`);
        if (chevrons) sprites.add(x, above + 0.02, z, sign, 1, 1, 1, 1, chevrons, 0, upright);
      }
      if (!isSelected) continue;
      const ring = (name: string, share = 1, turn = 0): void => {
        const picture = sprites.picture(name);
        if (picture) sprites.add(x, y, z, size, 1, 1, 1, 1, picture, 0, { isFlat: true, aboveShroud: true, share, turn, way });
      };
      ring('!Halo', 1, ticks * HALO_TURNS);
      const health = Health.current[eid] / Health.max[eid];
      ring(`@!Health${Math.min(6, Math.floor(health * 7))}`, health);
      if (hasComponent(world, Shield, eid) && Shield.max[eid] > 0) ring('@!Shield', Shield.current[eid] / Shield.max[eid]);
      const load = hasComponent(world, Harvester, eid) && Harvester.maxCapacity[eid] > 0 ? Harvester.spiceCarried[eid] / Harvester.maxCapacity[eid] : this.magazineOf(eid);
      if (load !== null) { ring('@!EmptyHarv'); ring('@!Harv', load); }
      const group = this.groupOf(eid);
      if (group > 0) sprites.add(x, y + 0.1, z, Math.min(0.7, size * 0.3), 1, 1, 1, 1, sprites.digit(group), 0, upright);
    }
  }

  /** The number of the group in which the player has put a unit, or 0. */
  groupOf: (eid: number) => number = () => 0;

  /** It was told to guard the place where it stands, and does. */
  private holdsPost(eid: number): boolean {
    const { combatSystem } = this.ctx, post = combatSystem.getGuardPosition(eid);
    return post !== undefined && combatSystem.targetOf(eid) < 0 && Math.hypot(post.x - Position.x[eid], post.z - Position.z[eid]) < AT_POST;
  }

  /** How full the magazine of an aircraft is, or null for those who never run out. */
  private magazineOf(eid: number): number | null {
    const ammo = this.ctx.aircraftAmmo.get(eid);
    return ammo === undefined ? null : ammo / Math.max(1, this.ctx.combatSystem.arsenal.magazine(this.nameOf(eid)));
  }

  /** How far the selected units shoot, on the ground. One draw call. */
  private drawRanges(world: World): void {
    const points: number[] = [];
    if (this.isRangeShown) {
      const selected = this.awake.filter(({ eid, dead }) => Selectable.selected[eid] === 1 && dead < 0 && hasComponent(world, Combat, eid) && Combat.attackRange[eid] > 0);
      if (selected.length <= 4) for (const { eid } of selected) {
        const range = Combat.attackRange[eid], x = Position.x[eid], z = Position.z[eid];
        // Between the decks of a ship there is nothing
        const steps = 72, foot = this.ground(x, z), deep = worldOf(this.ctx.activeMapId).name === 'Heighliner' ? 4 : Infinity;
        const at = (i: number): [number, number, number] => {
          const angle = i / steps * Math.PI * 2, px = x + Math.cos(angle) * range, pz = z + Math.sin(angle) * range;
          return [px, this.ground(px, pz) + 0.25, pz];
        };
        for (let i = 0; i < steps; i++) {
          const from = at(i), to = at(i + 1);
          if (Math.abs(from[1] - to[1]) < STEEP && Math.max(Math.abs(from[1] - foot), Math.abs(to[1] - foot)) < deep) points.push(...from, ...to);
        }
      }
    }
    this.ranges.visible = points.length > 0;
    if (!points.length) return;
    this.ranges.geometry.dispose();
    this.ranges.geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  }

  /** Drawn at the moment, so not under the shroud and not cloaked. */
  isShown(eid: number): boolean {
    const actor = this.seats[eid];
    return !!actor?.figure && (actor.isAsleep ? this.isSeen(actor) && !this.ctx.combatSystem.fighters.aboard[eid] : actor.figure.visible);
  }

  /** Where its model stands now, and the room that takes in world units, seen from there. */
  roomOf(eid: number, room: THREE.Box3): THREE.Matrix4 | null {
    const actor = this.actors.get(eid), figure = actor?.figure;
    if (!actor || !figure) return null;
    this.find(actor);
    figure.settle();
    const { min, max } = figure.model.box;
    room.min.set(min.x, min.y, -max.z).multiplyScalar(MODEL_SCALE);
    room.max.set(max.x, max.y, -min.z).multiplyScalar(MODEL_SCALE);
    return figure.place;
  }

  /** How high its model is over a spot beside its middle, both in its own room. */
  roofOf(eid: number, x: number, z: number): number { return (this.actors.get(eid)?.figure?.model.roofAt(x / MODEL_SCALE, -z / MODEL_SCALE) ?? 0) * MODEL_SCALE; }

  /** Where a part of a unit's model is, by a mark in its name: '>>0' is the first muzzle. */
  nodeAt(eid: number, mark: string, out: THREE.Matrix4): boolean {
    const actor = this.actors.get(eid), performer = actor?.performer;
    if (actor) this.find(actor);
    const node = performer?.figure.model.marked(mark)[0];
    if (!performer || node === undefined) return false;
    performer.nodePlace(node, out);
    return true;
  }

  /** The building that the player remembers under a point of the screen. */
  memoryAt(screenX: number, screenY: number): { seen: SeenBuilding; eid: number | null } | null {
    const ray = this.scene.aim(screenX, screenY).clone();
    let best: { seen: SeenBuilding; eid: number | null } | null = null, nearest = Infinity;
    for (const memory of this.memories.all()) {
      const distance = memory.figure ? distanceTo(memory.figure, ray) : Infinity;
      if (distance < nearest) { nearest = distance; best = memory; }
    }
    return best;
  }
}

const baseOf = (xaf: string): string => xaf.replace(/\.x[ab]f$/i, '');
/** The files of a model, the best first: not every model has the finest shape. 'h0': whole; see shapesOf for the others */
export const filesOf = (xaf: string, variant: string): string[] =>
  (variant === 'h0' ? ['_h0', '_m0', '_l0', '_h1', ''] : ['h', 'm'].map(size => `_${size}${variant.slice(1)}`)).map(end => `${baseOf(xaf)}${end}.xbf`);

/** How far along the ray the figure is, or Infinity. */
function distanceTo({ model: { box, hull }, place }: Figure, ray: THREE.Ray): number {
  tmp.m.makeScale(MODEL_SCALE, MODEL_SCALE, -MODEL_SCALE).premultiply(place);
  box.getCenter(tmp.c).applyMatrix4(tmp.m);
  const radius = Math.max(0.9, box.min.distanceTo(box.max) / 2 * MODEL_SCALE);
  if (ray.distanceSqToPoint(tmp.c) > radius * radius) return Infinity;
  let distance = Infinity;
  const inside = ray.clone().applyMatrix4(tmp.m.clone().invert());
  if (hull) {
    for (let i = 0; i < hull.faces.length; i += 3) {
      const [a, b, c] = [tmp.a, tmp.b, tmp.s].map((v, j) => v.fromArray(hull.positions, hull.faces[i + j] * 3));
      const hit = inside.intersectTriangle(a, b, c, false, tmp.p);
      if (hit) distance = Math.min(distance, hit.applyMatrix4(tmp.m).distanceTo(ray.origin));
    }
  } else if (inside.intersectBox(box, tmp.p)) distance = Math.min(distance, tmp.p.applyMatrix4(tmp.m).distanceTo(ray.origin));
  return distance;
}

/** Has it such a movement, and not only a pose? */
function lasts(model: OriginalModel, names: string[]): boolean {
  const clip = model.clip(...names);
  return !!clip && clip.end > clip.start;
}

interface Firing { clip: NonNullable<Performer['clip']>; guns: { gun: number; wait: number }[] }
/** Of each model, how it fires its first gun and its second one in each pose */
const firings = new WeakMap<OriginalModel, [Partial<Record<Pose, Firing | null>>, Partial<Record<Pose, Firing | null>>]>();

const wholes = new WeakMap<OriginalModel, { name: string; start: number; end: number }>();
/** The turn nearest to `a` that looks as `b` does. */
function turnFrom(a: number, b: number): number {
  const way = b - a;
  return a + (way >= -Math.PI && way < Math.PI ? way : ((way + Math.PI) % ROUND + ROUND) % ROUND - Math.PI);
}
