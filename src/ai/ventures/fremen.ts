/** Fremen, beside whichever house they stand: nobody sees them come, and once in a battle the desert itself comes with them. */
import { isOnArrakis } from '../../config/Worlds';
import { MoveTarget } from '../../core/ECS';
import { canUse, use } from '../../simulation/abilities';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { guardsAt, hisFields, placeBeside, setOffTo } from './Places';
import { canHave, far as gap, isHarvester, some } from './slyly';
import { allAt, around, enter, goHome, goOn, left, middleOf, minutesIn, turnBack, type Staff, type Venture, type VentureKind } from './Venture';
import { meets, sendWoundedHome } from './Watch';

const T = TILE_SIZE;

const isSand = ({ ctx }: Staff, at: Point): boolean => ctx.terrain.isSand(Math.floor(at.x / T), Math.floor(at.z / T));

// --- Beside the harvest road ---

/** So long they lie still, in minutes, and so long they fight before they vanish; so often they do it. */
const LIES = 1.3, FIGHTS = 0.45, TIMES = 2;
/** So far beside the road they lie, and so near somebody has to come. */
const BESIDE = 7 * T, NEAR = 10 * T;

/** On the way from his spice to where he unloads, rather on sand than on rock. */
function besideTheRoad(staff: Staff, not: Point[] = []): Point | null {
  const { army, sight } = staff, [spice] = hisFields(staff);
  if (!spice) return null;
  const unloads = sight.buildings().filter(b => b.kind.building!.refinery || b.kind.building!.dockable).sort((a, b) => gap(a, spice) - gap(b, spice) || a.eid - b.eid)[0] ?? army.enemyPlace();
  const on = (part: number): Point => ({ x: spice.x + (unloads.x - spice.x) * part, z: spice.z + (unloads.z - spice.z) * part });
  for (const part of [0.1, 0.35, 0.6]) {
    const place = placeBeside(staff, on(part), BESIDE, at => (isSand(staff, at) ? 1 : 0.3) / (1 + guardsAt(staff, at, 14) / 200), not);
    if (place) return place;
  }
  return null;
}

/** Fremen lie beside the road of his harvesters, are suddenly there, and gone before his army is. */
export const ambush: VentureKind = {
  name: 'ambush', text: 'to lie in wait beside', from: 4.5, size: [2, 2],
  wants: () => 1.5,
  crew: (staff, times) => [...some(2 * times, 'FRFremen'), ...canHave(staff, 'FRADVFremen') ? some(2 * times, 'FRADVFremen') : []],
  aim(staff) { const place = besideTheRoad(staff); return place && { ...place, name: 'his harvest road' }; },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { book, roster } = staff, at = middleOf(staff, venture), foes = around(staff, at, 16), { memo } = venture;
    sendWoundedHome(staff, venture);
    if (left(staff, venture) < 0.5) return turnBack(staff, venture, step, 'vanishes');
    if (venture.stage === 'go' || venture.stage === 'vanish') {
      if (venture.stage === 'go' && meets(staff, venture, foes, step) === 'strong') return turnBack(staff, venture, step, 'slips away');
      if (!goOn(staff, venture, step)) return true;
      if (memo.times >= TIMES) return turnBack(staff, venture, step, 'vanishes');
      enter(venture, 'lie', step);
      return true;
    }
    const near = foes.filter(e => e.kind.unit && gap(e, at) < NEAR && (!isHarvester(e) || staff.army.isPrey(e))), armed = foes.filter(e => e.kind.armed), isWeak = armed.length === 0 || book.odds(roster.combatants(venture.units), armed) > 0.8;
    if (venture.stage === 'lie') {
      if (near.length === 0 && isWeak) return minutesIn(venture, step) < LIES || turnBack(staff, venture, step, 'has waited for nothing');
      memo.times = (memo.times ?? 0) + 1;
      enter(venture, 'strike', step);
    }
    const prey = near.find(isHarvester) ?? near[0];
    if (prey && isWeak && minutesIn(venture, step) < FIGHTS) {
      if (armed.length > 0) staff.army.fight(venture.units, armed, armed[0]); else allAt(staff, venture, prey);
      return true;
    }
    setOffTo(staff, venture, besideTheRoad(staff, [at]) ?? staff.army.front, step);
    enter(venture, 'vanish', step);
    return true;
  },
};

// --- On the back of a worm ---

/** From so far off he sees it come. A worm carries its rider for forty seconds. */
const CALLS_FROM = 30 * T;
/** So long they wait for one, in minutes. */
const WAITS = 1.6;
/** When it has swallowed so much he gets off it: a vehicle counts two and a man one, and more on Hard. An army that stands on the sand would be gone otherwise. */
const ENOUGH = 6;

/** Share of sand between two places: a worm gets round a rock, but not over a ridge. */
function sandBetween(staff: Staff, a: Point, b: Point): number {
  let sand = 0;
  for (let i = 1; i <= 12; i++) if (isSand(staff, { x: a.x + (b.x - a.x) * i / 12, z: a.z + (b.z - a.z) * i / 12 })) sand++;
  return sand / 12;
}

/** What a worm can swallow there, harvesters first. */
function onTheSand(staff: Staff, at: Point, foes: Sighting[]): Sighting | undefined {
  const open = foes.filter(e => e.kind.unit && !e.kind.flies && e.kind.unit.tastyToWorms && isSand(staff, e) && (!isHarvester(e) || staff.army.isPrey(e)));
  return open.filter(e => sandBetween(staff, at, e) > 0.8).sort((a, b) => gap(a, at) / (isHarvester(a) ? 3 : 1) - gap(b, at) / (isHarvester(b) ? 3 : 1))[0];
}

/** A Fedaykin sets his thumper out in the open desert and rides the worm that comes into the other's spice. It can be shot, and rock is safe. */
export const wormRide: VentureKind = {
  name: 'worm', text: 'to call a worm for', from: 12, size: [1, 1],
  wants: staff => isOnArrakis(staff.ctx.activeMapId) ? 2 : 0,
  // One calls it and the other stands by him; only on Hard both do
  crew: () => some(2, 'FRADVFremen'),
  aim(staff) {
    const [spice] = hisFields(staff), place = spice && placeBeside(staff, spice, CALLS_FROM, at => isSand(staff, at) ? sandBetween(staff, at, spice) ** 2 : 0);
    return place && { ...place, name: 'his spice' };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { ctx, hands, army, skill } = staff, { specials, sandwormSystem } = ctx, { memo } = venture;
    if (venture.stage === 'go') {
      if (meets(staff, venture, around(staff, middleOf(staff, venture), 16), step) === 'strong') return turnBack(staff, venture, step, 'slips away');
      if (!goOn(staff, venture, step)) return true;
      enter(venture, 'call', step);
      for (const eid of venture.units.slice(0, skill.ventures.size > 1 ? undefined : 1)) if (canUse(ctx, eid)) use(ctx, eid);
      return true;
    }
    const worms = sandwormSystem.getWorms().filter(worm => worm.kind === 'ridden' && venture.units.includes(worm.rider));
    if (venture.stage === 'call') {
      if (worms.length === 0) return (venture.units.some(eid => specials.calling.has(eid)) && minutesIn(venture, step) < WAITS) || turnBack(staff, venture, step, 'waits for no worm');
      enter(venture, 'ride', step);
      staff.note({ kind: 'special', text: 'rides a worm into the spice', units: worms.length });
    }
    if (worms.length === 0) return turnBack(staff, venture, step, 'leaves the worm');
    army.lend(worms.map(worm => worm.eid)); // it is counted among his units
    const fields = hisFields(staff).slice(0, 3);
    for (const { eid, x, z, eaten } of worms) {
      const prey = onTheSand(staff, { x, z }, around(staff, { x, z }, 22));
      // Or when no way leads to any spice of his any more: the base from which ways are reckoned may be lost meanwhile
      if (eaten >= ENOUGH * skill.ventures.size || fields.length === 0) use(ctx, eid);
      else if (prey) hands.attack([eid], prey.eid);
      else if (MoveTarget.active[eid] !== 1) {
        const to = fields[(memo.fields ?? 0) % fields.length];
        memo.fields = (memo.fields ?? 0) + 1;
        hands.move([eid], to.x, to.z);
      }
    }
    return true;
  },
};
