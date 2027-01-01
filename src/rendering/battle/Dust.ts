import * as THREE from 'three';
import type { UnitDef } from '../../config/UnitDefs';
import type { World } from '../../config/Worlds';
import { Harvester, Health, Position, Rotation } from '../../core/ECS';
import type { Effects } from '../Effects';
import type { Emitter } from '../original/FxData';
import type { UnitRenderer } from '../UnitRenderer';
import { Stain, type Marks } from './Marks';
import { own } from './Shapes';

/** The ground under things: dust behind wheels, tracks in the sand, the storm under a landing carryall. */

interface Step { x: number; z: number; markX: number; markZ: number; owed: number; seen: number }

const SAND: Emitter = own({ mode: 'up', count: 1, life: 26, lifeMore: 18, speed: 0.45, speedMore: 0.5, gravity: -0.004, size: 19, alpha: 175, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -4], colorEvery: 1, grow: 1.045, growEvery: 1 });
const ROCK: Emitter = own({ ...SAND, life: 14, lifeMore: 8, size: 11, alpha: 85 });
const DOWNWASH: Emitter = own({ mode: 'node', count: 1, life: 20, lifeMore: 10, speed: 3.6, speedMore: 1.5, gravity: -0.02, size: 20, alpha: 160, texture: '!@sdust', pictures: 11, colorStep: [0, 0, 0, -4], colorEvery: 1, grow: 1.05, growEvery: 1 });
const SPICE: Emitter = own({ mode: 'cone', cone: 35, count: 1, life: 24, lifeMore: 12, speed: 1.6, speedMore: 1.4, gravity: 0.03, size: 16, color: [200, 140, 90], texture: '!sp', pictures: 11, colorStep: [-6, -5, -4, 0], colorEvery: 1, grow: 1.05, growEvery: 1 });
const BUILDING: Emitter = own({ ...SAND, mode: 'cone', cone: 60, life: 34, speed: 0.9, speedMore: 1, size: 34, colorStep: [0, 0, 0, -3] });
/** Beyond this from the middle of the picture nobody sees it. */
const NEAR = 75;
const TRACK_STEP = 1.5;

const matrix = new THREE.Matrix4(), at = new THREE.Vector3();

/** How a machine touches the ground, from the parts of its model. */
type Footing = { width: number; hasTracks: boolean };

export class Dust {
  private readonly steps = new Map<number, Step>();
  private readonly footings = new Map<string, Footing>();
  private now = 0;

  constructor(
    private readonly effects: Effects, private readonly marks: Marks, private readonly units: UnitRenderer,
    private readonly ground: (x: number, z: number) => number, private readonly isSand: (x: number, z: number) => boolean, private readonly world: () => World,
    private readonly middle: () => { x: number; z: number },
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

  tick(eids: ArrayLike<number>, defOf: (eid: number) => UnitDef | null): void {
    this.now++;
    const { x: mx, z: mz } = this.middle(), { dust: much, track } = this.world();
    for (let i = 0; i < eids.length; i++) {
      const eid = eids[i];
      const x = Position.x[eid], z = Position.z[eid];
      let step = this.steps.get(eid);
      if (!step) { this.steps.set(eid, { x, z, markX: x, markZ: z, owed: Math.random(), seen: this.now }); continue; }
      step.seen = this.now;
      const speed = Math.hypot(x - step.x, z - step.z);
      const dx = x - step.x, dz = z - step.z;
      step.x = x; step.z = z;
      if (Math.abs(x - mx) > NEAR || Math.abs(z - mz) > NEAR || speed > 4 || !(Health.current[eid] > 0)) { step.markX = x; step.markZ = z; continue; }
      const def = defOf(eid);
      if (!def || def.infantry || !this.units.isShown(eid)) continue;
      const floor = this.ground(x, z), isSand = this.isSand(x, z);
      if (def.canFly) {
        const height = Position.y[eid] - floor;
        if (much && height < 4 && (this.now + eid) % 2 === 0) {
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
        if (this.now % 2 === 0) this.effects.particles.burst(SPICE, matrix.makeRotationX(Math.PI / 2).setPosition(x + Math.sin(turn) * 3 + (Math.random() - 0.5) * 2, floor + 0.3, z + Math.cos(turn) * 3 + (Math.random() - 0.5) * 2));
      }
      if (speed < 0.02) continue;
      const { width, hasTracks } = this.footing(def);
      step.owed += (speed * (isSand ? 1.6 : 0.6) + (isSand ? 0.18 : 0)) * much;
      if (step.owed > 1) {
        step.owed = Math.random() * 0.3;
        const back = (0.5 + def.size * 0.45) / speed, side = (Math.random() < 0.5 ? -1 : 1) * width * 0.42 / speed;
        at.set(x - dx * back + dz * side, floor + 0.25, z - dz * back - dx * side);
        const dust = isSand ? SAND : ROCK;
        this.effects.particles.burst({ ...dust, size: dust.size * (0.7 + def.size * 0.22 + speed * 0.5), speed: dust.speed + speed * 0.4 }, matrix.makeTranslation(at.x, at.y, at.z));
      }
      if (!hasTracks) continue;
      const tx = x - step.markX, tz = z - step.markZ, far = Math.hypot(tx, tz);
      if (far < TRACK_STEP) continue;
      if (isSand && far < 5) this.marks.lay(Stain.Tracks, x - tx / 2, z - tz / 2, width * 1.05, { length: far * 1.06, turn: Math.atan2(tx, tz), seconds: 26, fadesFrom: 0.9, alpha: 0.6, color: track });
      step.markX = x; step.markZ = z;
    }
    if (this.now % 250 === 0) for (const [eid, { seen }] of this.steps) if (seen < this.now - 10) this.steps.delete(eid);
  }

  /** Building work, a crate that lands, a wall that falls: dust round an area. */
  round(x: number, z: number, width: number, depth: number, count: number, strength = 1): void {
    const much = this.world().dust, alpha = (this.isSand(x, z) ? 165 : 140) * much;
    if (!much) return;
    for (let i = 0; i < count; i++) {
      const along = Math.random() * 2 - 1, isSide = Math.random() < depth / (width + depth), edge = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.5);
      const px = x + (isSide ? edge : along) * width / 2, pz = z + (isSide ? along : edge) * depth / 2;
      matrix.makeRotationX(Math.PI / 2).setPosition(px, this.ground(px, pz) + 0.3, pz);
      this.effects.particles.burst({ ...BUILDING, size: BUILDING.size * strength, alpha }, matrix);
    }
  }
}

