import type * as THREE from 'three';
import type { GameRules } from '../config/RulesParser';
import type { ArtEntry } from '../config/ArtIniParser';
import { isShared, sidesOf, teamsOf, type SideSetup } from '../config/sides';
import type { Difficulty } from '../ui/HouseSelect';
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
import { Leaders } from '../simulation/Leaders';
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
import type { Engine } from '../engine/Engine';
import { RustCombat } from '../engine/RustCombat';
import { RustMovement } from '../engine/RustMovement';
import { RustNavigation } from '../engine/RustNavigation';

export interface SystemInitConfig {
  gameRules: GameRules;
  artMap: Map<string, ArtEntry>;
  typeRegistry: TypeRegistry;
  audioManager: AudioManager;
  sharedRenderer: THREE.WebGLRenderer;
  setup: BattleSetup;
  /** Null: all rules in TypeScript */
  engine: Engine | null;
}

/** In this order: the ground, the rules, the picture of both, and what the player steers it with. */
export function initializeSystems(config: SystemInitConfig): GameContext {
  const scene = new SceneManager(config.sharedRenderer);
  const terrain = new TerrainRenderer(scene);
  const ctx = { scene, terrain, audioManager: config.audioManager, together: null } as unknown as GameContext;
  Object.assign(ctx, createRules(ctx, config));
  ctx.superweaponSystem = new SuperweaponSystem(ctx);
  ctx.aiPlayers.push(...createComputerPlayers(ctx));
  Object.assign(ctx, createView(ctx));
  Object.assign(ctx, createControls(ctx));
  scene.translate();
  return ctx;
}

/** `ctx` is not complete yet: only what is called later may ask it for more than the ground. */
function createRules(ctx: GameContext, { gameRules, artMap, typeRegistry, setup, engine }: SystemInitConfig): Omit<Rules, 'superweaponSystem'> {
  const { terrain }: Ground = ctx;
  const { house, battle } = setup;
  const { unitTypeNames, buildingTypeNames } = typeRegistry;
  const sides = sidesOf(house), [, ...opponents] = sides, totalPlayers = sides.length, teams = isShared(sides) ? teamsOf(sides) : null;
  const leaders = new Leaders(sides.map(({ person }, side) => teams ? person !== undefined : side === 0 && house.gameMode !== 'observer'));

  const game = new Game();
  const buildingGrid = new BuildingGrid(gameRules, buildingTypeNames, terrain);
  const movement = engine
    ? new RustMovement(new RustNavigation(terrain, buildingGrid, engine), engine, () => sandstorm.at)
    : new MovementSystem(new Navigation(terrain, buildingGrid));
  const combatSystem = engine ? new RustCombat(gameRules, engine) : new CombatSystem(gameRules);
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
    for (let other = 0; other < side; other++) if (teams && teams[other] === teams[side]) diplomacy.ally(other, side);
  }

  combatSystem.setTerrain(terrain);
  combatSystem.setDiplomacy(diplomacy);
  combatSystem.setFlying(eid => movement.isFlyer(eid));
  combatSystem.setMarch((eids, x, z) => movement.orderMove(eids, x, z));
  combatSystem.setFartherThan((eid, target, most) => movement.travelDistance(Position.x[eid], Position.z[eid], Position.x[target], Position.z[target], movement.moverOf(eid), most) > most);
  movement.setFighters(combatSystem);
  movement.setRooted(eid => combatSystem.isRooted(eid));
  movement.setPads((x, z) => padHeightAt(ctx, x, z));
  movement.setPerils(() => [...sandstorm.perils(), ...sandwormSystem.perils()]);
  movement.setSpeedModifier(eid => combatSystem.speedFactor(eid) * (sandstorm.covers(Position.x[eid], Position.z[eid]) ? 0.5 : 1));
  sides.forEach(({ prefix }, player) => combatSystem.setPlayerFaction(player, prefix));

  // In the campaign the player always pays the normal price
  sides.forEach((_, side) => { if (leaders.isPerson(side)) productionSystem.setDifficulty(side, battle ? 'normal' : house.difficulty); });
  productionSystem.setUnitCountCallback(player => {
    let count = 0;
    for (const eid of unitQuery(game.getWorld())) if (Owner.playerId[eid] === player && Health.current[eid] > 0) count++;
    return count;
  });

  const gameStats = new GameStats(totalPlayers);
  const victorySystem = new VictorySystem(gameRules, typeRegistry, house.skirmishOptions?.victoryCondition, teams, sides.flatMap(({ person }, side) => person === undefined ? [] : [side]));
  victorySystem.setEnabled(!battle && house.gameMode !== 'observer');

  const aircraftAmmo = new Map<number, number>();
  const factory = createEntityFactory({ gameRules, typeRegistry, terrain, combatSystem, movement, productionSystem, aircraftAmmo });

  const commands = new Commands({
    rules: gameRules, types: typeRegistry, combat: combatSystem, movement, diplomacy, grid: buildingGrid,
    abilities: {
      of: eid => canUse(ctx, eid) ? abilityOf(ctx, eid)!.id : null,
      primaryAction: eid => primaryAction(ctx, eid),
      turnGuns: eids => turnGuns(ctx, eids),
      use: (eid, aim) => use(ctx, eid, aim),
      canGoInto: (man, place) => canGoInto(ctx, man, place),
      board: (man, carrier) => { board(ctx, [man], carrier); },
      canWorkOn: (eid, target) => canWorkOn(ctx, eid, target),
      askWhere: (eids, needs) => ctx.askWhere(eids, needs),
    },
    getWorld: () => game.getWorld(),
  });

  return {
    game, gameRules, artMap, typeRegistry, setup, house, opponents, sides, totalPlayers, activeMapId: setup.mapId, mapMetadata: null,
    orders, commands, buildingGrid, movement, combatSystem, harvestSystem, productionSystem, sandwormSystem, specials,
    deliverySystem, sandstorm, crates: new Crates(), diplomacy, leaders, aiPlayers: [], victorySystem, gameStats,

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

const FRIENDS = { AT: ['FR', 'IX', 'GU'], HK: ['IM', 'TL', 'GU'], OR: ['IX', 'TL', 'GU'] };

function allyPrefix(ctx: GameContext, battle: CampaignBattle): string {
  const ally = computersAlly(battle, termsOf(ctx));
  return ally ? SIDE_HOUSE_PREFIX[ally] : '';
}

function createComputerPlayers(ctx: GameContext): AIPlayer[] {
  const { house, setup: { battle, seed } } = ctx;
  /** One of those who stand with this house in the story, now this, now that; not the person's own and, if it can be, no other's. */
  const friendOf = (prefix: string, i: number): string => {
    const taken = [house.subhouse?.prefix, ...ctx.opponents.map(({ subhouse }) => subhouse)], all = FRIENDS[prefix as keyof typeof FRIENDS] ?? FRIENDS.AT, free = all.filter(one => !taken.includes(one));
    const from = free.length > 0 ? free : all.filter(one => one !== taken[0]);
    return from[(seed + i) % from.length];
  };
  /** Who takes over from a person must make something of a grown base: Normal is made to be beaten and leaves most of the money lying. But no other person shall pay for it that somebody's line is gone. */
  const standIn = (player: number): Difficulty => (ctx.sides.some(({ person }, other) => person !== undefined && ctx.diplomacy.isEnemy(other, player)) ? 'normal' : 'hard');
  const create = (side: SideSetup, player: number): AIPlayer => new AIPlayer(ctx, {
    player, house: side.prefix, subhouse: side.subhouse ?? '', strength: side.person === undefined ? side.difficulty : standIn(player), opening: side.opening,
    temper: battle?.enemy?.temper, tech: battle?.enemy?.tech, attacks: battle?.playerAttacks === false,
  });
  // Nobody chose the side house of a computer. A person without one has none
  ctx.opponents.forEach((opponent, i) => { if (opponent.person === undefined) opponent.subhouse ??= battle ? allyPrefix(ctx, battle) : friendOf(opponent.prefix, i); });
  // The only person needs nobody who stands in for him
  return ctx.sides.flatMap((side, player) => player > 0 || isShared(ctx.sides) ? [create(side, player)] : []);
}
