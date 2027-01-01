/** Outlines are read from triangles. A small scene stands in for the game's. */
import { describe, expect, it } from 'vitest';
import { readShapes } from '../../src/ui/campaign/ArrakisShapes';

type Node = Parameters<typeof readShapes>[0][number];

/** A square of two triangles, 10 wide, its corners listed twice where the triangles meet as in the game's file */
const SQUARE = [[0, 0], [10, 0], [10, 10], [0, 0], [10, 10], [0, 10]];
const node = (name: string, { at: [x, y] = [0, 0], wide = 1, children = [] as Node[] } = {}): Node => ({
  name, children, matrix: new Float64Array([wide, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1]),
  vertices: new Float32Array(SQUARE.flatMap(([px, py]) => [px, py, 0, 0, 0, 1])), faceCount: 2, faces: new Int32Array([0, 1, 2, -1, 0, 3, 4, 5, -1, 0]),
});

describe('The shapes of the territories', () => {
  it('are the borders of their triangles, moved with the things they hang on, up is up', () => {
    const { territories, bounds } = readShapes([
      node('map', { at: [100, 0], children: [node('F07', { at: [0, 20], wide: 2 })] }), node('F07select'),
    ]);
    expect([...territories.keys()]).toEqual([7]);
    const { outline, centre, room } = territories.get(7)!;
    expect(outline).toHaveLength(4);
    expect(new Set(outline.map(String))).toEqual(new Set(['100,-20', '120,-20', '120,-30', '100,-30']));
    expect(bounds).toEqual({ x: 100, y: -30, width: 20, height: 10 });
    expect(room).toBeCloseTo(5, 0);
    expect(centre[1]).toBeCloseTo(-25, 0);
  });

  it('know the golden angles of the capitals', () => {
    expect(readShapes([node('F01'), node('ATjumparrow'), node('hkjumparrow01')]).capitals).toHaveLength(2);
  });
});
