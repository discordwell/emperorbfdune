/**
 * On which world a map lies. That decides whether worms, storms and spice belong there, and what flies up from the ground.
 * The map files do not say it; these are the maps on which their makers laid no spice (tests/config/Worlds.test.ts).
 */
export interface World {
  name: 'Arrakis' | 'Caladan' | 'Draconis' | 'Giedi Prime' | 'Heighliner';
  /** Worms, sandstorms, spice blooms. */
  isDesert: boolean;
  /** Red, green and blue of its dust, 0 to 1. The sand of Arrakis has the colours of the original's pictures. */
  soil: readonly [number, number, number] | null;
  /** How much of it flies up: nothing from the decks of a Heighliner. */
  dust: number;
  /** In the rich look: how much haze lies far away, how much in hollows, and how much sand or snow the wind drives over the ground. */
  haze: readonly [far: number, hollows: number, driven: number];
  /** Lightens tracks, which are made for sand. */
  track: readonly [number, number, number];
}

const ARRAKIS: World = { name: 'Arrakis', isDesert: true, soil: null, dust: 1, haze: [0.7, 0.22, 1], track: [1, 1, 1] };
const CALADAN: World = { name: 'Caladan', isDesert: false, soil: [0.86, 0.74, 0.5], dust: 0.6, haze: [0.5, 0.6, 0], track: [1.1, 1, 0.8] };
const DRACONIS: World = { name: 'Draconis', isDesert: false, soil: [0.93, 1, 1.03], dust: 1, haze: [0.5, 0.35, 0.6], track: [2.1, 3.6, 6.2] };
// Its hollows are black pits: filled with haze they looked like level ground
const GIEDI_PRIME: World = { name: 'Giedi Prime', isDesert: false, soil: [0.78, 0.66, 0.57], dust: 0.8, haze: [0.65, 0.08, 0], track: [0.7, 0.8, 1] };
const HEIGHLINER: World = { name: 'Heighliner', isDesert: false, soil: [0.5, 0.5, 0.55], dust: 0, haze: [0, 0, 0], track: [1, 1, 1] };

const HOMES = new Map<string, World>([
  ...['A1', 'D1', 'M47', 'M48'].map(id => [id, CALADAN] as const),
  ...['A2', 'D2', 'M50', 'M51'].map(id => [id, DRACONIS] as const),
  ...['A3', 'C1', 'M45', 'M46', 'V1'].map(id => [id, GIEDI_PRIME] as const),
  ...['H1', 'H2', 'H3'].map(id => [id, HEIGHLINER] as const),
]);

export const worldOf = (mapId: string): World => HOMES.get(mapId) ?? ARRAKIS;

/** Worms, storms and spice blooms come only here. */
export const isOnArrakis = (mapId: string): boolean => worldOf(mapId).isDesert;
