import './ui/ui.css';
import * as THREE from 'three';
import { isOwnMap } from './config/ownMaps';
import { sidesOf } from './config/sides';
import { askedSeat, askedSkirmish, skirmishAddress, skirmishOf, skirmishSetup } from './config/skirmish';
import { later, openLater } from './utils/Later';
import { AudioManager } from './audio/AudioManager';
import { wireBattleSounds } from './audio/BattleSounds';
import { campaignControls, campaignOfRoom, endCampaignBattle, nextCampaignBattle, type CampaignChoice } from './campaign/CampaignStart';
import { loadGameTexts } from './campaign/GameTexts';
import { askedMission } from './campaign/SingleMission';
import { openText, sent } from './import/files';
import { filesVersion } from './import/ownCopy';
import { expectBattle, expectFrom, expectOn, expectWith, housesSeen, type Likely } from './core/Ahead';
import { EventBus } from './core/EventBus';
import * as ecs from './core/ECS';
import { Harvester, Health, MoveTarget, AttackTarget, Owner, Position, Rotation, BuildingType, UnitType, buildingQuery, hasComponent, unitQuery } from './core/ECS';
import { readGameData } from './core/GameData';
import type { GameContext } from './core/GameContext';
import { battleAgain, keepBattle } from './core/KeepBattle';
import { PLAYER, sitAt } from './core/Me';
import type { Battle } from './net/Battle';
import { isCampaignRoom } from './net/campaignRoom';
import { roomOfAddress } from './net/enterRoom';
import { rulesRead } from './net/sameGame';
import { replayOf } from './core/ReplaySystem';
import { startSession, type BattleSetup, type Progress } from './core/Session';
import { SaveMismatch } from './core/save/StateImage';
import { captureState } from './core/save/GameState';
import { leaveRefusedBattle, takeRequestedBattle } from './core/save/SaveGames';
import { restoreCampaign, wholeBattle, type KeptBattle } from './core/save/SaveFile';
import { engineHere, readEngine, setEngineHere } from './engine/Engine';
import { openEditor } from './editor/Editor';
import { RulesWorker } from './twin/RulesWorker';
import { startTwin } from './twin/startTwin';
import { BY_CELL, BY_ENTITY, BY_SHOT } from './twin/columns';
import { TOLD } from './twin/told';
import { twinOf } from './twin/twin';
import { initFilms } from './ui/FilmPlayer';
import { watchHand } from './ui/hand';
import { endLoading, hideLoading, showBattleLoading, updateLoading } from './ui/LoadingScreen';
import { MainMenu } from './ui/MainMenu';
import { meetOthers } from './ui/Mates';
import { showNotice } from './ui/Notice';
import { watchHands } from './ui/SameSide';

type Place = 'worker' | 'page' | 'old';

/**
 * Where the rules run. `?engine=page`: on the page, for scripts that step a battle by hand; `?engine=old`: there too, and all of them in
 * TypeScript. It holds for this tab until `?engine=worker`: a saved game can only go on with the engine that it was saved with.
 */
function chosenEngine(): Place {
  const KEY = 'ebfd_engine', asked = new URLSearchParams(window.location.search).get('engine') ?? sessionStorage.getItem(KEY);
  const engine = asked === 'old' || asked === 'page' ? asked : 'worker';
  sessionStorage.setItem(KEY, engine);
  return engine;
}

async function main(): Promise<void> {
  watchHand();
  const query = new URLSearchParams(window.location.search);
  if (query.get('mode') === 'editor') { await openEditor(query.get('map')); openLater(); return; }

  const room = roomOfAddress(), skirmish = askedSkirmish(window.location.search);
  const wanted = room ? null : battleAgain() ?? (skirmish ? skirmishSetup(skirmish) : askedMission(window.location.search));
  // An old address, or another browser
  const isGone = wanted !== null && !wanted.drawn && isOwnMap(wanted.mapId), asked = isGone ? null : wanted;
  // It reads its program while the page reads the game's files
  const engine = chosenEngine(), worker = engine === 'worker' ? new RulesWorker() : null;
  setEngineHere(engine === 'old' ? 'old' : 'rust');
  // Then the page has to fetch the program of the rules in Rust
  if (engine === 'page') void readEngine();
  updateLoading(40, 'Loading game data');
  const text = async (file: string) => await openText(`/extracted/MODEL0001/${file}`) ?? '';
  const texts = Promise.all([text('rules.txt'), text('ArtIni.txt'), loadGameTexts()]);
  expectWith(mapId => worker?.tell({ kind: 'expect', mapId, files: filesVersion() }));
  if (asked) expectBattle(likely(asked, askedSeat(window.location.search) ?? 0), true);
  await sent();
  // The browser takes a while to wake the graphics card up: meanwhile the files come
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production';
  expectOn(renderer, asked !== null);

  const [rulesText, artText] = await texts;
  updateLoading(80, 'Reading the rules');
  rulesRead(rulesText, artText);
  worker?.tell({ kind: 'data', rules: rulesText, art: artText, files: filesVersion() });
  const gameData = readGameData(rulesText, artText);
  expectFrom(gameData, asked !== null);

  const audioManager = new AudioManager();
  initFilms(audioManager);
  const begun = await savedBattle();
  if (isGone && !begun) {
    hideLoading();
    await showNotice('This map is not here any more.');
    history.replaceState(null, '', '/');
  }

  const choice: Choice | null = begun ? { setup: begun.setup, savedGame: begun, picture: null }
    : asked ? { setup: asked, savedGame: null, picture: null } : await chooseBattle(audioManager, canvas, renderer, room);
  if (!choice) { window.location.reload(); return; }
  const { setup, savedGame, picture, together } = choice;
  const { house, battle } = setup;
  sitAt(Math.min(together ? together.mySide ?? 0 : askedSeat(window.location.search) ?? savedGame?.info.seat ?? 0, sidesOf(house).length - 1), together?.mySide === null);
  const { prefix } = sidesOf(house)[PLAYER];
  expectBattle(savedGame ? { mapId: setup.mapId, houses: [] } : likely(setup, PLAYER), true);
  // Loading the page again fights the same battle again, also when it came out of a saved game
  if (!battle && !together) history.replaceState(history.state, '', skirmishAddress(skirmishOf(setup), PLAYER));
  showBattleLoading(setup, picture);
  const progress: Progress = (percent, text) => { together?.loading(percent / 100); updateLoading(percent, text); };
  audioManager.setPlayerFaction(prefix);
  // A mission speaks in its first steps. In a skirmish the first picture need not wait for the sound
  if (battle) void audioManager.loadTables();

  const resources = { ...gameData, audioManager, renderer, engine: engineHere() } as const;
  let ctx: GameContext;
  try {
    ctx = worker ? await startTwin(resources, { ...setup, savedGame }, worker, together !== undefined, progress)
      : await startSession(resources, { ...setup, savedGame: savedGame && await wholeBattle(savedGame) }, progress);
  } catch (error) {
    if (!savedGame) throw error;
    await refuse(error);
    window.location.reload();
    return;
  }
  if (savedGame) restoreCampaign(savedGame);
  if (battle) {
    ctx.campaign = campaignControls(ctx, together ?? null);
    EventBus.on('campaign:battle-over', result => endCampaignBattle(ctx, result));
  }

  // Now only what the first picture shows. The rest of what the houses in this battle can build comes while it runs,
  // and everything else when it appears.
  progress(60, 'Models');
  await ctx.unitRenderer.enterAll(ctx.game.getWorld(), (done, total) => progress(60 + (done / total) * 35, `Models ${done} of ${total}`));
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
  if (battle) await audioManager.loadTables();
  ctx.game.start();
  // The music comes last: a piece is as large as half of all that is loaded so far
  void audioManager.loadFirst(prefix).then(() => audioManager.playMusic('battle', battle?.phase));
  // Whoever loads a battle first looks where he stands. A scene of a mission goes on: nobody could end a pause in it
  // With others it goes on: they would all stand still whenever one of them comes back
  if (savedGame && !together && !document.body.classList.contains('mission-film')) ctx.game.pause();
  // The first step of a mission sets its scene. In a skirmish everybody stands there before it as after it
  const isSet = (): boolean => !battle || together !== undefined || ctx.game.getTickCount() > 0 || ctx.game.isPaused();
  if (!battle && ctx.game.getTickCount() < 1) {
    ctx.game.look();
    ctx.minimapRenderer.update(ctx.game.getWorld());
  }
  // The first picture of the battle stands behind the loading screen before that goes
  const showBattle = (): void => {
    if (!isSet()) { requestAnimationFrame(showBattle); return; }
    endLoading();
    openLater();
  };
  requestAnimationFrame(showBattle);
  offerDebugging(ctx);
}

/** The battle that this page was asked to load, or the one in which it was before it was loaded again. */
async function savedBattle(): Promise<KeptBattle | null> {
  try {
    return await takeRequestedBattle();
  } catch (error) {
    await refuse(error);
    return null;
  }
}

function refuse(error: unknown): Promise<void> {
  console.error('Cannot load the saved game:', error);
  leaveRefusedBattle();
  hideLoading();
  document.getElementById('ui-overlay')!.style.display = 'none';
  return showNotice(error instanceof SaveMismatch ? 'This saved game is from another version of the game. It cannot be loaded.' : 'The saved game cannot be read.');
}

/** `together`: the battle is fought with others, over the line. */
interface Choice { setup: BattleSetup; savedGame: KeptBattle | null; picture: HTMLCanvasElement | null; together?: Battle }

/** Of a mission only the ground is known before */
const likely = ({ house, mapId, battle }: BattleSetup, seat?: number): Likely => ({ mapId, houses: battle ? [] : housesSeen(house, seat) });

/** From the campaign that goes on, or from the main menu. Null when the save that was chosen there cannot be read. */
async function chooseBattle(
  audio: AudioManager, canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer, room: string | null,
): Promise<Choice | null> {
  void audio.loadTables();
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
const choiceOf = (chosen: CampaignChoice, picture: HTMLCanvasElement | null): Choice => 'begun' in chosen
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
  const twin = twinOf(ctx);
  const spawn = (make: GameContext['spawnUnit'] | GameContext['spawnBuilding']) => (name: string, owner: number, x: number, z: number) =>
    make(ctx.game.getWorld(), name, owner, x, z);
  const spawnThere = (make: 'spawnUnit' | 'spawnBuilding') => (...args: unknown[]) =>
    twin!.inRules(({ ctx, game }: { ctx: GameContext; game: GameContext['game'] }, make: 'spawnUnit' | 'spawnBuilding', ...[name, owner, x, z]: [string, number, number, number]) => ctx[make](game.getWorld(), name, owner, x, z), make, ...args);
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
    // inRules(({ ctx, ecs, game, events }, ...args) => ..., ...args) runs a function where the rules are, here or in their worker, and gives its answer back
    inRules: twin ? twin.inRules.bind(twin) : async (work: (rules: object, ...args: unknown[]) => unknown, ...args: unknown[]) => work({ ctx, ecs, game: ctx.game, events: EventBus }, ...args),
    ...twin && { spawnUnit: spawnThere('spawnUnit'), spawnBuilding: spawnThere('spawnBuilding') },
    debug: {
      /** The side that sits at this screen */
      seat: PLAYER,
      /** This game with all orders so far; tools/battle/same.mjs plays such a record again. */
      replay: () => twin ? twin.inRules(({ ctx: { setup, game, orders, checks } }: { ctx: GameContext }) => JSON.stringify({ setup, steps: game.getTickCount(), orders: orders.record, checks }))
        : JSON.stringify(replayOf(ctx)),
      /** The whole state, as a save has it; tools/play/saves.mjs compares two of them. */
      state: () => captureState(ctx),
      ...twin && { compare: () => twin.compare(), rhythm: () => twin.rhythm, told: () => [...TOLD.map(({ name }) => name), 'commands.plans'], rows: () => [...BY_ENTITY, ...BY_SHOT, ...BY_CELL].map(row => row(ctx)) },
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
