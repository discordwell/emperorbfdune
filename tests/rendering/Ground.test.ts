import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cliffsOf } from '../../src/rendering/Ground';

type Point = [x: number, y: number, z: number];

/** The light on a cliff for the corners of these triangles: how much of it, how much as on its upper part, and how far the point leans. */
function look(triangles: { is: 'cliff' | 'ramp' | 'floor'; points: [Point, Point, Point]; normal?: Point }[]): { is: string; at: string; cliff: number; upper: number; lean: number }[] {
  const position = new THREE.Float32BufferAttribute(triangles.flatMap(({ points }) => points.flat()), 3);
  // Flat on the plateau at 4 and at the foot, steep between them
  const normal = new THREE.Float32BufferAttribute(triangles.flatMap(({ points, normal }) => points.flatMap(([, y]) => normal ?? (y === 2 ? [1, 0, 0] : [0, 1, 0]))), 3);
  const made = cliffsOf(position, normal, at => triangles[Math.floor(at / 3)].is === 'cliff');
  return triangles.flatMap(({ is, points }, i) => points.map((point, k) => ({ is, at: point.join(), cliff: made[(i * 3 + k) * 3], upper: made[(i * 3 + k) * 3 + 1], lean: made[(i * 3 + k) * 3 + 2] })));
}

describe('The light on a cliff', () => {
  const upper: [Point, Point, Point] = [[0, 4, 0], [2, 2, 0], [0, 4, 2]], lower: [Point, Point, Point] = [[2, 2, 0], [3, 0, 2], [0, 4, 2]];

  it('shows no edge between two of its triangles: in a point that they share it is the same for both', () => {
    const corners = look([{ is: 'cliff', points: upper }, { is: 'cliff', points: lower }, { is: 'cliff', points: [[2, 2, 0], [3, 0, 2], [3, 0, 0]] }]);
    const seen = new Map<string, number>();
    for (const { at, upper } of corners) { expect(seen.get(at) ?? upper, at).toBe(upper); seen.set(at, upper); }
    expect(new Set(seen.values()).size).toBeGreaterThan(1);
  });

  // Where two pieces of an ice wall met their corners lay three hundredths apart, with normals of their own, and dark panes with hard edges stood there
  it('shows no edge where two pieces meet that do not quite touch', () => {
    const beside = lower.map(([x, y, z]) => [x + 0.03, y - 0.03, z]) as [Point, Point, Point];
    const made = look([{ is: 'cliff', points: upper, normal: [0.6, 0.8, 0] }, { is: 'cliff', points: beside, normal: [0.96, 0.28, 0] }]), light = (i: number) => [made[i].upper, made[i].lean];
    expect(light(1)).toEqual(light(3));
    expect(light(2)).toEqual(light(5));
    expect(made[1].lean).toBeGreaterThan(0.2);
    expect(made[1].lean).toBeLessThan(0.72);
  });

  it('fades out where the slope goes on as a ramp, and is whole at the edge of the plateau', () => {
    const corners = look([
      { is: 'cliff', points: upper }, { is: 'ramp', points: [[2, 2, 0], [0, 4, 0], [2, 2, -2]] }, { is: 'floor', points: [[0, 4, 2], [-2, 4, 2], [0, 4, 4]] },
    ]).filter(({ is }) => is === 'cliff');
    expect(corners.map(({ at, cliff }) => [at, cliff])).toEqual([['0,4,0', 0], ['2,2,0', 0], ['0,4,2', 1]]);
  });
});
