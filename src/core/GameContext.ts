import type { Game } from './Game';
import type { BattleSetup } from './Session';
import type { DeferredAction, DeferredWork } from './Deferred';
import type { TypeRegistry } from './TypeRegistry';
import type { SimulationHashTracker } from './SimulationHash';
import type { Orders } from './Orders';
import type { World } from './ECS';
import type { GameRules } from '../config/RulesParser';
import type { ArtEntry } from '../config/ArtIniParser';
import type { MapMetadata } from '../config/MapLoader';
import type { HouseChoice, OpponentConfig } from '../ui/HouseSelect';
import type { SideSetup } from '../config/sides';
import type { SceneManager } from '../rendering/SceneManager';
import type { TerrainRenderer } from '../rendering/TerrainRenderer';
import type { View } from '../rendering/createView';
import type { Controls } from '../ui/createControls';
import type { AudioManager } from '../audio/AudioManager';
import type { Commands } from '../simulation/Commands';
import type { MovementSystem } from '../simulation/MovementSystem';
import type { BuildingGrid } from '../simulation/BuildingGrid';
import type { CombatSystem } from '../simulation/CombatSystem';
import type { HarvestSystem } from '../simulation/HarvestSystem';
import type { ProductionSystem } from '../simulation/ProductionSystem';
import type { SandwormSystem } from '../simulation/SandwormSystem';
import type { Specials } from '../simulation/abilities/Specials';
import type { SuperweaponSystem } from '../simulation/SuperweaponSystem';
import type { Sandstorm } from '../simulation/Sandstorm';
import type { DeliverySystem } from '../simulation/DeliverySystem';
import type { Crates } from '../simulation/Crates';
import type { Diplomacy } from '../simulation/Diplomacy';
import type { Leaders } from '../simulation/Leaders';
import type { AIPlayer } from '../ai/AIPlayer';
import type { VictorySystem, GameStats } from '../simulation/Victory';
import type { Battle } from '../net/Battle';
import type { CampaignMission } from '../campaign/CampaignMission';
import type { SideOrders } from '../campaign/scripting/SideOrders';
import type { TokInterpreter } from '../campaign/scripting/tok/TokInterpreter';

export interface GroundSplat {
  x: number; z: number;
  ticksLeft: number;
  ownerPlayerId: number;
  type: 'inkvine' | 'burning' | 'fallout';
}

/**
 * What decides a battle: its data, its systems and what they share. All of it runs without a picture (tools/battle,
 * tools/missions), and a save writes all of it down: a new field has to say in core/save/GameState.ts what it is.
 */
export interface Rules {
  game: Game;
  gameRules: GameRules;
  artMap: Map<string, ArtEntry>;
  typeRegistry: TypeRegistry;
  /** How this battle was started; a save keeps it. */
  setup: BattleSetup;
  house: HouseChoice;
  /** Sides 1 and up: the computer's houses, and other people */
  opponents: OpponentConfig[];
  /** All of them alike, side 0 too */
  sides: SideSetup[];
  /** The person and the computer's houses. Mission scripts make further sides, see Diplomacy. */
  totalPlayers: number;
  activeMapId: string;
  mapMetadata: MapMetadata | null;

  /** Everything a person orders goes through here. */
  orders: Orders;
  commands: Commands;
  buildingGrid: BuildingGrid;
  movement: MovementSystem;
  combatSystem: CombatSystem;
  harvestSystem: HarvestSystem;
  productionSystem: ProductionSystem;
  sandwormSystem: SandwormSystem;
  specials: Specials;
  superweaponSystem: SuperweaponSystem;
  deliverySystem: DeliverySystem;
  sandstorm: Sandstorm;
  crates: Crates;
  diplomacy: Diplomacy;
  leaders: Leaders;
  /** One for each side that no person leads, and where several people play one for each side: it sleeps while a person leads. */
  aiPlayers: AIPlayer[];
  victorySystem: VictorySystem;
  gameStats: GameStats;

  // Campaign
  mission: CampaignMission | null;
  missionScriptRunner: TokInterpreter | null;
  /** Orders that mission scripts give to whole sides */
  sideOrders: SideOrders;
  /** Places in world units that the map offers for bases, in the order of its players */
  startPositions: { x: number; z: number }[];
  /** Numbers of the colours that scripts give their sides */
  sideColours: Map<number, number>;
  /** A mission shows something: units and shots stand still, everything else goes on. */
  frozen: boolean;
  /** A script gives radar without an outpost. */
  radarGiven: boolean;

  aircraftAmmo: Map<number, number>;
  rearmingAircraft: Set<number>;
  descendingUnits: Map<number, { startTick: number; duration: number; from?: number }>;
  /** Dead, but still lying there. */
  processedDeaths: Set<number>;
  deferredActions: DeferredAction[];
  repairingBuildings: Set<number>;
  /** For each person the buildings that are paid and finished and wait for their place */
  finishedBuildings: string[][];
  /** Buildings that still rise, and the step in which they are finished */
  rising: Map<number, number>;
  groundSplats: GroundSplat[];
  /** Turrets that can hide in the ground; true for those that are up. */
  popupTurrets: Map<number, boolean>;

  spawnUnit: (world: World, typeName: string, owner: number, x: number, z: number) => number;
  /** `turns`: quarter turns against the clock. At 0 the front looks towards +z, to whoever plays in the usual view */
  spawnBuilding: (world: World, typeName: string, owner: number, x: number, z: number, turns?: number) => number;
  sellBuilding: (eid: number) => void;
  deferAction: (delayTicks: number, work: DeferredWork) => void;

  hashTracker: SimulationHashTracker;
  /** Step and check number of every second since the game began */
  checks: [step: number, hash: number][];
}

/** The ground is rules and picture at once: both ask it for heights, rock, sand and spice. */
export interface Ground {
  scene: SceneManager;
  terrain: TerrainRenderer;
  audioManager: AudioManager;
}

/** A battle with its picture and its controls. */
export type GameContext = Rules & Ground & View & Controls & {
  /** The line to the others, where several people fight on machines of their own; else null. Nothing in the rules asks for it. */
  together: Battle | null;
};
