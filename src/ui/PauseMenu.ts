import type { GameContext } from '../core/GameContext';
import { load, toMainMenu, restart } from '../core/KeepBattle';
import { RETREAT_UNITS } from '../campaign/Retreat';
import { Health, Owner, buildingQuery } from '../core/ECS';
import { NEUTRAL } from '../simulation/Diplomacy';
import { battleTitle } from '../campaign/battleTitle';
import { el } from './dom';
import { menuButton, openPage, sureButton, type MenuPage } from './menuScreen';
import { showMentat } from './Mentat';
import { showMissionNotes } from './MissionNotes';
import { applySettings, controlsButton, showOptions, type BattleSettings } from './Options';
import { playedTime } from './playedTime';
import { showSaves } from './SavePage';

/** What wins a skirmish, and how much of it is left. */
function goalOf({ house, commands, game }: GameContext): string {
  if (house.skirmishOptions?.victoryCondition === 'conyard') return 'To win: destroy the enemy Construction Yards';
  const left = buildingQuery(game.getWorld()).filter(eid => Owner.playerId[eid] > 0 && Owner.playerId[eid] < NEUTRAL && Health.current[eid] > 0 && !commands.buildingDef(eid)?.excludeFromSkirmishLose).length;
  return `To win: destroy everything. Enemy buildings left: ${left}`;
}

/** The menu over a battle. */
export class PauseMenu {
  private page: MenuPage | null = null;
  /** The battle was stopped by this menu and not by F9: it goes on when the menu closes. */
  private pausedByMenu = false;
  private readonly settings: BattleSettings;

  constructor(private readonly ctx: GameContext) {
    const { input, game, fogOfWar, unitRenderer, commandManager, scene, house } = ctx, isWatching = house.gameMode === 'observer';
    this.settings = {
      setScrollSpeed: factor => input.setScrollSpeed(factor),
      setSpeed: factor => game.setSpeed(factor),
      speed: () => game.getSpeed(),
      setFogEnabled: on => fogOfWar.setEnabled(on && !isWatching),
      setRangeCircles: on => unitRenderer.setRangeCircleEnabled(on),
      setLeftClickOrders: on => { commandManager.leftOrders = on; },
      setGraphics: mode => scene.quality.set(mode),
    };
    applySettings(this.settings);
  }

  get isOpen(): boolean {
    return this.page !== null;
  }

  show(): void {
    if (this.page) return;
    const { ctx } = this, { game, campaign, victorySystem, mission, house, setup } = ctx;
    if (!game.isPaused()) { game.pause(); this.pausedByMenu = true; }
    document.body.classList.add('menu-open');

    const isWatching = house.gameMode === 'observer', retreat = campaign?.retreat;
    const resume = menuButton('btn go wide', 'Resume', () => this.close());
    const leaving = campaign ? [
      retreat ? sureButton('btn', 'Retreat', `The battle is lost then. Saves ${RETREAT_UNITS} units`, () => { this.close(); retreat(); }) : null,
      sureButton('btn', 'Give up', 'Really? It counts as lost', () => { this.close(); campaign.giveUp(); }),
      sureButton('btn', 'Back to the map', 'The battle begins anew there', () => campaign.backToMap()),
      menuButton('btn', 'Main menu', toMainMenu),
    ] : [
      sureButton('btn', 'Restart', 'Restart now?', () => restart(ctx)),
      // A single mission and the lesson count for nothing: there is nothing to give up
      isWatching || mission ? null : sureButton('btn', 'Give up', 'Really give up?', () => { this.close(); victorySystem.giveUp(); }),
      menuButton('btn', 'Main menu', toMainMenu),
    ];
    this.page = openPage(el('div', 'screen over', [el('div', 'glass sheet pause', [
      el('h2', 'title', 'Paused'), el('p', 'label', `${isWatching || mission ? '' : `${house.name} on `}${battleTitle(setup)}, ${playedTime(game.getTickCount())}`),
      isWatching || setup.battle || mission ? null : el('p', 'label', goalOf(ctx)),
      el('div', 'pause-list', [
        resume,
        setup.battle ? menuButton('btn', 'Task and messages', () => showMissionNotes(ctx, setup.battle!)) : null,
        isWatching ? null : menuButton('btn', 'Save', () => void showSaves({ onLoad: load, ctx })),
        menuButton('btn', 'Load', () => void showSaves({ onLoad: load })),
        menuButton('btn', 'Options', () => void showOptions(ctx.audioManager, this.settings)),
        controlsButton(),
        menuButton('btn', 'Mentat', () => showMentat(ctx)),
        ...leaving,
      ]),
    ])]), () => this.close(), resume);
    this.page.element.dataset.page = 'pause';
  }

  close(): void {
    if (!this.page) return;
    this.page.close();
    this.page = null;
    document.body.classList.remove('menu-open');
    if (this.pausedByMenu && this.ctx.game.isPaused()) this.ctx.game.pause();
    this.pausedByMenu = false;
  }
}
