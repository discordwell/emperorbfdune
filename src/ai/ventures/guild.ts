/** The Guild, beside whichever house it stands: its tanks need no road. */
import { Health } from '../../core/ECS';
import { use } from '../../simulation/abilities';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import { isUnderGuns } from './Places';
import { far as gap, isHarvester, some } from './slyly';
import { allAt, around, enter, middleOf, minutesIn, type Staff, type Venture, type VentureKind } from './Venture';

const T = TILE_SIZE;
/** So long they shoot before they are gone, in minutes; whoever is hit below this share of his health goes at once. */
const STAYS = 0.4, GOES_BELOW = 0.5;
/** So far from their target they come out, so far around it guards count, and where more than so much stands they do not go. */
const BESIDE = 6 * T, GUARDS = 15 * T, MOST_GUARDS = 1000;

/** They fold space to this place, each to a free spot round it. */
function foldTo({ ctx }: Staff, units: number[], to: Point): void {
  units.forEach((eid, i) => {
    for (let turn = i * 2; turn < i * 2 + 12; turn++) if (use(ctx, eid, { x: to.x + Math.cos(turn) * (2 + turn) * 2, z: to.z + Math.sin(turn) * (2 + turn) * 2 })) return;
  });
}

/** Where nobody stands guard: beside a harvester or a building that no gun covers. */
function openCorner(staff: Staff): (Point & { target: number; name: string }) | null {
  const { sight, army, ctx } = staff;
  let best: (Point & { target: number; name: string }) | null = null, least = MOST_GUARDS;
  for (const known of sight.enemies.values()) {
    if (!army.isPrey(known) && !(known.kind.building && !known.kind.building.wall && !known.kind.armed)) continue;
    const guards = sight.around(known.x, known.z, GUARDS, 1500).filter(e => e.kind.armed).reduce((sum, e) => sum + e.kind.cost, 0) + (isHarvester(known) ? 0 : 200);
    if (guards >= least) continue;
    for (let i = 0; i < 8; i++) {
      const turn = i * Math.PI / 4, at = { x: known.x + Math.cos(turn) * (BESIDE + known.kind.half), z: known.z + Math.sin(turn) * (BESIDE + known.kind.half) };
      if (isUnderGuns(staff, at) || ctx.movement.isBlocked(at.x, at.z)) continue;
      best = { ...at, target: known.eid, name: known.kind.name };
      least = guards;
      break;
    }
  }
  return best;
}

/** One or two tanks are there from one moment to the next, shoot for twenty seconds, and are at home again before somebody has come. */
export const rift: VentureKind = {
  name: 'rift', text: 'through folded space to', from: 7, size: [1, 1], every: 3.5,
  wants: staff => openCorner(staff) ? 2 : 0,
  crew: ({ skill }) => some(Math.max(1, skill.ventures.size), 'GUNIABTank'),
  aim(staff) { const at = openCorner(staff); return at && { ...at, way: [at] }; },
  lead(staff, venture: Venture, step) {
    const { ctx, hands, army, sight } = staff;
    if (venture.stage === 'go') { foldTo(staff, venture.units, venture.goal); enter(venture, 'strike', step); return true; }
    if (venture.units.some(eid => ctx.specials.asleep.has(eid))) return true;
    const at = middleOf(staff, venture), foes = around(staff, at, 14), target = sight.enemies.get(venture.target);
    const isHurt = venture.units.some(eid => Health.current[eid] < Health.max[eid] * GOES_BELOW);
    if (isHurt || foes.length === 0 || minutesIn(venture, step) > STAYS) {
      foldTo(staff, venture.units, army.home);
      staff.note({ kind: 'retreat', text: 'is gone as it came (rift)', units: venture.units.length });
      return false;
    }
    if (target && sight.isVisible(target) && gap(target, at) < 14 * T) allAt(staff, venture, target);
    else hands.attack(venture.units, foes[0].eid);
    return true;
  },
};
