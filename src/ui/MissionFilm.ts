/**
 * While a mission shows a scene the player only watches: no selecting, no
 * orders, no keys, no side bar. The script is never cut short, but a click or
 * Escape lets the scene run faster until it is over. Those of the lesson end at once.
 */
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';

const ACTIONS = ['pointerdown', 'pointerup', 'pointermove', 'click', 'dblclick', 'contextmenu', 'wheel', 'touchstart', 'touchmove', 'keydown'] as const;
const FAST = 3;
/** Steps in which the script of a mission has begun its opening scene, if it has one */
const OPENS = 80;

export function watchMissionFilms(ctx: GameContext): void {
  const { game, report, input, selectionManager, commandManager, buildingPlacement } = ctx;
  let speed = 1;
  let on = false;

  const swallow = (event: Event) => {
    event.stopImmediatePropagation();
    if (event instanceof KeyboardEvent && !['Escape', ' ', 'Enter'].includes(event.key)) return;
    if (event.cancelable) event.preventDefault();
    if (event.type !== 'click' && event.type !== 'keydown') return;
    if (game.getSpeed() !== FAST) ctx.orders.give({ type: 'hurry' });
  };
  /** The speed is the same for all who fight together: only one of them may set it. */
  const setSpeed = (factor: number): void => { if (!ctx.together || ctx.together.leads) game.setSpeed(factor); };
  // A script must run to its end, the lesson need not
  EventBus.on('scene:hurried', () => { if (on) setSpeed(FAST); });

  // Until then the controls would show for a moment only. Whoever stops the game wants them
  let opens = true;
  const endOpening = (): void => {
    if (opens) document.body.classList.remove('mission-opens', 'mission-film');
    opens = false;
  };
  EventBus.on('game:tick', ({ tick }) => {
    if (tick >= OPENS) endOpening();
    else if (opens && !on) document.body.classList.add('mission-opens', 'mission-film');
  });
  EventBus.on('game:paused', endOpening);

  report.onFilm = begins => {
    if (begins) endOpening();
    if (begins === on) return;
    on = begins;
    document.body.classList.toggle('mission-film', begins);
    document.body.classList.toggle('lesson-film', begins && !!ctx.mission?.teacher);
    // A loaded battle may stand in the middle of a scene, and may have been saved while it ran fast
    if (begins) speed = game.getSpeed() === FAST ? 1 : game.getSpeed();
    setSpeed(begins ? 1 : speed);
    for (const part of [input, selectionManager, commandManager]) part.setEnabled(!begins);
    if (begins) buildingPlacement.layAside();
    // Before everybody else who listens to the page
    for (const action of ACTIONS) {
      if (begins) window.addEventListener(action, swallow, { capture: true, passive: false });
      else window.removeEventListener(action, swallow, { capture: true });
    }
  };
}
