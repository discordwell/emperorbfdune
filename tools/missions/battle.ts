/** One battle of the campaign without a picture, in the same harness as tools/battle. */
import * as battles from '../battle/battle';
import { loadGameTexts } from '../../src/campaign/GameTexts';
import { missionSetup } from '../../src/campaign/CampaignSetup';
import type { CampaignBattle } from '../../src/campaign/Battle';
import type { Difficulty } from '../../src/ui/HouseSelect';
import type { SessionSetup } from '../../src/core/Session';
import type { GameContext } from '../../src/core/GameContext';

/** The tools and tests are started here. */
export const ROOT = process.cwd();

export interface Battle {
  ctx: GameContext;
  step(ticks?: number): void;
}

export async function startBattle(setup: SessionSetup): Promise<Battle> {
  battles.resourcesOf(ROOT);
  await loadGameTexts();
  const ctx = await battles.startBattle(ROOT, setup);
  return { ctx, step(ticks = 1) { for (let i = 0; i < ticks; i++) battles.step(ctx); } };
}

export function setupOf(battle: CampaignBattle, difficulty: Difficulty = 'normal', seed = 1): SessionSetup {
  return { ...missionSetup(battle, difficulty, seed), savedGame: null };
}
