import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { isShared } from '../config/sides';
import { HOUSES, type HouseId } from '../config/skirmish';
import { load, toMainMenu, restart } from '../core/KeepBattle';
import { RETREAT_UNITS } from '../campaign/Retreat';
import { Health, Owner, buildingQuery } from '../core/ECS';
import { maySave } from '../core/save/SaveGames';
import { NEUTRAL } from '../simulation/Diplomacy';
import { battleTitle } from '../campaign/battleTitle';
import { el } from './dom';
import { menuButton, openPage, sureButton, type MenuPage } from './menuScreen';
import { showMentat } from './Mentat';
import { showMissionNotes } from './MissionNotes';
import { applySettings, controlsButton, showOptions, type BattleSettings } from './Options';
import { playedTime } from './playedTime';
import { showSaves } from './SavePage';
import { enemiesOf, onlyWatches, ownSide } from './Sides';

/** What wins a skirmish, and how much of it is left. */
function goalOf({ house, commands, game, diplomacy }: GameContext): string {
  if (house.skirmishOptions?.victoryCondition === 'conyard') return 'To win: destroy the enemy Construction Yards';
  const left = buildingQuery(game.getWorld()).filter(eid => Owner.playerId[eid] < NEUTRAL && !diplomacy.isFriend(PLAYER, Owner.playerId[eid]) && Health.current[eid] > 0 && !commands.buildingDef(eid)?.excludeFromSkirmishLose).length;
  return `To win: destroy everything. Enemy buildings left: ${left}`;
}

/** Out of a battle that others fight on: a computer plays for who goes. */
export async function leaveBattle({ together }: GameContext): Promise<void> {
  await together?.leave();
  await toMainMenu();
}

/** The menu over a battle. Where several people fight it does not stop it: only 'Pause for all' does. */
export class PauseMenu {
  private page: MenuPage | null = null;
  /** The battle was stopped by this menu and not by F9: it goes on when the menu closes. */
  private pausedByMenu = false;
  private readonly settings: BattleSettings;

  constructor(private readonly ctx: GameContext) {
    const { input, game, fogOfWar, unitRenderer, commandManager, scene, sides } = ctx;
    // Against people nobody sees more than the others
    const mayLiftFog = !enemiesOf(ctx).some(side => sides[side].person !== undefined);
    this.settings = {
      setScrollSpeed: factor => input.setScrollSpeed(factor),
      setSpeed: factor => game.setSpeed(factor),
      speed: () => game.getSpeed(),
      isForAll: isShared(sides),
      mayLiftFog,
      setFogEnabled: on => fogOfWar.setEnabled((on || !mayLiftFog) && !onlyWatches(ctx)),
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
    const { ctx } = this, { game, campaign, victorySystem, mission, house, setup, sides, together } = ctx;
    if (!together && !game.isPaused()) { game.pause(); this.pausedByMenu = true; }
    document.body.classList.add('menu-open');

    const isWatching = house.gameMode === 'observer', retreat = campaign?.retreat, mayBeSaved = !isWatching && maySave(ctx);
    const resume = menuButton('btn go wide', together ? 'Back to the battle' : 'Resume', () => this.close());
    // A single mission and the lesson count for nothing: there is nothing to give up
    const giveUp = isWatching || mission || victorySystem.isBeaten(PLAYER) ? null : sureButton('btn', 'Give up', 'Really give up?', () => {
      this.close();
      if (isShared(sides)) ctx.orders.give({ type: 'giveUp' }); else victorySystem.giveUp();
    });
    // A friend who fights along has no say in what becomes of the campaign
    const ofCampaign = campaign?.isOwn ? [
      retreat ? sureButton('btn', 'Retreat', `The battle is lost then. Saves ${RETREAT_UNITS} units`, () => { this.close(); retreat(); }) : null,
      sureButton('btn', 'Give up', 'Really? It counts as lost', () => { this.close(); campaign.giveUp(); }),
      sureButton('btn', 'Back to the map', together ? 'For all of you. The battle begins anew there' : 'The battle begins anew there', () => campaign.backToMap()),
    ] : [];
    const leaving = together ? [
      menuButton('btn', together.standing.paused ? 'Resume for all' : 'Pause for all', () => { this.close(); together.pause(!together.standing.paused); }),
      ...ofCampaign, giveUp,
      giveUp ? sureButton('btn', 'Leave', 'For good? A computer plays on', () => void leaveBattle(ctx)) : menuButton('btn', 'Leave', () => void leaveBattle(ctx)),
    ] : campaign ? [
      ...ofCampaign, menuButton('btn', 'Main menu', toMainMenu),
    ] : [
      sureButton('btn', 'Restart', 'Restart now?', () => restart(ctx)),
      giveUp,
      menuButton('btn', 'Main menu', toMainMenu),
    ];
    this.page = openPage(el('div', 'screen over', [el('div', 'glass sheet pause', [
      el('h2', 'title', together ? 'Menu' : 'Paused'), el('p', 'label', `${isWatching || mission ? '' : `${HOUSES[ownSide(ctx).prefix as HouseId]?.name ?? house.name} on `}${battleTitle(setup)}, ${playedTime(game.getTickCount())}`),
      isWatching || setup.battle || mission ? null : el('p', 'label', goalOf(ctx)),
      together ? el('p', 'label', 'The battle goes on') : null,
      el('div', 'pause-list', [
        resume,
        setup.battle ? menuButton('btn', 'Task and messages', () => showMissionNotes(ctx, setup.battle!)) : null,
        mayBeSaved ? menuButton('btn', 'Save', () => void showSaves({ onLoad: load, ctx })) : null,
        together && !mayBeSaved ? null : menuButton('btn', 'Load', () => void showSaves({ onLoad: load })),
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
