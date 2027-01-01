import { expect, it } from 'vitest';
import { edgeOfFree, isFree, middleOfFree, type Box } from '../../src/ui/FreePicture';

/** An upright phone: money and radar above, the panel of what is chosen and the buttons below. */
const PICTURE: Box = { left: 0, top: 0, right: 390, bottom: 844 };
const PANELS: Box[] = [{ left: 264, top: 6, right: 382, bottom: 124 }, { left: 4, top: 520, right: 386, bottom: 656 }, { left: 0, top: 664, right: 390, bottom: 838 }];

/** The yellow arrows of a mission lay on the mentat's face, on the panel and on the Menu button. */
it('an arrow towards a place out of sight stops before every panel and before the edge', () => {
  const middle = middleOfFree(195, PICTURE, PANELS);
  expect(isFree(middle, PICTURE, PANELS)).toBe(true);
  for (let angle = -Math.PI; angle < Math.PI; angle += 0.05) {
    const at = edgeOfFree(middle, angle, 20, PICTURE, PANELS);
    for (const [dx, dy] of [[-19, -19], [19, -19], [-19, 19], [19, 19]]) expect(isFree({ x: at.x + dx, y: at.y + dy }, PICTURE, PANELS), `at ${angle.toFixed(2)}: ${at.x.toFixed()} ${at.y.toFixed()}`).toBe(true);
  }
});
