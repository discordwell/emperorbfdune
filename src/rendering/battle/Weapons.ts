import * as THREE from 'three';
import type { BulletDef } from '../../config/WeaponDefs';
import type { EventMap } from '../../core/EventBus';
import type { Ground, Rules } from '../../core/GameContext';
import { PLAYER } from '../../core/Me';
import { Combat, Health, Owner, Position } from '../../core/ECS';
import { Flight, Stand, type Gun } from '../../simulation/combat/Arsenal';
import type { Effects, Playing } from '../Effects';
import type { FogOfWar } from '../FogOfWar';
import type { Emitter } from '../original/FxData';
import { loadModel, MODEL_SCALE } from '../original/OriginalModel';
import type { UnitRenderer } from '../UnitRenderer';
import type { Band, BandLook, Ribbons } from './Ribbons';
import type { Blasts } from './Blasts';
import { aimed, own } from './Shapes';
import type { Wounds } from './Wounds';

/**
 * Every shot from the barrel to the hit, as rules.txt and ArtIni.txt describe the weapon: the flash at the muzzle,
 * what flies, the trail behind it, and what it does where it lands. Where a shell is and when it comes down, the rules
 * say (simulation/combat/Shots.ts); what hits at once is drawn as a streak to its target.
 */
type Look = 'flying' | 'tracer' | 'cannon' | 'bolt' | 'laser' | 'lightning' | 'flame' | 'gas' | 'sonic' | 'blade';

interface Weapon { bullet: BulletDef; look: Look; art: string | null; explosion: string }

/** A trail of points that stay in the air behind something that flies. */
interface Trail { points: number[]; drift: number[]; look: BandLook & { along: [number, number] }; most: number; isOver: boolean }
/** A shell or rocket of the rules, by its number there. */
interface Shell {
  index: number; serial: number; playing: Playing | null; trail: Trail | null; owner: number;
  /** From where the rules have it to the barrel out of which it comes; it joins their course on the way. */
  offset: THREE.Vector3; bend: THREE.Vector3; far: number; gone: number; at: THREE.Vector3; end: THREE.Vector3;
}
interface Launch { muzzle: THREE.Vector3; nose: THREE.Vector3 }
interface Tracer { from: THREE.Vector3; to: THREE.Vector3; age: number; life: number; width: number; length: number; color: readonly [number, number, number] }
interface Beam { eid: number; mark: string; from: THREE.Vector3; to: THREE.Vector3; age: number; life: number; band: Band }
/** Flame and gas go on for a moment after the trigger. */
interface Stream { weapon: Weapon; eid: number; mark: number; target: number; x: number; z: number; until: number; range: number; /** Outside the picture: only the burnt ground is left of it */ isDistant: boolean }

/** World units a tick of what the rules let arrive at once. */
const TRACER_SPEED = 9;
const LASER_TICKS = 9, LIGHTNING_TICKS = 8;
/** Clouds of gas nearer to each other than this are one. */
const CLOUD = 1.5;
/** Steps that a flame burns after each pull of the trigger, and that gas streams out. */
const FLAME_TICKS = 17, GAS_TICKS = 9;
const UP = new THREE.Vector3(0, 1, 0);
const spot = new THREE.Vector3(), way = new THREE.Vector3(), here = new THREE.Vector3(), place = new THREE.Matrix4();

const FLAME: Emitter = own({ mode: 'cone', count: 2, life: 9, lifeMore: 4, speed: 5, speedMore: 1, cone: 4, gravity: -0.04, size: 20, color: [255, 190, 150], texture: '!%01fire', pictures: 12, colorStep: [-4, -4, -4, 0], colorAfter: 0, grow: 1.06, growAfter: 0 });
const GROUND_FIRE: Emitter = own({ mode: 'up', count: 1, life: 16, lifeMore: 10, speed: 0.7, speedMore: 0.5, size: 22, texture: '!%01fire', pictures: 12, grow: 0.99, growAfter: 0 });
const GAS: Emitter = own({ mode: 'cone', count: 2, life: 16, lifeMore: 8, speed: 4, speedMore: 1, cone: 9, gravity: -0.02, size: 13, color: [90, 200, 70], alpha: 130, texture: '!@sm', pictures: 11, colorStep: [0, -2, 0, -4], colorAfter: 0, grow: 1.05, growAfter: 0 });

function trailLook(column: number, width: number): Trail['look'] {
  const left = (column % 8) / 8;
  return { band: 'trail', width: width * 1.8, endWidth: width * 0.55, across: [left + 0.012, left + 0.113], along: [0.98, 0.06], alpha: [0, 0.9], isGlow: true };
}

function lookOf(bullet: BulletDef, flight: Flight): Look {
  const id = bullet.name.toLowerCase();
  if (flight === Flight.Stream) return id.startsWith('flame') ? 'flame' : id.startsWith('sound') ? 'sonic' : 'gas';
  if (flight !== Flight.Instant) return 'flying';
  if (bullet.isLaser) return 'laser';
  if (/^(niab|maker)/.test(id)) return 'lightning';
  if (bullet.maxRange <= 1) return 'blade';
  return id.startsWith('popup') ? 'bolt' : /^(mm80|kindjal)/.test(id) ? 'cannon' : 'tracer';
}

export class Weapons {
  private readonly weapons = new Map<string, Weapon>();
  private readonly met = new Set<string>();
  private readonly streams = new Map<number, Stream>();
  private readonly shells = new Map<number, Shell>();
  /** Barrels that have gone off in this step, in the order in which the rules give their shells numbers */
  private launches: (Launch | null)[] = [];
  private lastSerial = 0;
  private trails: Trail[] = [];
  private tracers: Tracer[] = [];
  private beams: Beam[] = [];
  private clouds: { x: number; z: number; until: number }[] = [];
  private waiting: { at: number; run: () => void }[] = [];
  private now = 0;

  constructor(
    private readonly ctx: Rules & Ground, private readonly blasts: Blasts, private readonly effects: Effects, private readonly ribbons: Ribbons, private readonly units: UnitRenderer,
    private readonly wounds: Wounds, private readonly fog: FogOfWar, private readonly ground: (x: number, z: number) => number,
  ) {}

  /** The files that shots of a unit or building need, so that the first one is seen too. */
  files(typeName: string): string[] {
    const { combatSystem: { arsenal }, artMap } = this.ctx, names = new Set<string>();
    for (const gun of arsenal.loadouts[arsenal.indexOf(typeName)]?.guns ?? []) {
      const { art, explosion } = this.weaponOf(gun);
      names.add(art ?? '').add(artMap.get(explosion)?.xaf ?? '').add(artMap.get(gun.turret.muzzleFlash)?.xaf ?? '');
    }
    names.delete('');
    return [...names].map(bare);
  }

  private weaponOf(gun: Pick<Gun, 'bullet' | 'flight'>): Weapon {
    const { bullet, flight } = gun;
    let weapon = this.weapons.get(bullet.name);
    if (!weapon) {
      const file = bare(this.ctx.artMap.get(bullet.name)?.xaf ?? '');
      // The rules write some names in two ways
      const explosion = /^mghit$/i.test(bullet.explosionType) || !bullet.explosionType ? 'mghit' : bullet.explosionType;
      this.weapons.set(bullet.name, weapon = { bullet, look: lookOf(bullet, flight), art: !file || /^conceptual$/i.test(file) ? null : file, explosion });
    }
    return weapon;
  }

  /** Fetches what the shots of somebody new need. */
  meet(name: string): void {
    if (this.met.has(name)) return;
    this.met.add(name);
    for (const file of this.files(name)) void loadModel(`${file}.xbf`);
  }

  /** A barrel goes off. */
  fire({ attackerEntity: eid = -1, attackerX, attackerZ, targetEntity: target = -1, targetX: x, targetZ: z, weaponType = '', instant }: EventMap['combat:fire']): void {
    const { combatSystem: { fighters: f, arsenal }, artMap } = this.ctx;
    const guns = eid >= 0 && f.loadout[eid] >= 0 ? f.of(eid).guns : [];
    let n = guns.findIndex(gun => gun.bullet.name === weaponType && gun.stand !== (f.deployed[eid] ? Stand.Undeployed : Stand.Deployed));
    // The two guns of some tanks fire the same: the one that has just been loaded
    if (n === 0 && guns[1]?.bullet === guns[0].bullet && Combat.fireTimer2[eid] === guns[1].reload) n = 1;
    const gun = guns[n] ?? arsenal.bomb(weaponType), weapon = this.weaponOf(gun), { look } = weapon;
    const left = n === 1 ? Combat.salvo2[eid] : Combat.salvo[eid];
    const barrel = n < 0 ? 0 : this.units.fired(eid, n, Math.max(0, gun.salvo - 1 - left));
    const isSeen = this.isSeen(Owner.playerId[eid], attackerX, attackerZ) || this.isSeen(-1, x, z);
    const isSpared = this.effects.spares(attackerX, this.ground(attackerX, attackerZ), attackerZ) && this.effects.spares(x, this.ground(x, z), z);
    if (!isSeen || isSpared || look === 'blade') {
      if (!instant) this.launches.push(null);
      // What it leaves on the ground is there when somebody comes
      if (!isSeen || look === 'blade') return;
      if (look === 'flame') this.streams.set(eid * 2 + Math.max(0, n), { weapon, eid, mark: barrel, target, x, z, until: this.now + FLAME_TICKS, range: gun.range, isDistant: true });
      else if (instant && look !== 'tracer' && !(target >= 0 && f.building[target])) this.hit(weapon, this.aim(target, x, z, new THREE.Vector3()));
      return;
    }

    const from = new THREE.Vector3(), nose = new THREE.Vector3(), to = this.aim(target, x, z, new THREE.Vector3());
    this.muzzle(eid, barrel, from, nose);
    if (!instant) this.launches.push({ muzzle: from, nose });
    way.subVectors(to, from).normalize();
    // The rules aim a little way into a building
    if (instant && target >= 0 && f.building[target]) to.addScaledVector(way, -1);
    const isShown = this.units.isShown(eid), flash = artMap.get(gun.turret.muzzleFlash)?.xaf;
    if (isShown && flash) this.effects.playAt(flash, aimed(from, way, new THREE.Matrix4()));
    if (isShown && !f.infantry[eid] && this.blasts.isOn && from.y < this.ground(from.x, from.z) + 4) this.blasts.kick(from.x, from.z, way.x, way.z, look === 'tracer' ? 0.6 : 2);
    const key = eid * 2 + Math.max(0, n);
    if (look === 'flame') this.streams.set(key, { weapon, eid, mark: barrel, target, x, z, until: this.now + FLAME_TICKS, range: gun.range, isDistant: false });
    else if (look === 'gas') this.streams.set(key, { weapon, eid, mark: barrel, target, x, z, until: this.now + GAS_TICKS, range: gun.range, isDistant: false });
    if (instant) this.strike(weapon, eid, barrel, from, to);
  }

  /** What is there at once: the streak, and the hit. */
  private strike(weapon: Weapon, eid: number, barrel: number, from: THREE.Vector3, to: THREE.Vector3): void {
    const { look, bullet } = weapon, isInfantry = /inf/i.test(bullet.name);
    if (look === 'laser') {
      this.beams.push({ eid, mark: `>>${barrel}`, from, to, age: 0, life: LASER_TICKS, band: isInfantry ? 'orangeLaser' : 'laser' });
      this.effects.flash(from.x, from.y, from.z, isInfantry ? '#c06a20' : '#30d060', 6, LASER_TICKS);
      this.hit(weapon, to);
    } else if (look === 'lightning') {
      // The Guild's weapons are arcs from the spice gas itself
      if (this.units.nodeAt(eid, '#Plasma', place)) from.setFromMatrixPosition(place);
      for (let strand = 0; strand < 2; strand++) this.beams.push({ eid, mark: '', from, to, age: -strand, life: LIGHTNING_TICKS, band: 'blueLightning' });
      this.effects.flash(to.x, to.y + 1, to.z, '#90a8ff', 9, LIGHTNING_TICKS);
      this.hit(weapon, to);
    } else {
      // A machine gun gives a short burst for each shot of the rules
      const isSmall = look === 'tracer', again = isSmall ? 3 : 1;
      for (let i = 0; i < again; i++) this.later(i * 3, () => {
        const end = to.clone(), spread = 0.25 + i * 0.2;
        end.x += (Math.random() - 0.5) * spread * 2; end.z += (Math.random() - 0.5) * spread * 2; end.y += (Math.random() - 0.5) * spread * 0.6;
        const color = look === 'bolt' ? [0.5, 1, 0.3] as const : isSmall ? [1, 0.9, 0.55] as const : [1, 0.85, 0.6] as const;
        this.tracers.push({ from, to: end, age: 0, life: Math.max(1, from.distanceTo(end) / TRACER_SPEED), width: isSmall ? 0.075 : look === 'bolt' ? 0.2 : 0.13, length: isSmall ? 2.4 : 1.6, color });
        this.hit(weapon, end);
      });
    }
  }

  /** A shell or rocket of the rules comes down. */
  land({ x, y, z, owner, weaponType }: EventMap['combat:impact']): void {
    if (!this.isSeen(owner, x, z)) return;
    const bullet = this.ctx.gameRules.bullets.get(weaponType);
    if (bullet) this.hit(this.weapons.get(weaponType) ?? this.weaponOf(this.ctx.combatSystem.arsenal.guns.find(gun => gun.bullet === bullet) ?? { bullet, flight: Flight.Straight }), new THREE.Vector3(x, y, z));
  }

  private isSeen(owner: number, x: number, z: number): boolean { return owner === PLAYER || this.fog.sees(x, z); }

  private later(ticks: number, run: () => void): void {
    if (ticks <= 0) run(); else this.waiting.push({ at: this.now + ticks, run });
  }

  /** Where to hit: a building at its wall, a soldier at the chest. The rules have found the place on the ground already. */
  private aim(target: number, x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
    const y = target >= 0 ? Position.y[target] + (this.ctx.combatSystem.fighters.building[target] ? 1.4 : 0.7) : 0.3;
    return out.set(x, Math.max(y, this.ground(x, z) + 0.3), z);
  }

  private muzzle(attacker: number, barrel: number, out: THREE.Vector3, direction: THREE.Vector3 | null = null): void {
    if (this.units.nodeAt(attacker, `>>${barrel}`, place) || this.units.nodeAt(attacker, '>>', place)) {
      out.setFromMatrixPosition(place);
      direction?.set(place.elements[8], place.elements[9], place.elements[10]).normalize().negate();
      // A unit that has not been drawn yet stands nowhere.
      if (Math.hypot(out.x - Position.x[attacker], out.z - Position.z[attacker]) < 9) return;
    }
    out.set(Position.x[attacker], Position.y[attacker] + 1, Position.z[attacker]);
    direction?.set(0, 0, 0);
  }

  // --- What flies -----------------------------------------------------------

  /** After each step, before anything moves: which shells there are now, and where the rules have each. */
  follow(): void {
    const { shots } = this.ctx.combatSystem, fresh: number[] = [];
    for (const shell of this.shells.values()) shell.index = -1;
    for (let i = 0; i < shots.count; i++) {
      const shell = this.shells.get(shots.serial[i]);
      if (shell) shell.index = i;
      else if (shots.serial[i] > this.lastSerial) fresh.push(i);
    }
    for (let i = 0; i < shots.count; i++) {
      const { lingerDuration } = shots.gun[i].bullet;
      if (shots.gun[i].flight === Flight.Stream && lingerDuration > 0 && shots.age[i] === shots.life[i] + 1) this.leaveGas(shots.owner[i], shots.x[i], shots.z[i], lingerDuration);
    }
    fresh.sort((a, b) => shots.serial[a] - shots.serial[b]);
    fresh.forEach((i, k) => {
      const launch = this.launches[this.launches.length - fresh.length + k];
      if (launch !== null) this.launch(i, launch);
      this.lastSerial = shots.serial[i];
    });
    this.launches.length = 0;
    for (const shell of this.shells.values()) if (shell.index < 0) this.lose(shell);
  }

  /** Gas stays where its jet ended, for as long as it hurts there. */
  private leaveGas(owner: number, x: number, z: number, steps: number): void {
    this.clouds = this.clouds.filter(cloud => cloud.until > this.now);
    if (!this.isSeen(owner, x, z) || this.clouds.some(cloud => Math.hypot(cloud.x - x, cloud.z - z) < CLOUD && cloud.until > this.now + steps / 2)) return;
    this.clouds.push({ x, z, until: this.now + steps });
    this.effects.play('LingerGas', x, this.ground(x, z) + 0.2, z, { clip: 'Move', loop: true, stays: steps });
  }

  private launch(i: number, launch: Launch | undefined): void {
    const { shots } = this.ctx.combatSystem, gun = shots.gun[i], weapon = this.weaponOf(gun), { bullet, look, art } = weapon;
    if (look !== 'flying' && look !== 'sonic') return;
    const at = new THREE.Vector3(shots.x[i], shots.y[i], shots.z[i]), end = new THREE.Vector3(shots.toX[i], shots.toY[i], shots.toZ[i]);
    const from = launch?.muzzle ?? at.clone(), nose = launch?.nose ?? new THREE.Vector3(), far = from.distanceTo(end);
    const shell: Shell = {
      index: i, serial: shots.serial[i], playing: null, trail: null, owner: shots.owner[i], offset: from.clone().sub(at), bend: new THREE.Vector3(), far, gone: 0, at: from.clone(), end,
    };
    const straight = end.clone().sub(from).normalize();
    if (gun.flight === Flight.Homing) {
      // It leaves in the direction of its tube and then turns towards its target.
      if (nose.dot(straight) < 0.2 || nose.y < straight.y - 0.1) nose.copy(straight).addScaledVector(UP, 0.3).normalize();
      shell.bend.copy(nose).sub(straight).multiplyScalar(far * 0.45);
      shell.bend.x += (Math.random() - 0.5) * far * 0.12; shell.bend.z += (Math.random() - 0.5) * far * 0.12;
      shell.bend.y = Math.max(-0.3, shell.bend.y) + Math.random() * far * 0.05;
    }
    if (bullet.trail) {
      const { column, size, wiggle, length, delta } = bullet.trail;
      shell.trail = { points: [from.x, from.y, from.z], drift: [0, 0, 0, wiggle], look: trailLook(column, 0.09 + size * 0.075), most: Math.max(4, Math.round(length * delta) + 2), isOver: false };
      this.trails.push(shell.trail);
    }
    way.copy(nose.lengthSq() > 0.5 && gun.flight === Flight.Homing ? nose : straight);
    if (gun.flight === Flight.Arc) way.y = Math.max(way.y, 0) + 0.7;
    shell.playing = this.effects.playAt(art ?? (look === 'sonic' ? 'lsonic' : 'missile'), aimed(from, way.normalize(), new THREE.Matrix4()), {
      loop: true, clip: 'Move', move: spotNow => this.glide(shell, look, spotNow),
    });
    this.shells.set(shell.serial, shell);
  }

  /** One step further, as the rules have it. */
  private glide(shell: Shell, look: Look, spotNow: THREE.Matrix4): boolean {
    const { shots } = this.ctx.combatSystem, { index: i, at, offset, bend, end } = shell;
    if (i < 0) return false;
    // Who was born in this step stands at the barrel still
    if (shots.age[i] === 0) return true;
    shell.gone += Math.hypot(shots.vx[i], shots.vz[i]);
    end.set(shots.toX[i], shots.toY[i], shots.toZ[i]);
    here.set(shots.x[i], shots.y[i], shots.z[i]);
    const left = Math.hypot(end.x - here.x, end.z - here.z), share = Math.min(1, shell.gone / Math.max(0.1, shell.gone + left));
    if (look === 'sonic') {
      // A wave of sound that rolls on over the ground through all that stand in its way
      here.y = THREE.MathUtils.lerp(here.y + offset.y, this.ground(here.x, here.z) + 0.8, Math.min(1, share * 2));
      if (this.now % 2 === 0) this.wounds.puff(spot.set(here.x, this.ground(here.x, here.z), here.z), 0.7);
    } else here.addScaledVector(offset, (1 - share) ** 2).addScaledVector(bend, 4 * share * (1 - share) ** 2);
    way.subVectors(here, at);
    if (way.lengthSq() > 1e-6 && look !== 'sonic') aimed(here, way.normalize(), spotNow); else spotNow.setPosition(here);
    at.copy(here);
    const figure = shell.playing?.performer?.figure;
    if (figure) figure.visible = this.isSeen(shell.owner, here.x, here.z);
    if (shell.trail) this.stretch(shell.trail, here);
    return true;
  }

  /** The rules do not know it any more: it has hit. */
  private lose(shell: Shell): void {
    this.shells.delete(shell.serial);
    shell.playing?.stop();
    if (!shell.trail) return;
    if (shell.at.distanceTo(shell.end) < 4) this.stretch(shell.trail, shell.end);
    shell.trail.isOver = true;
  }

  private stretch(trail: Trail, head: THREE.Vector3): void {
    trail.points.push(head.x, head.y, head.z);
    const wiggle = trail.drift[3];
    trail.drift.push((Math.random() - 0.5) * wiggle * 0.003, (Math.random() - 0.3) * wiggle * 0.003, (Math.random() - 0.5) * wiggle * 0.003, wiggle);
    if (trail.points.length / 3 > trail.most) { trail.points.splice(0, 3); trail.drift.splice(0, 4); }
  }

  private hit({ bullet, look, explosion }: Weapon, at: THREE.Vector3): void {
    const { nearby, fighters } = this.ctx.combatSystem;
    if (this.effects.spares(at.x, at.y, at.z)) {
      // What it leaves for good is there when somebody comes
      if (look !== 'tracer' && explosion !== 'DeviateHit' && explosion !== 'BloodSplat' && at.y < this.ground(at.x, at.z) + 3) this.wounds.crater(at.x, at.z, 30);
      return;
    }
    const floor = this.ground(at.x, at.z), isInAir = at.y > floor + 3;
    const isBuilding = !isInAir && nearby.buildings.some(eid => fighters.gapTo(at.x, at.z, eid) < 0.4);
    if (isBuilding) at.y = Math.max(at.y, floor + 1.2);
    else if (!isInAir) at.y = floor + (look === 'tracer' ? 0.35 : 0.2);
    this.effects.playArt(explosion, at.x, at.y, at.z, { rotation: Math.random() * Math.PI * 2, isBlast: true });
    if (look === 'tracer') { if (!isBuilding && !isInAir) this.wounds.puff(at, 0.5); return; }
    const isGas = explosion === 'DeviateHit';
    if (isInAir || explosion === 'BloodSplat') return;
    if (!isBuilding) {
      if (!isGas) this.wounds.crater(at.x, at.z, 30);
      if (look !== 'laser') this.wounds.puff(at, 1 + Math.min(1.5, bullet.blastRadius / 64));
    }
    if (bullet.debris && Math.random() < 0.35) this.wounds.debris(bullet.debris, at, 1 + Math.floor(Math.random() * 2), { force: 0.3 });
  }

  // --- Flame and gas ----------------------------------------------------------

  private pour({ weapon: { look }, eid, mark, target, x, z, until, range, isDistant }: Stream): void {
    if (!this.units.isShown(eid)) return;
    if (isDistant) {
      if (until !== this.now) return;
      const isThere = target >= 0 && Health.current[target] > 0, dx = (isThere ? Position.x[target] : x) - Position.x[eid], dz = (isThere ? Position.z[target] : z) - Position.z[eid];
      const share = Math.min(1, (range + 1) / (Math.hypot(dx, dz) || 1));
      this.wounds.burn(Position.x[eid] + dx * share, Position.z[eid] + dz * share, 1.5, 0.5);
      return;
    }
    const from = new THREE.Vector3(), to = new THREE.Vector3();
    this.muzzle(eid, mark, from);
    if (target >= 0 && Health.current[target] > 0) this.aim(target, Position.x[target], Position.z[target], to); else this.aim(-1, x, z, to);
    way.subVectors(to, from);
    const far = Math.min(range + 1, Math.max(1.5, way.length()));
    way.normalize();
    to.copy(from).addScaledVector(way, far);
    if (look === 'gas') {
      const life = GAS.life + GAS.lifeMore / 2;
      this.effects.particles.burst({ ...GAS, speed: far / life / MODEL_SCALE * 1.3 }, aimed(from, way.negate(), place));
      return;
    }
    const isBig = this.ctx.combatSystem.fighters.infantry[eid] === 0, life = FLAME.life + FLAME.lifeMore / 2;
    this.effects.particles.burst({ ...FLAME, speed: far / life / MODEL_SCALE, size: isBig ? 24 : 17 }, aimed(from, way.negate(), place));
    if (this.now % 4 === 0) {
      this.effects.flash(to.x, to.y + 0.5, to.z, '#ff7a28', 7, 6);
      spot.set(to.x + (Math.random() - 0.5) * 1.6, 0, to.z + (Math.random() - 0.5) * 1.6);
      spot.y = this.ground(spot.x, spot.z) + 0.2;
      this.effects.particles.burst(GROUND_FIRE, aimed(spot, UP, place));
    }
    if (until === this.now) this.wounds.burn(to.x, to.z, 1.5, 0.5);
  }

  /** After each step, when everything has its new place. */
  tick(): void {
    this.now++;
    if (this.waiting.length) {
      const due = this.waiting.filter(each => each.at <= this.now);
      if (due.length) { this.waiting = this.waiting.filter(each => each.at > this.now); for (const each of due) each.run(); }
    }
    for (const [key, stream] of this.streams) {
      if (stream.until < this.now || !(Health.current[stream.eid] > 0)) this.streams.delete(key);
      else this.pour(stream);
    }
    for (const trail of this.trails) {
      for (let i = 0, j = 0; i < trail.points.length; i += 3, j += 4) {
        trail.points[i] += trail.drift[j]; trail.points[i + 1] += trail.drift[j + 1]; trail.points[i + 2] += trail.drift[j + 2];
      }
      if (trail.isOver) { trail.points.splice(0, 3); trail.drift.splice(0, 4); }
    }
    this.trails = this.trails.filter(trail => !trail.isOver || trail.points.length >= 6);
    this.tracers = this.tracers.filter(tracer => ++tracer.age <= tracer.life + tracer.length / TRACER_SPEED);
    this.beams = this.beams.filter(beam => ++beam.age < beam.life);
  }

  /** As it is after this step, and where it goes until the next. */
  draw(): void {
    for (const { points, isOver, most, look } of this.trails) {
      if (isOver) look.along[1] = 0.06 + (1 - points.length / 3 / most) * 0.9;
      this.ribbons.add(points, look);
    }
    for (const { from, to, age, life, width, length, color } of this.tracers) {
      const far = from.distanceTo(to);
      if (Math.max(0, (age - 1) / life * far - length) >= far) continue;
      way.subVectors(to, from).divideScalar(far || 1);
      const line = (time: number): number[] => {
        const gone = time / life * far, head = Math.min(far, gone), tail = Math.min(far, Math.max(0, gone - length));
        return [from.x + way.x * tail, from.y + way.y * tail, from.z + way.z * tail, from.x + way.x * head, from.y + way.y * head, from.z + way.z * head];
      };
      // It runs along itself: where it has just left the barrel the way from its end to its head is not seen yet
      this.ribbons.add(age > 1 ? line(age - 1) : line(0.02), { band: 'tracer', width: width * 0.5, endWidth: width, along: [1, 0.12], color, alpha: [0.25, 1], next: line(age) });
    }
    for (const beam of this.beams) {
      if (beam.age < 0 || beam.band === 'blueLightning') continue;
      const strength = Math.max(0, 1 - beam.age / beam.life), later = Math.max(0, 1 - (beam.age + 1) / beam.life);
      if (beam.mark && Health.current[beam.eid] > 0 && this.units.nodeAt(beam.eid, beam.mark, place)) beam.from.setFromMatrixPosition(place);
      const line = [beam.from.x, beam.from.y, beam.from.z, beam.to.x, beam.to.y, beam.to.z], bright = Math.min(1, strength * 1.6);
      this.ribbons.add(line, { band: beam.band, width: 0.16 + 0.1 * strength, alpha: [bright, bright], fades: Math.min(1, later * 1.6) / (bright || 1) });
      this.ribbons.add(line, { band: beam.band, width: 0.55, alpha: [strength * 0.35, strength * 0.35], fades: later / (strength || 1) });
    }
  }

  /** Lightning is another one in each picture. */
  flicker(ribbons: Ribbons, alpha: number): void {
    for (const { band, age, life, from, to } of this.beams) {
      if (age < 0 || band !== 'blueLightning') continue;
      const strength = Math.max(0, 1 - (age + alpha) / life), seen = Math.min(1, strength * 1.6);
      ribbons.add(jagged(from, to), { band, width: 0.16 + 0.1 * strength, alpha: [seen, seen] });
    }
  }
}

const bare = (file: string): string => file.replace(/\.x[ab]f$/i, '');

/** An arc of lightning, another one in each picture */
function jagged(from: THREE.Vector3, to: THREE.Vector3): number[] {
  const far = from.distanceTo(to), joints = Math.max(4, Math.round(far * 0.8)), wild = Math.min(1.5, far * 0.13), line: number[] = [];
  for (let k = 0; k <= joints; k++) {
    const share = k / joints, off = k === 0 || k === joints ? 0 : wild;
    spot.lerpVectors(from, to, share);
    line.push(spot.x + (Math.random() - 0.5) * off, spot.y + (Math.random() - 0.5) * off, spot.z + (Math.random() - 0.5) * off);
  }
  return line;
}
