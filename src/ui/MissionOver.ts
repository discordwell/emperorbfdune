import type { BattleResult } from '../campaign/Battle';
import { isLesson } from '../campaign/Lesson';
import type { GameContext } from '../core/GameContext';
import { load, restart, toMainMenu } from '../core/KeepBattle';
import { el } from './dom';
import { menuButton, openPage } from './menuScreen';
import { controlsButton } from './Options';
import { playedTime } from './playedTime';
import { showSaves } from './SavePage';

/** The end of the lesson, or of a mission that was played by itself. Battles of the campaign have a page of their own. */
export function showMissionOver(ctx: GameContext, { won, why }: BattleResult): void {
  const { game, setup } = ctx, lesson = isLesson(setup.battle);
  // A film would hide the page and swallow every click on it
  ctx.report.setFilm(false);
  if (!ctx.together && !game.isPaused()) game.pause();
  ctx.report.setFilm(false); // many scripts end in the middle of a scene, and a scene hides every page
  document.body.classList.add('menu-open');
  const title = lesson ? (won ? 'Training complete' : 'Training failed') : won ? 'Victory' : 'Defeat';
  const word = !lesson ? (won ? null : why ?? 'The mission cannot be won any more.') : won ? 'Next: a campaign or a skirmish, both in the main menu.' : why ?? 'Nobody is left who could fight or build.';
  const again = menuButton(won ? 'btn' : 'btn go', won ? 'Play again' : 'Try again', () => restart(ctx)), menu = menuButton(won ? 'btn go' : 'btn', 'Main menu', toMainMenu);
  const page = openPage(el('div', 'screen over result', [el('div', `glass sheet ${won ? 'won' : 'lost'}`, [
    el('header', '', [el('div', '', [el('h2', '', title), el('p', 'label', playedTime(game.getTickCount()))])]),
    word && el('p', '', word),
    el('div', 'row', won ? [menu, lesson ? controlsButton() : null, again] : [again, lesson ? null : menuButton('btn', 'Load game', () => void showSaves({ onLoad: load })), menu]),
  ])]));
  page.element.dataset.page = 'result';
}
