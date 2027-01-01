import type * as THREE from 'three';
import type { GameRules } from '../config/RulesParser';
import type { ArtEntry } from '../config/ArtIniParser';
import type { OpponentConfig } from '../ui/HouseSelect';
import type { AudioManager } from '../audio/AudioManager';
import type { BattleSetup } from './Session';
import type { GameContext, Ground, Rules } from './GameContext';
import type { TypeRegistry } from './TypeRegistry';
import { Game } from './Game';
import { Orders } from './Orders';
import { createEntityFactory } from './EntityFactory';
import { SimulationHashTracker } from './SimulationHash';
import { Health, Owner, Position, unitQuery } from './ECS';
import { SceneManager } from '../rendering/SceneManager';
import { TerrainRenderer } from '../rendering/TerrainRenderer';
import { createView } from '../rendering/createView';
import { createControls } from '../ui/createControls';
import { Commands } from '../simulation/Commands';
import { MovementSystem } from '../simulation/MovementSystem';
import { Navigation } from '../simulation/Navigation';
import { BuildingGrid } from '../simulation/BuildingGrid';
import { CombatSystem } from '../simulation/CombatSystem';
import { HarvestSystem } from '../simulation/HarvestSystem';
import { ProductionSystem } from '../simulation/ProductionSystem';
import { SandwormSystem } from '../simulation/SandwormSystem';
import { SuperweaponSystem } from '../simulation/SuperweaponSystem';
import { DeliverySystem } from '../simulation/DeliverySystem';
import { Sandstorm } from '../simulation/Sandstorm';
import { Crates } from '../simulation/Crates';
import { Diplomacy, HOSTILE, NEUTRAL } from '../simulation/Diplomacy';
import { padHeightAt } from '../simulation/Aircraft';
import { sellBuilding } from '../simulation/Deaths';
import { abilityOf, board, canGoInto, canUse, canWorkOn, primaryAction, turnGuns, use } from '../simulation/abilities';
import { Specials } from '../simulation/abilities/Specials';
import { AIPlayer } from '../ai/AIPlayer';
import { termsOf } from '../ai/Skill';
import { SIDE_HOUSE_PREFIX, type CampaignBattle } from '../campaign/Battle';
import { CampaignMission } from '../campaign/CampaignMission';
import { computersAlly } from '../campaign/ComputerSide';
import { SideOrders } from '../campaign/scripting/SideOrders';
import { GameStats, VictorySystem } from '../simulation/Victory';

export interface SystemInitConfig {
  gameRules: GameRules;
  artMap: Map<string, ArtEntry>;
  typeRegistry: TypeRegistry;
  audioManager: AudioManager;
  sharedRenderer: THREE.WebGLRenderer;
  setup: BattleSetup;
}

/** In this order: the ground, the rules, the picture of both, and what the player steers it with. */
export function initializeSystems(config: SystemInitConfig): GameContext {
  const scene = new SceneManager(config.sharedRenderer);
  const terrain = new TerrainRenderer(scene);
  const ctx = { scene, terrain, audioManager: config.audioManager } as GameContext;
  Object.assign(ctx, createRules(ctx, config));
  ctx.superweaponSystem = new SuperweaponSystem(ctx);
  ctx.aiPlayers.push(...createComputerPlayers(ctx));
  Object.assign(ctx, createView(ctx));
  Object.assign(ctx, createControls(ctx));
  return ctx;
}

/** `ctx` is not complete yet: only what is called later may ask it for more than the ground. */
function createRules(ctx: GameContext, { gameRules, artMap, typeRegistry, setup }: SystemInitConfig): Omit<Rules, 'superweaponSystem'> {
  const { terrain }: Ground = ctx;
  const { house, battle } = setup;
  const { unitTypeNames, buildingTypeNames } = typeRegistry;
  const opponents: OpponentConfig[] = house.opponents ?? [{ prefix: house.enemyPrefix, difficulty: house.difficulty }];
  const totalPlayers = 1 + opponents.length;

  const game = new Game();
  const buildingGrid = new BuildingGrid(gameRules, buildingTypeNames, terrain);
  const movement = new MovementSystem(new Navigation(terrain, buildingGrid));
  const combatSystem = new CombatSystem(gameRules);
  const harvestSystem = new HarvestSystem(terrain);
  const productionSystem = new ProductionSystem(gameRules, harvestSystem);
  const sandwormSystem = new SandwormSystem();
  const deliverySystem = new DeliverySystem();
  const sandstorm = new Sandstorm();
  const specials = new Specials();
  const orders = new Orders();

  const diplomacy = new Diplomacy(totalPlayers);
  for (let side = 0; side < totalPlayers; side++) {
    diplomacy.set(HOSTILE, side, 'enemy');
    diplomacy.set(side, HOSTILE, 'enemy');
    diplomacy.set(NEUTRAL, side, 'neutral');
  }

  combatSystem.setTerrain(terrain);
  combatSystem.setDiplomacy(diplomacy);
  combatSystem.setFlying(eid => movement.isFlyer(eid));
  combatSystem.setMarch((eids, x, z) => movement.orderMove(eids, x, z));
  combatSystem.setWayTo((eid, target) => movement.travelDistance(Position.x[eid], Position.z[eid], Position.x[target], Position.z[target], movement.moverOf(eid)));
  movement.setFighters(combatSystem);
  movement.setRooted(eid => combatSystem.isRooted(eid));
  movement.setPads((x, z) => padHeightAt(ctx, x, z));
  movement.setPerils(() => [...sandstorm.perils(), ...sandwormSystem.perils()]);
  movement.setSpeedModifier(eid => combatSystem.speedFactor(eid) * (sandstorm.covers(Position.x[eid], Position.z[eid]) ? 0.5 : 1));
  [house, ...opponents].forEach(({ prefix }, player) => combatSystem.setPlayerFaction(player, prefix));

  // In the campaign the player always pays the normal price
  productionSystem.setDifficulty(0, battle ? 'normal' : house.difficulty);
  productionSystem.setUnitCountCallback(player =>
    unitQuery(game.getWorld()).filter(eid => Owner.playerId[eid] === player && Health.current[eid] > 0).length);

  const gameStats = new GameStats(totalPlayers);
  const victorySystem = new VictorySystem(gameRules, typeRegistry, house.skirmishOptions?.victoryCondition);
  victorySystem.setEnabled(!battle && house.gameMode !== 'observer');

  const aircraftAmmo = new Map<number, number>();
  const factory = createEntityFactory({ gameRules, typeRegistry, terrain, combatSystem, movement, productionSystem, aircraftAmmo });

  const commands = new Commands({
    rules: gameRules, types: typeRegistry, combat: combatSystem, movement, diplomacy,
    abilities: {
      of: eid => canUse(ctx, eid) ? abilityOf(ctx, eid)!.id : null,
      primaryAction: eid => primaryAction(ctx, eid),
      turnGuns: eids => turnGuns(ctx, eids),
      use: (eid, aim) => use(ctx, eid, aim),
      canGoInto: (man, place) => canGoInto(ctx, man, place),
      board: (man, carrier) => { board(ctx, [man], carrier); },
      canWorkOn: (eid, target) => canWorkOn(ctx, eid, target),
      askWhere: (eids, needs) => { if (Owner.playerId[eids[0]] === 0) ctx.askWhere(eids, needs); },
    },
    getWorld: () => game.getWorld(),
  });

  return {
    game, gameRules, artMap, typeRegistry, setup, house, opponents, totalPlayers, activeMapId: setup.mapId, mapMetadata: null,
    orders, commands, buildingGrid, movement, combatSystem, harvestSystem, productionSystem, sandwormSystem, specials,
    deliverySystem, sandstorm, crates: new Crates(), diplomacy, aiPlayers: [], victorySystem, gameStats,

    mission: battle ? new CampaignMission(battle) : null,
    missionScriptRunner: null,
    sideOrders: new SideOrders(),
    startPositions: [],
    sideColours: new Map(),
    frozen: false,
    radarGiven: false,

    aircraftAmmo, rearmingAircraft: new Set(), descendingUnits: new Map(), processedDeaths: new Set(), deferredActions: [],
    repairingBuildings: new Set(), finishedBuildings: [], rising: new Map(), groundSplats: [], popupTurrets: new Map(),

    spawnUnit: factory.spawnUnit,
    spawnBuilding: factory.spawnBuilding,
    sellBuilding: eid => sellBuilding(ctx, eid),
    deferAction: (delayTicks, work) => { ctx.deferredActions.push({ tick: game.getTickCount() + delayTicks, work }); },

    hashTracker: new SimulationHashTracker(256),
    checks: [],
  };
}

const SIDE_HOUSES = Object.values(SIDE_HOUSE_PREFIX);

function allyPrefix(ctx: GameContext, battle: CampaignBattle): string {
  const ally = computersAlly(battle, termsOf(ctx));
  return ally ? SIDE_HOUSE_PREFIX[ally] : '';
}

function createComputerPlayers(ctx: GameContext): AIPlayer[] {
  const { house, setup: { battle } } = ctx;
  const free = SIDE_HOUSES.filter(prefix => prefix !== house.subhouse?.prefix);
  return ctx.opponents.map((opponent, i) => {
    opponent.subhouse ??= battle ? allyPrefix(ctx, battle) : free[i % free.length];
    return new AIPlayer(ctx, {
      player: i + 1, house: opponent.prefix, subhouse: opponent.subhouse, strength: opponent.difficulty, opening: opponent.opening,
      temper: battle?.enemy?.temper, tech: battle?.enemy?.tech, attacks: battle?.playerAttacks === false,
    });
  });
}
