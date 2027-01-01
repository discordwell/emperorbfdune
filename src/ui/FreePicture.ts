/** What the panels leave of the picture of the battle, and where something at its edge can stand without covering one. */
export interface Box { left: number; top: number; right: number; bottom: number }
export interface Spot { x: number; y: number }

const PANELS = ['clock', 'purse', 'minimap-container', 'power-status', 'palace-weapon', 'commands', 'sidebar', 'feed', 'command-mode', 'pip-viewport', 'lower', 'mates'];

export function panelsNow(): Box[] {
  return PANELS.map(id => document.getElementById(id)?.getBoundingClientRect()).filter(box => box !== undefined && box.width > 0 && box.height > 0) as Box[];
}

/** How many steps to either side it is looked for */
const SIDEWAYS = 5;

const isIn = ({ x, y }: Spot, box: Box): boolean => x > box.left && x < box.right && y > box.top && y < box.bottom;
const wider = ({ left, top, right, bottom }: Box, by: number): Box => ({ left: left - by, top: top - by, right: right + by, bottom: bottom + by });

const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

export const boxAt = ({ x, y }: Spot, halfWidth: number, halfHeight: number): Box => ({ left: x - halfWidth, top: y - halfHeight, right: x + halfWidth, bottom: y + halfHeight });

/** The first of these that covers neither a panel nor what has its place already; without one the first that at least leaves the others alone. */
export function firstWithRoom<T extends { boxes: Box[] }>(choices: T[], taken: readonly Box[], panels: readonly Box[]): T {
  const isClear = ({ boxes }: T, of: readonly Box[]): boolean => !boxes.some(box => of.some(other => meets(box, other)));
  const apart = choices.filter(choice => isClear(choice, taken));
  return apart.find(choice => isClear(choice, panels)) ?? apart[0] ?? choices[0];
}

export const isFree = (spot: Spot, picture: Box, panels: readonly Box[]): boolean => isIn(spot, picture) && !panels.some(box => isIn(spot, box));

/** The middle of the longest free piece above and below `x`, `room` pixels away from every panel. Where there is none, a little to the side. */
export function middleOfFree(x: number, picture: Box, panels: readonly Box[], room: number): Spot {
  const inner = wider(picture, -room), boxes = panels.map(box => wider(box, room)).sort((a, b) => a.top - b.top);
  const longest = (at: number): { from: number; to: number } => {
    let from = inner.top, best = { from, to: from };
    for (const { top, bottom } of [...boxes.filter(box => at > box.left && at < box.right), { top: inner.bottom, bottom: inner.bottom }]) {
      if (top - from > best.to - best.from) best = { from, to: top };
      from = Math.max(from, bottom);
    }
    return best;
  };
  const tried = Array.from({ length: 2 * SIDEWAYS + 1 }, (_, i) => x + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 2 * room).filter(at => at > inner.left && at < inner.right);
  const at = tried.find(one => longest(one).to > longest(one).from) ?? x, { from, to } = longest(at);
  return { x: at, y: (from + to) / 2 };
}

/** From a free spot in this direction as far as the edge of the picture or the first panel, `room` pixels before it. */
export function edgeOfFree(from: Spot, angle: number, room: number, picture: Box, panels: readonly Box[]): Spot {
  const dx = Math.cos(angle), dy = Math.sin(angle), inner = wider(picture, -room);
  let far = Math.min(dx > 0 ? (inner.right - from.x) / dx : dx < 0 ? (inner.left - from.x) / dx : Infinity, dy > 0 ? (inner.bottom - from.y) / dy : dy < 0 ? (inner.top - from.y) / dy : Infinity);
  for (const panel of panels) {
    const box = wider(panel, room);
    const [x0, x1] = [(box.left - from.x) / dx, (box.right - from.x) / dx].sort((a, b) => a - b), [y0, y1] = [(box.top - from.y) / dy, (box.bottom - from.y) / dy].sort((a, b) => a - b);
    const enters = Math.max(x0, y0);
    if (enters < Math.min(x1, y1) && Math.min(x1, y1) > 0) far = Math.min(far, enters);
  }
  return { x: from.x + dx * Math.max(0, far), y: from.y + dy * Math.max(0, far) };
}
