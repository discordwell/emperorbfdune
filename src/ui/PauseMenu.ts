import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { isShared } from '../config/sides';
import { HOUSES, type HouseId } from '../config/skirmish';
import { exitGame, load, restart, toEditor, toMainMenu } from '../core/KeepBattle';
import { RETREAT_UNITS, whoCanFlee } from '../campaign/Retreat';
import { Health, Owner, buildingQuery } from '../core/ECS';
import { maySave } from '../core/save/SaveGames';
import { NEUTRAL } from '../simulation/Diplomacy';
import { battleTitle } from '../campaign/battleTitle';
import { el, setText } from './dom';
import { menuButton, openPage, sureButton, type MenuPage } from './menuScreen';
import { showMentat } from './Mentat';
import { fightsPeople, MenuPause } from './MenuPause';
import { showMissionNotes } from './MissionNotes';
import { applySettings, controlsButton, showOptions, type BattleSettings } from './Options';
import { playedTime } from './playedTime';
import { showSaves } from './SavePage';
import { isForYards, onlyWatches, ownSide } from './Sides';

/** What wins a skirmish, and how much of it is left. */
function goalOf(ctx: GameContext): string {
  const { commands, game, diplomacy } = ctx;
  if (isForYards(ctx)) return 'To win: destroy the enemy Construction Yards';
  const left = buildingQuery(game.getWorld()).filter(eid => Owner.playerId[eid] < NEUTRAL && !diplomacy.isFriend(PLAYER, Owner.playerId[eid]) && Health.current[eid] > 0 && !commands.buildingDef(eid)?.excludeFromSkirmishLose).length;
  return `To win: destroy everything. Enemy buildings left: ${left}`;
}

/** Out of a battle that others fight on: a computer plays for who goes, until he comes back. */
export async function leaveBattle({ together }: GameContext): Promise<void> {
  await together?.leave();
  await toMainMenu();
}

const LOOK_EVERY = 200;

/** The menu over a battle, and its pause (MenuPause.ts). */
export class PauseMenu {
  private page: MenuPage | null = null;
  private readonly pause: MenuPause;
  private looking: ReturnType<typeof setInterval> | undefined;
  private readonly settings: BattleSettings;

  constructor(private readonly ctx: GameContext) {
    const { input, game, fogOfWar, unitRenderer, commandManager, scene, sides } = ctx;
    // Against people nobody sees more than the others
    const mayLiftFog = !fightsPeople(ctx);
    this.pause = new MenuPause(ctx);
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
    const { ctx, pause } = this, { game, campaign, victorySystem, mission, house, setup, sides, together } = ctx;
    pause.begin();
    document.body.classList.add('menu-open');

    const isWatching = house.gameMode === 'observer', retreat = campaign?.retreat, mayBeSaved = !isWatching && maySave(ctx);
    const title = el('h2', 'title'), state = el('p', 'label');
    const resume = menuButton('btn go wide', '', () => { this.close(); if (pause.goesWithMenu && pause.by()) together?.pause(false); });
    const pauseForAll = menuButton('btn', '', () => { this.close(); together?.pause(!pause.by()); });
    // A single mission and the lesson count for nothing: there is nothing to give up
    const giveUp = isWatching || mission || victorySystem.isBeaten(PLAYER) ? null : sureButton('btn', 'Give up', 'Really give up?', () => {
      this.close();
      if (isShared(sides)) ctx.orders.give({ type: 'giveUp' }); else victorySystem.giveUp();
    });
    // A friend who fights along has no say in what becomes of the campaign
    const fleeing = whoCanFlee(ctx, PLAYER).length, tooFew = fleeing < RETREAT_UNITS ? `, you have ${fleeing}` : '';
    const ofCampaign = campaign?.isOwn ? [
      retreat ? sureButton('btn', 'Retreat', `The battle is lost then. ${RETREAT_UNITS} units must get away${tooFew}`, () => { this.close(); retreat(); }) : null,
      sureButton('btn', 'Give up', 'Really? It counts as lost', () => { this.close(); campaign.giveUp(); }),
      sureButton('btn', 'Back to the map', together ? 'For all of you. The battle begins anew there' : 'The battle begins anew there', () => campaign.backToMap()),
    ] : [];
    // A saved game is for its owner alone: the others hear that he goes
    const onLoad = together ? (slot: string) => void together.leave().then(() => load(slot)) : load, note = together ? 'Who loads a game leaves the others and goes on alone' : '';
    const leaving = together ? [
      pauseForAll, ...ofCampaign, giveUp,
      menuButton('btn', 'Main menu', () => void leaveBattle(ctx)),
    ] : campaign ? [
      ...ofCampaign, menuButton('btn', 'Main menu', toMainMenu),
    ] : [
      sureButton('btn', 'Restart', 'Restart now?', () => restart(ctx)),
      giveUp,
      setup.drawn ? menuButton('btn', 'Map editor', () => void toEditor(ctx)) : null,
      menuButton('btn', 'Main menu', toMainMenu),
    ];
    // No question before it: the main menu leads back to every battle that is not over, also to one with others
    const exit = menuButton('btn last', 'Exit game', () => {
      exit.disabled = true;
      void exitGame(ctx).then(() => { exit.disabled = false; });
    });
    const draw = (): void => {
      const by = pause.by();
      setText(title, by ? 'Paused' : 'Menu');
      setText(state, !together ? '' : !by ? 'The battle goes on' : by === 'me' ? 'For all of you. Anybody can resume' : `${by} paused the battle`);
      setText(resume, by && pause.goesWithMenu ? 'Resume' : 'Back to the battle');
      setText(pauseForAll, by ? 'Resume for all' : 'Pause for all');
      pauseForAll.hidden = pause.goesWithMenu && by !== null;
    };
    draw();
    if (together) this.looking = setInterval(draw, LOOK_EVERY);
    this.page = openPage(el('div', 'screen over', [el('div', 'glass sheet pause', [
      title, el('p', 'label', [`${isWatching || mission ? '' : `${HOUSES[ownSide(ctx).prefix as HouseId]?.name ?? house.name} on `}${battleTitle(setup)}, ${playedTime(game.getTickCount())}`]),
      isWatching || setup.battle || mission ? null : el('p', 'label', goalOf(ctx)),
      state,
      el('div', 'pause-list', [
        resume,
        setup.battle ? menuButton('btn', 'Task and messages', () => showMissionNotes(ctx, setup.battle!)) : null,
        mayBeSaved ? menuButton('btn', 'Save', () => void showSaves({ onLoad, note, ctx, onSaved: () => { this.close(); ctx.selectionPanel.addMessage('Game saved', '#44ff44'); } })) : null,
        together && !mayBeSaved ? null : menuButton('btn', 'Load', () => void showSaves({ onLoad, note })),
        menuButton('btn', 'Options', () => void showOptions(ctx.audioManager, this.settings)),
        controlsButton(),
        menuButton('btn', 'Mentat', () => showMentat(ctx)),
        ...leaving, exit,
      ]),
    ])]), () => this.close(), resume);
    this.page.element.dataset.page = 'pause';
  }

  close(): void {
    if (!this.page) return;
    this.page.close();
    this.page = null;
    clearInterval(this.looking);
    document.body.classList.remove('menu-open');
    this.pause.end();
  }
}
