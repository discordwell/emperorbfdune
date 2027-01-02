/** What the panels leave of the picture of the battle, and where something at its edge can stand without covering one. */
export interface Box { left: number; top: number; right: number; bottom: number }
export interface Spot { x: number; y: number }

/** On a phone the menu stands alone, away from the row of its commands */
const PANELS = '#clock, #purse, #minimap-container, #power-status, #palace-weapon, #commands, #commands .menu, #sidebar, #feed, #alerts, #command-mode, #pip-viewport, #lower, #mates';

export function panelsNow(): Box[] {
  return [...document.querySelectorAll(PANELS)].map(panel => panel.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0);
}

/** How many steps to either side it is looked for */
const SIDEWAYS = 5;

const isIn = ({ x, y }: Spot, box: Box): boolean => x > box.left && x < box.right && y > box.top && y < box.bottom;
const wider = ({ left, top, right, bottom }: Box, by: number): Box => ({ left: left - by, top: top - by, right: right + by, bottom: bottom + by });

const meets = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

export const boxAt = ({ x, y }: Spot, halfWidth: number, halfHeight: number): Box => ({ left: x - halfWidth, top: y - halfHeight, right: x + halfWidth, bottom: y + halfHeight });

/** The first of these that covers neither a panel nor what has its place already; without one the first that at least leaves the others alone, or the very first. */
export function firstWithRoom<T extends { boxes: Box[] }>(choices: Iterable<T>, taken: readonly Box[], panels: readonly Box[]): T | undefined {
  const isClear = ({ boxes }: T, of: readonly Box[]): boolean => !boxes.some(box => of.some(other => meets(box, other)));
  let first: T | undefined, apart: T | undefined;
  for (const choice of choices) {
    first ??= choice;
    if (!isClear(choice, taken)) continue;
    if (isClear(choice, panels)) return choice;
    apart ??= choice;
  }
  return apart ?? first;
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

/** The panels beside the right or the lower side fill it from this share of its length on, and reach no further into the picture than this share */
const FILLED = 0.6, COLUMN = 0.45;
/** So many pixels from the side is still beside it */
const BESIDE = 14;

/** The picture without the side bar and the radar, which fill its right side, or its lower one on an upright phone. Lines of text are no edge. */
export function rimOf(picture: Box, panels: readonly Box[]): Box {
  /** How deep the panels at one side reach in, as spans along it, or 0 when they leave much of it free */
  const depthOf = (spans: { deep: number; from: number; to: number }[], across: number, along: number): number => {
    const column = spans.filter(({ deep }) => deep < across * COLUMN).sort((a, b) => a.from - b.from);
    let filled = 0, end = -Infinity;
    for (const { from, to } of column) { filled += Math.max(0, to - Math.max(end, from)); end = Math.max(end, to); }
    return filled >= along * FILLED ? Math.max(...column.map(({ deep }) => deep)) : 0;
  };
  const { left, top, right, bottom } = picture, width = right - left, height = bottom - top;
  return {
    left, top,
    right: right - depthOf(panels.filter(box => box.right > right - BESIDE).map(box => ({ deep: right - box.left, from: box.top, to: box.bottom })), width, height),
    bottom: bottom - depthOf(panels.filter(box => box.bottom > bottom - BESIDE).map(box => ({ deep: bottom - box.top, from: box.left, to: box.right })), height, width),
  };
}

/** Pixels from the edge, beside the room it needs itself, at which something still stands at the edge: below a line of text there */
const DEPTH = 40;
/** Radians from one place at the edge to the next */
const STEP = 0.07;

/**
 * Places at the edge of the picture, the one in this direction first and then the nearest to either side of it. Under a long
 * list of messages an arrow stood in the middle of the fight and took the orders there: it goes round the list now.
 */
export function* spotsAtEdge(from: Spot, angle: number, room: number, picture: Box, panels: readonly Box[]): Generator<Spot & { turn: number }> {
  const rim = rimOf(picture, panels), straight = edgeOfFree(from, angle, room, picture, panels);
  for (let i = 0; i <= 2 * Math.PI / STEP; i++) {
    const turn = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * STEP, { x, y } = edgeOfFree(from, angle + turn, room, picture, panels);
    if (Math.min(x - rim.left, rim.right - x, y - rim.top, rim.bottom - y) <= room + DEPTH) yield { x, y, turn };
  }
  yield { ...straight, turn: 0 };
}
