import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { quickLoad, toMainMenu } from '../core/KeepBattle';
import { quickSave } from '../core/save/SaveGames';
import { GroundRing } from '../rendering/GroundRing';
import { Hover } from '../ui/Hover';
import { goBack, topPage } from '../ui/menuScreen';
import { readSettings } from '../ui/Options';
import { PauseMenu } from '../ui/PauseMenu';
import { EventList } from './EventList';
import { helpText, listenToKeys, toBase } from './Keys';
import { MinimapControls } from './MinimapControls';
import { MouseControls } from './MouseControls';
import { TouchControls } from './TouchControls';

/** Connects mouse, touch and keys with the battle. Gives back what takes down an event that the player may want to jump to. */
export function connectInput(ctx: GameContext, withMenu: (openMenu: () => void) => void): GameContext['pushGameEvent'] {
  const { scene, game, terrain, selectionManager, commandManager, picker, input, buildingPlacement, minimapRenderer } = ctx;
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const menu = new PauseMenu(ctx);
  const events = new EventList(scene);
  const openMenu = (): void => menu.show();
  withMenu(openMenu);

  game.addRenderSystem(input);
  // The rings of the chosen show in which group they are
  ctx.unitRenderer.groupOf = eid => { for (const [key, eids] of selectionManager.getControlGroups()) if (eids.includes(eid)) return key; return 0; };
  game.addRenderSystem(new MouseControls(canvas, selectionManager, commandManager, picker, input, buildingPlacement, new Hover(ctx)));
  game.addRenderSystem(buildingPlacement);
  game.addRenderSystem(new TouchControls(canvas, selectionManager, commandManager, picker, input, buildingPlacement));
  new MinimapControls(document.getElementById('minimap-canvas') as HTMLCanvasElement, minimapRenderer, scene, commandManager, () => toBase(ctx));

  const circle = new GroundRing(scene.scene, (x, z) => terrain.getHeightAt(x, z), 0xff6a4a);
  game.addRenderSystem({
    render: () => {
      const target = commandManager.getTarget();
      if (target) circle.show(target.x, target.z, target.radius);
      else circle.hide();
      minimapRenderer.target = target;
    },
  });

  const help = document.getElementById('help-overlay')!;
  help.addEventListener('click', () => { help.hidden = true; });
  listenToKeys({
    ctx, events, openMenu,
    isHelpOpen: () => !help.hidden,
    toggleHelp: () => {
      help.hidden = !help.hidden;
      help.innerHTML = `<div class="help">${helpText(readSettings().leftClickOrders)}</div>`;
    },
    quickSave: () => void quickSave(ctx),
    quickLoad: () => void quickLoad(ctx),
  });
  followBackButton(openMenu);
  return (x, z, type) => events.add(x, z, type);
}

/**
 * The browser's Back goes one step out, like Escape: to the menu, and from there to the main menu. For that the battle
 * has two entries in the browser's history, and the page stands on the second.
 */
function followBackButton(openMenu: () => void): void {
  const stepIn = (): void => history.pushState({ ...history.state, inside: true }, '');
  EventBus.on('game:started', () => { if (!history.state?.inside) stepIn(); });
  window.addEventListener('popstate', () => {
    const page = topPage();
    if (page === 'pause' || page === 'result') { toMainMenu(); return; }
    if (page === undefined) openMenu(); else goBack();
    stepIn();
  });
}
