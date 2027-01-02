import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { Health } from '../core/ECS';
import { getShortName } from '../config/DisplayNames';
import { count, list } from '../config/Words';
import { quickLoad } from '../core/KeepBattle';
import { maySave, quickSave } from '../core/save/SaveGames';
import { GroundRing } from '../rendering/GroundRing';
import { Hover } from '../ui/Hover';
import { goBack, topPage } from '../ui/menuScreen';
import { byFinger } from '../ui/hand';
import { readSettings } from '../ui/Options';
import { MenuPause } from '../ui/MenuPause';
import { leaveBattle, PauseMenu } from '../ui/PauseMenu';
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

  // They go into a building and are used up by it, or the battle is lost with them, so they do not run along with an army; but the player counts on them
  selectionManager.onLeftOut = (eids, isWholeArmy) => {
    const named = new Map<number, string>(), kindsOf = (eids: number[]): string[] => eids.map(eid => named.get(eid)!);
    const isGuard = (eid: number): boolean => isWholeArmy === true && ctx.commands.goesWithArmy(eid) && ctx.combatSystem.getStance(eid) === 2;
    const persons = eids.filter(eid => { const name = ctx.missionScriptRunner?.getTooltipForEntity(eid); if (name) named.set(eid, name); return !!name; });
    const guards = eids.filter(eid => !named.has(eid) && isGuard(eid));
    // Two lead one army: F2 took eleven of forty, and whoever had pressed it saw his attack come to nothing
    const held = eids.filter(eid => !named.has(eid) && !guards.includes(eid) && ctx.commands.goesWithArmy(eid) && selectionManager.isInOtherHand(eid));
    const helpers = isWholeArmy ? [] : eids.filter(eid => { const def = ctx.commands.unitDef(eid); if (named.has(eid) || !def?.engineer && !def?.saboteur) return false; named.set(eid, getShortName(def.name)); return true; });
    const names = kindsOf(helpers), kinds = [...held.length > 0 ? [`${held.length} that a friend leads`] : [], ...guards.length > 0 ? [`${guards.length} on Hold Position`] : [], ...new Set(kindsOf(persons)), ...[...new Set(names)].map(name => count(names.filter(other => other === name).length, name))];
    if (kinds.length === 0) return;
    const all = [...persons, ...held, ...guards, ...helpers];
    // A whole mission was lost twice with the Duke whom nobody had seen stay behind
    ctx.selectionPanel.feed.tell({
      text: `Without ${list(kinds)}. Press here to take ${all.length > 1 ? 'them' : 'this one'} too`, weight: persons.length > 0 ? 'warning' : 'news', key: 'left out', isSame: true,
      go: () => selectionManager.select([...selectionManager.getSelectedEntities(), ...all.filter(eid => Health.current[eid] > 0)]),
    });
  };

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
  // It covers the field: alone the battle stands still behind it, as behind the menu
  const pause = new MenuPause(ctx);
  const showHelp = (isOpen: boolean): void => {
    help.hidden = !isOpen;
    if (isOpen) help.innerHTML = `<div class="help">${helpText(readSettings().leftClickOrders)}</div>`;
    if (!isOpen) pause.end(); else if (!ctx.together) pause.begin();
  };
  help.addEventListener('click', () => showHelp(false));
  listenToKeys({
    ctx, events, openMenu,
    isHelpOpen: () => !help.hidden,
    toggleHelp: () => showHelp(help.hidden),
    quickSave: () => { if (!maySave(ctx)) tellNoSaves(ctx); else void quickSave(ctx); },
    quickLoad: () => { if (ctx.together) ctx.selectionPanel.addMessage(maySave(ctx) ? 'A saved game is for you alone: load it from the menu' : 'A battle with others cannot be loaded'); else void quickLoad(ctx); },
  });
  followBackButton(ctx, openMenu);
  return (x, z, type) => events.add(x, z, type);
}

const tellNoSaves = ({ selectionPanel, campaign }: GameContext): void => selectionPanel.addMessage(campaign ? 'Only whose campaign it is can save' : 'A battle with others cannot be saved');

/**
 * The browser's Back goes one step out, like Escape: to the menu, and from there to the main menu. For that the battle
 * has two entries in the browser's history, and the page stands on the second. Where nothing was visited before, a desk's
 * Back has nowhere to go and needs none: with a second entry no browser would let 'Exit game' close the tab.
 */
function followBackButton(ctx: GameContext, openMenu: () => void): void {
  // The first entry may be the menu's (menuBack.ts), which knows nothing of the battle
  let here: { state: unknown; address: string } | null = null;
  const stepIn = (): void => history.pushState({ ...here?.state ?? history.state, inside: true }, '', here?.address);
  const canGoBack = history.length > 1 || matchMedia('(pointer: coarse)').matches;
  EventBus.on('game:started', () => { if (canGoBack && !history.state?.inside) stepIn(); here = { state: history.state, address: location.href }; });
  window.addEventListener('popstate', () => {
    const page = topPage();
    if (page === 'pause' || page === 'result') { void leaveBattle(ctx); return; }
    if (page === undefined) openMenu(); else goBack();
    stepIn();
  });
}
