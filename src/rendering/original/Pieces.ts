import * as THREE from 'three';

/**
 * Parts whose name holds a '%' are loose: when a building or a machine blows up, each of them flies off by itself. How,
 * stands in no file but in the original's program; the numbers here are from there, in model units and ticks.
 */
export const isLoose = (name: string): boolean => name.includes('%') && !name.includes('#');

/** The longest that a piece is seen. */
export const PIECES_FLY = 30;
const LEAST = 10;
const SPEED = { least: 12, most: 50 };
const TILT = 50, GRAVITY = 2, DRAG = 0.07;
const DEGREE = Math.PI / 180;

/** How hard it is thrown, and how fast it turns about two of its axes. */
export interface Throw { force: number; spin: readonly [number, number] }
/** Parts of a model are heavier than the scraps that every blast throws up (Debris in rules.txt). */
const PART: Throw = { force: 0.6, spin: [0.7, 0.25] };
const SCRAP: Throw = { force: 1, spin: [1, 1] };

/** Where a piece is at each tick after the blast: how it has turned round its own middle, and how far it has gone. */
export interface Flight { life: number; turns: THREE.Matrix4[]; ways: THREE.Vector3[] }

const either = (): number => (2 + Math.floor(Math.random() * 8)) * (Math.random() < 0.5 ? -1 : 1);

/** height: of its middle over the ground, where it stops. */
export function throwPiece(height: number, { force, spin: [about, along] }: Throw = PART): Flight {
  const tilt = (Math.random() * 2 - 1) * TILT * DEGREE, round = Math.random() * Math.PI * 2, speed = (SPEED.least + Math.random() * (SPEED.most - SPEED.least)) * force;
  const velocity = new THREE.Vector3(Math.sin(tilt) * Math.sin(round), Math.cos(tilt), Math.sin(tilt) * Math.cos(round)).multiplyScalar(speed);
  const spin = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(either() * about * DEGREE, either() * along * DEGREE, 0));
  const flight: Flight = { life: LEAST + Math.floor(Math.random() * (PIECES_FLY - LEAST)), turns: [new THREE.Matrix4()], ways: [new THREE.Vector3()] };
  for (let tick = 1; tick < PIECES_FLY; tick++) {
    velocity.y -= GRAVITY;
    velocity.multiplyScalar(1 - DRAG);
    const way = flight.ways[tick - 1].clone().add(velocity);
    if (way.y < -height) { flight.life = Math.min(flight.life, tick); way.y = -height; }
    flight.ways.push(way);
    flight.turns.push(flight.turns[tick - 1].clone().premultiply(spin));
  }
  return flight;
}

/** So many ways to fly off are worked out from about one height; after that the scraps of later blasts take one of them. */
const WAYS = 40;
/** Model units: a quarter of a world unit, which nobody sees */
const HEIGHTS = 4;
const thrown = new Map<string, Flight[]>();

/** Of a scrap. A large battle throws hundreds in each second, and all of them fly much alike. */
export function throwScrap(height: number, force: number): Flight {
  const key = `${Math.round(height / HEIGHTS)} ${force}`;
  let ways = thrown.get(key);
  if (!ways) thrown.set(key, ways = []);
  if (ways.length === WAYS) return ways[Math.floor(Math.random() * WAYS)];
  const way = throwPiece(Math.round(height / HEIGHTS) * HEIGHTS, { ...SCRAP, force });
  ways.push(way);
  return way;
}
