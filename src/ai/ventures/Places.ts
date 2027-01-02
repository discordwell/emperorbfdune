/** Places around something that the enemy has: from where one reaches it from afar, lies in wait beside it or comes out of nowhere. */
import type { GameContext } from '../../core/GameContext';
import { TerrainType } from '../../rendering/TerrainRenderer';
import { simRng } from '../../utils/DeterministicRNG';
import { INFANTRY } from '../../simulation/Navigation';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { MINUTE } from '../Skill';
import { far as gap } from './slyly';
import { setWay, type Staff, type Venture } from './Venture';

const T = TILE_SIZE;
/** So far beyond the reach of a gun it hits nobody, with the tanks' own width. */
const SAFE = 3 * T;

/** Worth of his fighters who were seen round there lately. */
export const guardsAt = ({ sight }: Staff, at: Point, tiles = 18): number => sight.around(at.x, at.z, tiles * T, 1.5 * MINUTE).reduce((sum, e) => sum + (e.kind.unit && e.kind.armed ? e.kind.cost : 0), 0);

/** So much worth of guards makes a field as unwelcome as if it lay so much farther off. */
const GUARD_COUNTS = 30 * T / 1000;

/** Where he digs: the nearest to his base first, but rather another one than where his army stands. */
export function hisFields(staff: Staff): Point[] {
  const { ctx, army, ways } = staff, his = army.hisSpice() ?? army.enemyPlace();
  const fields = (ctx.mapMetadata?.spiceFields ?? []).map(({ x, z }) => ({ x: x * T, z: z * T })).filter(field => ways.costTo(field) < Infinity);
  const far = new Map(fields.map(field => [field, gap(field, his) + guardsAt(staff, field) * GUARD_COUNTS]));
  return fields.sort((a, b) => far.get(a)! - far.get(b)!);
}

/** Does a gun of his that one knows of reach there? */
export const isUnderGuns = ({ sight }: Staff, at: Point): boolean => sight.buildings().some(b => b.kind.armed && gap(b, at) < b.kind.range + SAFE);

/** Side of the squares, in tiles, of which each has one place for men on its rocks, and how much rock that has to have. */
const HEAP = 6, ROOM_FOR_MEN = 4;
const perches = new WeakMap<GameContext, Point[]>();

/** Rocks that only men climb: there they shoot farther, no tank gets at them, and nobody sees them from afar. */
function perchesOf(ctx: GameContext): Point[] {
  const known = perches.get(ctx);
  if (known) return known;
  const { terrain } = ctx, w = terrain.getMapWidth(), h = terrain.getMapHeight(), found: Point[] = [];
  for (let j = 0; j < h; j += HEAP) for (let i = 0; i < w; i += HEAP) {
    const rocks: Point[] = [];
    for (let tz = j; tz < Math.min(h, j + HEAP); tz++) for (let tx = i; tx < Math.min(w, i + HEAP); tx++) if (terrain.getTerrainType(tx, tz) === TerrainType.InfantryRock) rocks.push({ x: (tx + 0.5) * T, z: (tz + 0.5) * T });
    if (rocks.length < ROOM_FOR_MEN) continue;
    const middle = { x: rocks.reduce((sum, p) => sum + p.x, 0) / rocks.length, z: rocks.reduce((sum, p) => sum + p.z, 0) / rocks.length };
    found.push(rocks.reduce((a, b) => gap(b, middle) < gap(a, middle) ? b : a));
  }
  perches.set(ctx, found);
  return found;
}

/**
 * The best place round something at about such a distance, where a way leads, no gun of his reaches and `not` is far. `weigh`: how much one likes it beside that,
 * 1 as usual and 0 not at all.
 */
export function placeBeside(staff: Staff, about: Point, reach: number, weigh: (at: Point) => number = () => 1, not: Point[] = []): Point | null {
  const { ctx, ways } = staff, w = ctx.terrain.getMapWidth() * T, h = ctx.terrain.getMapHeight() * T;
  let best: Point | null = null, bestScore = 0;
  for (let i = 0; i < 24; i++) for (const part of [0.8, 0.95]) {
    const turn = i * Math.PI / 12, at = { x: about.x + Math.cos(turn) * reach * part, z: about.z + Math.sin(turn) * reach * part };
    if (at.x < 4 * T || at.z < 4 * T || at.x > w - 4 * T || at.z > h - 4 * T || not.some(other => gap(other, at) < 9 * T)) continue;
    const cost = ways.costTo(at);
    if (cost === Infinity || isUnderGuns(staff, at)) continue;
    const score = weigh(at) * simRng.float(0.8, 1.2) / (40 + cost);
    if (score > bestScore) { best = at; bestScore = score; }
  }
  return best;
}

/** Where men who reach so far stand best to shoot at what is round there: on a rock, or else anywhere before his houses. */
export function perchBeside(staff: Staff, about: Point, reach: number, not: Point[] = []): Point | null {
  const { ctx, ways, army: { home } } = staff, houses = staff.sight.buildings(), crowd = (at: Point) => houses.filter(b => gap(b, at) < 12 * T).length;
  let best: Point | null = null, bestScore = 0;
  for (const at of perchesOf(ctx)) {
    if (gap(at, about) > reach || not.some(other => gap(other, at) < 9 * T)) continue;
    const cost = ways.costTo(at), score = 1 / (1 + crowd(at)) / (40 + cost);
    if (score > bestScore && cost < Infinity && !isUnderGuns(staff, at) && ctx.movement.canReach(home.x, home.z, at.x, at.z, INFANTRY)) { best = at; bestScore = score; }
  }
  return best ?? placeBeside(staff, about, reach, at => 1 / (1 + crowd(at)), not);
}

/** The nearest rock where no tank gets at them, and nobody of his stands by it. */
export function refugeNear({ ctx }: Staff, from: Point, within: number, foes: readonly Point[]): Point | null {
  const open = perchesOf(ctx).filter(at => gap(at, from) < within && foes.every(e => gap(e, at) > gap(e, from) * 0.7) && ctx.movement.canReach(from.x, from.z, at.x, at.z, INFANTRY));
  return open.length > 0 ? open.reduce((a, b) => gap(b, from) < gap(a, from) ? b : a) : null;
}

/** From here a gun hits whoever flies past, with some room. */
const FLAK = 13 * T;

export const reachesSky = (e: Sighting): boolean => e.kind.armed && e.kind.hitsAir;

/** Worth of the guns against aircraft that he has on a straight line, as far as one knows. */
function flakAlong(flak: readonly Sighting[], a: Point, b: Point): number {
  const dx = b.x - a.x, dz = b.z - a.z, long = Math.max(1, dx * dx + dz * dz);
  return flak.reduce((sum, e) => { const part = Math.max(0, Math.min(1, ((e.x - a.x) * dx + (e.z - a.z) * dz) / long)); return sum + Math.max(0, 1 - gap(e, { x: a.x + dx * part, z: a.z + dz * part }) / FLAK) * e.kind.cost; }, 0);
}

/** Through the air, in a bow round the guns that he knows of. */
export function airWay({ ctx, sight }: Staff, from: Point, to: Point): Point[] {
  const flak = [...sight.enemies.values()].filter(reachesSky), far = Math.max(1, gap(from, to)), w = ctx.terrain.getMapWidth() * T, h = ctx.terrain.getMapHeight() * T;
  let best: Point[] = [from, to], least = Infinity;
  for (const bow of [0, 0.35, -0.35, 0.7, -0.7]) {
    const over = { x: Math.max(4 * T, Math.min(w - 4 * T, (from.x + to.x) / 2 - (to.z - from.z) * bow)), z: Math.max(4 * T, Math.min(h - 4 * T, (from.z + to.z) / 2 + (to.x - from.x) * bow)) };
    const cost = (gap(from, over) + gap(over, to)) / far + (flakAlong(flak, from, over) + flakAlong(flak, over, to)) / 150;
    if (cost < least) { best = bow === 0 ? [from, to] : [from, over, to]; least = cost; }
  }
  return best;
}

/** Straight there from where they stand: a short way, or through the air. */
export function setOffTo(staff: Staff, venture: Venture, to: Point, step: number): void {
  venture.goal = { x: to.x, z: to.z };
  setWay(venture, [staff.roster.middle(venture.units), to], step);
}
