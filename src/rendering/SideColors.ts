import * as THREE from 'three';
import { PLAYER } from '../core/Me';
import { HOSTILE } from '../simulation/Diplomacy';

/** The original's own colours, Side (0) to (10) in ArtIni.txt. Mission scripts name them by their number. */
const COLORS = ['#0085e2', '#af2416', '#92fdca', '#ff7919', '#40ff00', '#7f48bd', '#fff06a', '#ffa3e0', '#0000ff', '#ff0000', '#00ff00'];
/** What people can choose from; `SharedSide.colour` is a place in this list. The last three of the original are hardly different from others. */
export const PALETTE: readonly string[] = COLORS.slice(0, 8);
const HOUSES = ['AT', 'HK', 'OR', 'IX', 'TL', 'FR', 'IM', 'GU'];
/** Villagers, wild garrisons, wrecks and worms belong to nobody. */
const NOBODY = '#b9aa90';

let ofPlayer: string[] = [];
let ofScript: ReadonlyMap<number, number> = new Map();
const paints = new Map<string, THREE.Color>();
/** The last answers of sidePaint, which is asked for every unit in every step */
const lastPaints: { given: number | undefined; paint: THREE.Color }[] = [];

const channels = (color: string): number[] => [1, 3, 5].map(at => parseInt(color.slice(at, at + 2), 16));
/** How different two colours look. The eye sees green best, and red better than blue. */
function difference(a: string, b: string): number {
  const other = channels(b), [red, green, blue] = channels(a).map((value, i) => value - other[i]);
  return Math.hypot(1.6 * red, 2 * green, 1.5 * blue);
}

/** Each player gets the colour of the house; a second one of the same house gets the free colour that is least like all others. `scripts`: what missions give their sides; `chosen`: what people chose, as places in PALETTE. */
export function setSideColors(housePrefixes: readonly string[], scripts: ReadonlyMap<number, number> = new Map(), chosen: readonly (number | undefined)[] = []): void {
  const wanted = housePrefixes.map((_, player) => PALETTE[chosen[player] ?? -1]);
  // A house gives way to who has chosen its colour
  const own = housePrefixes.map((prefix, player) => wanted[player] ?? (wanted.includes(COLORS[HOUSES.indexOf(prefix)]) ? undefined : COLORS[HOUSES.indexOf(prefix)]));
  const taken = own.filter((color, player): color is string => color !== undefined && own.indexOf(color) === player), nearest = (color: string): number => Math.min(...taken.map(other => difference(color, other)));
  const free = (): string => {
    // The last three are for missions: hardly different from blue, red and green
    const color = COLORS.slice(0, HOUSES.length).filter(each => !taken.includes(each)).sort((a, b) => nearest(b) - nearest(a))[0] ?? '#ffffff';
    taken.push(color);
    return color;
  };
  ofPlayer = own.map((color, player) => (color && own.indexOf(color) === player ? color : free()));
  ofScript = scripts;
  lastPaints.length = 0;
}

/** Two blues, two reds and two greens that one cannot tell apart on the radar */
const SAME = new Map([[COLORS[8], COLORS[0]], [COLORS[9], COLORS[1]], [COLORS[10], COLORS[4]]]);
const look = (color: string): string => SAME.get(color) ?? color;

/** One that neither a house nor the script has given to anybody; the same each time. */
function freeColor(side: number): string {
  const taken = new Set([sideColor(PLAYER), ...ofPlayer, ...[...ofScript.values()].map(given => COLORS[given])].map(look)), free = COLORS.filter(color => !taken.has(look(color)));
  return free[side % Math.max(1, free.length)] ?? '#ffffff';
}

/** For the screen: "#0085e2". */
export function sideColor(side: number): string {
  const given = ofScript.get(side);
  // The sides of scripts are red unless they say otherwise, and so is a Harkonnen, unless the script paints him too
  if (given !== undefined && side !== PLAYER && look(COLORS[given]) === look(sideColor(PLAYER))) return freeColor(side);
  return given !== undefined ? COLORS[given] ?? NOBODY : ofPlayer[side] ?? (side >= HOSTILE ? NOBODY : COLORS[6]);
}

/** For the shaders of the battlefield, which work with display colours. */
export function sidePaint(side: number): THREE.Color {
  const given = ofScript.get(side), last = lastPaints[side];
  if (last && last.given === given) return last.paint;
  const color = sideColor(side);
  let paint = paints.get(color);
  if (!paint) paints.set(color, paint = new THREE.Color().setStyle(color, THREE.LinearSRGBColorSpace));
  lastPaints[side] = { given, paint };
  return paint;
}
