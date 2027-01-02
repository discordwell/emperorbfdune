import type * as THREE from 'three';
import type { AudioManager } from '../audio/AudioManager';
import { savedCampaign, startCampaign } from '../campaign/CampaignFlow';
import { missionSetup } from '../campaign/CampaignSetup';
import { runCampaign } from '../campaign/CampaignStart';
import { HOUSE_FILM, INTRO_FILMS } from '../campaign/Films';
import { forgetRoom, mayBeHost } from '../campaign/Host';
import { LESSON } from '../campaign/Lesson';
import { HOUSES, STRENGTHS, lastSkirmish, skirmishSetup } from '../config/skirmish';
import { expectSoon, likelySkirmish } from '../core/Ahead';
import type { BattleSetup } from '../core/Session';
import { askForSave, battleToGoBackTo } from '../core/save/SaveGames';
import { openedAt } from '../core/save/OpenBattles';
import { copying, hasOwnCopy, onArrived, onCopying, showFiles } from '../import/ownCopy';
import { whatIsMissing } from '../import/recognise';
import { look } from '../import/storage';
import { enterRoom, waitingCampaign } from '../net/enterRoom';
import { forgetLeftBattle, leftBattle } from '../net/ownCopy';
import type { Begun } from '../net/Room';
import { showFilmMenu } from './FilmMenu';
import { isNew, loadFilms, playFilmsOnce } from './FilmPlayer';
import { chooseHouse, type Difficulty } from './HouseSelect';
import type { FrontEndScene } from './FrontEndScene';
import { MenuStage } from './MenuStage';
import { showRoom } from './RoomScreen';
import { setUpSkirmish } from './SkirmishSetup';
import { showOptions } from './Options';
import { showSaves } from './SavePage';
import { showNotice } from './Notice';
import { showWifi, type WifiChoice } from './WifiPage';
import { el, setHouseTint, setText } from './dom';
import { wordmark } from './emblem';
import { followBackInMenu } from './menuBack';
import { isOnTop, menuButton, openPage } from './menuScreen';

/** This tab has shown the title before. */
const GREETED = 'ebfd_greeted';

interface Files { hasFilms: boolean; hasNewIntro: boolean; missing: string | null }

const lookAtFiles = async (): Promise<Files> => ({
  hasFilms: Object.keys(await loadFilms()).length > 0,
  hasNewIntro: await isNew('intro', INTRO_FILMS),
  missing: hasOwnCopy() ? whatIsMissing(await look()) : null,
});

/** True as long as campaign/CampaignDifficulty.ts and ai/Skill.ts say so */
const CAMPAIGN_RULES: Record<Difficulty, string> = {
  easy: 'Double reinforcements, second chances',
  normal: 'As in the original. Five defeats in chapter 3 end it',
  hard: 'A fast, rich enemy, no new armies',
};

interface Entry { label: string; note?: string; run: () => void }
/** A battle with others begins in their room. */
export type Chosen = BattleSetup | { begun: Begun };
type Way = 'continue' | 'campaign' | 'training' | 'together' | 'skirmish' | WifiChoice;

/** From the title to the choice of a battle. The game takes over the canvas afterwards. */
export class MainMenu {
  private readonly stage: MenuStage;
  /** The menu's last picture, for the loading screen to stand on. */
  lastPicture: HTMLCanvasElement | null = null;

  private unfollowBack = (): void => {};

  constructor(
    private readonly audio: AudioManager,
    private readonly canvas: HTMLCanvasElement,
    private readonly renderer: THREE.WebGLRenderer | null,
  ) {
    this.stage = new MenuStage(renderer);
  }

  /**
   * The battle that the player has set up, or 'saved' when he wants the save for which he has asked. `room`: a friend
   * waits there, so there is no film and no title before it.
   */
  async run(room: string | null = null): Promise<Chosen | 'saved'> {
    // Not after a battle, when the film was still on its way at the beginning
    if (!room && !sessionStorage.getItem(GREETED)) await playFilmsOnce('intro', INTRO_FILMS);
    sessionStorage.setItem(GREETED, '1');
    for (let invited = room; ; invited = null) {
      this.audio.playMusic('title');
      this.unfollowBack();
      this.unfollowBack = followBackInMenu();
      const next = invited ? 'together' : await this.title();
      const setup = next === 'saved' ? next : await this.follow(next, invited);
      if (!setup) continue;
      this.unfollowBack();
      this.lastPicture = this.stage.snapshot();
      this.stage.dispose();
      return setup;
    }
  }

  /** Null: back to the title. */
  private async follow(way: Way, room: string | null): Promise<Chosen | null> {
    if (typeof way === 'object') return this.together(way.join);
    switch (way) {
      case 'host': return this.together(null, true);
      case 'continue': return this.campaign();
      case 'campaign': return await this.newCampaign() ? this.campaign() : null;
      case 'training': return missionSetup(LESSON, 'normal', Date.now() >>> 0);
      case 'together': return this.together(room);
      case 'skirmish': {
        const battle = await setUpSkirmish(this.stage);
        return battle && skirmishSetup(battle);
      }
    }
  }

  /** Null for a new room. The address names it from then on, so that loading the page again leads back into it. */
  private async together(code: string | null, isHost = false): Promise<Chosen | null> {
    const room = await enterRoom(code, isHost);
    Object.assign(window, { room }); // for scripts (tools/together)
    const end = await showRoom(this.stage, room);
    if (end !== 'begin') {
      // Who was sent away is still known there, and does not come in again as somebody new
      room.leave(end !== 'out');
      if (end === 'out') void showNotice('The host has sent you away');
      const campaign = waitingCampaign();
      if (campaign) return new Promise(() => setTimeout(() => location.assign(`/?room=${campaign}`), 400)); // the others hear first that I go
      history.replaceState(null, '', '/');
      return null;
    }
    return { begun: await room.begun };
  }

  /** The planet with the game's name. */
  private showTitle(): Promise<FrontEndScene | null> {
    return this.stage.show('MAIN.XBF', 'side', scene => {
      scene.pose(2017);
      for (const node of scene.matching(/^(single|mplayer|exit|options|tutorial|skirmish|internet|lan|back|load|campaign|easy|normal|hard|#legal)\d*$/)) node.visible = false;
      scene.loop('^planet', 0, 2000);
      scene.loop('small planet 05', 0, 2000);
      asReleased(scene);
    });
  }

  private async title(): Promise<Way | 'saved'> {
    setHouseTint('');
    let [files, battle] = await Promise.all([
      lookAtFiles(),
      battleToGoBackTo(),
      this.showTitle(),
    ]);
    const running = campaignNote(), together = leftBattleOfOthers();
    return new Promise(resolve => {
      const closed = new AbortController();
      const go = (next: Way | 'saved') => () => { closed.abort(); page.close(); resolve(next); };
      // In this page: loading it anew would end the copying of the player's discs
      const load = (slot: string): void => { askForSave(slot); go('saved')(); };
      const main = (): (Entry | Entry[])[] => {
        const withOthers = together && (!battle || together.time > openedAt(battle.slot)) ? together : null, alone = withOthers ? null : battle;
        return [
          ...(withOthers ? [{ label: 'Back to the battle', note: withOthers.note, run: () => { forgetLeftBattle(); location.assign(`/?room=${withOthers.room}`); } }] : []),
          ...(alone ? [{ label: 'Back to the battle', note: alone.note, run: () => load(alone.slot) }] : []),
          ...(running ? [{ label: 'Continue campaign', note: running, run: go('continue') }] : []),
          { label: 'New campaign', note: 'Alone or with a friend', run: go('campaign') },
          { label: 'Training', run: go('training') },
          [
            { label: 'Play together', note: 'A battle with friends', run: go('together') },
            { label: 'Play on this Wi-Fi', note: 'Games near you', run: () => showWifi(choice => go(choice)()) },
          ],
          { label: 'Skirmish', run: go('skirmish') },
          { label: 'Load game', run: () => void showSaves({ onLoad: load }).then(lookForBattle) },
        ];
      };
      const entry = ({ label, note, run }: Entry, className = 'fe-btn'): HTMLElement =>
        menuButton(className, [el('span', '', label), note ? el('small', '', [note]) : null], run);
      const rows = (): HTMLElement[] => main().map(one => Array.isArray(one) ? el('div', 'fe-pair', one.map(each => entry(each))) : entry(one));
      const list = el('nav', 'home-list', rows());
      /** He may have deleted it in the list of saved games. */
      const lookForBattle = async (): Promise<void> => {
        const now = await battleToGoBackTo();
        if (now?.slot === battle?.slot) return;
        battle = now;
        list.replaceChildren(...rows());
      };
      const left = el('div', 'corner-left corner-stack'), filesNote = el('small');
      // Hundreds of times while two gigabytes come in: the buttons stay, and only this text changes
      const tellCopying = (): void => {
        const percent = copying();
        setText(filesNote, percent === null ? files.missing ?? '' : `Copying, ${percent} %`);
      };
      let drawn = '';
      const drawLeft = (): void => {
        tellCopying();
        const { hasFilms, hasNewIntro } = files, now = JSON.stringify([hasFilms, hasNewIntro, hasOwnCopy()]);
        if (now === drawn) return;
        drawn = now;
        left.replaceChildren(...[
          hasFilms ? entry({ label: 'Films', note: hasNewIntro ? 'Opening film ready' : undefined, run: () => void showFilmMenu().then(() => lookAgain()) }) : null,
          // It is made for a mouse and a large screen
          matchMedia('(pointer: coarse) and ((max-width: 700px) or (max-height: 500px))').matches ? null : entry({ label: 'Map editor', run: () => { window.location.href = '/?mode=editor'; } }),
          hasOwnCopy() ? menuButton('fe-btn', [el('span', '', 'Game files'), filesNote], showFiles) : null,
        ].filter(one => one !== null));
      };
      // One after the other: an older look must not come after a newer one
      let turn = Promise.resolve();
      const lookAgain = (next?: () => Promise<void>): void => {
        turn = turn.then(async () => {
          files = await lookAtFiles();
          drawLeft();
          await next?.();
        });
      };
      drawLeft();
      // The sound and the films may still be on their way from the player's disc
      onCopying(tellCopying, closed.signal);
      onArrived(() => lookAgain(async () => {
        // It belongs to the beginning, but he was faster. Once he is busy with something the button only says that it is ready
        if (!files.hasNewIntro || !isOnTop(page) || document.hidden) return;
        await playFilmsOnce('intro', INTRO_FILMS);
        lookAgain();
      }), closed.signal);
      const page = openPage(el('div', `screen home${this.stage.isScenic ? ' scenic' : ''}`, [
        wordmark(),
        list,
        left,
        entry({ label: 'Options', run: () => void showOptions(this.audio) }, 'fe-btn corner-right'),
      ]));
      page.element.dataset.page = 'home';
      // Many fight the same one again, and its files are in the browser already
      const last = lastSkirmish();
      if (last) expectSoon(likelySkirmish(last));
    });
  }

  /** Its own screens stand on the page's sky, not on the original's scene. */
  private campaign(): Promise<Chosen | null> {
    // Not every page of a campaign has a way back
    this.unfollowBack();
    this.stage.leave();
    return runCampaign(this.audio);
  }

  /** False when the player goes back. */
  private async newCampaign(): Promise<boolean> {
    for (;;) {
      const strength = await this.strength();
      if (!strength) return false;
      const house = await chooseHouse(this.stage);
      if (!house) continue;
      forgetRoom();
      startCampaign(house, strength);
      await playFilmsOnce(`houseChosen:${house}`, [HOUSE_FILM[house]]);
      return true;
    }
  }

  /** The original asked for the strength in the main menu, in place of its first buttons. */
  private async strength(): Promise<Difficulty | null> {
    // Who comes back from the houses has their planets behind him
    await this.showTitle();
    return new Promise(resolve => {
      const done = (value: Difficulty | null): void => { page.close(); resolve(value); };
      const buttons = STRENGTHS.map(({ id, name }) => menuButton('fe-btn', [el('span', '', `${name} campaign`), el('small', '', CAMPAIGN_RULES[id])], () => done(id)));
      const running = campaignNote();
      const page = openPage(el('div', `screen home${this.stage.isScenic ? ' scenic' : ''}`, [
        wordmark(),
        el('nav', 'home-list', [running && el('p', 'ends', `Ends the campaign of ${running}`), ...buttons]),
        menuButton('fe-btn corner-left', 'Back', () => done(null)),
      ]), () => done(null), buttons[1]);
      page.element.dataset.page = 'strength';
    });
  }
}

/** The released game shows the planet nearer and the name a little farther away than this file of its makers. */
function asReleased(scene: FrontEndScene): void {
  scene.resize(1.9, '^planet', 'cloud', 'glow', 'glow01');
  scene.push(48, 'Box02', 'DarkTitle1', 'DarkTitle02', 'DarkTitle03');
  scene.dim(0.45, '^Cylinder01');
  scene.dim(0.72, '^ring 1', '^ring 02', 'ring 03');
  // A brown ball under bright bands of dust
  scene.dim(0x9a7a62, '^planet');
  scene.addLight('cloud');
}

/** With others. Whose own campaign it belongs to finds it where the campaign goes on. */
function leftBattleOfOthers(): ReturnType<typeof leftBattle> {
  const left = leftBattle();
  return left && !mayBeHost(left.room) ? left : null;
}

/** "Atreides, Chapter 2": the campaign that is under way, or null. */
function campaignNote(): string | null {
  const campaign = savedCampaign();
  return campaign && `${HOUSES[campaign.house].name}, ${campaign.chapter}`;
}
