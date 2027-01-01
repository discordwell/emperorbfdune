/** How the rules of a battle get going. */
import type { GameContext } from './GameContext';
import type { GameSystem } from './Game';
import { ENEMY, PLAYER } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';
import { registerStep } from './Step';

const USUAL_CREDITS = 5000;

/** The systems in the order in which they have their turn in each step, and what everybody has in the bank. */
export function startSystems(ctx: GameContext, computerPlayers = ctx.aiPlayers): void {
  const { game, harvestSystem } = ctx;
  // Units and shots stand still while a mission shows something; everything else goes on
  const halting = (system: GameSystem): GameSystem => ({
    init: world => system.init?.(world), update: (world, dt) => { if (!ctx.frozen) system.update(world, dt); },
  });
  for (const system of [halting(ctx.movement), halting(ctx.combatSystem), harvestSystem, ...computerPlayers]) game.addSystem(system);
  game.init();
  harvestSystem.setPlayerCount(ctx.totalPlayers);
  for (let player = 0; player < ctx.totalPlayers; player++) {
    harvestSystem.addSolaris(player, startingCredits(ctx, player) - harvestSystem.getSolaris(player));
  }
  if (ctx.house.skirmishOptions) ctx.productionSystem.setMaxUnits(ctx.house.skirmishOptions.unitCap);
}

function startingCredits({ setup: { battle }, house }: GameContext, player: number): number {
  if (battle && player === PLAYER) return battle.player.money;
  if (battle?.enemy && player === ENEMY) return battle.enemy.money;
  return house.skirmishOptions?.startingCredits ?? USUAL_CREDITS;
}

/** The rules may start as soon as the map is there. */
export function startRules(ctx: GameContext): void {
  ctx.movement.setMapBounds(ctx.terrain.getMapWidth() * TILE_SIZE, ctx.terrain.getMapHeight() * TILE_SIZE);
  ctx.movement.setTerrain(ctx.terrain);
  registerStep(ctx);
  ctx.harvestSystem.connect(ctx);
}
