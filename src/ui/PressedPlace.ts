/** Pixels within which a second press is meant for the same place */
const NEAR = 24;
/** ms after which somebody has seen what stands there now */
const SEEN = 700;

/**
 * A button that somebody has pressed may make room for another one: an upgrade is bought and the next one moves up. A press
 * that finds another button there than the last one, and finds it just arrived, was meant for the one before it.
 */
export class PressedPlace {
  private last: { x: number; y: number; pressed: unknown; shown: unknown; since: number } | null = null;

  /** Somebody presses there what is known as `key`. Does it count? */
  press(x: number, y: number, key: unknown, now: number): boolean {
    if (this.leaves(x, y)) this.last = null;
    this.stands(key, now);
    if (this.last && key !== this.last.pressed && now - this.last.since < SEEN) return false;
    this.last = { x, y, pressed: key, shown: key, since: now };
    return true;
  }

  /** What stands now where he has pressed. */
  stands(key: unknown, now: number): void {
    if (!this.last || this.last.shown === key) return;
    this.last.shown = key;
    this.last.since = now;
  }

  private leaves(x: number, y: number): boolean { return this.last !== null && Math.hypot(x - this.last.x, y - this.last.y) > NEAR; }

  get at(): { x: number; y: number } | null { return this.last; }
}

/** What a button is for, also when it has been drawn anew. */
const keyOf = (at: EventTarget | Element | null): unknown => {
  const button = at instanceof Element ? at.closest('button') : null;
  return button?.dataset.type ?? button?.dataset.act ?? button;
};

/** Watches over all buttons in here. */
export function guardPresses(panels: HTMLElement): void {
  const place = new PressedPlace();
  setInterval(() => { if (place.at) place.stands(keyOf(document.elementFromPoint(place.at.x, place.at.y)), performance.now()); }, 100);
  panels.addEventListener('click', e => {
    // Without a detail it came from the keyboard
    const key = keyOf(e.target);
    if (key && e.detail > 0 && !place.press(e.clientX, e.clientY, key, performance.now())) e.stopPropagation();
  }, true);
}
