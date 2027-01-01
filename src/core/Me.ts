/**
 * Which side the person at this screen leads. Only the picture, the sound and the controls may ask this: the rules must
 * come to the same result on every computer of a battle that several people fight, and each of them sits at another side.
 */
export let PLAYER = 0;

/** Nobody leads a side from this screen: it only watches a battle of others, and sees everything. PLAYER is then a side like any other. */
export let WATCHES = false;

/** Before the battle is set up. */
export function sitAt(side: number, watches = false): void {
  PLAYER = side;
  WATCHES = watches;
}
