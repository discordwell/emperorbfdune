import { PLAYER } from '../../core/Me';
import { Body, Health, Position } from '../../core/ECS';
import type { Commands, UnitOrder } from '../../simulation/Commands';
import { sidePaint } from '../SideColors';
import type { BandLook, Ribbons } from './Ribbons';

/**
 * What was ordered, on the ground: wedges that close on the place, a ring round the target, for a moment a line from
 * each unit, the way of those that have several things to do, and a flag where new units gather. (The models of the
 * original's pointers, UI0001/CURSORS, only make sense to its interface.)
 */
export type Tone = readonly [number, number, number];
interface Spot { x: number; z: number }
interface Mark extends Spot { tone: Tone; /** Goes with it; -1 for a place */ target: number; isHostile: boolean; born: number; /** Seconds */ lasts: number }
/** Somebody else who leads the same side: his colour, and whom he has in hand */
export interface Mate { tone: Tone; eids: readonly number[] }

const GREEN: Tone = [0.35, 1, 0.42], RED: Tone = [1, 0.2, 0.12], ORANGE: Tone = [1, 0.6, 0.15], BLUE: Tone = [0.4, 0.65, 1], WHITE: Tone = [0.9, 0.92, 1];
const TONES: Record<UnitOrder['type'], Tone> = {
  move: GREEN, enter: GREEN, rally: GREEN, scatter: GREEN, action: GREEN, use: GREEN, stance: BLUE, stop: BLUE, guard: BLUE, escort: BLUE, patrol: BLUE,
  attackMove: ORANGE, attack: RED, attackGround: RED,
};
/** Seconds. The hand gives orders while the battle stands still too, so this is not the time of the game. */
const MARK_LASTS = 0.72, LINES_LAST = 0.9, MATES_MARK_LASTS = 1.2;
/** So many units show their way. */
const MOST_LINES = 60;
/** A plain white piece of the picture with the trails. */
const PLAIN: Pick<BandLook, 'band' | 'across' | 'along' | 'isGlow'> = { band: 'trail', across: [0.655, 0.69], along: [0.03, 0.03], isGlow: false };

/** A ring of this size goes round a unit or a building. */
const reachOf = (eid: number): number => Math.max(Body.radius[eid], Body.halfX[eid], Body.halfZ[eid]) * 1.1 + 0.4;

export class Orders {
  private marks: Mark[] = [];
  private given: { eids: number[]; tone: Tone; born: number } | null = null;
  private pulses: { x: number; z: number; radius: number; age: number }[] = [];
  /** Whom the player has in hand */
  getSelected: () => readonly number[] = () => [];
  getMates: () => readonly Mate[] = () => [];

  constructor(private readonly ribbons: Ribbons, private readonly ground: (x: number, z: number) => number, private readonly commands: Commands) {}

  /** The order was given. */
  show(order: UnitOrder): void {
    this.point(order, TONES[order.type], MARK_LASTS);
    this.given = { eids: order.eids.slice(0, MOST_LINES), tone: TONES[order.type], born: performance.now() / 1000 };
  }

  /** By somebody else who leads the same side */
  showMates(order: UnitOrder, tone: Tone): void { this.point(order, tone, MATES_MARK_LASTS); }

  private point(order: UnitOrder, tone: Tone, lasts: number): void {
    const born = performance.now() / 1000, isHostile = TONES[order.type] === RED;
    const target = 'target' in order && order.target !== undefined ? order.target : -1;
    if (target >= 0) this.marks.push({ x: Position.x[target], z: Position.z[target], tone, target, isHostile, born, lasts });
    else if ('x' in order) this.marks.push({ x: order.x, z: order.z, tone, target, isHostile, born, lasts });
  }

  pulse(x: number, z: number, radius: number): void { this.pulses.push({ x, z, radius, age: 0 }); }

  tick(): void {
    this.pulses = this.pulses.filter(pulse => ++pulse.age < 30);
  }

  frame(alpha: number): void {
    const now = performance.now() / 1000;
    this.marks = this.marks.filter(mark => now - mark.born < mark.lasts);
    for (const mark of this.marks) this.mark(mark, (now - mark.born) / mark.lasts);
    for (const { tone, eids } of this.getMates()) for (const eid of eids.slice(0, MOST_LINES)) this.ring(Position.x[eid], Position.z[eid], reachOf(eid), tone, 0.85, 0.09);
    for (const { x, z, radius, age } of this.pulses) for (const lag of [0, 6]) if (age > lag) this.ring(x, z, radius * Math.min(1, (age + alpha - lag) / 22), BLUE, 1 - age / 30, 0.25);
    this.drawGiven(now);
    this.drawWays(now * 25);
  }

  private mark({ x, z, tone, target, isHostile }: Mark, share: number): void {
    const seen = Math.min(1, (1 - share) * 2.6);
    if (target >= 0) {
      const beat = 1 + 0.16 * Math.abs(Math.sin(share * Math.PI * 3)), radius = reachOf(target);
      this.ring(Position.x[target], Position.z[target], radius * beat, tone, seen, 0.12);
      return;
    }
    const size = isHostile ? 1.7 : 1.1, out = size * (1.75 - 1.25 * Math.min(1, share * 1.7)), y = this.ground(x, z) + 0.3;
    for (let i = 0; i < 4; i++) {
      const angle = (i + 0.5) * Math.PI / 2 + (isHostile ? share * 0.8 : 0), cos = Math.cos(angle), sin = Math.sin(angle), far = out + size * 0.8;
      this.ribbons.add([x + cos * far, y, z + sin * far, x + cos * out, y, z + sin * out], { ...PLAIN, width: 0.34 * size, endWidth: 0.01, color: tone, alpha: [seen, seen] });
    }
    this.ring(x, z, size * (0.35 + share * 0.9), tone, seen * 0.7, 0.05);
  }

  /** For a moment a thin line from each unit to where it goes */
  private drawGiven(now: number): void {
    if (!this.given) return;
    const { eids, tone, born } = this.given, left = 1 - (now - born) / LINES_LAST;
    if (left <= 0) { this.given = null; return; }
    for (const eid of eids) {
      const route = Health.current[eid] > 0 ? this.commands.routeOf(eid) : null;
      if (!route) continue;
      const x = Position.x[eid], z = Position.z[eid], to = route.points[0];
      this.ribbons.add([x, this.ground(x, z) + 0.5, z, to.x, this.ground(to.x, to.z) + 0.5, to.z], { ...PLAIN, width: 0.035, color: tone, alpha: [left * 0.3, left * 0.8] });
    }
  }

  /** Who has more than one thing to do shows all of it, and buildings show where their units gather. */
  private drawWays(time: number): void {
    const known = new Set<string>();
    for (const eid of this.getSelected().slice(0, MOST_LINES)) {
      const here = { x: Position.x[eid], z: Position.z[eid] }, route = this.commands.routeOf(eid), rally = this.commands.rallyOf(eid);
      if (rally) {
        this.flag(rally, sidePaint(PLAYER).toArray() as [number, number, number], time);
        this.line([here, rally], GREEN, time);
      }
      if (!route || route.points.length < 2) continue;
      const tone = TONES[route.type], { points } = route, key = points.map(({ x, z }) => `${x.toFixed(1)},${z.toFixed(1)}`).join();
      this.line([here, points[0]], tone, time);
      // A group goes the same way together
      if (known.has(key)) continue;
      known.add(key);
      this.line(points, tone, time);
      for (const { x, z } of points) this.ring(x, z, 0.55 + 0.08 * Math.sin(time * 0.2), tone, 0.8, 0.05);
    }
  }

  private ring(x: number, z: number, radius: number, color: Tone, alpha: number, width: number): void {
    const points: number[] = [];
    for (let i = 0; i <= 20; i++) {
      const px = x + Math.cos(i * Math.PI / 10) * radius, pz = z + Math.sin(i * Math.PI / 10) * radius;
      points.push(px, this.ground(px, pz) + 0.2, pz);
    }
    this.ribbons.add(points, { ...PLAIN, width, color, alpha: [alpha, alpha] });
  }

  private flag({ x, z }: Spot, color: Tone, time: number): void {
    const y = this.ground(x, z), points: number[] = [];
    this.ribbons.add([x, y, z, x, y + 2.6, z], { ...PLAIN, width: 0.05, color: WHITE, alpha: [0.95, 0.95] });
    for (let i = 0; i <= 7; i++) points.push(x + i * 0.2, y + 2.2 + Math.sin(time * 0.32 - i * 0.9) * 0.07 * i / 3, z + Math.cos(time * 0.27 - i * 0.8) * 0.05 * i);
    this.ribbons.add(points, { ...PLAIN, width: 0.4, endWidth: 0.3, color, alpha: [0.95, 0.95] });
    this.ring(x, z, 0.7 + (time % 40) / 40 * 0.7, color, 1 - (time % 40) / 40, 0.06);
  }

  /** Short strokes that run towards the goal, lying on the ground. */
  private line(points: Spot[], color: Tone, time: number): void {
    const stroke = 1, gap = 1;
    let rest = (time * 0.08) % (stroke + gap);
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i], b = points[i + 1], far = Math.hypot(b.x - a.x, b.z - a.z);
      if (far < 0.5) continue;
      const at = (d: number): [number, number, number] => { const x = a.x + (b.x - a.x) * d / far, z = a.z + (b.z - a.z) * d / far; return [x, this.ground(x, z) + 0.22, z]; };
      let from = rest;
      for (let strokes = 0; from < far && strokes < 120; from += stroke + gap, strokes++) this.ribbons.add([...at(from), ...at(Math.min(far, from + stroke))], { ...PLAIN, width: 0.07, color, alpha: [0.35, 0.9] });
      rest = Math.max(0, from - far);
    }
  }
}
