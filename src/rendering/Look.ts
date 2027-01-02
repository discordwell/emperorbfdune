/**
 * How the battlefield looks. "Original" is the game's own look, point for point. "Sharp" is the same picture, cleaner: rounder
 * shapes, finer pictures, soft shadows. "Rich" goes further: a low warm sun and cool shade, form in the ground, air with dust in it.
 * All of it is made in this browser out of the player's own files. Every shader reads the same numbers, so one can change over
 * while a battle runs.
 */
export type Look = 'original' | 'sharp' | 'rich';

/** From 0, nothing of it, to 1, as much as was found right; more is allowed. THIS TABLE is the place to take something back or to go further. */
interface Strength {
  /** Everything that only cleans the picture */
  better: number;
  /** The sun lower and warmer, the shade cooler and clearer; by night cold light and warm lamps */
  sun: number;
  /** Light that comes back from sunny ground onto walls */
  bounce: number;
  /** Dark corners: feet of walls, and where things stand close */
  nooks: number;
  /** A light edge on units towards the sun */
  edge: number;
  /** Light around what is really bright, and the last touch to the colours */
  glow: number;
  /** Form in rock and sand that catches the light */
  relief: number;
  /** Dust, veils of sand, heat, smoke with light in it */
  air: number;
}

const STRENGTHS: Record<Look, Strength> = {
  original: { better: 0, sun: 0, bounce: 0, nooks: 0, edge: 0, glow: 0, relief: 0, air: 0 },
  sharp: { better: 1, sun: 0.25, bounce: 0.35, nooks: 0.4, edge: 0.25, glow: 0, relief: 0, air: 0 },
  rich: { better: 1, sun: 1, bounce: 1, nooks: 1, edge: 1, glow: 1, relief: 1, air: 1 },
};

/** In the order in which the key goes through them. */
export const LOOKS: readonly { value: Look; label: string }[] = [{ value: 'original', label: 'Original' }, { value: 'sharp', label: 'Sharp' }, { value: 'rich', label: 'Rich' }];

const KEY = 'ebfd_look';
const FIRST: Look = 'rich';

/** As it was left the last time. Where there is no page, as in a worker, nobody looks. */
export function readLook(): Look {
  const kept = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
  return LOOKS.find(({ value }) => value === kept)?.value ?? FIRST;
}

// Known before there is a battle: the ground of the next one is made in the menu already
let now = readLook();
const uniforms = Object.fromEntries(Object.entries(STRENGTHS[now]).map(([name, value]) => [name, { value }])) as Record<keyof Strength, { value: number }>;
/** For shaders: the numbers of the look that is on. `fine` says how much of it this machine draws: 0 what costs next to nothing, 1 and 2 more. */
export const look = { ...uniforms, fine: { value: 2 } };

const listeners = new Set<(now: Look) => void>();
/** False on a machine that has no time for the form of the ground */
let hasForm = true;

export const lookNow = (): Look => now;
export const isOriginal = (): boolean => now === 'original';

function take(next: Look): void {
  now = next;
  for (const [name, value] of Object.entries(STRENGTHS[next])) uniforms[name as keyof Strength].value = value;
  if (!hasForm) uniforms.relief.value = 0;
  for (const tell of listeners) tell(next);
}

/** Has this look a form of the ground that a slow machine could do without? */
export const wantsForm = (): boolean => STRENGTHS[now].relief > 0;

/** What this machine draws of the look, see Quality.ts. */
export function drawWith(fine: number, isFormed: boolean): void {
  look.fine.value = fine;
  hasForm = isFormed;
  uniforms.relief.value = isFormed ? STRENGTHS[now].relief : 0;
}

export function setLook(next: Look): void {
  localStorage.setItem(KEY, next);
  take(next);
}

/** For what is not drawn by a shader: another geometry, a picture on a button, the map's sun. */
export function onLook(tell: (now: Look) => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

/** Asked once more before the first picture: another window of the browser may have changed it. */
export function beginLook(): void { take(readLook()); }
