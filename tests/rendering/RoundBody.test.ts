import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { readXbf, type ShapeMovement } from '../../src/import/formats/xbf';
import { finerForms } from '../../src/rendering/original/Finer';
import { noLarger } from '../../src/rendering/original/Larger';
import { OriginalModel, rangeIn, type Form } from '../../src/rendering/original/OriginalModel';
import { roundBodies, roundBody } from '../../src/rendering/original/RoundBody';

type Point = [number, number, number];
const SCALE = 6, UNIT = 2 ** SCALE;

/** A sleeve with four sides and three rings, open at both ends, once for each of these ways to hold it. */
function sleeve(...ways: ((point: Point) => Point)[]): { shape: ShapeMovement; faces: number[] } {
  const places = [0, 8, 16].flatMap(y => [[3, y, 3], [-3, y, 3], [-3, y, -3], [3, y, -3]] as Point[]), faces: number[] = [];
  for (let ring = 0; ring < 2; ring++) for (let k = 0; k < 4; k++) {
    const a = ring * 4 + k, b = ring * 4 + (k + 1) % 4;
    faces.push(a, b, a + 4, b, b + 4, a + 4);
  }
  const shapes = Int16Array.from(ways.flatMap(way => places.flatMap(place => [...way(place).map(x => Math.round(x * UNIT)), 0])));
  return { shape: { frameCount: ways.length, keys: Uint32Array.from(ways.keys()), scale: SCALE, vertexCount: places.length, shapes, frames: null }, faces };
}

const pointAt = (shapes: Int16Array, index: number): Point => [shapes[index * 4], shapes[index * 4 + 1], shapes[index * 4 + 2]];
const apart = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The ends of edges that belong to one triangle only. */
function rims(triangles: readonly number[]): [number, number][] {
  const sides = new Map<string, [number, number][]>();
  for (let i = 0; i < triangles.length; i += 3) for (let k = 0; k < 3; k++) {
    const side: [number, number] = [triangles[i + k], triangles[i + (k + 1) % 3]], key = [...side].sort((a, b) => a - b).join(' ');
    sides.set(key, [...sides.get(key) ?? [], side]);
  }
  return [...sides.values()].flatMap(list => list.length === 1 ? list : []);
}

describe('A body that bends', () => {
  const lie = ([x, y, z]: Point): Point => [y, -x, z];
  const { shape, faces } = sleeve(place => place, lie), body = roundBody(shape, faces, UNIT)!;
  const count = shape.vertexCount, corners = Array.from({ length: count }, (_, i) => i);
  const made = { positions: corners.flatMap(() => [0, 0, 0]), normals: corners.flatMap(() => [0, 0, 0]), uvs: corners.flatMap(() => [0, 0]), parts: corners.flatMap(i => [0, 0, i, 0]) };
  const [triangles] = roundBodies(made, [faces], new Map([[0, body]])), places = triangles.map(corner => made.parts[corner * 4 + 2]);

  it('becomes round across and stays as long as it was', () => {
    const ring = [...new Set(places)].map(place => pointAt(body.shapes, place)).filter(([, y]) => Math.abs(y - 8 * UNIT) < UNIT / 2).map(([x, , z]) => Math.hypot(x, z) / UNIT);
    expect(ring.length).toBeGreaterThanOrEqual(8);
    // Of the square the corners were 4.24 from the middle and the sides 3
    expect(Math.max(...ring) / Math.min(...ring)).toBeLessThan(1.15);
    const heights = places.map(place => body.shapes[place * 4 + 1] / UNIT);
    expect(Math.max(...heights) - Math.min(...heights)).toBeCloseTo(16, 0);
  });

  it('keeps its roundness however it is held, and the old shapes as they were', () => {
    for (const place of new Set(places)) expect(apart(pointAt(body.shapes, body.stride + place), lie(pointAt(body.shapes, place)))).toBeLessThan(2);
    for (const key of [0, 1]) expect(body.shapes.slice(key * body.stride * 4, (key * body.stride + count) * 4)).toEqual(shape.shapes.slice(key * count * 4, (key + 1) * count * 4));
  });

  it('has no gap: what was closed is closed', () => {
    const open = rims(places).flat().map(place => pointAt(body.shapes, place)[1] / UNIT);
    expect(open.length).toBeGreaterThan(0);
    expect(open.every(y => Math.min(Math.abs(y), Math.abs(y - 16)) < 0.5)).toBe(true);
  });
});

const UNITS = 'extracted/3DDATA0001/Units';
describe.skipIf(!existsSync(UNITS))('The soldiers of the game', () => {
  it('stand on the ground as before and get no larger, and are closed wherever they were', () => {
    for (const name of ['at_inf_h0', 'at_sniper_h0', 'hk_flamer_h0', 'hk_trooper_h0', 'or_chemical_h0', 'or_mortar_h0']) {
      const file = readdirSync(UNITS).find(each => each.toLowerCase().startsWith(name))!, xbf = readXbf(new Uint8Array(readFileSync(join(UNITS, file))));
      const soldier = new OriginalModel(name, xbf, Buffer.from(xbf.textureData).toString('latin1').split(/\x00\x00|\x00\x02/).filter(Boolean));
      const count = soldier.textureNames.length;
      soldier.wear({ pictures: { value: null! }, layers: [...Array(count).keys()], holes: Array<boolean>(count).fill(false), larger: { ...noLarger } });
      soldier.takeFiner(finerForms(soldier.plainForm()));
      const parts = [...soldier.geometry.getAttribute('part').array, ...soldier.finer!.corners.part], body = soldier.nodes.find(node => (node.source.shape?.vertexCount ?? 0) > 40 && node.part >= 0)!;
      const shapes = soldier.shapes!.image.data as unknown as Int16Array, movement = soldier.movement.image.data as unknown as Float32Array;
      const placesOf = (form: Form): number[] => { const { start, count } = rangeIn(form, 'quiet', 'holedQuiet'); return [...form.index.subarray(start, start + count)].filter(corner => parts[corner * 4] === body.part).map(corner => parts[corner * 4 + 2]); };
      const plain = placesOf(soldier.plain), round = placesOf(soldier.finer!.round);
      expect(round.length, name).toBeGreaterThan(plain.length * 1.5);

      // Each open edge runs between two old corners, cut or not: one that is cut on one side only would be a gap, and add ends
      const first = body.source.shape!.vertexCount, ends = rims(round).flat().filter(place => place < first * 2);
      expect(ends.length, name).toBe(rims(plain).length * 2);

      for (const clip of ['Stationary', 'Move', 'Fire 0'].map(each => soldier.clip(each)!)) for (let frame = clip.start; frame <= clip.end; frame += 5) {
        const row = (frame * soldier.partCount + body.part) * soldier.texels * 4, [from, , , form] = movement.subarray(row + 12);
        // In units of the model: a soldier is some 35 high
        const stand = (places: number[]): Point[] => [...new Set(places)].map(place => {
          const [x, y, z] = pointAt(shapes, from + place);
          return [0, 4, 8].map(at => { const [a, b, c, d] = movement.subarray(row + at); return (a * x + b * y + c * z) * (form - 1) + d; }) as Point;
        });
        const old = stand(plain), now = stand(round), lowest = (points: Point[]): number => Math.min(...points.map(([, y]) => y));
        expect(Math.abs(lowest(now) - lowest(old)), `${name} ${clip.name} ${frame}`).toBeLessThan(0.45);
        // How wide he is on average, seen from all round
        const wide = (points: Point[]): number => Array.from({ length: 16 }, (_, i) => i * Math.PI / 16).reduce((sum, turn) => {
          const across = points.map(([x, , z]) => x * Math.cos(turn) + z * Math.sin(turn));
          return sum + Math.max(...across) - Math.min(...across);
        }, 0);
        expect(wide(now) / wide(old), `${name} ${clip.name} ${frame}`).toBeLessThan(1.02);
        expect(wide(now) / wide(old), `${name} ${clip.name} ${frame}`).toBeGreaterThan(0.95);
      }
    }
  });
});
