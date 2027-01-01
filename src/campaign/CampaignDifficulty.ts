/**
 * What the difficulty of the menu changes on the map. In the original it
 * changes only what the enemy pays and waits for in battle: "normal" here is
 * the original's map.
 */
import type { CampaignDifficulty } from './CampaignGame';
import type { Temperament } from './EnemyTurn';

export interface DifficultyProfile extends Temperament {
  /** Lost battles in the third chapter that end the campaign */
  lostBattles: number;
  /** How many territories in front of the capital may be lost before the campaign is */
  lastLineLosses: number;
  /** Any lost battle can be fought again, not only those for a capital */
  replayAll: boolean;
  /** Reserve armies that come with each new chapter */
  armiesPerChapter: number;
}

export const DIFFICULTY_PROFILES: Record<CampaignDifficulty, DifficultyProfile> = {
  easy: { lostBattles: 8, lastLineLosses: 1, replayAll: true, armiesPerChapter: 1, neverRests: false, seeksLastLine: false },
  normal: { lostBattles: 5, lastLineLosses: 0, replayAll: false, armiesPerChapter: 1, neverRests: false, seeksLastLine: false },
  hard: { lostBattles: 5, lastLineLosses: 0, replayAll: false, armiesPerChapter: 0, neverRests: true, seeksLastLine: true },
};
