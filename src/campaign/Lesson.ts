/**
 * The lesson: a battle of its own from the start page ("Training"), for every
 * house the same. It belongs to no campaign, so its end changes none.
 */
import type { GameContext } from '../core/GameContext';
import { BuildingType, Health, Owner, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { PLAYER } from '../simulation/Diplomacy';
import type { CampaignBattle } from './Battle';
import { messageOf, type MissionMessage } from './CampaignData';

export const LESSON: CampaignBattle = {
  mapId: 'X1', territory: null, script: 'ATTutorial', special: true, phase: 0, playerAttacks: false, from: null, attackerGetsMcv: false, untouched: true,
  player: { house: 'AT', money: 2500, tech: 2, adjacent: [], buildings: [], armies: 0, sideHouses: [], canRetreat: false },
  enemy: null,
};

export function isLesson(battle: CampaignBattle | null | undefined): boolean {
  return battle?.script === LESSON.script;
}

function ownBuildings(ctx: GameContext, name: string): number[] {
  return buildingQuery(ctx.game.getWorld()).filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] === name);
}
const isMended = (ctx: GameContext) => ownBuildings(ctx, 'ATSmWindtrap').every(eid => Health.current[eid] >= Health.max[eid]);
const isPacked = (ctx: GameContext) => unitQuery(ctx.game.getWorld()).some(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && ctx.typeRegistry.unitTypeNames[UnitType.id[eid]] === 'MCV');
const hasBarracks = (ctx: GameContext) => ownBuildings(ctx, 'ATBarracks').length > 0;

/**
 * Tasks whose end the script does not tell. `next`: it goes on with this line by itself, but not for a player who was
 * quicker than it expects: who repairs the windtrap before he is asked to was never told to train anybody, and who
 * packs the yard up too early was told to do it again.
 */
const STEPS: Record<string, { isDone: (ctx: GameContext) => boolean; next?: string }> = {
  attutorial9: { isDone: ctx => ctx.selectionManager.getSelectedEntities().length > 0 },
  attutorial10: { isDone: isMended },
  attutorial11: { isDone: isMended },
  attutorial13: { isDone: isPacked, next: 'attutorial15' },
  attutorial14: { isDone: isPacked, next: 'attutorial15' },
  attutorial22: { isDone: hasBarracks, next: 'attutorial25' },
  attutorial64: { isDone: hasBarracks },
};

/** The open tasks after a line was said; the last one is what the player has to do now. */
export function tasksAfter(open: readonly MissionMessage[], said: MissionMessage): MissionMessage[] {
  switch (said.task) {
    case 'now': return [said];
    case 'first': return [...open.filter(({ task }) => task === 'now'), said];
    case 'done': return [];
    default: return [...open];
  }
}

/** Is the last of the open tasks done? Then `next` is what has to be said, if the script does not say it. */
export function lookAtTask(ctx: GameContext, open: readonly MissionMessage[]): { isDone: boolean; next?: MissionMessage } {
  const step = STEPS[open.at(-1)?.key.toLowerCase() ?? ''];
  if (!step?.isDone(ctx)) return { isDone: false };
  return { isDone: true, next: step.next === undefined ? undefined : messageOf(step.next) };
}
