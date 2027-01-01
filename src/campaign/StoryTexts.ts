/**
 * The texts of the campaign, by section and key as in the game's files. The
 * section matters: one key can be a briefing in one and a debriefing in another.
 */
import { gameText } from './GameTexts';

export type StorySection = 'MiniBriefing' | 'Briefing' | 'Debriefing' | 'AIDifficulty' | 'ExtraFrontEnd' | 'FrontEnd'
  | 'MissionMessages' | 'MiscMessages' | 'UnitBriefing';

/** A text of the game with the name it has in the text files. Section and key together name its recording. */
export interface StoryText {
  section: StorySection;
  key: string;
  text: string;
}

/** Without its text (nothing loaded) a line is empty, never an error: the rules do not depend on texts. */
export function storyText(section: StorySection, key: string): StoryText {
  return { section, key, text: gameText(section, key) ?? '' };
}
