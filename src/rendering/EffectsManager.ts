import type { UnitDef } from '../config/UnitDefs';
import { worldOf, type World } from '../config/Worlds';
import type { EventMap } from '../core/EventBus';
import type { Ground, Rules } from '../core/GameContext';
import { Body, Position } from '../core/ECS';
import type { Superweapon } from '../simulation/SuperweaponSystem';
import { later } from '../utils/Later';
import { TILE_SIZE } from '../utils/MathUtils';
import { Blasts } from './battle/Blasts';
import { Dust } from './battle/Dust';
import { Finds } from './battle/Finds';
import { GuildShips } from './battle/GuildShips';
import { Marks } from './battle/Marks';
import { Orders } from './battle/Orders';
import { Palace } from './battle/Palace';
import { Puffs } from './battle/Puffs';
import { Ribbons } from './battle/Ribbons';
import { Storm } from './battle/Storm';
import { Tones } from './battle/Tones';
import { Weapons } from './battle/Weapons';
import { Worms } from './battle/Worms';
import { SCRAPS, Wounds } from './battle/Wounds';
import { forgetLand, hasAir, layLand, setAir } from './Air';
import type { Effects } from './Effects';
import type { FogOfWar } from './FogOfWar';
import { expectModels, loadModel } from './original/OriginalModel';
import type { SceneManager } from './SceneManager';
import type { DeathKind, UnitRenderer } from './UnitRenderer';

const SIZES = { small: 'SmExplosion', medium: 'MidExplosion', large: 'BigExplosion' } as const;
/** Needed beside what the weapons name, the first of them soon. */
const FILES = ['Explosion', 'SmallExplosion', 'MidExplosion', 'BigExplosion', 'AerialExplosion', 'debris', 'debris1', 'debris2', 'SFX_Fire_0', 'SFX_Fire_1', 'SFX_Fire_2', 'LingerGas', 'inkvinehit', 'SFX_WormSign_0', 'SFX_WormSign_1', 'SFX_WormSign_2', 'VetCrateFX', 'cashcrate', 'SpiceExplosion', 'spicepuff', 'HK_Deathhand_H0', 'DHBigExplosion', 'ATHawkStrike', 'ATPalaceBeam', 'OrdosLightning', 'ORPalaceLightning', 'SFX_chaos_0', 'SFX_chaos_1', 'SFX_chaos_2'];
const FIRST = 8;

/**
 * What the game tells the eye: a shot, a death, a storm. It passes each on to the part that shows it.
 * All of it is picture only: nothing here changes how a battle goes, and chance is Math.random, never the game's own.
 */
export class EffectsManager {
  readonly finds: Finds;
  readonly weapons: Weapons;
  readonly worms: Worms;
  readonly storm: Storm;
  readonly orders: Orders;
  /** What a step leaves as it is until the next, and what is another one in each picture. */
  private readonly ribbons: Ribbons;
  private readonly lively: Ribbons;
  private readonly tones: Tones;
  private readonly puffs: Puffs;
  private readonly blasts: Blasts;
  private readonly marks: Marks;
  /** Tracks come so fast that they would push the craters out of a common ring. */
  private readonly tracks: Marks;
  private readonly wounds: Wounds;
  private readonly dust: Dust;
  private readonly palace: Palace;
  private readonly ships: GuildShips;
  private readonly scene: SceneManager;
  private readonly ground: (x: number, z: number) => number;
  private seconds = 0;
  private ticks = 0;
  private hasLand = false;

  constructor(private readonly ctx: Rules & Ground, private readonly effects: Effects, private readonly units: UnitRenderer, fog: FogOfWar) {
    const { scene, terrain } = ctx;
    const ground = this.ground = (x, z) => terrain.getHeightAt(x, z);
    const isSand = (x: number, z: number): boolean => terrain.isSand(Math.floor(x / TILE_SIZE), Math.floor(z / TILE_SIZE));
    const world = (): World => worldOf(ctx.activeMapId);
    this.scene = scene;
    effects.particles.groundAt = ground;
    this.ribbons = new Ribbons(scene.stage.time);
    this.lively = new Ribbons(scene.stage.time);
    this.tones = new Tones(scene.renderer, scene.scene);
    this.puffs = new Puffs(this.tones.uniform);
    this.blasts = new Blasts(this.puffs, effects, ground, isSand, world, () => scene.getCameraTarget());
    effects.particles.onTurn = (emitter, x, y, z) => { if (this.blasts.isOn) this.blasts.feed(emitter, x, y, z); };
    this.marks = new Marks(ground, 1500);
    this.tracks = new Marks(ground, 2500);
    this.wounds = new Wounds(this.blasts, effects, this.ribbons, this.marks, units, ground, isSand, world);
    this.weapons = new Weapons(ctx, this.blasts, effects, this.ribbons, units, this.wounds, fog, ground);
    this.dust = new Dust(this.puffs, this.blasts, effects, this.tracks, units, ground, isSand, world, () => ({ ...scene.getCameraTarget(), distance: scene.getZoom() }));
    this.worms = new Worms(ctx, scene, effects, this.marks, units, fog, ground);
    this.storm = new Storm(ctx, scene, effects, units, ground);
    this.palace = new Palace(scene, effects, this.marks, this.wounds, ground);
    this.finds = new Finds(scene, effects, this.marks, this.dust, ground);
    this.ships = new GuildShips(ctx, effects, this.dust, fog);
    this.orders = new Orders(this.lively, ground, ctx.commands);
    scene.scene.add(this.marks.mesh, this.tracks.mesh, this.ribbons.mesh, this.lively.mesh, this.puffs.shade, this.puffs.mesh);
    forgetLand();
    scene.onFrame(alpha => this.frame(alpha));
  }

  /** Loads what shots, deaths and the wonders of the desert need while the battle runs, first for these types. */
  loadLater(typeNames: readonly string[]): void {
    const files = new Set([...FILES.slice(0, FIRST), ...typeNames.flatMap(name => this.weapons.files(name)), ...FILES.slice(FIRST)]);
    void expectModels([...files].map(file => [`${file}.xbf`]));
    for (const file of files) later(() => loadModel(`${file}.xbf`));
    later(() => this.worms.load());
    later(() => this.finds.load());
    later(() => this.storm.load());
    later(() => this.ships.load());
  }

  private readonly defOf = (eid: number): UnitDef | null => {
    const { combatSystem: { fighters: f }, gameRules } = this.ctx;
    return f.loadout[eid] >= 0 ? f.of(eid).unit : gameRules.units.get(this.units.nameOf(eid)) ?? null;
  };

  /** After each step and before the units: what flies has its new places. */
  follow(): void { this.weapons.follow(); }

  /** After each step, when the units have their new places. */
  tick(): void {
    const { combatSystem: { fighters }, repairingBuildings } = this.ctx, units = this.units.nearby;
    this.seconds += 0.04;
    this.ticks++;
    this.blasts.tick();
    this.weapons.tick();
    this.wounds.tick();
    if (this.ticks % 5 === 0) {
      this.wounds.watch(units, this.defOf, eid => fighters.berserkFor[eid] > 0);
      for (const name of this.units.newcomers.splice(0)) this.weapons.meet(name);
    }
    this.dust.tick(units, this.units.distant, this.defOf, fighters.infantry);
    if (this.ticks % 3 === 0) for (const eid of this.units.rising()) this.buildingWork(eid);
    if (this.ticks % 7 === 0) for (const eid of repairingBuildings) this.sparkle(eid);
    this.worms.tick();
    this.storm.tick();
    this.finds.tick();
    this.ships.tick();
    this.orders.tick();
    this.scene.stage.touch();
  }

  /** After the browser has lost the graphics card and got it back. */
  refill(): void { this.tones.forget(); }

  private frame(alpha: number): void {
    const { terrain, activeMapId } = this.ctx, now = this.seconds + alpha * 0.04;
    // What the map is like is known only when it is loaded, and the first picture does not wait for the air
    if (!this.hasLand) { this.hasLand = true; later(() => layLand(terrain.getMapWidth(), terrain.getMapHeight(), this.ground, (tx, tz) => terrain.isSand(tx, tz))); }
    setAir(worldOf(activeMapId), now);
    if (hasAir()) this.tones.keep(now);
    this.puffs.frame(now);
    this.marks.frame(now);
    this.tracks.frame(now);
    this.worms.frame(alpha);
    this.storm.frame(alpha);
    this.ships.frame(alpha);
    const { stage } = this.scene;
    if (stage.isFresh) {
      this.ribbons.begin(stage.sight);
      this.weapons.draw();
      this.wounds.draw();
      this.ribbons.end();
    }
    this.lively.begin(stage.sight);
    this.weapons.flicker(this.lively, alpha);
    this.orders.frame(alpha);
    this.lively.end();
  }

  // --- Fights ----------------------------------------------------------------

  shot(shot: EventMap['combat:fire']): void { this.weapons.fire(shot); }
  shotLands(impact: EventMap['combat:impact']): void { this.weapons.land(impact); }

  unitDied(eid: number, kind: DeathKind): void { this.wounds.unitDied(eid, this.defOf(eid), kind); }

  /** One of the sizes, where the game knows no name from the rules. */
  spawnExplosion(x: number, y: number, z: number, size: keyof typeof SIZES = 'medium'): void { this.wounds.explode(SIZES[size], x, y, z); }

  /** As large as the blast of the rules reaches: a reactor, a bomb. */
  blast(x: number, z: number, radius: number): void {
    const y = this.ground(x, z), isBig = radius > 5;
    this.wounds.explode(isBig ? 'BigExplosion' : 'MidExplosion', x, y + 0.5, z, isBig ? radius / 7 : 1);
    this.wounds.burn(x, z, radius * 1.5, 0.8);
    for (let i = 0; i < radius * 2; i++) { const angle = Math.random() * Math.PI * 2; this.wounds.crater(x + Math.cos(angle) * radius * 0.5, z + Math.sin(angle) * radius * 0.5, 50); }
    this.dust.round(x, z, radius * 2, radius * 2, Math.round(radius * 2.5), 1.2);
    this.scene.shake(Math.min(1, radius * 0.12));
  }

  /** The walls give way: the one explosion that the rules name, and pieces. */
  buildingFalls(name: string, x: number, y: number, z: number, width: number, depth: number, owner: number): void {
    const def = this.ctx.gameRules.buildings.get(name), extent = Math.max(width, depth);
    // Of some buildings the rules name a bullet that goes off (simulation/abilities)
    this.wounds.explode(this.ctx.artMap.has(def?.explosionType ?? '') ? def!.explosionType : 'MidExplosion', x, y, z);
    const isWall = def?.wall ?? false, at = { x, y: this.ground(x, z) + 1, z };
    this.wounds.debris(extent > 7 ? 'DebrisLarge' : extent > 3 ? 'DebrisMedium' : 'DebrisSmall', this.scene.camera.position.clone().set(at.x, at.y, at.z), isWall ? 3 : SCRAPS, { spread: extent * 0.6, owner });
    this.scorch(x, z, width, depth);
  }

  /** The burnt ground under what fell. */
  scorch(x: number, z: number, width: number, depth: number): void { this.wounds.burn(x, z, Math.max(width, depth) * 1.35, 0.9); }

  /** A new building does not stand on the burnt ground of the one before it. */
  clearGround(eid: number): void { const [width, depth] = this.extentOf(eid); this.marks.wipe(Position.x[eid], Position.z[eid], width + 1, depth + 1, 4); }

  /** A light that swells in a unit: its reactor, or a bomb that is about to go off. */
  glow(eid: number, color: string, reach: number): void {
    const x = Position.x[eid], y = Position.y[eid], z = Position.z[eid];
    this.effects.flash(x, y + 1.5, z, color, reach, 10);
    this.finds.sparks(x + (Math.random() - 0.5) * 2, y + 1 + Math.random() * 2, z + (Math.random() - 0.5) * 2);
  }

  /** A ring that runs out over the ground. */
  pulse(x: number, z: number, radius: number): void { this.orders.pulse(x, z, radius); this.effects.flash(x, this.ground(x, z) + 2, z, '#60c0ff', radius, 25); }

  /** What a larva leaves of its host. */
  bleed(eid: number): void { this.effects.playArt('BloodSplat', Position.x[eid], Position.y[eid] + 1, Position.z[eid], { scale: 0.7 }); }

  private extentOf(eid: number): [width: number, depth: number] { return [Body.halfX[eid] * 2, Body.halfZ[eid] * 2]; }

  private buildingWork(eid: number): void {
    const [width, depth] = this.extentOf(eid);
    this.dust.round(Position.x[eid], Position.z[eid], width, depth, Math.max(1, Math.round((width + depth) * 0.12)), 0.9);
  }

  /** Sparks where a building is mended or improved. */
  sparkle(eid: number, count = 1): void {
    if (!this.units.isShown(eid)) return;
    const [width, depth] = this.extentOf(eid);
    for (let i = 0; i < count; i++) {
      this.finds.sparks(Position.x[eid] + (Math.random() - 0.5) * width * 0.8, Position.y[eid] + 1 + Math.random() * 3, Position.z[eid] + (Math.random() - 0.5) * depth * 0.8);
    }
  }

  /** Something heavy comes to rest. */
  touchDown(x: number, z: number, width = 3): void { this.dust.round(x, z, width, width, 9, 0.9); }

  /** A Guild tank leaves here, or comes out. */
  foldSpace(x: number, z: number): void { this.finds.fold(x, z); }

  shieldHit(eid: number): void { if (this.units.isShown(eid)) this.effects.flash(Position.x[eid], Position.y[eid] + 1, Position.z[eid], '#4078ff', 5, 6); }

  promoted(eid: number): void {
    // Made for a crate: round one man it stood like a yellow box
    if (this.units.isShown(eid)) this.effects.playArt('VetLevelFX', Position.x[eid], Position.y[eid] + 0.2, Position.z[eid], { rotation: this.scene.getCameraRotation(), scale: 0.2 + Body.radius[eid] * 0.2 });
  }

  palaceFires(type: Superweapon, x: number, z: number, from: { x: number; z: number } | null, ticks: number): void { this.palace.fire(type, x, z, from, ticks); }
  palaceStrikes(type: Superweapon, x: number, z: number): void { this.palace.strike(type, x, z); }
}
