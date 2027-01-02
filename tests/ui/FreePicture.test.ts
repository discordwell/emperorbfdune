import { expect, it } from 'vitest';
import { boxAt, edgeOfFree, firstWithRoom, isFree, middleOfFree, rimOf, spotsAtEdge, type Box } from '../../src/ui/FreePicture';

/** An upright phone: money and radar above, the panel of what is chosen and the buttons below. */
const PICTURE: Box = { left: 0, top: 0, right: 390, bottom: 844 };
const PANELS: Box[] = [{ left: 264, top: 6, right: 382, bottom: 124 }, { left: 4, top: 520, right: 386, bottom: 656 }, { left: 0, top: 664, right: 390, bottom: 838 }];

/** The yellow arrows of a mission lay on the mentat's face, on the panel and on the Menu button. */
it('an arrow towards a place out of sight stops before every panel and before the edge', () => {
  const middle = middleOfFree(195, PICTURE, PANELS, 26);
  expect(isFree(middle, PICTURE, PANELS)).toBe(true);
  for (let angle = -Math.PI; angle < Math.PI; angle += 0.05) {
    const at = edgeOfFree(middle, angle, 20, PICTURE, PANELS);
    for (const [dx, dy] of [[-19, -19], [19, -19], [-19, 19], [19, 19]]) expect(isFree({ x: at.x + dx, y: at.y + dy }, PICTURE, PANELS), `at ${angle.toFixed(2)}: ${at.x.toFixed()} ${at.y.toFixed()}`).toBe(true);
  }
});

// "Great Hall: n_ar here": the arrow to one goal lay on the name of another, and a name on the figures beside the radar
it('of several arrows the same way each has room for itself and its name', () => {
  const middle = middleOfFree(195, PICTURE, PANELS, 26), taken: Box[] = [];
  for (let i = 0; i < 4; i++) {
    const choices = [0, 0.15, -0.15, 0.3, -0.3, 0.45, -0.45, 0.6, -0.6].map(turn => {
      const at = edgeOfFree(middle, -2.2 + turn, 26, PICTURE, PANELS);
      return { boxes: [boxAt(at, 19, 19), boxAt({ x: Math.max(64, at.x + 40), y: at.y + 26 }, 60, 10)] };
    });
    const { boxes } = firstWithRoom(choices, taken, PANELS)!;
    for (const box of boxes) for (const other of [...taken, ...PANELS]) expect(box.left < other.right && other.left < box.right && box.top < other.bottom && other.top < box.bottom).toBe(false);
    taken.push(...boxes);
  }
});

// On a phone held sideways the view looks at a point close beside the small picture: every arrow stayed there, one over the other
it('the arrows start where there is room around them', () => {
  const picture: Box = { left: 0, top: 0, right: 844, bottom: 390 }, panels: Box[] = [{ left: 368, top: 6, right: 556, bottom: 148 }, { left: 8, top: 268, right: 408, bottom: 330 }];
  const middle = middleOfFree(365, picture, panels, 26), up = edgeOfFree(middle, -1.5, 26, picture, panels), down = edgeOfFree(middle, 1.5, 26, picture, panels);
  expect(Math.hypot(up.x - down.x, up.y - down.y)).toBeGreaterThan(50);
  for (const { boxes } of [up, down].map(at => ({ boxes: [boxAt(at, 19, 19)] }))) expect(firstWithRoom([{ boxes }], [], panels)!.boxes.some(box => panels.some(panel => box.left < panel.right && panel.left < box.right && box.top < panel.bottom && panel.top < box.bottom))).toBe(false);
});

// Under a list of goals and messages that reached half down the picture an arrow stood over the fight, and two attack orders ended on it
it('an arrow goes round a long list and never stands in the middle of the picture', () => {
  const picture: Box = { left: 0, top: 0, right: 1280, bottom: 720 }, list: Box = { left: 12, top: 50, right: 350, bottom: 335 };
  const panels: Box[] = [list, { left: 1040, top: 0, right: 1280, bottom: 260 }, { left: 965, top: 250, right: 1280, bottom: 720 }, { left: 12, top: 610, right: 240, bottom: 715 }], rim = rimOf(picture, panels);
  expect(rim).toEqual({ left: 0, top: 0, right: 965, bottom: 720 });
  const middle = middleOfFree(510, picture, panels, 26);
  for (let angle = -Math.PI; angle < Math.PI; angle += 0.1) {
    const [{ x, y }] = spotsAtEdge(middle, angle, 26, picture, panels);
    expect(Math.min(x - rim.left, rim.right - x, y - rim.top, rim.bottom - y), `at ${angle.toFixed(1)}: ${x.toFixed()} ${y.toFixed()}`).toBeLessThan(70);
    expect(isFree({ x, y }, picture, panels)).toBe(true);
  }
});
