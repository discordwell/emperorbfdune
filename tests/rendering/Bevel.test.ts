import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { readXbf } from '../../src/import/formats/xbf';
import { bevelShape } from '../../src/rendering/original/Bevel';
import { finerForms, FLAG_SLANT } from '../../src/rendering/original/Finer';
import { OriginalModel } from '../../src/rendering/original/OriginalModel';
import { roundShape, type Shape } from '../../src/rendering/original/Round';

type Point = [number, number, number];
const STILL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], WIDTH = 0.8;
const apart = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Sides with three corners or more, each as one sees it from outside against the clock in the files' left-handed room. A picture runs over each: a unit of it is ten of the shape. */
function shapeOf(sides: readonly Point[][], partOf: (side: number) => number = () => 0): { shape: Shape; triangles: number[] } {
  const shape: Shape = { positions: [], normals: [], uvs: [], parts: [] }, triangles: number[] = [], known = new Map<string, number>();
  sides.forEach((side, i) => {
    const [a, b, c] = side.map(point => new THREE.Vector3(...point)), out = c.clone().sub(a).cross(b.clone().sub(a)).normalize(), flat = Math.abs(out.x) > 0.9 ? 0 : Math.abs(out.y) > 0.9 ? 1 : 2;
    const corners = side.map(point => {
      const [u, v] = point.filter((_, k) => k !== flat).map(x => x / 10), key = `${partOf(i)} ${point} ${u} ${v}`;
      let corner = known.get(key);
      if (corner === undefined) { known.set(key, corner = shape.positions.length / 3); shape.positions.push(...point); shape.normals.push(...out); shape.uvs.push(u, v); shape.parts.push(partOf(i), 0, 0, 0); }
      return corner;
    });
    for (let k = 1; k < corners.length - 1; k++) triangles.push(corners[0], corners[k], corners[k + 1]);
  });
  return { shape, triangles };
}

/** The sides of a block whose ground plan is this row of places, x and z; without those that are left out. */
function block(plan: readonly [number, number][], low: number, high: number, without: readonly ('floor' | 'roof')[] = []): Point[][] {
  const walls = plan.map(([x, z], i): Point[] => { const [x2, z2] = plan[(i + 1) % plan.length]; return [[x, low, z], [x, high, z], [x2, high, z2], [x2, low, z2]]; });
  const roof = [plan[0], ...plan.slice(1).reverse()].map(([x, z]): Point => [x, high, z]), floor = plan.map(([x, z]): Point => [x, low, z]);
  return [...walls, ...without.includes('roof') ? [] : [roof], ...without.includes('floor') ? [] : [floor]].map(([first, ...rest]) => [first, ...rest.reverse()]);
}
const SQUARE: [number, number][] = [[0, 0], [10, 0], [10, 8], [0, 8]];

const bevelled = ({ shape, triangles }: ReturnType<typeof shapeOf>, width = WIDTH): number[] | null => bevelShape(shape, triangles, [], [], () => ({ matrix: STILL, width }), FLAG_SLANT);
const placeOf = ({ positions }: Shape, corner: number): Point => [positions[corner * 3], positions[corner * 3 + 1], positions[corner * 3 + 2]];

/** Edges with a triangle on one side only, whatever corners the triangles have there. */
function rims(triangles: ArrayLike<number>, placeOf: (corner: number) => Point, partOf: (corner: number) => number = () => 0): { part: number; a: Point; b: Point }[] {
  const cells = new Map<string, { place: Point; name: number }[]>(), edges = new Map<string, { part: number; a: Point; b: Point; sum: number }>();
  let names = 0;
  const nameOf = (place: Point, part: number): number => {
    const [x, y, z] = place.map(Math.floor);
    for (const dx of [0, -1, 1]) for (const dy of [0, -1, 1]) for (const dz of [0, -1, 1]) { const near = cells.get(`${part} ${x + dx} ${y + dy} ${z + dz}`)?.find(each => apart(each.place, place) < 0.006); if (near) return near.name; }
    const key = `${part} ${x} ${y} ${z}`;
    cells.set(key, [...cells.get(key) ?? [], { place, name: names }]);
    return names++;
  };
  for (let i = 0; i < triangles.length; i += 3) {
    const part = partOf(triangles[i]), places = [0, 1, 2].map(k => placeOf(triangles[i + k])), own = places.map(place => nameOf(place, part));
    if (new Set(own).size < 3) continue;
    for (let k = 0; k < 3; k++) {
      const m = (k + 1) % 3, key = own[k] < own[m] ? `${own[k]} ${own[m]}` : `${own[m]} ${own[k]}`, edge = edges.get(key) ?? { part, a: places[k], b: places[m], sum: 0 };
      edge.sum += own[k] < own[m] ? 1 : -1;
      edges.set(key, edge);
    }
  }
  return [...edges.values()].filter(({ sum }) => sum !== 0);
}

describe('A hard edge', () => {
  it('becomes a slant on a box: closed at all corners, nowhere larger, each side lit as a flat one', () => {
    const box = shapeOf(block(SQUARE, 0, 6)), made = bevelled(box)!;
    // Two triangles for each of six sides and twelve edges, and one for each of eight corners
    expect(made.length / 3).toBe(12 + 24 + 8);
    expect(rims(made, corner => placeOf(box.shape, corner))).toEqual([]);
    const isSlant = (i: number): boolean => (box.shape.parts[made[i * 3 + 2] * 4 + 3] & FLAG_SLANT) !== 0;
    for (let i = 0; i < made.length / 3; i++) for (let k = 0; k < 3; k++) {
      const corner = made[i * 3 + k], [x, y, z] = placeOf(box.shape, corner), [nx, ny, nz] = box.shape.normals.slice(corner * 3, corner * 3 + 3);
      expect(Math.min(x, y, z, 10 - x, 6 - y, 8 - z)).toBeGreaterThan(-1e-6);
      expect(Math.max(Math.abs(nx), Math.abs(ny), Math.abs(nz))).toBeCloseTo(1, 5);
      // On a side the picture lies where it lay
      if (!isSlant(i)) { const flat = [nx, ny, nz].findIndex(n => Math.abs(n) > 0.9), [u, v] = [x, y, z].filter((_, axis) => axis !== flat); expect(box.shape.uvs[corner * 2]).toBeCloseTo(u / 10, 5); expect(box.shape.uvs[corner * 2 + 1]).toBeCloseTo(v / 10, 5); }
    }
  });

  it('is left alone where it is an inner one, and the slants above it meet there', () => {
    const angle = shapeOf(block([[0, 0], [12, 0], [12, 5], [5, 5], [5, 12], [0, 12]], 0, 6)), made = bevelled(angle)!;
    expect(rims(made, corner => placeOf(angle.shape, corner))).toEqual([]);
    // Along the inner edge from floor to roof both walls are where they were
    const inner = made.map(corner => placeOf(angle.shape, corner)).filter(([x, , z]) => Math.abs(x - 5) < 1e-3 && Math.abs(z - 5) < 1e-3).map(([, y]) => y);
    expect(Math.min(...inner)).toBeCloseTo(WIDTH, 1);
    expect(Math.max(...inner)).toBeCloseTo(6 - WIDTH, 1);
  });

  it('opens nothing where a shape has no floor: its rim stays in its plane', () => {
    const open = shapeOf(block(SQUARE, 0, 6, ['floor'])), made = bevelled(open)!, rim = rims(made, corner => placeOf(open.shape, corner));
    expect(rim.length).toBe(8);
    expect(rim.every(({ a, b }) => Math.abs(a[1]) < 1e-3 && Math.abs(b[1]) < 1e-3)).toBe(true);
  });

  it('stays as it is on a thin plate, and where a wall of another part ends at it', () => {
    expect(bevelled(shapeOf(block(SQUARE, 0, 0.5)))).toBeNull();
    const low = block(SQUARE, 0, 6), high = block(SQUARE, 6, 12, ['floor']), tower = shapeOf([...low, ...high], side => side < low.length ? 0 : 1), made = bevelled(tower)!;
    const top = made.filter(corner => tower.shape.parts[corner * 4] === 0).map(corner => placeOf(tower.shape, corner)).filter(([, y]) => y > 5.9);
    for (const [x, z] of SQUARE) expect(top.some(place => apart(place, [x, 6, z]) < 1e-3)).toBe(true);
  });
});

describe('A pipe', () => {
  const FRAME = { scaleOf: () => 1, isHeld: () => false };
  /** Long, with so many sides, and lids. `isWrapped`: the picture goes round it; else it begins anew on each side. */
  function pipe(count: number, isWrapped: boolean): ReturnType<typeof shapeOf> {
    const plan = Array.from({ length: count }, (_, i): [number, number] => [3 * Math.cos(2 * Math.PI * i / count), 3 * Math.sin(2 * Math.PI * i / count)]), made = shapeOf(block(plan, 0, 30)), { shape, triangles } = made;
    for (let side = 0; side < count; side++) for (let k = 0; k < 6; k++) {
      // Each wall gets corners of its own, with the light leaning to the lid as in the files
      const old = triangles[side * 6 + k], [x, y, z] = placeOf(shape, old), at = plan.findIndex(([px, pz]) => Math.hypot(px - x, pz - z) < 1e-6), along = (at - side + count) % count;
      const corner = shape.positions.length / 3, out = new THREE.Vector3(x / 3, y > 15 ? 1 : -1, z / 3).normalize();
      shape.positions.push(x, y, z); shape.normals.push(out.x, out.y, out.z); shape.parts.push(0, 0, 0, 0); shape.uvs.push(isWrapped ? (side + along) / count : along, y / 30);
      triangles[side * 6 + k] = corner;
    }
    return made;
  }
  const sidesOf = ({ shape, triangles }: ReturnType<typeof shapeOf>): number => {
    const list = roundShape(shape, [triangles], () => true, FRAME).rounder?.[0] ?? triangles;
    expect(rims(list, corner => placeOf(shape, corner))).toEqual([]);
    return new Set(list.map(corner => placeOf(shape, corner)).filter(([, y]) => Math.abs(y) < 0.1).map(([x, , z]) => Math.round(Math.atan2(z, x) * 1000)).filter(angle => Math.abs(angle) !== 3142 || angle > 0)).size;
  };

  it('of four, five or six sides becomes round if its picture goes round it', () => {
    for (const count of [4, 5, 6]) expect(sidesOf(pipe(count, true)), `${count} sides`).toBeGreaterThanOrEqual(count * 3);
  });

  it('is a box if it has four sides and its picture begins anew on each', () => {
    expect(sidesOf(pipe(4, false))).toBe(4);
  });
});

const FILES = 'extracted/3DDATA0001';
describe.skipIf(!existsSync(FILES))('The slants of the original models', () => {
  it('open no gap and make nothing larger', () => {
    const names = (data: Uint8Array): string[] => Buffer.from(data).toString('latin1').split(/\x00\x00|\x00\x02/).filter(Boolean);
    const gaps: string[] = [], larger: string[] = [];
    let slanted = 0;
    for (const folder of ['Buildings', 'Units']) for (const name of readdirSync(join(FILES, folder)).filter(file => /_h0\.xbf$/i.test(file))) {
      const xbf = readXbf(new Uint8Array(readFileSync(join(FILES, folder, name)))), model = new OriginalModel(name, xbf, names(xbf.textureData));
      const plain = model.plainForm(), { corners, round, rich } = finerForms(plain);
      if (!rich) continue;
      slanted++;
      const both = (name: 'position' | 'part', size: number): THREE.BufferAttribute => new THREE.BufferAttribute(Float32Array.from([...plain.corners[name], ...corners[name]]), size);
      const position = both('position', 3), part = both('part', 4), solid = ([walls, quiet]: readonly (readonly number[])[]): number[] => [...walls, ...quiet], before = solid(round ?? plain.triangles), after = solid(rich), still = new THREE.Matrix4(), point = new THREE.Vector3(), frame = model.clip('Stationary', 'Idle 0')?.start ?? 0;
      const stands = model.nodes.flatMap((node, i) => node.part < 0 ? [] : [model.nodeMatrix(i, frame, new THREE.Matrix4())]).map(stand => Number.isFinite(stand.determinant()) ? stand : still);
      const spotOf = (corner: number): Point => point.fromBufferAttribute(position, corner).applyMatrix4(stands[part.getX(corner)]).toArray();
      const ownPlace = (corner: number): Point => [position.getX(corner), position.getY(corner), position.getZ(corner)];
      const open = (list: number[]) => rims(list, ownPlace, corner => part.getX(corner)).map(({ part: of, a, b }) => ({ of, a: new THREE.Vector3(...a).applyMatrix4(stands[of]), b: new THREE.Vector3(...b).applyMatrix4(stands[of]) }));
      // An open edge may only lie along one that was open before, as far away as a slant is wide at a pointed corner
      const were = open(before).map(({ of, a, b }) => ({ of, line: new THREE.Line3(a, b) })), near = (of: number, place: THREE.Vector3): boolean => were.some(each => each.of === of && each.line.closestPointToPoint(place, true, point).distanceTo(place) < 2.5);
      for (const { of, a, b } of open(after)) if (!near(of, a) || !near(of, b)) gaps.push(`${name} ${[...a, ...b].map(x => x.toFixed(1)).join(' ')}`);
      const box = (list: number[]): THREE.Box3 => list.reduce((out, corner) => out.expandByPoint(point.fromArray(spotOf(corner))), new THREE.Box3());
      if (!box(before).expandByScalar(1.6).containsBox(box(after))) larger.push(name);
    }
    expect(slanted).toBeGreaterThan(250);
    expect(gaps).toEqual([]);
    expect(larger).toEqual([]);
  }, 60000);
});
