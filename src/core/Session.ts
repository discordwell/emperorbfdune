import type * as THREE from 'three';
import type { GameContext } from './GameContext';
import type { GameRules } from '../config/RulesParser';
import type { ArtEntry } from '../config/ArtIniParser';
import type { TypeRegistry } from './TypeRegistry';
import type { AudioManager } from '../audio/AudioManager';
import type { HouseChoice } from '../ui/HouseSelect';
import type { CampaignBattle } from '../campaign/Battle';
import { loadMap, loadMapManifest, getMapMetadata } from '../config/MapLoader';
import { isLesson } from '../campaign/Lesson';
import { isOnArrakis } from '../config/Worlds';
import { loadBattlefield } from '../campaign/Battlefield';
import { setUpSides, spawnCampaignBattle } from './CampaignSpawn';
import { TokInterpreter } from '../campaign/scripting/tok/TokInterpreter';
import { loadTokScript } from '../campaign/scripting/MissionScriptLoader';
import { simRng } from '../utils/DeterministicRNG';
import { showBattle } from '../rendering/showBattle';
import { showSaved } from '../rendering/showSaved';
import { tellBattle } from '../ui/tellBattle';
import { spawnFreshGame } from './FreshGameSpawn';
import { initializeSystems } from './SystemInit';
import { startRules, startSystems } from './Start';
import { restoreBattle, type SavedBattle } from './save/SaveFile';

/** The game's data and the page it runs in: the same for every battle. */
export interface SessionResources {
  gameRules: GameRules;
  artMap: Map<string, ArtEntry>;
  typeRegistry: TypeRegistry;
  audioManager: AudioManager;
  renderer: THREE.WebGLRenderer;
}

/** One battle: who fights where, and what the mission wants. Plain data: a save keeps it. */
export interface BattleSetup {
  house: HouseChoice;
  mapId: string;
  seed: number;
  /** The campaign battle, or null for a skirmish */
  battle: CampaignBattle | null;
}

export interface SessionSetup extends BattleSetup {
  /** Goes on from here; the setup is then the one of the save. */
  savedGame: SavedBattle | null;
  /** 'empty': no bases, and the computer players do not think. For tests of orders and weapons. */
  start?: 'bases' | 'empty';
}

export type Progress = (percent: number, text: string) => void;

/**
 * Sets a battle up to the point where its clock can start: systems, ground, script, bases or the saved state. The browser
 * and the tools that play without a picture (tools/battle, tools/missions) both start battles here, so a battle goes the
 * same way in both. What only the picture needs (models, sounds) is loaded by the page, see src/index.ts.
 */
export async function startSession(
  resources: SessionResources, { savedGame, start = 'bases', ...setup }: SessionSetup, progress: Progress,
): Promise<GameContext> {
  const { gameRules, artMap, typeRegistry, audioManager, renderer } = resources;
  const { battle } = setup;

  progress(4, 'Setting up');
  simRng.reseed(setup.seed);
  const ctx = initializeSystems({ gameRules, artMap, typeRegistry, audioManager, sharedRenderer: renderer, setup });
  if (battle) setUpSides(ctx, battle);
  startSystems(ctx, start === 'empty' ? [] : ctx.aiPlayers);

  progress(22, 'Ground');
  const manifestLoading = loadMapManifest();
  const mapData = await loadMap(setup.mapId);
  if (!mapData) throw new Error(`Failed to load map: ${setup.mapId}`);
  await ctx.terrain.loadFromMapData(mapData);
  await ctx.terrain.loadTerrainMesh(setup.mapId);
  const entry = (await manifestLoading)[setup.mapId];
  if (entry) {
    ctx.mapMetadata = getMapMetadata(entry);
    if (entry.lighting) ctx.scene.setMapLighting(entry.lighting);
  }
  ctx.sandwormSystem.wild = isOnArrakis(setup.mapId) && !isLesson(battle);

  progress(50, 'Bases');
  startRules(ctx);
  showBattle(ctx);
  tellBattle(ctx);

  // The script comes before the restore, which gives it its state back. The lesson has a course of its own (campaign/Teacher.ts)
  if (battle?.script && !isLesson(battle)) {
    const script = await loadTokScript(battle.script);
    if (!script) throw new Error(`Mission script not found: ${battle.script}`);
    const interpreter = new TokInterpreter();
    interpreter.init(ctx, script, battle.script);
    ctx.missionScriptRunner = interpreter;
  }

  if (savedGame) {
    restoreBattle(ctx, savedGame);
    showSaved(ctx, savedGame.info.seat, savedGame.reader !== undefined);
  } else if (battle) spawnCampaignBattle(ctx, battle, await loadBattlefield(battle.mapId));
  else if (start === 'bases') spawnFreshGame(ctx);
  return ctx;
}
