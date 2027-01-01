import * as THREE from 'three';
import { HOSTILE } from '../simulation/Diplomacy';

/** The original's own colours, Side (0) to (10) in ArtIni.txt. Mission scripts name them by their number. */
const COLORS = ['#0085e2', '#af2416', '#92fdca', '#ff7919', '#40ff00', '#7f48bd', '#fff06a', '#ffa3e0', '#0000ff', '#ff0000', '#00ff00'];
const HOUSES = ['AT', 'HK', 'OR', 'IX', 'TL', 'FR', 'IM', 'GU'];
/** Villagers, wild garrisons, wrecks and worms belong to nobody. */
const NOBODY = '#b9aa90';

let ofPlayer: string[] = [];
let ofScript: ReadonlyMap<number, number> = new Map();
const paints = new Map<string, THREE.Color>();
/** The last answers of sidePaint, which is asked for every unit in every step */
const lastPaints: { given: number | undefined; paint: THREE.Color }[] = [];

/** Each player gets the colour of the house; a second one of the same house gets a free colour. `scripts`: what missions give their sides. */
export function setSideColors(housePrefixes: readonly string[], scripts: ReadonlyMap<number, number> = new Map()): void {
  const own = housePrefixes.map(prefix => COLORS[HOUSES.indexOf(prefix)]);
  const spare = COLORS.filter(color => !own.includes(color));
  ofPlayer = own.map((color, player) => (color && own.indexOf(color) === player ? color : spare.shift() ?? '#ffffff'));
  ofScript = scripts;
  lastPaints.length = 0;
}

/** For the screen: "#0085e2". */
export function sideColor(side: number): string {
  const given = ofScript.get(side);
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
