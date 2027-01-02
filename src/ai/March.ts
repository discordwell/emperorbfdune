import type { Point } from './Ground';
import type { Hands } from './Hands';
import type { Roster } from './Roster';
import { TILE_SIZE } from '../utils/MathUtils';

const T = TILE_SIZE;

/** A group on its way, from point to point. */
export interface March {
  units: number[];
  way: Point[];
  leg: number;
  /** The leg it was last ordered to, -1 when it has to be ordered anew */
  ordered: number;
  /** Step at which this leg began */
  since: number;
}

/** On to the next point of the way, before they stand at the last one. `waits`: nobody runs ahead. `fights`: they stop for whoever comes in the way. */
export function walkOn(march: March, step: number, hands: Hands, roster: Roster, { waits, fights }: { waits: boolean; fights: boolean }): void {
  const at = march.way[march.leg];
  if (!at) return;
  const middle = roster.middle(march.units), last = march.leg === march.way.length - 1;
  if (Math.hypot(middle.x - at.x, middle.z - at.z) < (last ? 7 : 14) * T || step - march.since > (last ? 30 : 60) * 25) {
    const behind = march.units.filter(eid => hands.distance(eid, at.x, at.z) > 18 * T).length;
    if (!waits || behind <= march.units.length * 0.3 || step - march.since > 12 * 25) {
      march.leg = last ? march.way.length : Math.min(march.way.length - 1, march.leg + 2);
      march.since = step;
    }
  }
  const next = march.way[march.leg];
  if (!next || march.ordered === march.leg) return;
  march.ordered = march.leg;
  if (fights) hands.attackMove(march.units, next.x, next.z);
  else hands.move(march.units, next.x, next.z);
}
