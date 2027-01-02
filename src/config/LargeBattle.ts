/** The size of a skirmish. */
export type BattleSize = 'usual' | 'large';

export const isLarge = (house: { skirmishOptions?: { size?: BattleSize } }): boolean => house.skirmishOptions?.size === 'large';

/** What the size changes in the rules. */
export interface Scale {
  /** What a harvester brings home is worth so many times as much */
  spice: number;
  /** Time to build a unit and a building, as a share of the usual time */
  unitTime: number;
  buildingTime: number;
  /** So many may stand in one line */
  line: number;
  /** So many units one click orders */
  click: number;
}

/** In a large battle a thousand units of each side have to come together in about twenty minutes, without a thousand clicks. Every number of it stands here. */
export const SCALES: Record<BattleSize, Scale> = {
  usual: { spice: 1, unitTime: 1, buildingTime: 1, line: 30, click: 1 },
  large: { spice: 4, unitTime: 0.25, buildingTime: 0.5, line: 150, click: 5 },
};

/** Units of a side at most, by the choice; money at the start */
export const LARGE_LIMITS = [300, 500, 1000];
export const LARGE_MONEY = [10000, 20000, 30000, 50000];

/** The view goes out so many times as far as usual: an army of several hundred does not fit into less. */
export const LARGE_VIEW = 2;

/** So many tiles of a map each unit of all sides together needs, or the armies stand in each other's way */
const TILES_PER_UNIT = 12;

/** How many sides with so many units each a map has room for */
export const roomForSides = (map: { width: number; height: number }, units: number): number => Math.floor(map.width * map.height / TILES_PER_UNIT / units);

/** Territories of the campaign that are large enough and have places to begin far from each other: the skirmish maps of this size are only three. */
export const LARGE_GROUND = ['T1', 'T2', 'T5', 'T14', 'T18', 'T31', 'T33'];
