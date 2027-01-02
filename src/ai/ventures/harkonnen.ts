/** Weight and fire: the Harkonnen drive straight at what they want, burn and poison it, and whoever falls on the way is nobody's loss. */
import { simRng } from '../../utils/DeterministicRNG';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { MINUTE } from '../Skill';
import { allAt, around, enter, goHome, goOn, middleOf, minutesIn, setWay, turnBack, type Aim, type Staff, type Venture, type VentureKind } from './Venture';

const T = TILE_SIZE;

export const gap = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.z - b.z);
const isHarvester = (e: Sighting): boolean => e.kind.name === 'Harvester';
const isMan = (e: Sighting): boolean => e.kind.infantry;

/** So many of each, for a crew. */
export const some = (wanted: [name: string, count: number][]): string[] => wanted.flatMap(([name, count]) => Array.from({ length: Math.max(0, Math.round(count)) }, () => name));
/** As many of a crew as he can pay now beside those who stand about, the first first; but all of them when it would be fewer than `least`. */
export function afford({ army, book, ctx, player }: Staff, crew: string[], least: number): string[] {
  const here = [...army.free(), ...army.freeHelpers()].map(eid => book.of(eid).name);
  let money = ctx.harvestSystem.getSolaris(player) - POCKET, n = 0;
  for (const name of crew) {
    const at = here.indexOf(name);
    if (at >= 0) here.splice(at, 1); else if ((money -= book.named(name).cost) < 0) break;
    n++;
  }
  return n >= least ? crew.slice(0, n) : crew;
}
/** So much he keeps in his pocket. */
const POCKET = 300;

export const has = ({ ctx, player }: Staff, name: string): boolean => ctx.productionSystem.canBuild(player, name, false);

/** Without these no base lives on. Whoever is content with a few buildings (`Skill.content`) does not take them with three tanks. */
const VITAL = /ConYard|Refinery$/;

/** So much of his army beside a building makes it half as good a mark. */
const GUARDED = 2000;

/** The building of his that they like best for the way there and for who guards it; `from` a place, or from home by road. */
export function bestHouse({ sight, ways, skill }: Staff, likes: (b: Sighting) => number, from: Point | null = null, within = Infinity): Sighting | null {
  let best: Sighting | null = null, bestScore = 0;
  for (const b of sight.buildings()) {
    if (skill.content < Infinity && VITAL.test(b.kind.name)) continue;
    const far = from ? gap(b, from) : ways.costTo(b) * 2 * T;
    if (far > within || ways.costTo(b) === Infinity || likes(b) === 0) continue;
    const guards = sight.around(b.x, b.z, 14 * T, MINUTE).reduce((sum, e) => sum + (e.kind.armed ? e.kind.cost : 0), 0);
    const score = likes(b) / (30 * T + far) / (1 + guards / GUARDED);
    if (score > bestScore) { best = b; bestScore = score; }
  }
  return best;
}

export const aimAt = ({ x, z, eid, kind }: Sighting): Aim => ({ x, z, target: eid, name: kind.name });

/** What a party does that nobody stops: past everybody to what they like best, and then to the next near it. */
interface Push {
  /** How much they want this one, 0 not at all; harvesters and men are asked about, too */
  likes: (e: Sighting) => number;
  /** So many of them, or so many minutes, and they have done their work */
  takes: number;
  stays: number;
  /** For the diary */
  done: string;
}

/** From so far they go for it, and so far from there is the next. */
const SIGHTED = 13 * T, NEXT = 20 * T;
/** Whom they came for is gone: so often, and so far away, they look for another one. */
const HOPS = 2, FAR = 70 * T;

/** They push on until the work is done or none of them is left: nobody turns back. Whoever bars the way is shot at, but they came for something else. */
export function pushOn(staff: Staff, venture: Venture, step: number, { likes, takes, stays, done }: Push): boolean {
  if (venture.stage === 'home') return goHome(staff, venture, step);
  const { sight, army } = staff, { memo } = venture, at = middleOf(staff, venture);
  if (venture.stage === 'go') {
    const meets = around(staff, at, SIGHTED / T).some(e => e.kind.armed || likes(e) > 0);
    if (gap(at, venture.goal) > SIGHTED && !meets && !goOn(staff, venture, step)) return true;
    enter(venture, 'push', step);
  }
  const old = sight.enemies.get(venture.target);
  if (!old || (!old.kind.building && !army.isPrey(old) && !sight.isVisible(old))) {
    if (memo.at === venture.target) memo.taken = (memo.taken ?? 0) + 1;
    const near = around(staff, at, NEXT / T).filter(e => e.kind.unit && likes(e) > 0), score = (e: Sighting) => likes(e) / (10 * T + gap(e, at));
    const next = near.length > 0 ? near.reduce((a, b) => score(b) > score(a) ? b : a) : bestHouse(staff, likes, at, NEXT);
    if (!next && (memo.hops ?? 0) < HOPS && (memo.taken ?? 0) < takes) { // it is gone: there is more of that
      const prey = army.quarry(venture.units, known => gap(known, at) / (2 * T)), far = prey && likes(prey) > 0 ? prey : bestHouse(staff, likes, at, FAR);
      if (far) {
        memo.hops = (memo.hops ?? 0) + 1;
        Object.assign(venture, { target: far.eid, goal: { x: far.x, z: far.z } });
        enter(venture, 'go', step);
        setWay(venture, [at, { x: far.x, z: far.z }], step);
        return true;
      }
    }
    if (!next || (memo.taken ?? 0) >= takes) return turnBack(staff, venture, step, done);
    venture.target = next.eid;
  }
  if (minutesIn(venture, step) > stays) return turnBack(staff, venture, step, done);
  memo.at = venture.target;
  allAt(staff, venture, sight.enemies.get(venture.target)!);
  return true;
}

// --- Buzzsaws ---

/** Side of the squares in which men are counted, and how old such a sight may be. */
const SQUARE = 8 * T, SEEN = 0.7 * MINUTE;
/** So long they look for more men, and so long all in all; in minutes. */
const LOOKS = 0.35, MOWS = 2;

/** Where his men stand closest together. Counted in squares, so that nobody is compared with everybody. */
export function crowdOf({ sight, ways }: Staff, step: number, from: Point | null, least = 1): (Point & { count: number }) | null {
  const squares = new Map<number, { x: number; z: number; count: number }>();
  for (const e of sight.enemies.values()) {
    if (!isMan(e) || step - e.step > SEEN) continue;
    const key = Math.floor(e.x / SQUARE) * 1000 + Math.floor(e.z / SQUARE), square = squares.get(key);
    if (square) { square.count++; square.x += e.x; square.z += e.z; } else squares.set(key, { x: e.x, z: e.z, count: 1 });
  }
  let best: (Point & { count: number }) | null = null, bestScore = 0;
  for (const { x, z, count } of squares.values()) {
    if (count < least) continue;
    const at = { x: x / count, z: z / count, count }, score = Math.min(8, count) / (40 * T + (from ? gap(at, from) : ways.costTo(at) * 2 * T));
    if (score > bestScore) { best = at; bestScore = score; }
  }
  return best;
}

/** Buzzsaws drive through his men where they stand in crowds, from one to the next. */
export const saws: VentureKind = {
  name: 'saws', text: 'to run down', from: 2.2, size: [2, 4],
  wants: (staff, step) => crowdOf(staff, step, null, 4) ? 1.5 : step < 5 * MINUTE ? 1 : 0,
  suits: kind => kind.name === 'HKBuzzsaw' ? 1 : 0,
  aim(staff, _units, step) {
    const men = crowdOf(staff, step, null);
    return men ? { x: men.x, z: men.z, name: 'his men' } : { ...staff.army.enemyPlace(), name: 'whoever stands before his base' };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { hands } = staff, { memo } = venture, at = middleOf(staff, venture), men = around(staff, at, 18).filter(isMan);
    if (men.length === 0) {
      if (!goOn(staff, venture, step)) return true;
      if (venture.stage !== 'look') enter(venture, 'look', step);
      const next = crowdOf(staff, step, at);
      if (next && (memo.runs ?? 0) < 3 && gap(next, at) > 12 * T) { memo.runs = (memo.runs ?? 0) + 1; enter(venture, 'go', step); setWay(venture, [at, next], step); return true; }
      if (minutesIn(venture, step) > LOOKS) return turnBack(staff, venture, step, 'finds nobody more to run down');
      const prey = around(staff, at, 14).find(e => isHarvester(e) || e.kind.unit) ?? bestHouse(staff, () => 1, at, NEXT);
      if (prey) allAt(staff, venture, prey);
      return true;
    }
    if (venture.stage !== 'mow') enter(venture, 'mow', step);
    memo.since ??= step;
    if (step - memo.since > MOWS * MINUTE) return turnBack(staff, venture, step, 'has mown enough');
    // Each goes for another man: they drive over him and on to the next
    const taken = new Set<number>();
    for (const eid of venture.units) {
      const chosen = staff.ctx.combatSystem.targetOf(eid);
      if (men.some(e => e.eid === chosen)) { taken.add(chosen); continue; }
      const free = men.filter(e => !taken.has(e.eid)), nearest = (free.length > 0 ? free : men).reduce((a, b) => hands.distance(eid, b.x, b.z) < hands.distance(eid, a.x, a.z) ? b : a);
      taken.add(nearest.eid);
      hands.attack([eid], nearest.eid);
    }
    return true;
  },
};

// --- Tanks ---

/** Two to four Assault Tanks drive into the nearest of his buildings without a stop, and then into the next. */
export const ram: VentureKind = {
  name: 'ram', text: 'straight into', from: 4.6, razes: true, size: [1, 4],
  wants: staff => bestHouse(staff, () => 1) ? 1.4 : 0,
  crew: (staff, times) => afford(staff, some([['HKAssault', 2 * times]]), 1),
  aim(staff) { const house = bestHouse(staff, b => b.kind.armed ? 0.5 : 1); return house && aimAt(house); },
  lead: (staff, venture, step) => pushOn(staff, venture, step, { likes: e => !e.kind.building ? 0 : e.kind.armed ? 0.5 : 1, takes: 3, stays: 2.5, done: 'has pulled down enough' }),
};

// --- Fire ---

/** What burns well, and what hurts him when it burns */
const burns = (e: Sighting): number => isHarvester(e) ? 2 : isMan(e) ? 1 : !e.kind.building || e.kind.armed ? 0 : e.kind.building.powerGenerated > 0 ? 2 : 0.7;

/** Flame throwers, and later Flame Tanks among them, set fire to a harvester, a windtrap, or whoever stands about. While he stands in their base, they burn his. */
export const burn: VentureKind = {
  name: 'burn', text: 'to burn down', from: 4.2, size: [3, 8], slips: 'also',
  wants: staff => bestHouse(staff, burns) ? 1.3 : 0,
  crew: (staff, times) => afford(staff, has(staff, 'HKFlamer') ? some([['HKFlamer', 4 * times], ['HKFlame', has(staff, 'HKFlame') ? times : 0]]) : some([['HKFlame', times]]), has(staff, 'HKFlamer') ? 3 : 1),
  aim(staff, units) {
    const prey = staff.army.quarry(units, known => staff.ways.costTo(known)), house = bestHouse(staff, burns);
    return prey && simRng.random() < 0.5 ? aimAt(prey) : house && aimAt(house);
  },
  lead: (staff, venture, step) => pushOn(staff, venture, step, { likes: burns, takes: 4, stays: 2.5, done: 'has burnt enough' }),
};

// --- Poison ---

/** An Inkvine Catapult throws twenty tiles; it stands a little nearer. Whoever comes so near to it is the first to be shot at. */
const THROWS = 20 * T, STANDS = 17 * T, TOO_NEAR = 8 * T;
/** So long it throws, in minutes, and so long at one place, in steps. */
const POISONS = 2.5, ONE_PLACE = 7 * 25;

/** The way there as far as the place from where they reach it, if none of his guns reaches that. */
function wayWithin({ ways, sight }: Staff, to: Point): Point[] | null {
  const way = ways.to(to), end = way.findIndex(p => gap(p, to) < STANDS), at = way[end];
  return at && !sight.buildings().some(b => b.kind.armed && gap(b, at) < b.kind.range + 2 * T) ? way.slice(0, end + 1) : null;
}

/** What they throw at from there: a harvester, men who stand together, a tank, a house */
function markFor(staff: Staff, from: Point): Sighting | null {
  const near = around(staff, from, THROWS / T), worth = (e: Sighting) => isHarvester(e) ? 3 : isMan(e) ? 2 : e.kind.unit ? 1 : 0.6;
  return near.reduce<Sighting | null>((a, b) => a && worth(a) >= worth(b) ? a : b, null);
}

/** Inkvine Catapults poison the field where his harvesters drive, or his outer houses, from as far as they reach, and stay until somebody drives them off. */
export const poison: VentureKind = {
  name: 'poison', text: 'to poison', from: 6, size: [1, 4],
  wants: staff => staff.army.hisSpice() ?? bestHouse(staff, () => 1) ? 1.6 : 0,
  crew: (staff, times) => afford(staff, some([['HKInkVine', 1.6 * Math.min(1.5, times)], ['HKAssault', 1]]), 1),
  aim(staff) {
    const { army } = staff, spice = army.hisSpice(), house = bestHouse(staff, () => 1), marks: Aim[] = [];
    if (spice) marks.push({ x: spice.x, z: spice.z, name: 'his spice' });
    if (house) marks.push(aimAt(house));
    if (simRng.random() < 0.35) marks.reverse();
    for (const mark of marks) { const way = wayWithin(staff, mark); if (way) return { ...mark, way }; }
    return null;
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { book, hands, army } = staff, { memo, goal } = venture, at = middleOf(staff, venture);
    const catapults = venture.units.filter(eid => book.of(eid).name === 'HKInkVine'), others = venture.units.filter(eid => !catapults.includes(eid));
    if (catapults.length === 0) return others.length > 0 && pushOn(staff, venture, step, AVENGERS);
    const from = staff.roster.middle(catapults), mark = markFor(staff, from), isThere = venture.leg >= venture.way.length;
    if (venture.stage === 'go') {
      if (!mark && !goOn(staff, venture, step)) return true;
      memo.began ??= step;
      enter(venture, 'throw', step);
      const to = mark ?? goal, ahead = Math.min(1, 5 * T / Math.max(1, gap(to, at)));
      hands.attackMove(others, from.x + (to.x - from.x) * ahead, from.z + (to.z - from.z) * ahead);
    }
    if (step - memo.began > POISONS * MINUTE) return turnBack(staff, venture, step, 'has poisoned enough');
    const close = around(staff, from, TOO_NEAR / T).filter(e => e.kind.armed && e.kind.unit);
    if (close.length > 0) { army.fight(others, close, close[0]); hands.attack(catapults, close[0].eid); memo.threwAt = step; return true; }
    if (step - (memo.threwAt ?? -Infinity) < ONE_PLACE) return true;
    memo.threwAt = step;
    if (mark) hands.attack(catapults, mark.eid);
    else if (!isThere) enter(venture, 'go', step);
    else for (const eid of catapults) hands.fireAt([eid], goal.x + simRng.float(-5, 5) * T, goal.z + simRng.float(-5, 5) * T);
    return true;
  },
};

/** What the tanks do whose catapults have fallen. */
const AVENGERS: Push = { likes: e => e.kind.building && !e.kind.armed ? 1 : 0, takes: 1, stays: 1.5, done: 'goes home without its catapults' };

// --- From the air ---

/** So near to a gun that reaches the sky no Gunship goes, if he knows of it. */
const FLAK = 13 * T;
/** So long they circle, loading between, in minutes; and so far from there is the next. */
const CIRCLES = 3.5, FLIES_ON = 40 * T;

/** A harvester, or a tank, that has no gun beside it that reaches the sky. Houses they leave alone: their rockets do little to walls. */
function underOpenSky({ sight, army }: Staff, from: Point, within = Infinity): Sighting | null {
  const flak = [...sight.enemies.values()].filter(e => e.kind.armed && e.kind.hitsAir);
  let best: Sighting | null = null, bestScore = 0;
  for (const e of sight.enemies.values()) {
    const { building, infantry, hitsAir, flies } = e.kind, far = gap(e, from);
    if (building || infantry || hitsAir || flies || far > within || !(isHarvester(e) ? army.isPrey(e) : sight.isVisible(e))) continue;
    const score = (isHarvester(e) ? 3 : 1) / (60 * T + far);
    if (score > bestScore && !flak.some(gun => gap(gun, e) < FLAK)) { best = e; bestScore = score; }
  }
  return best;
}

/** Gunships circle over one of his where no gun reaches the sky until it falls, load, and come again: first one, and later more. */
export const gunships: VentureKind = {
  name: 'gunships', text: 'to circle over', from: 8, size: [1, 3],
  wants: staff => underOpenSky(staff, staff.army.home) ? 2 : 0,
  crew: (staff, times) => afford(staff, some([['HKGunship', Math.max(1, 1.2 * times)]]), 1),
  aim(staff, units) {
    const from = staff.roster.middle(units), mark = underOpenSky(staff, from);
    return mark && { ...aimAt(mark), way: [from, { x: mark.x, z: mark.z }] };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { ctx, sight, army } = staff, at = middleOf(staff, venture), ready = venture.units.filter(eid => !ctx.rearmingAircraft.has(eid));
    if (venture.stage === 'go') enter(venture, 'circle', step);
    const old = sight.enemies.get(venture.target), mark = old && (army.isPrey(old) || sight.isVisible(old)) ? old : underOpenSky(staff, venture.goal, FLIES_ON);
    if (!mark || minutesIn(venture, step) > CIRCLES) {
      turnBack(staff, venture, step, 'flies home');
      setWay(venture, [at, army.home], step);
      return true;
    }
    venture.target = mark.eid;
    allAt(staff, { ...venture, units: ready }, mark);
    return true;
  },
};

// --- The walking bomb ---

/** A Devastator with a few men walks to his base, where everybody sees it come; what it does when it dies stands in Specials. */
export const colossus: VentureKind = {
  name: 'colossus', text: 'to walk over', from: 10, size: [1, 8],
  wants: staff => bestHouse(staff, () => 1) ? 1.2 : 0,
  crew: staff => afford(staff, some([['HKDevastator', 1], [has(staff, 'HKFlamer') ? 'HKFlamer' : 'HKLightInf', 3], ['HKTrooper', 2]]), 1),
  aim(staff) { const house = bestHouse(staff, b => b.kind.armed ? 0.6 : 1); return house && aimAt(house); },
  lead: (staff, venture, step) => pushOn(staff, venture, step, { likes: e => e.kind.building ? 1 : 0, takes: 4, stays: 3, done: 'has trampled enough' }),
};
