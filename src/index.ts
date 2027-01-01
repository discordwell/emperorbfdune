import './ui/ui.css';
import * as THREE from 'three';
import { parseRules } from './config/RulesParser';
import { sidesOf } from './config/sides';
import { markOffered, parseArtIni } from './config/ArtIniParser';
import { askedSeat, askedSkirmish, skirmishAddress, skirmishOf, skirmishSetup } from './config/skirmish';
import { loadConstants, loadSpiceMoundConfig } from './utils/Constants';
import { later, openLater } from './utils/Later';
import { AudioManager } from './audio/AudioManager';
import { wireBattleSounds } from './audio/BattleSounds';
import { campaignControls, campaignOfRoom, endCampaignBattle, nextCampaignBattle, type CampaignChoice } from './campaign/CampaignStart';
import { loadGameTexts } from './campaign/GameTexts';
import { askedMission } from './campaign/SingleMission';
import { openText } from './import/files';
import { EventBus } from './core/EventBus';
import { Harvester, Health, MoveTarget, AttackTarget, Owner, Position, Rotation, BuildingType, UnitType, buildingQuery, hasComponent, unitQuery } from './core/ECS';
import type { GameContext } from './core/GameContext';
import { battleAgain, keepBattle } from './core/KeepBattle';
import { PLAYER, sitAt } from './core/Me';
import type { Battle } from './net/Battle';
import { isCampaignRoom } from './net/campaignRoom';
import { roomOfAddress } from './net/enterRoom';
import { rulesRead } from './net/sameGame';
import { replayOf } from './core/ReplaySystem';
import { startSession, type BattleSetup, type Progress } from './core/Session';
import { buildTypeRegistries } from './core/TypeRegistry';
import { SaveMismatch } from './core/save/StateImage';
import { captureState } from './core/save/GameState';
import { takeRequestedBattle } from './core/save/SaveGames';
import type { SavedBattle } from './core/save/SaveFile';
import { isEditorMode, launchEditor } from './editor/EditorEntry';
import { initFilms } from './ui/FilmPlayer';
import { watchHand } from './ui/hand';
import { endLoading, hideLoading, showBattleLoading, updateLoading } from './ui/LoadingScreen';
import { MainMenu } from './ui/MainMenu';
import { meetOthers } from './ui/Mates';
import { showNotice } from './ui/Notice';
import { watchHands } from './ui/SameSide';

async function main(): Promise<void> {
  if (isEditorMode()) {
    await launchEditor();
    return;
  }

  watchHand();
  updateLoading(40, 'Loading game data');
  const text = async (file: string) => await openText(`/extracted/MODEL0001/${file}`) ?? '';
  const [rulesText, artText] = await Promise.all([text('rules.txt'), text('ArtIni.txt'), loadGameTexts()]);
  updateLoading(80, 'Reading the rules');
  rulesRead(rulesText, artText);
  const gameRules = parseRules(rulesText);
  const artMap = parseArtIni(artText);
  markOffered(gameRules, artMap);
  loadConstants(gameRules.general);
  loadSpiceMoundConfig(gameRules.spiceMound);
  const typeRegistry = buildTypeRegistries(gameRules);

  const audioManager = new AudioManager();
  initFilms(audioManager);
  const begun = await savedBattle();

  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);

  const choice: Choice | null = begun ? { setup: begun.setup, savedGame: begun, picture: null } : await chooseBattle(audioManager, canvas, renderer);
  if (!choice) { window.location.reload(); return; }
  const { setup, savedGame, picture, together } = choice;
  const { house, battle } = setup;
  sitAt(Math.min(together ? together.mySide ?? 0 : askedSeat(window.location.search) ?? savedGame?.info.seat ?? 0, sidesOf(house).length - 1), together?.mySide === null);
  const { prefix } = sidesOf(house)[PLAYER];
  // Loading the page again fights the same battle again, also when it came out of a saved game
  if (!battle && !together) history.replaceState(history.state, '', skirmishAddress(skirmishOf(setup), PLAYER));
  showBattleLoading(setup, picture);
  const progress: Progress = (percent, text) => { together?.loading(percent / 100); updateLoading(percent, text); };
  audioManager.setPlayerFaction(prefix);

  let ctx: GameContext;
  try {
    ctx = await startSession({ gameRules, artMap, typeRegistry, audioManager, renderer }, { ...setup, savedGame }, progress);
  } catch (error) {
    if (!savedGame) throw error;
    await refuse(error);
    window.location.href = '/';
    return;
  }
  if (battle) {
    ctx.campaign = campaignControls(ctx, together ?? null);
    EventBus.on('campaign:battle-over', result => endCampaignBattle(ctx, result));
  }

  // Now only what the first picture shows. The rest of what the houses in this battle can build comes while it runs,
  // and everything else when it appears.
  progress(60, 'Models');
  await ctx.unitRenderer.enterAll(ctx.game.getWorld(), (done, total) => progress(60 + (done / total) * 35, `Models ${done} of ${total}`));
  // The piece is as large as half of all that is loaded so far
  audioManager.playMusic('battle', battle?.phase);
  await audioManager.loadFirst(prefix);
  const typeNames = soonNeeded(ctx);
  ctx.effectsManager.loadLater(typeNames);
  ctx.unitRenderer.loadLater(typeNames);
  wireBattleSounds(ctx, audioManager);
  EventBus.on('production:started', ({ unitType, isBuilding }) => ctx.unitRenderer.expect(unitType, isBuilding));

  if (together) { together.take(ctx); meetOthers(ctx, together); watchHands(ctx, together); }
  else if (house.gameMode !== 'observer') keepBattle(ctx);
  // A browser may keep the page that was left, for its Back button: then without what it holds on the graphics card.
  // This comes after the battle was kept, which takes a last picture.
  window.addEventListener('pagehide', event => { if (event.persisted) ctx.scene.renderer.forceContextLoss(); });
  window.addEventListener('pageshow', event => { if (event.persisted) window.location.reload(); });
  ctx.game.start();
  // Whoever loads a battle first looks where he stands. A scene of a mission goes on: nobody could end a pause in it
  // With others it goes on: they would all stand still whenever one of them comes back
  if (savedGame && !together && !document.body.classList.contains('mission-film')) ctx.game.pause();
  // The first picture of the battle stands behind the loading screen before that goes
  const showBattle = (): void => {
    if (ctx.game.getTickCount() < 1 && !together && !ctx.game.isPaused()) { requestAnimationFrame(showBattle); return; }
    endLoading();
    openLater();
  };
  requestAnimationFrame(showBattle);
  offerDebugging(ctx);
}

/** The battle that this page was asked to load, or the one in which it was before it was loaded again. */
async function savedBattle(): Promise<SavedBattle | null> {
  try {
    return await takeRequestedBattle();
  } catch (error) {
    await refuse(error);
    return null;
  }
}

function refuse(error: unknown): Promise<void> {
  console.error('Cannot load the saved game:', error);
  hideLoading();
  return showNotice(error instanceof SaveMismatch ? 'This saved game is from another version of the game.' : 'The saved game cannot be read.');
}

/** `together`: the battle is fought with others, over the line. */
interface Choice { setup: BattleSetup; savedGame: SavedBattle | null; picture: string | null; together?: Battle }

/** From the address, from the campaign that goes on, or from the main menu. Null when the save that was chosen there cannot be read. */
async function chooseBattle(
  audio: AudioManager, canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer,
): Promise<Choice | null> {
  const skirmish = askedSkirmish(window.location.search);
  const room = roomOfAddress();
  const asked = room ? null : battleAgain() ?? (skirmish ? skirmishSetup(skirmish) : askedMission(window.location.search));
  if (asked) return { setup: asked, savedGame: null, picture: null };
  const overlay = document.getElementById('ui-overlay')!;
  overlay.style.display = 'none';
  const plain = new URLSearchParams(window.location.search).get('ui') === '2d';
  hideLoading();
  const ofCampaign = isCampaignRoom(room) ? await campaignOfRoom(audio, room) : room ? null : await nextCampaignBattle(audio);
  const choice = ofCampaign ? choiceOf(ofCampaign, null) : await chooseInMenu(new MainMenu(audio, canvas, plain ? null : renderer), isCampaignRoom(room) ? null : room);
  overlay.style.display = '';
  return choice;
}

async function chooseInMenu(menu: MainMenu, room: string | null): Promise<Choice | null> {
  const chosen = await menu.run(room), picture = menu.lastPicture;
  if (chosen !== 'saved') return choiceOf(chosen, picture);
  const savedGame = await savedBattle();
  return savedGame && { setup: savedGame.setup, savedGame, picture };
}

/** With others, or alone */
const choiceOf = (chosen: CampaignChoice, picture: string | null): Choice => 'begun' in chosen
  ? { setup: chosen.begun.start.setup, savedGame: chosen.begun.savedGame, picture, together: chosen.begun.battle } : { setup: chosen, savedGame: null, picture };

/** What the houses in this battle can build. */
function soonNeeded({ gameRules, sides }: GameContext): string[] {
  const houses = new Set(sides.map(({ prefix }) => prefix));
  return [...gameRules.units.values(), ...gameRules.buildings.values()]
    .filter(({ name, offered }) => offered && (houses.has(name.slice(0, 2)) || ['Harvester', 'MCV', 'Carryall'].includes(name)))
    .map(({ name }) => name);
}

/** For the console and for scripts that play the game (tools/play). */
function offerDebugging(ctx: GameContext): void {
  const spawn = (make: GameContext['spawnUnit'] | GameContext['spawnBuilding']) => (name: string, owner: number, x: number, z: number) =>
    make(ctx.game.getWorld(), name, owner, x, z);
  const count = (query: typeof unitQuery) => {
    const counts: Record<number, number> = {};
    for (const eid of query(ctx.game.getWorld())) if (Health.current[eid] > 0) counts[Owner.playerId[eid]] = (counts[Owner.playerId[eid]] ?? 0) + 1;
    return counts;
  };
  Object.assign(window, {
    game: ctx.game, ctx, rules: ctx.gameRules, fogOfWar: ctx.fogOfWar, sandworm: ctx.sandwormSystem, later,
    spawnUnit: spawn(ctx.spawnUnit), spawnBuilding: spawn(ctx.spawnBuilding),
    _ecsRefs: { buildingQuery, unitQuery, Health, Owner, Position, Rotation, UnitType, BuildingType, Harvester, MoveTarget, AttackTarget, hasComponent },
    _eventBus: EventBus,
    debug: {
      /** The side that sits at this screen */
      seat: PLAYER,
      /** This game with all orders so far; tools/battle/same.mjs plays such a record again. */
      replay: () => JSON.stringify(replayOf(ctx)),
      /** The whole state, as a save has it; tools/play/saves.mjs compares two of them. */
      state: () => captureState(ctx),
      missingModels: () => ctx.unitRenderer.getMissingModels(),
      gameStateSnapshot: () => ({
        tick: ctx.game.getTickCount(), playerUnits: count(unitQuery), playerBuildings: count(buildingQuery),
        credits: Array.from({ length: ctx.totalPlayers }, (_, player) => ctx.harvestSystem.getSolaris(player)),
      }),
    },
  });
}

main().catch((error: unknown) => {
  console.error(error);
  hideLoading();
  const canDraw = document.createElement('canvas').getContext('webgl2') !== null;
  void showNotice(canDraw ? 'The game could not start. Load the page again.' : 'This browser draws nothing in 3D now. Turn on its hardware acceleration, or take another browser.');
});
