/** What a beginner is told, as plain rules: the line at the top left (FirstSteps) puts them into words. */

interface Ordered { typeName: string; progress: number }
export type Construction =
  | { kind: 'inHand' | 'ready'; type: string }
  /** `then`: the one that is wanted waits behind it. */
  | { kind: 'building'; type: string; progress: number; then?: string };

/** What comes before every other step: a building in the hand, then one that waits for its place, whichever it is. */
export function toPlace(inHand: string | undefined, shelf: readonly string[]): Construction | null {
  if (inHand !== undefined) return { kind: 'inHand', type: inHand };
  return shelf.length ? { kind: 'ready', type: shelf[0] } : null;
}

/** How far it is, when it has been ordered. Only the first in the line is being built. */
export function inQueue(wanted: string, queue: readonly Ordered[]): Construction | null {
  const [first] = queue;
  if (!first || !queue.some(({ typeName }) => typeName === wanted)) return null;
  return { kind: 'building', type: first.typeName, progress: first.progress, ...(first.typeName === wanted ? {} : { then: wanted }) };
}

/** So many fighters make an army at all. */
export const ARMY = 10;
/**
 * So much better than even the fight must look (Book.odds). The enemy stands at home, gets new men during the fight and
 * shoots at whoever comes first.
 */
const ADVANTAGE = 2;

/** From 0 to 1, where 1 is enough to win. */
export function readiness(fighters: number, odds: number): number {
  return Math.min(1, fighters / ARMY, odds / ADVANTAGE);
}

interface Place { x: number; z: number }
const NEAR = 20;
const median = (list: Float64Array): number => list.sort()[list.length >> 1];
const away = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Where most of them are: the place of one of them, so that one can stand there. */
export function middleOf<T extends Place>(army: readonly T[]): T | undefined {
  const middle = { x: median(Float64Array.from(army, ({ x }) => x)), z: median(Float64Array.from(army, ({ z }) => z)) };
  let nearest: T | undefined, gap = Infinity;
  for (const one of army) { const far = away(one, middle); if (far < gap) { gap = far; nearest = one; } }
  return nearest;
}

/** Who comes one after the other dies one after the other. */
export function isGathered(army: readonly Place[]): boolean {
  const middle = middleOf(army);
  return middle !== undefined && army.filter(at => away(at, middle) < NEAR).length >= army.length * 0.8;
}
