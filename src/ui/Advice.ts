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
 * So many times the enemy's own fighters and guns an army must be worth, in money. He stands at home, gets new ones
 * during the fight and shoots at whoever comes first: in trial battles the same worth lost, and double won.
 */
const ADVANTAGE = 2;

/** From 0 to 1, where 1 is enough to win. `enemies` has the worth of each enemy; the strongest counts. */
export function readiness(fighters: number, worth: number, enemies: readonly number[]): number {
  const foe = Math.max(0, ...enemies) * ADVANTAGE;
  return Math.min(1, fighters / ARMY, foe > 0 ? worth / foe : 1);
}

interface Place { x: number; z: number }
const NEAR = 20;
const median = (list: number[]): number => list.sort((a, b) => a - b)[list.length >> 1];
const away = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.z - b.z);

/** Where most of them are: the place of one of them, so that one can stand there. */
export function middleOf<T extends Place>(army: readonly T[]): T | undefined {
  const middle = { x: median(army.map(({ x }) => x)), z: median(army.map(({ z }) => z)) };
  return [...army].sort((a, b) => away(a, middle) - away(b, middle))[0];
}

/** Who comes one after the other dies one after the other. */
export function isGathered(army: readonly Place[]): boolean {
  const middle = middleOf(army);
  return middle !== undefined && army.filter(at => away(at, middle) < NEAR).length >= army.length * 0.8;
}
