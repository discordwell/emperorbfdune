import type { MinimapRenderer } from '../rendering/MinimapRenderer';
import type { SceneManager } from '../rendering/SceneManager';
import type { CommandManager, Held } from './CommandManager';
import { CURSORS } from './Cursors';
import { keepTouches } from './TouchControls';
import { byFinger } from '../ui/hand';
import { tooltip } from '../ui/Tooltip';

const blind = (isMark: boolean): string => `<b>Radar</b><div class="no">Needs an Outpost</div><div class="row"><span>${byFinger() ? 'Tap' : 'Click'}: to ${isMark ? 'this mark' : 'your base'}</span></div>`;

/** Left click or drag on the minimap looks there; while it shows nothing it looks at the mark that was hit, or home; right click orders the chosen units there. An order that waits for its place takes a click here too. */
export class MinimapControls {
  constructor(canvas: HTMLCanvasElement, map: MinimapRenderer, scene: SceneManager, command: CommandManager, goHome: () => void) {
    const heldIn = (e: MouseEvent): Held => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });
    const order = (e: PointerEvent, at = map.worldAt(e.clientX, e.clientY)) => {
      if (command.carryOut(command.intentOnMap(at, heldIn(e)), heldIn(e))) map.flashPing(at.x, at.z, '#b4e494');
    };
    let looking = false;
    const withoutRadar = (e: PointerEvent) => {
      const mark = map.markAt(e.clientX, e.clientY);
      if (mark && (e.button === 2 || command.getMode())) return order(e, mark);
      tooltip.get().isHeld = e.pointerType === 'touch';
      tooltip.get().show(blind(mark !== null), e.clientX, e.clientY, 'left');
      if (e.button !== 0) return;
      if (mark) scene.panTo(mark.x, mark.z);
      else goHome();
    };
    const look = (e: PointerEvent) => {
      const at = map.worldAt(e.clientX, e.clientY);
      scene.panTo(at.x, at.z);
    };
    canvas.style.touchAction = 'none';
    keepTouches(canvas);
    canvas.addEventListener('pointerdown', e => {
      if (e.button === 2 && command.getMode()) command.setMode(null);
      else if (!map.isRadarActive()) withoutRadar(e);
      else if (e.button === 2) order(e);
      // A finger only moves the circle of what is aimed, and the view goes along: the circle was set where nobody saw it
      else if (e.button === 0 && command.getMode() && !(e.pointerType === 'touch' && command.pointAt(map.worldAt(e.clientX, e.clientY)))) order(e);
      else if (e.button === 0) {
        looking = true;
        canvas.setPointerCapture(e.pointerId);
        look(e);
      }
    });
    canvas.addEventListener('pointermove', e => {
      if (!map.isRadarActive()) {
        canvas.style.cursor = '';
        if (e.pointerType === 'mouse') tooltip.get().show(blind(map.markAt(e.clientX, e.clientY) !== null), e.clientX, e.clientY, 'left');
        return;
      }
      if (looking) look(e);
      command.pointAt(map.worldAt(e.clientX, e.clientY));
      canvas.style.cursor = CURSORS[command.intentOnMap(map.worldAt(e.clientX, e.clientY), heldIn(e)).cursor];
    });
    canvas.addEventListener('pointerleave', e => {
      tooltip.get().hide();
      if (e.pointerType !== 'touch') command.pointAt(null);
    });
    for (const end of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(end, () => { looking = false; });
  }
}
