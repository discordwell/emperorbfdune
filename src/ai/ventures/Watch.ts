/** Who comes for them: when they see him, whether they stand, and who of them goes home. */
import { Health } from '../../core/ECS';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { far as gap } from './slyly';
import { middleOf, type Staff, type Venture } from './Venture';

const T = TILE_SIZE;

/** His men and tanks who are so near that they shoot at us or soon will. */
export const comers = (at: Point, foes: Sighting[]): Sighting[] => foes.filter(e => e.kind.armed && e.kind.unit && gap(e, at) < Math.max(8 * T, e.kind.range + 2 * T));

/** They see him come only after a while, each strength after its own, but sooner than in its base. */
const WATCHFUL = 0.5;

export function isNoticed({ skill }: Staff, { memo }: Venture, comes: boolean, step: number): boolean {
  memo.noticed = comes ? memo.noticed || step : 0;
  return comes && step - memo.noticed >= skill.reaction * WATCHFUL;
}

export const odds = ({ book, roster }: Staff, { units }: Venture, foes: Sighting[]): number => foes.length > 0 ? book.odds(roster.combatants(units), foes) : 99;

/** What they have seen in so many steps and not farther off counts against them on their way, and with such odds they let it come. */
const LATELY = 250, SEES = 20 * T, SURE = 1.4;

/**
 * Before whom they can beat they stop and shoot, and from the others they turn away in time. Whoever is faster than they are and already there has to be
 * fought: a turned back is only shot at.
 */
export function meets(staff: Staff, venture: Venture, foes: Sighting[], step: number): 'nobody' | 'weak' | 'strong' {
  const { roster, book, army, sight } = staff, at = middleOf(staff, venture), close = comers(at, foes);
  const isStrong = odds(staff, venture, sight.around(at.x, at.z, SEES, LATELY).filter(e => e.kind.armed && e.kind.unit)) < SURE;
  const speed = Math.min(...roster.combatants(venture.units).map(({ kind }) => kind.speed)), isCaught = close.some(e => e.kind.speed > speed && gap(e, at) < 10 * T && book.damage(e.kind, book.of(venture.units[0])) > 0);
  if (isNoticed(staff, venture, isStrong, step) && !isCaught) return 'strong';
  if (close.length === 0 || (isStrong && !isCaught)) return 'nobody';
  army.fight(venture.units, close, close[0]);
  venture.ordered = -1;
  return 'weak';
}

/** Whoever is badly hit leaves the others and goes home. */
export function sendWoundedHome({ hands, army }: Staff, venture: Venture): void {
  const hurt = venture.units.filter(eid => Health.current[eid] < Health.max[eid] * 0.35);
  if (hurt.length === 0 || hurt.length === venture.units.length) return;
  venture.units = venture.units.filter(eid => !hurt.includes(eid));
  army.giveBack(hurt);
  hands.move(hurt, army.home.x, army.home.z);
}
