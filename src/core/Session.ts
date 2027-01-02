import type * as THREE from 'three';
import type { GameContext } from './GameContext';
import type { GameRules } from '../config/RulesParser';
import type { ArtEntry } from '../config/ArtIniParser';
import type { TypeRegistry } from './TypeRegistry';
import type { AudioManager } from '../audio/AudioManager';
import type { HouseChoice } from '../ui/HouseSelect';
import type { CampaignBattle } from '../campaign/Battle';
import { mapDataOf, metadataOf, unpackMap, type DrawnMap } from '../config/DrawnMap';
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
import { openEngine, type EngineChoice } from '../engine/Engine';

/** The game's data and the page it runs in: the same for every battle. */
export interface SessionResources {
  gameRules: GameRules;
  artMap: Map<string, ArtEntry>;
  typeRegistry: TypeRegistry;
  audioManager: AudioManager;
  renderer: THREE.WebGLRenderer;
  /** 'old': all rules in TypeScript, as they are still the judge of those in Rust */
  engine?: EngineChoice;
}

/** One battle: who fights where, and what the mission wants. Plain data: a save keeps it. */
export interface BattleSetup {
  house: HouseChoice;
  mapId: string;
  seed: number;
  /** The campaign battle, or null for a skirmish */
  battle: CampaignBattle | null;
  /** The map itself when it is none of the game's: a save and a replay keep it, whatever the editor makes of it since */
  drawn?: DrawnMap;
}

export interface SessionSetup extends BattleSetup {
  /** Goes on from here; the setup is then the one of the save. */
  savedGame: SavedBattle | null;
  /** 'empty': no bases, and the computer players do not think. For tests of orders and weapons. */
  start?: 'bases' | 'empty';
}

export type Progress = (percent: number, text: string) => void;

/** The map, and what it says about its places and its light. */
export async function loadGround(ctx: GameContext, { mapId, drawn }: Pick<BattleSetup, 'mapId' | 'drawn'>): Promise<void> {
  if (drawn) {
    const map = unpackMap(drawn);
    await ctx.terrain.loadFromMapData(mapDataOf(map));
    await ctx.terrain.layGround();
    ctx.mapMetadata = metadataOf(map);
    return;
  }
  const manifestLoading = loadMapManifest();
  const mapData = await loadMap(mapId);
  if (!mapData) throw new Error(`Failed to load map: ${mapId}`);
  await ctx.terrain.loadFromMapData(mapData);
  await ctx.terrain.loadTerrainMesh(mapId);
  const entry = (await manifestLoading)[mapId];
  if (!entry) return;
  ctx.mapMetadata = getMapMetadata(entry);
  if (entry.lighting) ctx.scene.setMapLighting(entry.lighting);
}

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
  const engine = resources.engine === 'rust' ? await openEngine() : null;
  const ctx = initializeSystems({ gameRules, artMap, typeRegistry, audioManager, sharedRenderer: renderer, setup, engine });
  if (battle) setUpSides(ctx, battle);
  startSystems(ctx, start === 'empty' ? [] : ctx.aiPlayers);

  progress(22, 'Ground');
  await loadGround(ctx, setup);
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
