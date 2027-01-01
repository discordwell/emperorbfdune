/** A battle of the campaign as the battlefield is set up for it. */
import type { BattleSetup } from '../core/Session';
import { HOUSE_NAMES } from './Arrakis';
import type { CampaignBattle } from './Battle';
import type { CampaignDifficulty } from './CampaignGame';

export function campaignSetup(battle: CampaignBattle, difficulty: CampaignDifficulty, seed: number): BattleSetup {
  const { house } = battle.player, enemy = battle.enemy?.house ?? 'HK';
  return {
    house: {
      id: house.toLowerCase(), name: HOUSE_NAMES[house], prefix: house,
      enemyPrefix: enemy, enemyName: HOUSE_NAMES[enemy], difficulty, gameMode: 'campaign',
      opponents: battle.enemy ? [{ prefix: enemy, difficulty }] : [],
    },
    mapId: battle.mapId, seed, battle,
  };
}

/** The same for a battle that belongs to no campaign: the lesson, or one mission alone. */
export function missionSetup(battle: CampaignBattle, difficulty: CampaignDifficulty, seed: number): BattleSetup {
  const setup = campaignSetup(battle, difficulty, seed);
  return { ...setup, house: { ...setup.house, gameMode: 'mission' } };
}
