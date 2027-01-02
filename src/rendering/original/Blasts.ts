import type { Emitter, FxData } from './FxData';

/** The last tick at which an explosion flashes. */
const LAST_FLASH = 3;

/**
 * The makers let the white flash of each explosion off four times, until its eleventh tick, and together they hide the ring and the
 * dome of fire behind one white ball. But the original's program leaves bursts out as soon as it draws fewer than 25 pictures a second,
 * and on all pictures of it an explosion is white at first and has no flash any more when the dome opens. So the first two are kept.
 */
export function tendBlasts({ emitters, events }: FxData): void {
  for (const event of events) if (event.kind === 'emitStop' && event.frame > LAST_FLASH && emitters[event.emitter].texture === '!%Flash') event.frame = LAST_FLASH + 1;
  events.sort((a, b) => a.frame - b.frame);
  for (const emitter of emitters) if (emitter.texture === '!sm' && emitter.mode === 'flat') fadeEvenly(emitter);
}

/** Ticks in which the ring of smoke that runs out from the hit of a Devastator has gone */
const RING_GONE = 22;

/**
 * Its red and green went out in half of its time, and the blue stayed: a thick ring of raw blue lay on the ground after every hit, like
 * a mark of the game's.
 */
function fadeEvenly({ color, colorStep }: Emitter): void {
  for (let c = 0; c < 3; c++) colorStep[c] = -color[c] / RING_GONE;
}
