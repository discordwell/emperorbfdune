/**
 * The pause in which one looks about, chooses units, gives orders and places buildings. A sign over the map says that the
 * game stands still and is the way on; the clock is the way in for whoever has no F9. Under a menu or a result the sign
 * is not needed, see hud.css.
 */
import type { GameContext } from '../core/GameContext';
import { button, el, setText } from './dom';
import { glyph } from './glyphs';
import { byFinger } from './hand';
import { isCompact } from './layout';
import { explain, keyLine } from './Tooltip';

export function pauseSign(ctx: GameContext): () => void {
  const { game } = ctx;
  const clock = document.getElementById('clock')!, speed = document.getElementById('game-speed')!, how = el('span');
  const sign = button('', [el('b', '', 'Paused'), how], () => { if (game.isPaused()) game.pause(); });
  sign.id = 'pause-sign';
  document.getElementById('ui-overlay')!.append(sign);
  clock.addEventListener('click', () => { clock.blur(); game.pause(); });
  clock.insertAdjacentHTML('afterbegin', glyph('pause', 15));
  explain(clock, () => `<b>${game.isPaused() ? 'Go on' : 'Pause'}</b><div class="use">Orders can be given meanwhile</div>${keyLine('F9')}`, 'column');
  return () => {
    // With others a line of its own says who has paused, and why it waits else (MatesHalt.ts)
    const isPaused = !ctx.together && game.isPaused();
    document.body.classList.toggle('paused', isPaused);
    setText(how, isCompact() ? 'Go on' : byFinger() ? 'Give orders, or tap here to go on' : 'Give orders, or go on with F9');
    setText(speed, isPaused || game.getSpeed() === 1 ? '' : `x${game.getSpeed()}`);
  };
}
