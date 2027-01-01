/** What the panels leave of the picture of the battle, and where something at its edge can stand without covering one. */
export interface Box { left: number; top: number; right: number; bottom: number }
export interface Spot { x: number; y: number }

const PANELS = ['clock', 'purse', 'minimap-container', 'power-status', 'palace-weapon', 'commands', 'sidebar', 'feed', 'command-mode', 'pip-viewport', 'lower'];

export function panelsNow(): Box[] {
  return PANELS.map(id => document.getElementById(id)?.getBoundingClientRect()).filter(box => box !== undefined && box.width > 0 && box.height > 0) as Box[];
}

const isIn = ({ x, y }: Spot, box: Box): boolean => x > box.left && x < box.right && y > box.top && y < box.bottom;
const wider = ({ left, top, right, bottom }: Box, by: number): Box => ({ left: left - by, top: top - by, right: right + by, bottom: bottom + by });

export const isFree = (spot: Spot, picture: Box, panels: readonly Box[]): boolean => isIn(spot, picture) && !panels.some(box => isIn(spot, box));

/** The middle of the longest free piece above and below `x`. */
export function middleOfFree(x: number, picture: Box, panels: readonly Box[]): Spot {
  const over = panels.filter(box => x > box.left && x < box.right).sort((a, b) => a.top - b.top);
  let from = picture.top, best = { from, to: from };
  for (const { top, bottom } of [...over, { top: picture.bottom, bottom: picture.bottom }]) {
    if (top - from > best.to - best.from) best = { from, to: top };
    from = Math.max(from, bottom);
  }
  return { x, y: (best.from + best.to) / 2 };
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
