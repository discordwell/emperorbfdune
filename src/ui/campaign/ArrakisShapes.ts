/**
 * The shapes of the 33 territories as the original drew them, read from the
 * map scene in the player's own copy. Up is up: y grows downwards as on a page.
 */
import { openFile } from '../../import/files';
import { readXbf, type XbfNode } from '../../import/formats/xbf';

export type Point = readonly [number, number];

export interface TerritoryShape {
  id: number;
  outline: Point[];
  /** The point deepest inside: room for a sign or a name */
  centre: Point;
  /** How far `centre` is from the nearest border */
  room: number;
}

export interface ArrakisShapes {
  territories: Map<number, TerritoryShape>;
  /** The golden angles around the three capitals */
  capitals: Point[][];
  bounds: { x: number; y: number; width: number; height: number };
}

const SCENE = '/extracted/UI0001/FRONTEND/CAMPAIGN.XBF';
let loading: Promise<ArrakisShapes> | null = null;

export function loadArrakisShapes(): Promise<ArrakisShapes> {
  loading ??= openFile(SCENE).then(file => {
    if (!file) throw new Error('The map of Arrakis is missing');
    return readShapes(readXbf(file).nodes);
  });
  return loading;
}

export function readShapes(nodes: readonly Pick<XbfNode, 'name' | 'matrix' | 'children' | 'vertices' | 'faces' | 'faceCount'>[]): ArrakisShapes {
  const territories = new Map<number, TerritoryShape>();
  const capitals: Point[][] = [];
  const visit = (node: (typeof nodes)[number], parent: Matrix) => {
    const world = multiply(parent, node.matrix);
    if (node.faceCount > 0) {
      const territory = /^F(\d\d)$/.exec(node.name);
      if (territory) {
        const id = Number(territory[1]);
        const outline = borderLines(node, world)[0];
        territories.set(id, { id, outline, ...deepestPoint(outline) });
      } else if (/jumparrow/i.test(node.name)) {
        capitals.push(...borderLines(node, world));
      }
    }
    for (const child of node.children) visit(child, world);
  };
  for (const node of nodes) visit(node, IDENTITY);

  const all = [...territories.values()].flatMap(t => t.outline).concat(capitals.flat());
  const x = Math.min(...all.map(p => p[0])), y = Math.min(...all.map(p => p[1]));
  return {
    territories, capitals,
    bounds: { x, y, width: Math.max(...all.map(p => p[0])) - x, height: Math.max(...all.map(p => p[1])) - y },
  };
}

/** Edges that belong to one triangle only, joined into closed lines, the longest first. */
function borderLines({ vertices, faces, faceCount }: Pick<XbfNode, 'vertices' | 'faces' | 'faceCount'>, world: Matrix): Point[][] {
  const next = new Map<string, string>();
  const edges = new Set<string>();
  const points = new Map<string, Point>();
  const corner = (index: number): string => {
    const [x, y, z] = vertices.subarray(index * 6, index * 6 + 3);
    const point: Point = [
      round(world[0] * x + world[4] * y + world[8] * z + world[12]),
      round(-(world[1] * x + world[5] * y + world[9] * z + world[13])),
    ];
    points.set(point.join(), point);
    return point.join();
  };
  for (let face = 0; face < faceCount; face++) {
    const [a, b, c] = [...faces.subarray(face * 5, face * 5 + 3)].map(corner);
    if (a === b || b === c || c === a) continue;
    for (const [from, to] of [[a, b], [b, c], [c, a]]) edges.add(`${from}>${to}`);
  }
  for (const edge of edges) {
    const [from, to] = edge.split('>');
    if (!edges.has(`${to}>${from}`)) next.set(from, to);
  }
  const lines: Point[][] = [];
  while (next.size) {
    const line: Point[] = [];
    let at: string | undefined = next.keys().next().value;
    while (at !== undefined && next.has(at)) {
      line.push(points.get(at)!);
      const to: string = next.get(at)!;
      next.delete(at);
      at = to;
    }
    if (line.length > 2) lines.push(line);
  }
  return lines.sort((a, b) => b.length - a.length);
}

function deepestPoint(outline: Point[]): { centre: Point; room: number } {
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1]);
  let [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let best: { centre: Point; room: number } = { centre: [(left + right) / 2, (top + bottom) / 2], room: -Infinity };
  for (let pass = 0; pass < 3; pass++) {
    const stepX = (right - left) / 24, stepY = (bottom - top) / 24;
    for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) {
      const point: Point = [left + i * stepX, top + j * stepY];
      const room = inside(point, outline) ? distanceToBorder(point, outline) : -Infinity;
      if (room > best.room) best = { centre: point, room };
    }
    const [x, y] = best.centre;
    [left, right, top, bottom] = [x - stepX, x + stepX, y - stepY, y + stepY];
  }
  return best;
}

function inside([x, y]: Point, outline: Point[]): boolean {
  let odd = false;
  outline.forEach(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
  });
  return odd;
}

function distanceToBorder([x, y]: Point, outline: Point[]): number {
  return Math.min(...outline.map(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length];
    const [dx, dy] = [bx - ax, by - ay];
    const along = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - ax - along * dx, y - ay - along * dy);
  }));
}

/** Column by column */
type Matrix = ArrayLike<number>;
const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function multiply(a: Matrix, b: Matrix): Matrix {
  return Array.from({ length: 16 }, (_, i) => {
    const row = i % 4, column = i - row;
    return a[row] * b[column] + a[row + 4] * b[column + 1] + a[row + 8] * b[column + 2] + a[row + 12] * b[column + 3];
  });
}

function round(value: number): number {
  return Math.round(value * 4) / 4;
}
