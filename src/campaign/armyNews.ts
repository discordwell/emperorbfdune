import type { Debriefing } from './CampaignGame';
import { storyText } from './StoryTexts';

/** What became of the reserve armies. Who got away with ten units has one of those he brought, or a new one: none is lost and formed in one breath. */
export function armyNews({ armiesGained, armiesLost, won, result }: Pick<Debriefing, 'armiesGained' | 'armiesLost' | 'won' | 'result'>): string[] {
  const text = (key: string) => storyText('ExtraFrontEnd', key).text;
  if (result.retreated && armiesGained) {
    return [armiesLost === 0 ? text('ResultsRetreatReserves') : armiesLost === 1 ? 'Your reserve force got away.' : `One of your ${armiesLost} reserve forces got away.`];
  }
  return [
    ...armiesGained ? [text('ResultsGainReserves')] : [],
    ...armiesLost ? [won ? text('ResultsLoseReserves') : armiesLost === 1 ? 'Your reserve force was lost.' : `${armiesLost} reserve forces were lost.`] : [],
  ];
}
