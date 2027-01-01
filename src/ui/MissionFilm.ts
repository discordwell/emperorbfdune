/**
 * While a mission shows a scene the player only watches: no selecting, no
 * orders, no keys, no side bar. The script is never cut short, but a click or
 * Escape lets the scene run faster until it is over. Those of the lesson end at once.
 */
import type { GameContext } from '../core/GameContext';

const ACTIONS = ['pointerdown', 'pointerup', 'pointermove', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchmove', 'keydown'] as const;
const FAST = 3;

export function watchMissionFilms(ctx: GameContext): void {
  const { game, report, input, selectionManager, commandManager, buildingPlacement } = ctx;
  let speed = 1;
  let on = false;

  const swallow = (event: Event) => {
    event.stopImmediatePropagation();
    if (event instanceof KeyboardEvent && !['Escape', ' ', 'Enter'].includes(event.key)) return;
    if (event.cancelable) event.preventDefault();
    if (event.type !== 'click' && event.type !== 'keydown') return;
    // A script must run to its end, the lesson need not
    if (ctx.mission?.teacher) ctx.mission.teacher.skip();
    else game.setSpeed(FAST);
  };

  report.onFilm = begins => {
    if (begins === on) return;
    on = begins;
    document.body.classList.toggle('mission-film', begins);
    document.body.classList.toggle('lesson-film', begins && !!ctx.mission?.teacher);
    // A loaded battle may stand in the middle of a scene, and may have been saved while it ran fast
    if (begins) speed = game.getSpeed() === FAST ? 1 : game.getSpeed();
    game.setSpeed(begins ? 1 : speed);
    for (const part of [input, selectionManager, commandManager]) part.setEnabled(!begins);
    if (begins) buildingPlacement.layAside();
    // Before everybody else who listens to the page
    for (const action of ACTIONS) {
      if (begins) window.addEventListener(action, swallow, { capture: true, passive: false });
      else window.removeEventListener(action, swallow, { capture: true });
    }
  };
}
