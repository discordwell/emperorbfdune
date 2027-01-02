/** The Tleilaxu turn his own against him: what they touch is theirs. Each party is small and can be shot before it arrives. */
import type { Sighting } from '../Sight';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import { crowdOf, gap, some } from './harkonnen';
import { around, enter, goHome, goOn, middleOf, minutesIn, setWay, turnBack, type Staff, type Venture, type VentureKind } from './Venture';

const T = TILE_SIZE;
const isHarvester = (e: Sighting): boolean => e.kind.name === 'Harvester';

/** So many go at once at most. Whoever is content with a few buildings (`Skill.content`) lets nobody be overrun by his own dead. */
const packOf = ({ skill }: Staff, few: number, many: number): number => skill.content < Infinity ? few : many;
const mine = ({ army, book }: Staff, name: string): number[] => army.freeHelpers().filter(eid => book.of(eid).name === name);

/** Those who have just risen beside them go with them, up to so many; the others find the way home. */
function adopt(staff: Staff, venture: Venture, name: string, most: number): void {
  const { hands, army } = staff, at = middleOf(staff, venture), young = mine(staff, name).filter(eid => hands.distance(eid, at.x, at.z) < 14 * T).slice(0, Math.max(0, most - venture.units.length));
  army.lend(young);
  venture.units.push(...young);
}

// --- Leeches ---

/** A Leech goes for who has no more than this beside him, in Solaris. */
const LONELY = 900;
/** So long it looks for prey, in minutes */
const LURKS = 0.7;

const isPrey = ({ ctx, army, sight }: Staff, e: Sighting): boolean =>
  !!e.kind.unit && !e.kind.infantry && !e.kind.flies && !e.kind.unit.cantBeLeeched && !ctx.specials.larvae.has(e.eid) && (isHarvester(e) ? army.isPrey(e) : sight.isVisible(e));

/** A harvester, or a tank that is alone */
function loner(staff: Staff, from: Point | null, within = Infinity, not = new Set<number>()): Sighting | null {
  const { sight, ways } = staff;
  let best: Sighting | null = null, bestScore = 0;
  for (const e of sight.enemies.values()) {
    if (!isPrey(staff, e) || not.has(e.eid)) continue;
    const far = from ? gap(e, from) : ways.costTo(e) * 2 * T, score = (isHarvester(e) ? 3 : 1) / (30 * T + far);
    if (far > within || score <= bestScore) continue;
    const others = sight.around(e.x, e.z, 10 * T, 500).reduce((sum, other) => sum + (other !== e && other.kind.armed ? other.kind.cost : 0), 0);
    if (others <= LONELY) { best = e; bestScore = score; }
  }
  return best;
}

/** Leeches run to a harvester or a lonely tank, lay their young into it, and run home. Who mends it in time is rid of it. */
export const leeches: VentureKind = {
  name: 'leeches', text: 'to cling to', from: 6.5, size: [1, 2],
  wants: staff => loner(staff, null) ? 1.6 : 0,
  crew(staff, times) { const pack = packOf(staff, 2, 6); return some([['TLLeech', Math.min(pack, Math.max(1.5 * times, mine(staff, 'TLLeech').length))]]); },
  aim(staff) { const prey = loner(staff, null); return prey && { x: prey.x, z: prey.z, target: prey.eid, name: prey.kind.name }; },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { ctx, hands, sight, skill } = staff, { memo, units } = venture, at = middleOf(staff, venture), taken = new Set<number>();
    if (venture.stage === 'go') {
      const sees = around(staff, at, 14).some(e => isPrey(staff, e));
      if (!sees && !goOn(staff, venture, step)) return true;
      enter(venture, 'bite', step);
    }
    // Each has one prey of its own. Once it has laid its young it is done, but the hungry ones of a strong enemy look for more
    for (const eid of units) {
      const chosen = memo[`prey${eid}`], old = chosen === undefined ? undefined : sight.enemies.get(chosen);
      if (chosen !== undefined && ctx.specials.larvae.has(chosen)) { if (skill.content < Infinity) { memo[`done${eid}`] = 1; hands.move([eid], staff.army.home.x, staff.army.home.z); } delete memo[`prey${eid}`]; }
      if (memo[`done${eid}`]) continue;
      const prey = old && isPrey(staff, old) ? old : loner(staff, { x: at.x, z: at.z }, 35 * T, taken);
      if (!prey) continue;
      taken.add(memo[`prey${eid}`] = prey.eid);
      hands.attack([eid], prey.eid);
    }
    const isDone = units.every(eid => memo[`done${eid}`]);
    return !isDone && (taken.size > 0 ? minutesIn(venture, step) < 2 : minutesIn(venture, step) < LURKS) || turnBack(staff, venture, step, isDone ? 'has laid its young' : 'finds nobody alone');
  },
};

// --- Contaminators ---

/** So many men must stand together, and so long they go from one crowd to the next, in minutes. */
const CROWD = 3, SPREADS = 2.5;

/** Contaminators walk slowly and in plain sight into a crowd of his men, and every man whom they touch rises as one of them. */
export const contaminators: VentureKind = {
  name: 'contaminators', text: 'to creep among', from: 5.5, size: [2, 5],
  wants: (staff, step) => crowdOf(staff, step, null, CROWD) ? 1.5 : 0,
  crew(staff, times) { const pack = packOf(staff, 5, 9); return some([['TLContaminator', Math.min(pack, Math.max(3 * times, mine(staff, 'TLContaminator').length))]]); },
  aim(staff, _units, step) { const men = crowdOf(staff, step, null, CROWD); return men && { x: men.x, z: men.z, name: 'his men' }; },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { hands, ctx } = staff, { memo } = venture;
    adopt(staff, venture, 'TLContaminator', packOf(staff, 6, 14));
    const at = middleOf(staff, venture), men = around(staff, at, 16).filter(e => e.kind.infantry && !e.kind.unit!.cantBeLeeched);
    if (men.length === 0) {
      if (!goOn(staff, venture, step)) return true;
      if (venture.stage !== 'look') enter(venture, 'look', step);
      const next = crowdOf(staff, step, at);
      if (next && gap(next, at) > 10 * T && gap(next, at) < 50 * T && !memo.again) { memo.again = 1; enter(venture, 'go', step); setWay(venture, [at, next], step); return true; }
      return minutesIn(venture, step) < 0.3 || turnBack(staff, venture, step, 'finds no more men');
    }
    if (venture.stage !== 'touch') enter(venture, 'touch', step);
    memo.since ??= step;
    if (step - memo.since > SPREADS * 1500) return turnBack(staff, venture, step, 'has touched enough');
    const taken = new Set<number>();
    for (const eid of venture.units) {
      const chosen = ctx.combatSystem.targetOf(eid);
      if (men.some(e => e.eid === chosen)) { taken.add(chosen); continue; }
      const free = men.filter(e => !taken.has(e.eid)), nearest = (free.length > 0 ? free : men).reduce((a, b) => hands.distance(eid, b.x, b.z) < hands.distance(eid, a.x, a.z) ? b : a);
      taken.add(nearest.eid);
      hands.attack([eid], nearest.eid);
    }
    return true;
  },
};
