import type { FxData } from './FxData';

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
}
