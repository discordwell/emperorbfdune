import { describe, expect, it } from 'vitest';
import { PressedPlace } from '../../src/ui/PressedPlace';

/** An upgrade was bought, its button went, and a second click on the same spot bought the next upgrade for 1,200. */
describe('a press where another button has just moved up', () => {
  it('does not count: neither the second of a double click nor one some seconds later, when the button has just come', () => {
    const place = new PressedPlace();
    expect(place.press(100, 100, 'up:Barracks', 0)).toBe(true);
    expect(place.press(101, 100, 'up:Factory', 200)).toBe(false);

    const later = new PressedPlace();
    later.press(100, 100, 'up:Barracks', 0);
    later.stands('up:Factory', 6000);
    expect(later.press(100, 100, 'up:Factory', 6300)).toBe(false);
  });

  it('counts once it could be seen', () => {
    const place = new PressedPlace();
    place.press(100, 100, 'up:Barracks', 0);
    place.stands('up:Factory', 6000);
    expect(place.press(100, 100, 'up:Factory', 7000)).toBe(true);
  });

  it('counts on the same button as often as one likes, and at any other place at once', () => {
    const place = new PressedPlace();
    for (const now of [0, 90, 180, 270]) expect(place.press(100, 100, 'Infantry', now)).toBe(true);
    expect(place.press(180, 100, 'Sniper', 300)).toBe(true);
  });
});
