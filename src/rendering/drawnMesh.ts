import * as THREE from 'three';
import { TILE_SIZE } from '../utils/MathUtils';
import { FINE, WALL, roughness, type DrawnGround } from './drawnShape';

/** What lies on a tile of a drawn map, as the shader mixes it; sand is what is left over */
export type Cover = [rock: number, cliff: number, stones: number, dust: number];

/** So far along its edge a corner goes towards the middle of its neighbours: a line that the tiles draw in steps becomes a bend. */
const ROUNDING = 0.5, ROUNDS = 3;

/**
 * The ground of a drawn map. Sand, rock and cliffs have points of their own where they meet, so that the edge between them
 * is sharp in the light, while the pictures on both sides pass into each other (Ground.ts).
 */
export function drawnMesh(ground: DrawnGround, shape: Float32Array, coverOf: (tile: number) => Cover): THREE.BufferGeometry {
  const { width, height, kinds } = ground, across = width * FINE + 1, down = height * FINE + 1;
  const [shiftX, shiftZ] = roundEdges(ground);

  // What the tiles round each point have on average
  const mix = new Float32Array(across * down * 4), met = new Uint8Array(across * down);
  for (let tz = 0; tz < height; tz++) for (let tx = 0; tx < width; tx++) {
    const cover = coverOf(tz * width + tx);
    for (let dz = 0; dz <= FINE; dz++) for (let dx = 0; dx <= FINE; dx++) {
      const i = (tz * FINE + dz) * across + tx * FINE + dx;
      met[i]++;
      for (let k = 0; k < 4; k++) mix[i * 4 + k] += cover[k];
    }
  }

  const points = new Int32Array(across * down * 3).fill(-1), places: number[] = [], indices = new Uint32Array((down - 1) * (across - 1) * 6);
  const pointOf = (kind: number, i: number): number => {
    const key = kind * across * down + i;
    if (points[key] < 0) points[key] = places.push(i) - 1;
    return points[key];
  };
  for (let z = 0, at = 0; z < down - 1; z++) for (let x = 0; x < across - 1; x++, at += 6) {
    const kind = kinds[Math.floor(z / FINE) * width + Math.floor(x / FINE)], i = z * across + x;
    const a = pointOf(kind, i), b = pointOf(kind, i + 1), c = pointOf(kind, i + across), d = pointOf(kind, i + across + 1);
    // Along the flatter of the two ways through the square
    const isStraight = Math.abs(shape[i] - shape[i + across + 1]) < Math.abs(shape[i + 1] - shape[i + across]);
    indices[at] = a; indices[at + 1] = c; indices[at + 2] = isStraight ? d : b;
    indices[at + 3] = isStraight ? a : b; indices[at + 4] = isStraight ? d : c; indices[at + 5] = isStraight ? b : d;
  }

  const position = new Float32Array(places.length * 3), cover = new Float32Array(places.length * 4);
  places.forEach((i, at) => {
    const x = i % across, z = Math.floor(i / across);
    position[at * 3] = (x / FINE + shiftX[i]) * TILE_SIZE;
    position[at * 3 + 1] = shape[i];
    position[at * 3 + 2] = (z / FINE + shiftZ[i]) * TILE_SIZE;
    for (let k = 0; k < 4; k++) cover[at * 4 + k] = mix[i * 4 + k] / met[i];
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('cover', new THREE.BufferAttribute(cover, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  return geometry;
}

/** How far each point leaves its place, in tiles. Only those on an edge between two kinds of ground do. */
function roundEdges({ width, height, kinds }: DrawnGround): [Float32Array, Float32Array] {
  const across = width * FINE + 1, down = height * FINE + 1, shiftX = new Float32Array(across * down), shiftZ = new Float32Array(across * down);
  const kindAt = (x: number, z: number): number => kinds[Math.floor(z / FINE) * width + Math.floor(x / FINE)];
  const neighbours = new Map<number, number[]>();
  const join = (a: number, b: number): void => { for (const [one, other] of [[a, b], [b, a]]) neighbours.set(one, [...neighbours.get(one) ?? [], other]); };
  for (let z = 1; z < down - 1; z++) for (let x = 1; x < across - 1; x++) {
    const i = z * across + x, kind = kindAt(x, z);
    if (kind !== kindAt(x, z - 1)) join(i, i + 1);
    if (kind !== kindAt(x - 1, z)) join(i, i + across);
  }
  for (let round = 0; round < ROUNDS; round++) {
    const before = [shiftX.slice(), shiftZ.slice()];
    for (const [i, others] of neighbours) {
      if (others.length !== 2) continue; // where three meet, and at the rim of the map
      const toX = others.reduce((sum, at) => sum + at % across - i % across + before[0][at] * FINE, 0) / 2 / FINE;
      const toZ = others.reduce((sum, at) => sum + Math.floor(at / across) - Math.floor(i / across) + before[1][at] * FINE, 0) / 2 / FINE;
      shiftX[i] = before[0][i] + (toX - before[0][i]) * ROUNDING;
      shiftZ[i] = before[1][i] + (toZ - before[1][i]) * ROUNDING;
    }
  }
  // Nothing in nature stands in rows: the points inside a wall too
  for (let z = 1; z < down - 1; z++) for (let x = 1; x < across - 1; x++) {
    const i = z * across + x;
    if (kindAt(x, z) !== WALL || kindAt(x - 1, z) !== WALL || kindAt(x, z - 1) !== WALL || kindAt(x - 1, z - 1) !== WALL) continue;
    shiftX[i] = roughness(x, z + 7919) * 0.2 / FINE;
    shiftZ[i] = roughness(x + 104729, z) * 0.2 / FINE;
  }
  return [shiftX, shiftZ];
}

/** How many points to the side of a tile the shade has */
export const SHADE = 2;
/** The sun goes down so many world units on each step across the ground */
const STEPS = 24;

/** Where the ground itself keeps the sun away: 255 in full shade, for (width * SHADE) * (height * SHADE) points. */
export function shadeOf({ width, height }: DrawnGround, shape: Float32Array, sun: THREE.Vector3): Uint8Array<ArrayBuffer> {
  const across = width * FINE + 1, down = height * FINE + 1, wide = width * SHADE, high = height * SHADE, shade = new Uint8Array(wide * high);
  const heightAt = (x: number, z: number): number => {
    const tx = Math.min(across - 1.001, Math.max(0, x)), tz = Math.min(down - 1.001, Math.max(0, z)), x0 = Math.floor(tx), z0 = Math.floor(tz), i = z0 * across + x0, fx = tx - x0, fz = tz - z0;
    return (shape[i] * (1 - fx) + shape[i + 1] * fx) * (1 - fz) + (shape[i + across] * (1 - fx) + shape[i + across + 1] * fx) * fz;
  };
  const flat = Math.hypot(sun.x, sun.z), stepX = sun.x / flat, stepZ = sun.z / flat, rise = sun.y / flat * TILE_SIZE / FINE;
  for (let z = 0, i = 0; z < high; z++) for (let x = 0; x < wide; x++, i++) {
    const px = (x + 0.5) * FINE / SHADE, pz = (z + 0.5) * FINE / SHADE, from = heightAt(px, pz);
    let most = 0;
    for (let step = 1; step <= STEPS; step++) most = Math.max(most, heightAt(px + stepX * step, pz + stepZ * step) - from - rise * step);
    shade[i] = Math.min(255, most * 160);
  }
  return shade;
}
