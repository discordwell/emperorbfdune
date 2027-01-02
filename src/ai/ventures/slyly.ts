/** What everybody needs who does not want to be seen: the Ordos and the Ixians. */
import { canWorkOn } from '../../simulation/abilities';
import { simRng } from '../../utils/DeterministicRNG';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { MINUTE } from '../Skill';
import { around, enter, goHome, goOn, homeward, middleOf, minutesIn, setOut, type Party, type Staff, type Venture } from './Venture';

const T = TILE_SIZE;
export const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
export const isHarvester = (e: Sighting): boolean => e.kind.name === 'Harvester';
export const isArmed = (e: Sighting): boolean => e.kind.armed;
/** They are gone before such odds. */
export const TOO_MANY = 1;

// --- What they look for, and how they get there ---

/** So near to it a guard counts, and after so many steps nobody knows any more whether he still stands there. */
export const GUARDS = 13 * T, REMEMBERED = MINUTE;
/** What a harvester is worth to them, over its price. */
const SPICE = 2;
/** With such odds against all who stand around they shoot at whoever they like. */
const BOLD = 1.3;

/** What these few would like best round a place: what falls soon, is dear, and has nobody with it. */
export function preyAt(staff: Staff, units: number[], at: Point, tiles: number): Sighting | null {
  const { sight, army, book, roster } = staff, near = sight.around(at.x, at.z, tiles * T, REMEMBERED).filter(e => !e.kind.building?.wall), armed = near.filter(isArmed);
  const isBold = armed.length > 0 && book.odds(roster.combatants(units), armed) > BOLD;
  let best: Sighting | null = null, bestScore = 0;
  for (const e of near) {
    if (e.kind.unit && !(sight.isVisible(e) && (isHarvester(e) ? army.isPrey(e) : isBold || !e.kind.armed))) continue;
    if (e.kind.building && e.kind.armed && !isBold) continue;
    const seconds = e.health / Math.max(0.1, units.reduce((sum, eid) => sum + book.damage(book.of(eid), e.kind), 0));
    const guards = armed.filter(other => other !== e && far(other, e) < Math.max(GUARDS, other.kind.building ? other.kind.range : 0)).length;
    const score = e.kind.cost * (isHarvester(e) ? SPICE : 1) / (8 + seconds) / (20 + far(e, at) / T) / (1 + guards);
    if (score > bestScore) { best = e; bestScore = score; }
  }
  return best;
}

/** What one has to know of the two bases to go round one of them */
type Field = Pick<Staff, 'ctx' | 'sight' | 'ways' | 'army'>;

/** His base as far as they know it: its middle, and how far it reaches. */
export function baseOf(staff: Field): Point & { reach: number } {
  const his = staff.sight.buildings(), mean = (of: (b: Point) => number) => his.reduce((sum, b) => sum + of(b), 0) / his.length;
  const middle = his.length > 0 ? { x: mean(b => b.x), z: mean(b => b.z) } : staff.army.enemyPlace();
  return { ...middle, reach: Math.min(30 * T, Math.max(10 * T, ...his.map(b => far(b, middle)))) };
}

/** From one place beside his base to another, round it and out of its sight, on the side where the map has room. */
export function roundTo(staff: Field, from: Point, to: Point): Point[] {
  const { ctx: { terrain }, ways } = staff, { reach, ...middle } = baseOf(staff), r = reach + 15 * T, w = terrain.getMapWidth() * T, h = terrain.getMapHeight() * T;
  const begin = Math.atan2(from.z - middle.z, from.x - middle.x), turn = Math.atan2(to.z - middle.z, to.x - middle.x) - begin;
  const arcs = [turn > 0 ? turn : turn + 2 * Math.PI, turn > 0 ? turn - 2 * Math.PI : turn].map(arc => {
    const points: Point[] = [], steps = Math.floor(Math.abs(arc) / 0.6);
    for (let i = 1; i < steps; i++) points.push({ x: middle.x + Math.cos(begin + arc * i / steps) * r, z: middle.z + Math.sin(begin + arc * i / steps) * r });
    const open = points.filter(p => p.x > 3 * T && p.z > 3 * T && p.x < w - 3 * T && p.z < h - 3 * T && ways.costTo(p) < Infinity);
    return { open, bad: points.length - open.length };
  });
  const [a, b] = arcs, best = b.bad * 3 + b.open.length < a.bad * 3 + a.open.length ? b : a;
  return [from, ...best.open, to];
}

/** A place beside his base from where they come at this, rather another one than the last. */
export function sideOf(staff: Pick<Staff, 'army'>, goal: Point, last?: Point): Point {
  const sides = staff.army.sidesOf(goal).filter(side => !last || far(side, last) > 20 * T), quiet = sides.filter(({ front }) => front !== 'front');
  const good = quiet.length > 0 ? quiet : sides;
  return good.length > 0 ? good[Math.floor(simRng.random() * Math.min(2, good.length))] : goal;
}

/** So far from his buildings nobody looks for them, and so far from the road between the two; one place for each so many tiles */
const LAIR = 36 * T, OFF_ROAD = 16 * T, GRID = 10 * T;

/** Where they keep quiet: off every road, where none of his buildings sees them, and not far from where they strike next */
export function lairNear(staff: Staff, next: Point): Point {
  const { ctx: { terrain }, sight, ways, army } = staff, his = sight.buildings(), road = ways.to(army.enemyPlace()), w = terrain.getMapWidth() * T, h = terrain.getMapHeight() * T;
  let best = army.front, bestScore = Infinity;
  for (let z = GRID / 2; z < h; z += GRID) {
    for (let x = GRID / 2; x < w; x += GRID) {
      const p = { x, z };
      if (far(p, army.home) < LAIR || his.some(b => far(b, p) < LAIR) || road.some(at => far(at, p) < OFF_ROAD) || ways.costTo(p) === Infinity) continue;
      const score = far(p, next) * simRng.float(1, 1.4);
      if (score < bestScore) { best = p; bestScore = score; }
    }
  }
  return best;
}

// --- Each on his own way ---

/** So many men of one name, for a crew */
export const some = (count: number, name: string): string[] => Array.from({ length: Math.round(count) }, () => name);
export const canHave = ({ ctx, player, roster }: Staff, name: string): boolean => roster.has(name) > 0 || ctx.productionSystem.canBuild(player, name, false);

/** A party of some of them, on its way to a place */
export function party(units: number[], way: Point[], goal: Point & { eid?: number }, step: number): Party {
  return { units, stage: 'go', stageSince: step, goal: { x: goal.x, z: goal.z }, target: goal.eid ?? -1, way, leg: Math.min(1, Math.max(0, way.length - 1)), ordered: -1, since: step };
}

/** So much a saboteur's bomb takes from a building. */
const BOMB = 3000;

/** What a man with a bomb is sent to: dear, soon gone, and nobody there. `not`: what others go for already, `away`: far from here */
export function toBlowUp(staff: Staff, not: number[], away?: Point): Sighting | null {
  const { sight, ways } = staff;
  let best: Sighting | null = null, bestScore = 0;
  for (const b of sight.buildings()) {
    if (not.includes(b.eid) || ways.costTo(b) === Infinity) continue;
    const guards = sight.around(b.x, b.z, GUARDS, REMEMBERED).filter(e => e.kind.armed && e !== b).length;
    // What one bomb does not bring down is mended again
    const score = (Math.min(1500, b.kind.cost) + 400) * (b.health <= BOMB ? 1 : 0.3) / (1 + guards) ** 2 * (away ? Math.min(1, far(b, away) / (30 * T)) : 1) * simRng.float(0.6, 1.4);
    if (score > bestScore) { best = b; bestScore = score; }
  }
  return best;
}

/** On his way with a bomb, past everybody; false when there is nothing more to do. `waits`: beside the base he waits until it is time. */
export function creep(staff: Staff, man: Party, step: number, waits = false): boolean {
  const { hands, sight, ctx } = staff, [eid] = man.units;
  if (eid === undefined || man.stage === 'done') return false;
  if (!goOn(staff, man, step) || waits) return true;
  if (man.stage === 'go') enter(man, 'blow', step);
  if (!sight.enemies.has(man.target)) { // it has fallen before he came
    const next = toBlowUp(staff, []);
    if (!next || minutesIn(man, step) > 2) { man.stage = 'done'; return false; }
    Object.assign(man, { target: next.eid, goal: { x: next.x, z: next.z } });
  }
  const target = sight.enemies.get(man.target)!;
  if (hands.distance(eid, target.x, target.z) < 14 * T && canWorkOn(ctx, eid, target.eid)) hands.attack([eid], target.eid);
  else if (hands.isIdle(eid)) hands.move([eid], target.x, target.z);
  return minutesIn(man, step) < 2;
}

/** Each with his bomb on a way of his own */
export function creepAll(staff: Staff, venture: Venture, step: number): boolean {
  venture.parties ??= venture.units.reduce<Party[]>((men, eid) => {
    const at = men.length === 0 ? staff.sight.enemies.get(venture.target) : toBlowUp(staff, men.map(man => man.target)), goal = at ?? { ...venture.goal, eid: -1 };
    return [...men, party([eid], staff.ways.to(sideOf(staff, goal, men[0]?.way.at(-1))), goal, step)];
  }, []);
  const isOut = venture.parties.map(man => creep(staff, man, step)).some(Boolean);
  venture.stage = venture.parties.some(man => man.units.length > 0 && (man.stage === 'blow' || man.leg >= man.way.length - 2)) ? 'busy' : 'home';
  return isOut;
}

// --- One party is loud, the other does it ---

/** So long after the first shot, in steps, the others strike on the other side; so long they wait for it; and so long they have for it */
const LATER = 12 * 25, WAITS = 1.5, STRIKES = 0.6;

export const isTime = (venture: Venture, step: number): boolean => step - venture.memo.noise > LATER;

/** They wait far off, on the other side, until all look at the front; then they strike, for half a minute, and are gone. */
export function stab(staff: Staff, venture: Venture, knife: Party, step: number): boolean {
  if (knife.units.length === 0 || knife.stage === 'done') return false;
  const { book, roster, sight } = staff, at = middleOf(staff, knife);
  if (knife.stage === 'home') { if (goHome(staff, knife, step)) return true; knife.stage = 'done'; return false; }
  if (knife.stage === 'go') { if (!goOn(staff, knife, step)) return true; enter(knife, 'wait', step); }
  if (knife.stage === 'wait') {
    if (!isTime(venture, step) && minutesIn(knife, step) < WAITS) return true;
    setOut(staff, knife, 'rush', roundTo(staff, at, knife.goal), step);
    staff.note({ kind: 'special', text: `strikes with ${staff.army.describe(knife.units)} while the others make a noise at the front` });
  }
  const armed = around(staff, at, 15).filter(isArmed), target = sight.enemies.get(knife.target);
  if (knife.stage === 'rush') { if (!goOn(staff, knife, step) && far(at, knife.goal) > 15 * T) return true; enter(knife, 'strike', step); }
  if (minutesIn(knife, step) > STRIKES || (armed.length > 0 && book.odds(roster.combatants(knife.units), armed) < TOO_MANY)) { homeward(staff, knife, step); return true; }
  const prey = target && far(target, at) < 18 * T ? target : preyAt(staff, knife.units, at, 18);
  if (prey) staff.hands.attack(knife.units, prey.eid);
  else staff.hands.move(knife.units.filter(eid => staff.hands.isIdle(eid)), knife.goal.x, knife.goal.z);
  return true;
}
