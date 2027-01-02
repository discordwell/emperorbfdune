/** How the rules of a battle get going. */
import type { GameContext } from './GameContext';
import type { GameSystem } from './Game';
import { SCALES } from '../config/LargeBattle';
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
  beginWorld(ctx);
}

/** An empty world, and what everybody has in the bank. */
export function beginWorld(ctx: GameContext): void {
  const { game, harvestSystem } = ctx;
  game.init();
  harvestSystem.setPlayerCount(ctx.totalPlayers);
  for (let player = 0; player < ctx.totalPlayers; player++) {
    harvestSystem.addSolaris(player, startingCredits(ctx, player) - harvestSystem.getSolaris(player));
  }
  const { skirmishOptions } = ctx.house;
  if (!skirmishOptions) return;
  const scale = SCALES[skirmishOptions.size ?? 'usual'];
  ctx.productionSystem.setMaxUnits(skirmishOptions.unitCap);
  ctx.productionSystem.setScale(scale);
  harvestSystem.spice.worth = scale.spice;
}

function startingCredits({ setup: { battle }, house }: GameContext, player: number): number {
  if (battle && player === PLAYER) return battle.player.money;
  if (battle?.enemy && player === ENEMY) return battle.enemy.money;
  return house.skirmishOptions?.startingCredits ?? USUAL_CREDITS;
}

/** The rules may start as soon as the map is there. */
export function startRules(ctx: GameContext): void {
  ctx.harvestSystem.listen();
  ctx.movement.setMapBounds(ctx.terrain.getMapWidth() * TILE_SIZE, ctx.terrain.getMapHeight() * TILE_SIZE);
  ctx.movement.setTerrain(ctx.terrain);
  registerStep(ctx);
  ctx.harvestSystem.connect(ctx);
}
