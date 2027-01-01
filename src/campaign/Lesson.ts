/**
 * The lesson: a battle of its own from the start page ("Training"), for every
 * house the same. It belongs to no campaign, so its end changes none. Its course is in LessonSteps.ts, led by Teacher.ts.
 */
import type { CampaignBattle } from './Battle';

export const LESSON: CampaignBattle = {
  mapId: 'X1', territory: null, script: 'ATTutorial', special: true, phase: 0, playerAttacks: false, from: null, attackerGetsMcv: false, untouched: true,
  player: { house: 'AT', money: 2500, tech: 2, adjacent: [], buildings: [], armies: 0, sideHouses: [], canRetreat: false },
  enemy: null,
};

export function isLesson(battle: CampaignBattle | null | undefined): boolean {
  return battle?.script === LESSON.script;
}
