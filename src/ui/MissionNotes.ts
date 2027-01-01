/** What a battle of the campaign is about, to be read again while it runs: the task, what was said, and whose the colours on the radar are. */
import { HOUSE_NAMES } from '../campaign/Arrakis';
import type { CampaignBattle } from '../campaign/Battle';
import { battleTitle } from '../campaign/battleTitle';
import { storyOf } from '../campaign/goals/MissionGoals';
import { secondTaskOf } from '../campaign/goals/SecondTasks';
import { isLesson } from '../campaign/Lesson';
import { battleBriefing } from '../campaign/Planning';
import type { GameContext } from '../core/GameContext';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import { PLAYER } from '../core/Me';
import { NEUTRAL } from '../simulation/Diplomacy';
import { worldToTile } from '../utils/MathUtils';
import { el } from './dom';
import { menuButton, openPage } from './menuScreen';
import { lineOf } from './MissionReport';
import { relationOf, sideLabel } from './Sides';

export function showMissionNotes(ctx: GameContext, battle: CampaignBattle): void {
  // Each line once, where it was said the last time
  const said = [...new Map([...ctx.report.said].reverse().map(message => [message.text, message])).values()], tasks = taskOf(ctx, battle);
  const back = menuButton('btn go', 'Back', () => page.close());
  const page = openPage(el('div', 'screen over', [el('div', 'glass sheet', [
    el('h2', 'title', [battleTitle(ctx.setup)]),
    el('div', 'mission-notes', [
      ...tasks.map(line => el('p', 'task', [line])),
      ...isLesson(battle) ? [] : [el('h3', '', 'Briefing'), ...battleBriefing(battle).map(({ text }) => el('p', '', [text]))],
      el('h3', '', 'Colours on the radar'), colours(ctx),
      ...said.length > 0 ? [el('h3', '', 'Messages, the newest first'), ...said.map(lineOf)] : [],
    ]),
    el('div', 'row', [back]),
  ])]), () => page.close(), back);
  page.element.dataset.page = 'mission';
}

/** When the battle is won and lost. */
export function taskOf(ctx: GameContext, battle: CampaignBattle): string[] {
  const { special, enemy, playerAttacks } = battle, story = storyOf(battle);
  if (isLesson(battle)) return ctx.report.task ? [ctx.report.task.text] : [];
  if (story) return [story.win, story.lose];
  if (!enemy) return [];
  return [
    `${special ? '' : playerAttacks ? 'Attack. ' : 'Defend: this land is yours. '}To win, destroy all structures and the MCV of House ${HOUSE_NAMES[enemy.house]}.`,
    'You lose when you have neither a structure nor an MCV.',
    ...bonusOf(ctx, battle),
  ];
}

function bonusOf({ mission }: GameContext, { script }: CampaignBattle): string[] {
  const task = secondTaskOf(script), { end, goals } = mission!;
  if (!task) return [];
  return [goals.hasMissed ? `Bonus missed: ${task.text}.` : end.isObjectiveDecided ? `Bonus done: ${task.text}.` : `Bonus: ${task.text}. You can win without it.`];
}

function colours(ctx: GameContext): HTMLElement {
  const world = ctx.game.getWorld(), met = new Set<number>([PLAYER]);
  for (const eid of [...unitQuery(world), ...buildingQuery(world)]) {
    const side = Owner.playerId[eid];
    if (met.has(side) || side === NEUTRAL || Health.current[eid] <= 0) continue;
    const { tx, tz } = worldToTile(Position.x[eid], Position.z[eid]);
    // Who has not been met yet is not given away
    if (side < ctx.totalPlayers || relationOf(ctx, side) === 'friend' || !ctx.fogOfWar.isEnabled() || ctx.fogOfWar.isTileVisible(tx, tz)) met.add(side);
  }
  const shown = new Map<string, Set<string>>();
  for (const side of [...met].sort((a, b) => a - b)) {
    const label = sideLabel(ctx, side);
    shown.set(label, (shown.get(label) ?? new Set()).add(ctx.minimapRenderer.colourOf(side)));
  }
  return el('div', 'sides', [...shown].map(([label, tints]) => el('span', '', [...[...tints].map(tint => {
    const box = el('i');
    box.style.background = tint;
    return box;
  }), label])));
}
