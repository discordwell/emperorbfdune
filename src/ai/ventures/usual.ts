/** What every house undertakes, each as often as it likes. */
import { Health } from '../../core/ECS';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { MINUTE } from '../Skill';
import { allAt, around, enter, goHome, goOn, left, middleOf, minutesIn, setWay, turnBack, type Staff, type VentureKind } from './Venture';

const T = TILE_SIZE;
const isHarvester = (e: Sighting) => e.kind.name === 'Harvester';

/** A few quick ones come to the edge of his base from a side where nobody was lately, shoot at what stands there alone, and are gone again. */
export const probe: VentureKind = {
  name: 'probe', text: 'to try the edge of', from: 2.2, size: [2, 4],
  wants: () => 1,
  suits: kind => kind.hitsGround && !kind.flies && kind.cost <= 900 && kind.reach[1] === kind.reach[0] ? (kind.speed / 8) ** 2 * Math.sqrt(500 / (kind.cost + 200)) : 0,
  aim({ army, sight, ways }, _units, step) {
    const place = army.enemyPlace(), sides = army.sidesOf(place), weigh = (p: Point) => Math.min(6 * MINUTE, sight.age(p.x, p.z)) / (60 + ways.costTo(p));
    if (sides.length === 0) return null;
    const side = sides.reduce((a, b) => weigh(b) > weigh(a) ? b : a), edge = sight.buildings().filter(b => !b.kind.armed), far = (b: Point) => Math.hypot(b.x - side.x, b.z - side.z);
    const at = edge.length > 0 ? edge.reduce((a, b) => far(b) < far(a) ? b : a) : place;
    return { x: at.x, z: at.z, way: ways.to(side), name: 'his base' };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const at = middleOf(staff, venture), foes = around(staff, at, 16), armed = foes.filter(e => e.kind.armed);
    if (left(staff, venture) < 0.55) return turnBack(staff, venture, step, 'turns back');
    if (foes.length === 0) {
      if (!goOn(staff, venture, step)) return true;
      if (venture.stage === 'go') { enter(venture, 'look', step); staff.hands.attackMove(venture.units, venture.goal.x, venture.goal.z); }
      return minutesIn(venture, step) < 0.7 || turnBack(staff, venture, step, 'has seen enough');
    }
    if (venture.stage !== 'bite') enter(venture, 'bite', step);
    if (minutesIn(venture, step) > 0.6 || (armed.length > 0 && staff.book.odds(staff.roster.combatants(venture.units), armed) < 0.4)) return turnBack(staff, venture, step, 'has seen enough');
    allAt(staff, venture, foes.find(isHarvester) ?? armed.find(e => e.kind.unit) ?? foes[0]);
    return true;
  },
};

/** So long they hold a field. */
const HOLDS = 2.5;

/** Takes a field of spice that lies between the two, with a harvester behind the men: whoever wants it has to come and fight for it. */
export const claim: VentureKind = {
  name: 'claim', text: 'to take', from: 4, size: [3, 6],
  wants: staff => staff.roster.harvesters.length > 1 ? 1.2 : 0.6,
  suits: kind => kind.hitsGround && !kind.flies && kind.cost <= 1300 ? Math.sqrt(kind.cost) / 25 : 0,
  aim(staff) {
    const { ctx, ways, army, sight } = staff, his = army.enemyPlace(), guns = sight.buildings().filter(b => b.kind.armed);
    let best: Point | null = null, bestScore = 0;
    for (const field of ctx.mapMetadata?.spiceFields ?? []) {
      const x = field.x * T, z = field.z * T, cost = ways.costTo({ x, z }) * 2 * T, far = Math.hypot(his.x - x, his.z - z);
      if (cost === Infinity || far < 22 * T || guns.some(gun => Math.hypot(gun.x - x, gun.z - z) < gun.kind.range + 4 * T)) continue;
      // In the middle, rather on his side; nobody fights for what lies behind one's own base
      const score = 1 / (20 * T + Math.abs(far * 1.2 - cost));
      if (cost > 25 * T && score > bestScore) { best = { x, z }; bestScore = score; }
    }
    return best && { ...best, name: 'the spice between them' };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { hands, ctx, roster } = staff, { goal } = venture, at = middleOf(staff, venture), foes = around(staff, at, 18), armed = foes.filter(e => e.kind.armed && e.kind.unit);
    if (left(staff, venture) < 0.4) return turnBack(staff, venture, step, 'gives the field up');
    if (armed.length > 0) { staff.army.fight(venture.units, armed, armed[0]); venture.ordered = -1; return true; }
    const prey = foes.find(isHarvester);
    if (prey) { allAt(staff, venture, prey); venture.ordered = -1; return true; }
    if (!goOn(staff, venture, step, false)) return true;
    if (venture.stage === 'go') {
      enter(venture, 'hold', step);
      const free = roster.harvesters.filter(eid => Health.current[eid] > Health.max[eid] * 0.7);
      if (free.length > 1) ctx.harvestSystem.order(free.reduce((a, b) => hands.distance(b, goal.x, goal.z) < hands.distance(a, goal.x, goal.z) ? b : a), goal.x, goal.z);
    }
    if (minutesIn(venture, step) > HOLDS) return turnBack(staff, venture, step, 'leaves the field');
    hands.attackMove(venture.units.filter(eid => hands.isIdle(eid) && hands.distance(eid, goal.x, goal.z) > 9 * T), goal.x, goal.z);
    return true;
  },
};

/** Three or four look for a harvester, far from the guns of his base, and do not stop before it burns. */
export const hunt: VentureKind = {
  name: 'hunt', text: 'to hunt for', from: 4.5, size: [2, 5],
  wants: ({ sight }) => [...sight.enemies.values()].some(isHarvester) ? 1.3 : 0.7,
  suits: kind => kind.hitsGround && !kind.flies && !kind.infantry && kind.speed >= 8 && kind.cost <= 900 && kind.reach[1] === kind.reach[0] ? (kind.speed / 10) * Math.sqrt(500 / (kind.cost + 200)) : 0,
  aim({ army, ways }, units) {
    const prey = army.quarry(units, known => ways.costTo(known)), at = prey ?? army.hisSpice();
    return at && { x: at.x, z: at.z, target: prey?.eid ?? -1, name: 'harvesters' };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { army, sight } = staff, at = middleOf(staff, venture), foes = around(staff, at, 18), armed = foes.filter(e => e.kind.armed), prey = foes.find(e => army.isPrey(e));
    if (left(staff, venture) < 0.5) return turnBack(staff, venture, step, 'turns back');
    if (armed.length > 0 && staff.book.odds(staff.roster.combatants(venture.units), armed) < (prey ? 0.35 : 0.7)) return turnBack(staff, venture, step, 'finds it guarded');
    if (prey) { if (venture.stage !== 'bite') enter(venture, 'bite', step); allAt(staff, venture, prey); venture.ordered = -1; return minutesIn(venture, step) < 1.5 || turnBack(staff, venture, step, 'ends the hunt'); }
    if (!goOn(staff, venture, step)) return true;
    if (venture.stage !== 'look') enter(venture, 'look', step);
    const next = army.quarry(venture.units, known => Math.hypot(known.x - at.x, known.z - at.z) / (2 * T));
    if (next && next.eid !== venture.target) { venture.target = next.eid; setWay(venture, [at, { x: next.x, z: next.z }], step); return true; }
    if (minutesIn(venture, step) > 0.6) return turnBack(staff, venture, step, 'finds none');
    return sight.enemies.size >= 0;
  },
};
