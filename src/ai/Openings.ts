import { simRng } from '../utils/DeterministicRNG';

/** What gets built next. House buildings without their prefix; `sub` is the building of the allied sub-house, RefineryDock a pad beside a refinery. */
export type Step = 'SmWindtrap' | 'Refinery' | 'Barracks' | 'Factory' | 'Outpost' | 'Hanger' | 'Starport' | 'Palace' | 'sub'
  | 'turret' | 'RefineryDock' | 'MCV' | 'upgrade Barracks' | 'upgrade Factory' | 'upgrade ConYard' | 'upgrade Hanger' | 'upgrade sub';

export interface Opening {
  name: string;
  /** Told in the diary */
  text: string;
  /**
   * What it builds once it has the pads that its strength wants first. The second refinery comes early in all of them: it pays
   * for itself in two minutes, and the one opening that had it first won nine battles of ten.
   */
  steps: Step[];
  /** Factors on the first attack of the player's strength */
  attack: number;
  wave: number;
  /** Factors on how much it likes to buy each sort of unit */
  taste: { infantry: number; light: number; tank: number };
  /** Raids from the start */
  raids: boolean;
  /** How often each house picks it, and on maps of which size (longest way in tiles) */
  odds: Record<string, number>;
  small: number;
  large: number;
}

export const OPENINGS: Opening[] = [
  {
    name: 'infantry', text: 'opens with much infantry and an early attack',
    steps: ['upgrade Barracks', 'Refinery', 'sub', 'upgrade Factory'],
    attack: 0.8, wave: 0.7, taste: { infantry: 2.5, light: 1, tank: 0.6 }, raids: false,
    odds: { AT: 1, HK: 1.2, OR: 1 }, small: 1.6, large: 0.5,
  },
  {
    name: 'tanks', text: 'opens with tanks',
    steps: ['upgrade Factory', 'Refinery', 'upgrade Barracks', 'sub'],
    attack: 1.1, wave: 1.2, taste: { infantry: 0.7, light: 0.7, tank: 2 }, raids: false,
    odds: { AT: 1, HK: 1.5, OR: 1 }, small: 1, large: 1,
  },
  {
    name: 'spice', text: 'opens with refineries and harvesters, the army comes later',
    steps: ['Refinery', 'upgrade Factory', 'RefineryDock', 'turret'],
    attack: 1.7, wave: 1.7, taste: { infantry: 1, light: 1, tank: 1.3 }, raids: false,
    odds: { AT: 1.2, HK: 1, OR: 1 }, small: 0.6, large: 1.6,
  },
  {
    name: 'science', text: 'opens with upgrades on the way to its best weapons',
    steps: ['upgrade Factory', 'Refinery', 'sub', 'RefineryDock', 'Hanger', 'upgrade sub', 'Starport'],
    attack: 1.6, wave: 1.5, taste: { infantry: 1, light: 0.8, tank: 1.4 }, raids: false,
    odds: { AT: 1.2, HK: 0.8, OR: 1.2 }, small: 0.7, large: 1.3,
  },
  {
    name: 'raiders', text: 'opens with fast vehicles against harvesters',
    steps: ['upgrade Factory', 'Refinery', 'sub'],
    attack: 1.3, wave: 1, taste: { infantry: 0.7, light: 2.5, tank: 1 }, raids: true,
    odds: { AT: 1.1, HK: 0.8, OR: 1.5 }, small: 1, large: 1.2,
  },
];

/** `style` of a battle of the campaign: who attacks likes what comes early, who defends what comes late. */
export function chooseOpening(house: string, mapTiles: number, style: 0 | 1 | 2 = 1): Opening {
  const size = Math.max(0, Math.min(1, (mapTiles - 128) / 80));
  const weights = OPENINGS.map(o => (o.odds[house] ?? 1) * (o.small + (o.large - o.small) * size) * Math.pow(o.attack, 2 * style - 2));
  let roll = simRng.random() * weights.reduce((a, b) => a + b, 0);
  return OPENINGS[Math.max(0, weights.findIndex(w => (roll -= w) < 0))];
}
