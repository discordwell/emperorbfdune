import * as THREE from 'three';
import type { DeathType } from '../core/EventBus';
import type { GameContext, Ground, Rules } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import {
  Body, BuildingType, Combat, Harvester, Health, MoveTarget, Owner, Position, Rotation, Selectable, Shield, TurretRotation, UnitType, Veterancy, ViewRange,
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
import { Figure, setCloak } from './Stage';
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
/** Radians a step, as the original has it */
const HALO_TURNS = -0.005;
/** World units */
const AT_POST = 2;

/** World units in one tick that no unit can drive or fly. */
/** So much of a building stands at once when it is placed in a pause: nothing at all would look like a lost order */
const SCAFFOLD = 0.3;
const LEAP = 3;
/** A circle of range leaves out what rises so much from one of its points to the next. */
const STEEP = 3;

interface Pose3 { x: number; y: number; z: number; turn: number; /** Of its guns, against the hull */ turret: number; turret2: number }

interface Actor {
  eid: number;
  kind: Kind;
  xaf: string;
  figure: Figure | null;
  performer: Performer | null;
  /** What the figure is now; a building also has damaged, rising and collapsing shapes. */
  variant: string;
  before: Pose3;
  now: Pose3;
  up: THREE.Vector3;
  pose: Pose;
  queue: string[][];
  isFiring: boolean;
  opacity: number;
  /** Ticks since it fell, or -1. */
  dead: number;
  isPowered: boolean;
  /** Ticks since it moved. */
  still: number;
  /** Nobody sees it yet: its model has time. */
  isLate: boolean;
  /** Somebody else has its figure now. */
  isLent: boolean;
  /** Being built or sold: 0 to 1, and for a sale what each tick adds. */
  work: { kind: 'build' | 'sell'; progress: number; step: number; onEnd?: () => void } | null;
}

const UP = new THREE.Vector3(0, 1, 0);
const tmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), c: new THREE.Vector3(), m: new THREE.Matrix4(), q: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3() };
/** Of a vehicle that fights for somebody else */
const MIND_GLOW = new THREE.Color(0.13, 0, 0.2);
const NO_GLOW = new THREE.Color(0, 0, 0);
/** It blinks so in the last seconds before the vehicle is its old master's again */
const TURN_GLOW = new THREE.Color(0.45, 0.05, 0), TURNS_SOON = 125;

export class UnitRenderer {
  private readonly actors = new Map<number, Actor>();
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
  /** Who has lights in this picture. */
  private readonly lit: Performer[] = [];

  constructor(private readonly ctx: Rules & Ground, private readonly effects: Effects, private readonly fog: FogOfWar, private readonly remembered: Remembered) {
    const { scene, terrain, artMap } = ctx;
    this.scene = scene;
    this.files = artMap;
    this.ground = (x, z) => terrain.getHeightAt(x, z);
    this.memories = new RememberedFigures(remembered, scene.stage, artMap);
    this.ranges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x6a5cff, transparent: true, opacity: 0.7, depthWrite: false }));
    this.ranges.frustumCulled = false;
    this.ranges.renderOrder = 4;
    scene.scene.add(this.ranges);
    scene.onFrame(alpha => this.frame(alpha));
    effects.onDraw(sprites => this.drawMarks(sprites));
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
    await this.scene.warmUp();
  }

  /** Another state has taken the place of the one that was drawn: all numbers may belong to somebody else now. */
  async beginAgain(world: World): Promise<void> {
    const before = [...this.actors.values(), ...this.leaving];
    this.actors.clear();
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
    if (model && this.actors.get(eid) === actor && !actor.figure && actor.xaf === xaf) this.dress(actor, model);
  }

  private dress(actor: Actor, model: OriginalModel): void {
    if (actor.figure?.model === model) return;
    actor.performer?.end();
    if (actor.figure) this.scene.stage.recast(actor.figure, model);
    else {
      actor.figure = new Figure(model);
      actor.figure.visible = false;
      this.scene.stage.add(actor.figure);
    }
    actor.performer = new Performer(actor.figure, this.effects.particles);
    actor.performer.onSound = sound => this.effects.onSound?.(sound, actor.now.x, actor.now.z);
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

  /** After each step of the rules. */
  update(world: World): void {
    this.remembered.update(world);
    this.memories.update();
    // First who is gone: his number may have been given to somebody new in the same step
    for (const eid of renderExit(world)) this.exit(eid);
    for (const eid of renderEnter(world)) this.enter(eid);
    if (this.ctx.game.getTickCount() % 25 === 0) this.lookAtPower();

    for (const eid of renderQuery(world)) {
      const actor = this.actors.get(eid);
      if (!actor) continue;
      const old = actor.before;
      actor.before = actor.now;
      actor.now = this.poseOf(eid, actor.kind, old);
      // Who folds space does not fly there
      if (Math.hypot(actor.now.x - actor.before.x, actor.now.z - actor.before.z) > LEAP) Object.assign(actor.before, actor.now);
      this.lean(actor);
      const { figure, performer } = actor;
      if (!figure || !performer) {
        if (actor.isLate && this.isSeen(actor)) { actor.isLate = false; void this.cast(actor); }
        continue;
      }
      if (actor.dead >= 0) actor.dead++;
      else {
        if (actor.kind === 'building') this.keepBuilding(actor);
        else figure.hasLarva = this.ctx.specials.larvae.has(eid);
        if (!actor.work) {
          actor.opacity += THREE.MathUtils.clamp(this.opacityOf(eid) - actor.opacity, -0.07, 0.07);
          this.choose(actor, world);
        }
        figure.house.copy(sidePaint(Owner.playerId[eid]));
        if (actor.kind !== 'building') figure.edge = this.isOnRock(actor.now) ? actor.kind === 'infantry' ? EDGE_OF_MEN : EDGE : 0;
        const gas = this.ctx.specials.deviated.get(eid), left = gas ? gas.until - this.ctx.game.getTickCount() : 0;
        figure.glow.copy(!gas ? NO_GLOW : left < TURNS_SOON && left % 12 < 5 ? TURN_GLOW : MIND_GLOW);
      }
      figure.visible = this.isSeen(actor) && actor.opacity > 0;
      // Its smoke leaves it where it is now, also when a slow picture has several steps to show
      if (figure.visible && performer.smokes && (actor.now.x !== actor.before.x || actor.now.z !== actor.before.z)) this.stand(actor, 1);
      performer.tick(figure.visible);
    }

    for (const actor of this.leaving) {
      actor.before = { ...actor.now };
      actor.dead++;
      actor.performer?.tick(true);
      const isVehicle = actor.kind !== 'infantry';
      const end = isVehicle ? 0 : LIES;
      if (actor.dead > end) actor.now = { ...actor.now, y: actor.now.y - 1.2 / SINKS };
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
    for (const actor of this.actors.values()) {
      if (!actor.figure || actor.dead >= 0) continue;
      if (this.ctx.rising.has(actor.eid)) this.keepBuilding(actor, SCAFFOLD);
      actor.figure.house.copy(sidePaint(Owner.playerId[actor.eid]));
      actor.figure.visible = this.isSeen(actor) && actor.opacity > 0;
    }
    this.drawRanges(world);
  }

  private isOnRock({ x, z }: Pose3): boolean { return !this.ctx.terrain.isSand(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE)); }

  private poseOf(eid: number, kind: Kind, out: Pose3): Pose3 {
    const x = Position.x[eid], z = Position.z[eid];
    out.x = x; out.y = Math.max(Position.y[eid], this.ground(x, z)); out.z = z;
    // Models look ahead, and the rules have the door of a building behind it
    out.turn = Rotation.y[eid];
    const { fighters: f } = this.ctx.combatSystem;
    if (f.loadout[eid] < 0) return out; // the dead keep their guns where they were
    const [first, second] = f.of(eid).guns;
    out.turret = first?.turns ? TurretRotation.y[eid] - out.turn : 0;
    out.turret2 = second ? second.turns ? TurretRotation.y2[eid] - out.turn : 0 : out.turret;
    return out;
  }

  /** Resolves when it has its model. Without need its model waits for a better moment. */
  private enter(eid: number, isNeeded: (actor: Actor) => boolean = () => true): Promise<void> | null {
    if (this.actors.has(eid) || !hasComponent(this.ctx.game.getWorld(), Position, eid)) return null;
    const kind = this.kindOf(eid), now = this.poseOf(eid, kind, { x: 0, y: 0, z: 0, turn: 0, turret: 0, turret2: 0 });
    const actor: Actor = {
      eid, kind, xaf: kind === 'worm' ? '' : this.fileOf(eid), figure: null, performer: null, variant: kind === 'building' ? this.shapeOf(eid) : 'h0', before: { ...now }, now,
      up: UP.clone(), pose: 'idle', queue: [], isFiring: false, opacity: this.opacityOf(eid), dead: -1, isPowered: true, still: 0, isLate: false, isLent: false, work: null,
    };
    this.actors.set(eid, actor);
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
    this.mended.delete(eid);
    if (!actor) return;
    if (actor.dead >= 0 && actor.figure) this.leaving.add(actor);
    else this.drop(actor);
  }

  private drop(actor: Actor): void {
    actor.performer?.end();
    if (actor.figure && !actor.isLent) this.scene.stage.remove(actor.figure);
  }

  /** From now on somebody else moves its figure: the worm that has swallowed it, or the storm that carries it off. */
  handOver(eid: number): Figure | null {
    const actor = this.actors.get(eid);
    if (!actor?.figure || actor.isLent) return null;
    const { figure } = actor;
    actor.performer?.end();
    actor.figure = actor.performer = null;
    actor.xaf = '';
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
    if (actor) { actor.figure = figure; actor.isLent = true; }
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
  private lean(actor: Actor): void {
    const { x, z, turn } = actor.now;
    if (actor.kind === 'aircraft') {
      const bank = THREE.MathUtils.clamp(turnBetween(0, turn - actor.before.turn, 1) * 7, -0.6, 0.6);
      actor.up.lerp(tmp.a.set(Math.cos(turn) * bank, 1, -Math.sin(turn) * bank).normalize(), 0.15).normalize();
    }
    if (actor.kind !== 'vehicle') return;
    // Who stands still lies as the ground does, after so many ticks
    actor.still = x === actor.before.x && z === actor.before.z && turn === actor.before.turn ? actor.still + 1 : 0;
    if (actor.still > 30) return;
    // On a rope it hangs straight
    if (actor.now.y > this.ground(x, z) + 1) { actor.up.lerp(UP, 0.15).normalize(); return; }
    const s = Math.sin(turn) * 1.6, c = Math.cos(turn) * 1.6;
    const front = this.ground(x + s, z + c), back = this.ground(x - s, z - c);
    const left = this.ground(x + c * 0.6, z - s * 0.6), right = this.ground(x - c * 0.6, z + s * 0.6);
    tmp.a.set(2 * s, front - back, 2 * c);
    tmp.b.set(1.2 * c, left - right, -1.2 * s);
    actor.up.lerp(tmp.a.cross(tmp.b).normalize(), 0.25).normalize();
  }

  private poseFor(actor: Actor, world: World): Pose {
    const { eid, kind, now, before, figure } = actor;
    const { combatSystem: { fighters: f }, specials, popupTurrets, game } = this.ctx;
    if (kind === 'building') return popupTurrets.get(eid) ? 'deployed' : this.isAtWork(eid) ? 'works' : 'idle';
    const isMoving = Math.hypot(now.x - before.x, now.z - before.z) > 0.004 && hasComponent(world, MoveTarget, eid);
    if (kind === 'aircraft') {
      if (this.ctx.harvestSystem.carryalls.grips(eid)) return 'grips';
      if (isMoving) return 'fly';
      const floor = padHeightAt(this.ctx as GameContext, now.x, now.z) || this.ground(now.x, now.z);
      return now.y < floor + 0.7 ? 'landed' : 'hover';
    }
    if (specials.calling.has(eid)) return 'deployed';
    if (specials.asleep.has(eid)) return 'asleep';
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
      const turned = turnBetween(actor.before.turn, actor.now.turn, 1) - actor.before.turn;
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
    actor.isFiring = false;
    actor.queue = names.map(name => [name]).filter(each => actor.figure!.model.clip(...each));
    if (actor.queue.length) this.next(actor);
  }

  /** How it shoots with its gun n as it stands now. */
  private firing(actor: Actor, n: number): { clip: NonNullable<Performer['clip']>; guns: { gun: number; wait: number }[] } | null {
    const clip = actor.figure?.model.clip(...POSES[actor.pose].fire ?? [], `Fire ${n}`, 'Fire 0');
    return clip ? { clip, guns: gunsOf(actor.figure!.model, clip) } : null;
  }

  /** The movement for a shot begins before it, so that the barrel goes off when the rules fire. */
  private takesAim(actor: Actor): boolean {
    const { eid } = actor, { combatSystem } = this.ctx;
    if (ON_THE_WAY.has(actor.pose) || combatSystem.targetOf(eid) < 0) return false;
    const n = combatSystem.fighters.deployed[eid], left = n ? Combat.fireTimer2[eid] : Combat.fireTimer[eid];
    const firing = left > 0 ? this.firing(actor, n) : null;
    if (!firing || firing.clip.stretches || firing.guns[0].wait !== left) return false;
    actor.isFiring = true;
    actor.performer!.play(firing.clip, { loop: false, restart: true });
    return true;
  }

  /** The unit has just shot with its gun n, for the how manieth time in this salvo. Returns the number of the barrel. */
  fired(eid: number, n: number, shot: number): number {
    const actor = this.actors.get(eid), performer = actor?.performer;
    if (!actor || !performer || actor.dead >= 0) return n;
    const firing = this.firing(actor, n);
    if (!firing) return n;
    const { clip, guns } = firing, { gun, wait } = guns[shot % guns.length];
    if (actor.work || ON_THE_WAY.has(actor.pose)) return gun;
    const isInIt = performer.clip === clip && !performer.isOver && (!!clip.stretches || Math.abs(performer.time - wait) < 5);
    if (!isInIt) {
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
    const { figure, performer } = actor;
    actor.dead = 0;
    actor.opacity = 1;
    if (!figure || !performer) return;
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
    actor.performer!.play(model.clip('Explode') ?? { name: 'All', start: 0, end: model.frameCount - 1 }, { loop: false, restart: true });
  }

  // --- Pictures --------------------------------------------------------------

  private frame(alpha: number): void {
    const performers = this.lit;
    performers.length = 0;
    for (const actor of this.actors.values()) this.place(actor, alpha, performers);
    for (const actor of this.leaving) this.place(actor, alpha, performers);
    this.effects.frame(alpha, performers);
  }

  private place(actor: Actor, alpha: number, performers: Performer[]): void {
    const { figure, performer } = actor;
    if (!figure || !performer) return;
    performer.show(alpha);
    if (!figure.visible) return;
    this.stand(actor, alpha);
    if (performer.lights.length) performers.push(performer);
  }

  /** Puts the figure where it is between the last two steps. */
  private stand({ figure, before, now, opacity, isPowered, up }: Actor, alpha: number): void {
    if (!figure) return;
    figure.opacity = opacity;
    figure.paint = isPowered ? 1 : 0.55;
    figure.turret = turnBetween(before.turret, now.turret, alpha);
    figure.turret2 = turnBetween(before.turret2, now.turret2, alpha);
    tmp.p.set(mix(before.x, now.x, alpha), mix(before.y, now.y, alpha), mix(before.z, now.z, alpha));
    tmp.q.setFromUnitVectors(UP, up).multiply(turnQuaternion.setFromAxisAngle(UP, turnBetween(before.turn, now.turn, alpha)));
    figure.place.compose(tmp.p, tmp.q, tmp.s.set(1, 1, 1));
  }

  /**
   * The original's own rings, which float over the heads of the chosen (3DDATA0001/Health/Script.txt): health, round it
   * the halo that turns and a shield, in it the load and the number of the group. Above stands the sign of who holds his
   * post, and in it his rank. All of them are the same square, and their pictures fit into each other.
   */
  private drawMarks(sprites: Sprites): void {
    const world = this.ctx.game.getWorld(), ticks = this.ctx.game.getTickCount();
    for (const actor of this.actors.values()) {
      const { eid, figure } = actor;
      if (!figure?.visible || actor.dead >= 0) continue;
      const isSelected = hasComponent(world, Selectable, eid) && Selectable.selected[eid] === 1 && Health.max[eid] > 0;
      const rank = hasComponent(world, Veterancy, eid) ? Veterancy.rank[eid] : 0;
      if (!isSelected && rank <= 0) continue;
      const e = figure.place.elements, { box } = figure.model, x = e[12], z = e[14];
      const size = actor.kind === 'infantry' ? RING_OF_MEN
        : actor.kind === 'building' ? RING * 2 * Math.min(Body.halfX[eid], Body.halfZ[eid])
        : THREE.MathUtils.clamp(RING * Math.min(box.max.x - box.min.x, box.max.z - box.min.z) * MODEL_SCALE, 1.3, WIDEST_RING);
      const y = e[13] + Math.min(box.max.y * MODEL_SCALE, actor.kind === 'building' ? size * 1.6 : Infinity);
      const above = y + size * 1.3, sign = Math.min(MOST_OF_A_SIGN, size * 0.5), upright = { aboveShroud: true };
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
        if (picture) sprites.add(x, y, z, size, 1, 1, 1, 1, picture, 0, { isFlat: true, aboveShroud: true, share, turn });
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
      const selected = [...this.actors.values()].filter(({ eid, dead }) => dead < 0 && hasComponent(world, Combat, eid) && Selectable.selected[eid] === 1 && Combat.attackRange[eid] > 0);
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
  isShown(eid: number): boolean { return this.actors.get(eid)?.figure?.visible ?? false; }

  /** Where its model stands now, and the room that takes in world units, seen from there. */
  roomOf(eid: number, room: THREE.Box3): THREE.Matrix4 | null {
    const figure = this.actors.get(eid)?.figure;
    if (!figure) return null;
    const { min, max } = figure.model.box;
    room.min.set(min.x, min.y, -max.z).multiplyScalar(MODEL_SCALE);
    room.max.set(max.x, max.y, -min.z).multiplyScalar(MODEL_SCALE);
    return figure.place;
  }

  /** How high its model is over a spot beside its middle, both in its own room. */
  roofOf(eid: number, x: number, z: number): number { return (this.actors.get(eid)?.figure?.model.roofAt(x / MODEL_SCALE, -z / MODEL_SCALE) ?? 0) * MODEL_SCALE; }

  /** Where a part of a unit's model is, by a mark in its name: '>>0' is the first muzzle. */
  nodeAt(eid: number, mark: string, out: THREE.Matrix4): boolean {
    const performer = this.actors.get(eid)?.performer;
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
/** Not every model has the finest shape. */
const filesOf = (xaf: string, variant: string): string[] =>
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

const wholes = new WeakMap<OriginalModel, { name: string; start: number; end: number }>();
const turnQuaternion = new THREE.Quaternion();
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
function turnBetween(a: number, b: number, t: number): number {
  const way = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  return a + way * t;
}
