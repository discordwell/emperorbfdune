import type { World } from '../../config/Worlds';
import type { Effects } from '../Effects';
import { hasAir } from '../Air';
import type { Emitter } from '../original/FxData';
import { MODEL_SCALE } from '../original/OriginalModel';
import { GRAVITY, Puff, type Puffs } from './Puffs';

/**
 * What the rich look lets a blast do to the air: a ring of dust that runs out over the ground, earth that is thrown up and falls, clods, and
 * smoke that stands for a while. And the long smoke over whatever burns or has a chimney, which begins where the game's own ends.
 */

const random = (least: number, most: number): number => least + Math.random() * (most - least);

/** Smoke of burning oil and wood, and of a shell in earth */
const SOOT = [0.13, 0.1, 0.088] as const, EARTH_SMOKE = [0.3, 0.25, 0.21] as const;
/** World units from the middle of the picture within which chimneys smoke */
const NEAR = 62;
/** Flames nearer to each other than this have one column of smoke. */
const BESIDE = 3.5;

/** The light of what burns, on walls and on its own smoke */
const FIRE = '#ff8a3c';

/** What an emitter of the makers feeds: a cloud each so many steps. */
interface Column { every: number; size: number; grows: number; life: number; alpha: number; climbs: number; color: readonly [number, number, number]; heat: number; over: number }

/** Fire that stands, and smoke that climbs from a vent: not the jet of a weapon, nor what an engine blows out. */
function columnOf({ texture, mode, speed, gravity, size, life, lifeMore, wait, color }: Emitter): Column | null {
  const wide = size * MODEL_SCALE, isSteady = wait >= 0 && wait <= 2 && Math.abs(speed) <= 1.2 && gravity <= 0;
  if (!isSteady) return null;
  if (/fire$/i.test(texture) && mode !== 'cone' && size >= 22) return { every: 9, size: wide * 0.3, grows: 1.6 + wide * 0.55, life: 6.5, alpha: 0.9, climbs: 2.5, color: SOOT, heat: 1.2, over: wide * 0.3 };
  // The Harkonnen paint the smoke of their chimneys black
  const grey = (color[0] + color[1] + color[2]) / 765 * (/HKsm/i.test(texture) ? 0.32 : 1);
  if (/sm$/i.test(texture) && life + lifeMore >= 45 && grey > 0.08 && mode !== 'flat') return { every: 12, size: Math.max(0.3, wide * 0.5), grows: 2.1 + wide * 0.4, life: 6.5, alpha: 0.5, climbs: 2.1, color: [grey * 0.85, grey * 0.83, grey * 0.8], heat: 0, over: 0.2 };
  return null;
}

export class Blasts {
  private readonly columns = new WeakMap<Emitter, Column | null>();
  /** When the next cloud may rise from a place on the map */
  private readonly due = new Map<number, number>();
  private now = 0;

  constructor(
    private readonly puffs: Puffs, private readonly effects: Effects, private readonly ground: (x: number, z: number) => number, private readonly isSand: (x: number, z: number) => boolean,
    private readonly world: () => World, private readonly middle: () => { x: number; z: number },
  ) {}

  get isOn(): boolean { return hasAir(); }

  tick(): void {
    if (++this.now % 500 === 0) for (const [place, due] of this.due) if (due < this.now) this.due.delete(place);
  }

  /** How many of so many clouds there is room for; in a great battle each blast has fewer. */
  private some(kind: Puff, count: number): number { return Math.max(count > 0.5 ? 1 : 0, Math.round(count * (1 - 0.8 * this.puffs.crowd(kind)))); }

  /** Something hits the ground. 0.5 is a bullet, 1 a shell, 3 a machine that bursts. */
  hit(x: number, z: number, strength: number): void {
    const much = this.world().dust, isSand = this.isSand(x, z), y = this.ground(x, z), thick = (isSand ? 1 : 0.7) * (much > 0 ? 0.5 + much / 2 : 0.35);
    if (strength <= 0.5) {
      if (Math.random() < 0.6) this.puffs.cast(Puff.Dust, { x, y: 0, z, vx: random(-0.5, 0.5), vy: random(1.2, 2.4), vz: random(-0.5, 0.5), life: random(0.8, 1.3), size: 0.2, grows: random(0.6, 0.9), alpha: 0.5 * thick });
      return;
    }
    const turn = Math.random() * Math.PI * 2, ring = this.some(Puff.Dust, 4 + strength * 3.2);
    for (let i = 0; i < ring; i++) {
      const angle = turn + (i + random(-0.3, 0.3)) / ring * Math.PI * 2, quick = random(0.8, 1.15) * (3.4 + strength * 2.2), c = Math.cos(angle), s = Math.sin(angle);
      this.puffs.cast(Puff.Dust, { x: x + c * 0.3, y: 0, z: z + s * 0.3, vx: c * quick, vy: 0.5, vz: s * quick, drag: 2.6, life: random(1.5, 2.5) + strength * 0.25, size: 0.3 + strength * 0.12, grows: random(0.9, 1.3) * (0.8 + strength * 0.42), alpha: 0.62 * thick, climbs: 0.25 });
    }
    const thrown = this.some(Puff.Dust, 1.5 + strength * 1.6);
    for (let i = 0; i < thrown; i++) {
      this.puffs.cast(Puff.Dust, {
        x, y: 0.2, z, vx: random(-1, 1) * (0.5 + strength * 0.5), vy: random(2.5, 5.5) * (0.6 + strength * 0.5), vz: random(-1, 1) * (0.5 + strength * 0.5), drag: 2.1,
        life: random(1.3, 2.4) + strength * 0.2, size: 0.3 + strength * 0.1, grows: random(0.8, 1.1) * (0.8 + strength * 0.36), alpha: 0.75 * thick, color: [0.72, 0.7, 0.68], climbs: -0.25, heat: 0.25 * strength,
      });
    }
    for (let i = this.some(Puff.Clod, 3 + strength * 4); i > 0; i--) this.clod(x, y, z, strength);
    if (strength < 1.4) return;
    for (let i = this.some(Puff.Smoke, strength * 0.9); i > 0; i--) {
      this.puffs.cast(Puff.Smoke, { x: x + random(-0.5, 0.5), y: y + 0.5, z: z + random(-0.5, 0.5), vx: random(-1, 1), vy: random(0.5, 2) * strength, vz: random(-1, 1), life: random(3, 4.6), size: 0.5 + strength * 0.16, grows: 1.3 + strength * 0.5, alpha: 0.5, color: EARTH_SMOKE, climbs: 0.7, heat: 1.1 });
    }
  }

  private clod(x: number, y: number, z: number, strength: number): void {
    const angle = Math.random() * Math.PI * 2, out = random(1.2, 4) * (0.7 + strength * 0.25), up = random(4, 8) * (0.75 + strength * 0.22);
    const vx = Math.cos(angle) * out, vz = Math.sin(angle) * out, size = random(0.1, 0.19) * (0.85 + strength * 0.22);
    // It comes down where the ground is as high as there, or nearly
    const level = up / GRAVITY * 2, fall = y - this.ground(x + vx * level, z + vz * level), lands = (up + Math.sqrt(Math.max(0, up * up + 2 * GRAVITY * fall))) / GRAVITY;
    this.puffs.cast(Puff.Clod, { x, y: y + size * 0.5, z, vx, vy: up, vz, life: lands + random(0.8, 2), lands, size, grows: size, alpha: 1 });
  }

  /** Dust all round an area: a wall that falls, a crate or a building that lands. */
  round(x: number, z: number, width: number, depth: number, count: number, strength: number): void {
    const much = this.world().dust;
    for (let i = much > 0 ? this.some(Puff.Dust, count * 0.8) : 0; i > 0; i--) {
      const along = random(-1, 1), isSide = Math.random() < depth / (width + depth), edge = Math.random() < 0.5 ? -1 : 1;
      const dx = (isSide ? edge : along) * width / 2, dz = (isSide ? along : edge) * depth / 2, far = Math.hypot(dx, dz) || 1, quick = random(1, 2.6) * strength;
      this.puffs.cast(Puff.Dust, { x: x + dx * 0.9, y: 0, z: z + dz * 0.9, vx: dx / far * quick, vy: random(0.4, 1.4) * strength, vz: dz / far * quick, life: random(1.8, 3), size: 0.5 * strength, grows: random(1.5, 2.3) * strength, alpha: 0.5 * much, climbs: 0.3 });
    }
  }

  /** The gun of a machine goes off over sand: what it blows up shows the fire. */
  kick(x: number, z: number, wayX: number, wayZ: number, strength: number): void {
    if (!this.isSand(x, z) || this.world().dust <= 0) return;
    for (let i = this.some(Puff.Dust, strength); i > 0; i--) {
      const side = random(-1, 1), quick = random(1.5, 3.5);
      this.puffs.cast(Puff.Dust, { x, y: 0, z, vx: wayX * quick - wayZ * side * 1.6, vy: random(0.3, 0.9), vz: wayZ * quick + wayX * side * 1.6, drag: 2.4, life: random(1, 1.7), size: 0.35, grows: random(1, 1.5), alpha: 0.42, heat: 0.5 });
    }
  }

  /** A wreck that smoulders. size 1 is that of a small machine. */
  smoulder(x: number, y: number, z: number, size: number, left: number): void {
    this.puffs.cast(Puff.Smoke, { x: x + random(-0.2, 0.2), y, z: z + random(-0.2, 0.2), vx: 0, vy: 0.6, vz: 0, life: random(4, 6) * (0.5 + 0.5 * left), size: 0.42 * size, grows: random(1.6, 2.3) * size, alpha: 0.8 * Math.min(1, left * 2), color: SOOT, climbs: random(1.5, 1.9), heat: left });
  }

  /** An emitter of a model has its turn here: over a fire or a chimney another cloud may be due. */
  feed(emitter: Emitter, x: number, y: number, z: number): void {
    let column = this.columns.get(emitter);
    if (column === undefined) this.columns.set(emitter, column = columnOf(emitter));
    if (!column) return;
    const { x: mx, z: mz } = this.middle(), place = Math.round(x / BESIDE) * 4096 + Math.round(z / BESIDE);
    if (this.now < (this.due.get(place) ?? 0) || Math.abs(x - mx) > NEAR || Math.abs(z - mz) > NEAR) return;
    const every = column.every * (1 + this.puffs.crowd(Puff.Smoke)) * random(0.8, 1.2);
    this.due.set(place, this.now + every);
    const { size, grows, life, alpha, climbs, color, heat, over } = column;
    if (heat > 0) this.effects.flash(x, y + 1, z, FIRE, random(7, 10), 2 * every);
    this.puffs.cast(Puff.Smoke, { x: x + random(-0.15, 0.15), y: y + over, z: z + random(-0.15, 0.15), vy: 0.5, life: life * random(0.8, 1.15), size, grows: grows * random(0.8, 1.15), alpha, color, climbs: climbs * random(0.9, 1.1), heat });
  }
}
