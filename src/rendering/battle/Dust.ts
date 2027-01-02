import * as THREE from 'three';
import { USUAL_DISTANCE } from '../../utils/MathUtils';
import type { UnitDef } from '../../config/UnitDefs';
import type { World } from '../../config/Worlds';
import { Harvester, Health, Position, Rotation } from '../../core/ECS';
import type { Effects } from '../Effects';
import { look } from '../Look';
import type { Emitter } from '../original/FxData';
import type { UnitRenderer } from '../UnitRenderer';
import type { Blasts } from './Blasts';
import { Stain, type Marks } from './Marks';
import { Puff, type Puffs } from './Puffs';
import { own } from './Shapes';

/** The ground under things: dust behind wheels, tracks in the sand, the storm under a landing carryall. */

/** Of each unit by its number: where it was, where its last track ends, how much dust it owes, and when it was looked at last, 0 for never */
const enum Step { X, Z, MarkX, MarkZ, Owed, Seen, Count }
/** Steps after which somebody of whom nothing was heard is forgotten, and from one look for such to the next */
const FORGOTTEN = 10, TIDY = 250;

const SAND: Emitter = own({ mode: 'up', count: 1, life: 26, lifeMore: 18, speed: 0.45, speedMore: 0.5, gravity: -0.004, size: 19, alpha: 175, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -4], colorAfter: 0, grow: 1.045, growAfter: 0 });
const ROCK: Emitter = own({ ...SAND, life: 14, lifeMore: 8, size: 11, alpha: 85 });
const DOWNWASH: Emitter = own({ mode: 'node', count: 1, life: 20, lifeMore: 10, speed: 3.6, speedMore: 1.5, gravity: -0.02, size: 20, alpha: 160, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -4], colorAfter: 0, grow: 1.05, growAfter: 0 });
const SPICE: Emitter = own({ mode: 'cone', cone: 35, count: 1, life: 24, lifeMore: 12, speed: 1.6, speedMore: 1.4, gravity: 0.03, size: 16, color: [200, 140, 90], texture: '!sp', pictures: 11, colorStep: [-6, -5, -4, 0], colorAfter: 0, grow: 1.05, growAfter: 0 });
const BUILDING: Emitter = own({ ...SAND, mode: 'cone', cone: 60, life: 34, speed: 0.9, speedMore: 1, size: 34, colorStep: [0, 0, 0, -3] });
/** Beyond this from the middle of the picture nobody sees it, when the view is as far out as in a usual battle. */
const NEAR = 75, USUALLY_FARTHEST = USUAL_DISTANCE / 0.5;
const TRACK_STEP = 1.5;
/** So much more of it there is in the better look. */
const FULLER = 1.6;

/** Clouds of dust in the rich look: world units from one to the next behind a machine on sand, on rock, and behind a man; seconds that they hang there. */
const PLUME = { sand: 0.95, rock: 2.6, man: 2.3, lasts: 3.4 };
/** The share of all clouds that machines on the march may have; blasts need some too. */
const MARCHING = 0.72;

const matrix = new THREE.Matrix4(), at = new THREE.Vector3();

/** How a machine touches the ground, from the parts of its model. */
type Footing = { width: number; hasTracks: boolean };

export class Dust {
  private steps = new Float64Array(1024 * Step.Count);
  private readonly footings = new Map<string, Footing>();
  private now = 0;
  /** Clouds that all who are in sight would have at once, and in the last step */
  private wanted = 0;
  private wantedBefore = 0;

  constructor(
    private readonly puffs: Puffs, private readonly blasts: Blasts, private readonly effects: Effects, private readonly marks: Marks, private readonly units: UnitRenderer,
    private readonly ground: (x: number, z: number) => number, private readonly isSand: (x: number, z: number) => boolean, private readonly world: () => World,
    /** The middle of the picture, and how far the view is from it */
    private readonly view: () => { x: number; z: number; distance: number },
  ) {}

  private footing(def: UnitDef): Footing {
    let footing = this.footings.get(def.name);
    if (!footing) {
      // Ordos machines that cross dust bowls hover; walkers have legs.
      const hovers = def.terrain.includes('DustBowl');
      const walks = /mongoose|minotaurus|devastator|leech|infiltrator|scavenger|niab|dustscout|walker|worm/i.test(def.name);
      this.footings.set(def.name, footing = { width: 0.75 + def.size * 0.6, hasTracks: !hovers && !walks });
    }
    return footing;
  }

  /** `distant`: who is outside the picture leaves only his tracks, which are still there when the view comes. `isMan`: 1 for those on foot, who leave no tracks, and dust only in the rich look. */
  tick(eids: readonly number[], distant: readonly number[], defOf: (eid: number) => UnitDef | null, isMan: ArrayLike<number>): void {
    this.now++;
    const { x: mx, z: mz, distance } = this.view(), { dust: much, track } = this.world(), near = NEAR * Math.max(1, distance / USUALLY_FARTHEST), isRich = this.blasts.isOn && much > 0;
    this.wantedBefore = this.wanted;
    this.wanted = 0;
    let last = -1;
    for (const eid of eids) if (eid > last) last = eid;
    for (const eid of distant) if (eid > last) last = eid;
    if ((last + 1) * Step.Count > this.steps.length) { const old = this.steps; this.steps = new Float64Array((last + 1) * 2 * Step.Count); this.steps.set(old); }
    const { steps } = this;
    for (let i = 0; i < eids.length + distant.length; i++) {
      const isDistant = i >= eids.length, eid = isDistant ? distant[i - eids.length] : eids[i];
      // Only the rich look has dust behind men, too
      if (isMan[eid] && (!isRich || isDistant)) continue;
      const x = Position.x[eid], z = Position.z[eid], step = eid * Step.Count, isNew = steps[step + Step.Seen] === 0;
      steps[step + Step.Seen] = this.now;
      const dx = x - steps[step + Step.X], dz = z - steps[step + Step.Z], speed = Math.sqrt(dx * dx + dz * dz);
      steps[step + Step.X] = x; steps[step + Step.Z] = z;
      if (isNew) { steps[step + Step.MarkX] = x; steps[step + Step.MarkZ] = z; steps[step + Step.Owed] = Math.random(); continue; }
      if (Math.abs(x - mx) > near || Math.abs(z - mz) > near || speed > 4 || !(Health.current[eid] > 0)) { steps[step + Step.MarkX] = x; steps[step + Step.MarkZ] = z; continue; }
      const def = defOf(eid);
      if (!def || !this.units.isShown(eid)) continue;
      if (isRich && !isDistant && !def.canFly && speed >= 0.02) this.plume(step, def, x, z, dx, dz, speed, much);
      if (def.infantry) continue;
      const floor = this.ground(x, z), isSand = this.isSand(x, z);
      if (def.canFly) {
        const height = Position.y[eid] - floor;
        if (isRich) { if (!isDistant && height < 4 && (this.now + eid) % 3 === 0) this.downwash(x, z, isSand, much); continue; }
        if (!isDistant && much && height < 4 && (this.now + eid) % 2 === 0) {
          const angle = Math.random() * Math.PI * 2, out = 1 + Math.random() * 1.5;
          at.set(x + Math.cos(angle) * out, floor + 0.3, z + Math.sin(angle) * out);
          matrix.makeRotationY(Math.PI / 2 - angle).setPosition(at);
          matrix.elements[8] = -Math.cos(angle); matrix.elements[9] = -0.12; matrix.elements[10] = -Math.sin(angle);
          this.effects.particles.burst({ ...DOWNWASH, alpha: (isSand ? 160 : 80) * much }, matrix);
        }
        continue;
      }
      if (Harvester.state[eid] === 2 && Harvester.maxCapacity[eid] > 0 && speed < 0.02) {
        const turn = Rotation.y[eid];
        if (!isDistant && this.now % 2 === 0) this.effects.particles.burst(SPICE, matrix.makeRotationX(Math.PI / 2).setPosition(x + Math.sin(turn) * 3 + (Math.random() - 0.5) * 2, floor + 0.3, z + Math.cos(turn) * 3 + (Math.random() - 0.5) * 2));
      }
      if (speed < 0.02) continue;
      const { width, hasTracks } = this.footing(def);
      if (!isDistant && !isRich) steps[step + Step.Owed] += (speed * (isSand ? 1.6 : 0.6) + (isSand ? 0.18 : 0)) * much * (look.better.value > 0 ? FULLER : 1);
      if (!isRich && steps[step + Step.Owed] > 1) {
        steps[step + Step.Owed] = Math.random() * 0.3;
        const back = (0.5 + def.size * 0.45) / speed, side = (Math.random() < 0.5 ? -1 : 1) * width * 0.42 / speed;
        at.set(x - dx * back + dz * side, floor + 0.25, z - dz * back - dx * side);
        const dust = isSand ? SAND : ROCK;
        this.effects.particles.burst({ ...dust, size: dust.size * (0.7 + def.size * 0.22 + speed * 0.5), speed: dust.speed + speed * 0.4 }, matrix.makeTranslation(at.x, at.y, at.z));
      }
      if (!hasTracks) continue;
      const tx = x - steps[step + Step.MarkX], tz = z - steps[step + Step.MarkZ], far = Math.hypot(tx, tz);
      if (far < TRACK_STEP) continue;
      if (isSand && far < 5) this.marks.lay(Stain.Tracks, x - tx / 2, z - tz / 2, width * 1.05, { length: far * 1.06, turn: Math.atan2(tx, tz), seconds: 26, fadesFrom: 0.9, alpha: 0.6, color: track });
      steps[step + Step.MarkX] = x; steps[step + Step.MarkZ] = z;
    }
    if (this.now % TIDY === 0) for (let at = Step.Seen; at < steps.length; at += Step.Count) if (steps[at] < this.now - FORGOTTEN) steps[at] = 0;
  }

  /** What lands or starts here blows the ground away to all sides. */
  private downwash(x: number, z: number, isSand: boolean, much: number): void {
    const angle = Math.random() * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle), out = 1 + Math.random() * 1.5, quick = 5 + Math.random() * 3;
    this.puffs.cast(Puff.Dust, { x: x + c * out, y: 0, z: z + s * out, vx: c * quick, vy: 0.3, vz: s * quick, drag: 1.9, life: 1.3 + Math.random() * 0.9, size: 0.45, grows: 1.6 + Math.random() * 0.7, alpha: (isSand ? 0.55 : 0.3) * much, climbs: 0.3 });
  }

  /** What a machine or a man leaves in the air behind him. The more are on the march, the fewer clouds each has: their dust is one cloud then. */
  private plume(step: number, def: UnitDef, x: number, z: number, dx: number, dz: number, speed: number, much: number): void {
    const isSand = this.isSand(x, z), isMan = def.infantry, every = isMan ? PLUME.man : isSand ? PLUME.sand : PLUME.rock;
    if (isMan && !isSand) return;
    this.wanted += speed / every * PLUME.lasts * 25;
    const share = Math.min(1, this.puffs.room(Puff.Dust) * MARCHING / Math.max(1, this.wantedBefore));
    const { steps } = this;
    if ((steps[step + Step.Owed] += speed / every * share) < 1) return;
    steps[step + Step.Owed] = Math.random() * 0.25;
    const wide = isMan ? 0.2 : 0.75 + def.size * 0.3, back = (isMan ? 0.3 : 0.5 + def.size * 0.4) / speed, side = (Math.random() - 0.5) * wide / speed, quick = Math.min(1, speed / 0.22);
    const larger = (1 + (1 - share) * 0.35) * (0.75 + Math.random() * 0.5);
    this.puffs.cast(Puff.Dust, {
      x: x - dx * back + dz * side, y: 0, z: z - dz * back - dx * side,
      vx: -dx / speed * 0.8 + (Math.random() - 0.5) * 1.6, vy: 0.5 + quick * 0.9, vz: -dz / speed * 0.8 + (Math.random() - 0.5) * 1.6,
      life: PLUME.lasts * (isMan ? 0.6 : isSand ? 0.75 + quick * 0.5 : 0.6) * (0.75 + Math.random() * 0.5), size: wide * 0.55, grows: (isMan ? 0.95 : isSand ? 1.5 + def.size * 0.35 + quick * 0.9 : 1.3) * larger,
      alpha: (isMan ? 0.36 : isSand ? 0.5 + 0.28 * quick : 0.3) * much, climbs: isMan ? 0.1 : 0.2 + 0.2 * quick,
    });
  }

  /** Building work, a crate that lands, a wall that falls: dust round an area. */
  round(x: number, z: number, width: number, depth: number, count: number, strength = 1): void {
    const much = this.world().dust, alpha = (this.isSand(x, z) ? 165 : 140) * much;
    if (!much) return;
    if (this.blasts.isOn) { this.blasts.round(x, z, width, depth, count, strength); return; }
    for (let i = 0; i < count; i++) {
      const along = Math.random() * 2 - 1, isSide = Math.random() < depth / (width + depth), edge = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.5);
      const px = x + (isSide ? edge : along) * width / 2, pz = z + (isSide ? along : edge) * depth / 2;
      matrix.makeRotationX(Math.PI / 2).setPosition(px, this.ground(px, pz) + 0.3, pz);
      this.effects.particles.burst({ ...BUILDING, size: BUILDING.size * strength, alpha }, matrix);
    }
  }
}

