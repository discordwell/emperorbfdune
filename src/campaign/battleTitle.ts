import { mapName } from '../config/skirmish';
import type { BattleSetup } from '../core/Session';
import { getTerritoryName } from './CampaignData';
import { isLesson } from './Lesson';
import { chapterName } from './Planning';

/** Where a battle is fought, as the player knows it. */
export function battleTitle({ mapId, battle, drawn }: Pick<BattleSetup, 'mapId' | 'battle' | 'drawn'>): string {
  if (!battle) return drawn?.name ?? mapName(mapId);
  if (isLesson(battle)) return 'Training';
  return battle.territory === null ? chapterName(battle.phase) : getTerritoryName(battle.territory);
}
