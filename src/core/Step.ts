/**
 * One step of the game, 25 a second: every rule, in this order, for every player alike. Nothing here draws, sounds or
 * asks the picture anything; what the picture should show is told by events and by the state in `ctx`.
 */
import type { GameContext } from './GameContext';
import { Health, Owner, unitQuery } from './ECS';
import { GameConstants } from '../utils/Constants';
import { isOnArrakis } from '../config/Worlds';
import { hashGame } from './SimulationHash';
import { announceAttack, announceGreatAttack } from '../campaign/ComputerSide';
import { EventBus } from './EventBus';
import { runDeferredActions } from './Deferred';
import { registerSpecials, updateSpecials } from '../simulation/abilities';
import { registerDeaths } from '../simulation/Deaths';
import { finishBuildings, registerArrivals, updateDescending } from '../simulation/Arrivals';
import { rearmAircraft, registerAircraft } from '../simulation/Aircraft';
import { POISON_EVERY, registerHazards, updatePoisonedGround } from '../simulation/Hazards';
import { updatePopupTurrets } from '../simulation/PopupTurrets';
import { updateRepairs } from '../simulation/Repairs';
import { updatePower } from '../simulation/Power';
import { ENEMY } from '../simulation/Diplomacy';

const SECOND = 25;

export function registerStep(ctx: GameContext): void {
  registerSpecials(ctx);
  registerDeaths(ctx);
  registerArrivals(ctx);
  registerAircraft(ctx);
  registerHazards(ctx);
  EventBus.on('harvest:delivered', ({ amount, owner }) => ctx.gameStats.recordCreditsEarned(owner, amount));
  EventBus.on('spice:cashFallback', ({ amount, sides }) => { for (const side of sides) ctx.gameStats.recordCreditsEarned(side, amount); });
  EventBus.on('combat:hit', ({ damage, attackerOwner }) => ctx.gameStats.recordDamage(attackerOwner, damage));
  EventBus.on('computer:attack', ({ side, men, at, isGreat }) => {
    if (side === ENEMY && ctx.mission) announceAttack(ctx, men);
    else if (isGreat) announceGreatAttack(ctx, side, men, at);
  });
  ctx.game.setRules({ isAsked: () => ctx.orders.pending.length > 0, begin: tick => ctx.orders.run(ctx, tick), end: tick => step(ctx, tick) });
}

/** What follows after the systems (movement, combat, harvest, computer players) have had their turn. */
function step(ctx: GameContext, tick: number): void {
  const world = ctx.game.getWorld();
  const every = (ticks: number, phase = 0) => tick % ticks === phase;

  runDeferredActions(ctx, tick);
  runMission(ctx, tick);
  ctx.deliverySystem.update(ctx);
  updateDescending(ctx, tick);
  finishBuildings(ctx, tick);
  ctx.productionSystem.update();
  if (every(10)) updateRepairs(ctx);
  ctx.superweaponSystem.update(tick);
  ctx.commands.tick(world);
  ctx.buildingGrid.update(world);
  if (every(SECOND)) updatePower(ctx);
  if (every(POISON_EVERY)) updatePoisonedGround(ctx);
  updatePopupTurrets(ctx, every(SECOND, 12));
  updateSpecials(ctx, tick);
  ctx.sandwormSystem.update(ctx);
  if (every(GameConstants.REARM_RATE, 5)) rearmAircraft(ctx);
  ctx.crates.update(ctx, tick);
  // The lesson teaches other things than the weather
  if (isOnArrakis(ctx.activeMapId) && !ctx.mission?.teacher) ctx.sandstorm.update(ctx);
  ctx.victorySystem.update(world);
  // Now, and not when somebody asks for a way: between two steps the screens ask, each about something else
  ctx.movement.nav.refresh();
  if (every(250)) sampleStats(ctx, tick);
  if (every(SECOND)) recordHash(ctx, tick);
}

function runMission(ctx: GameContext, tick: number): void {
  // The scripts count from 0: `if (ModelTick() == 0)` sets a mission up
  if (ctx.missionScriptRunner?.isActive() && !ctx.mission?.end.decided) {
    ctx.mission?.squad?.update(ctx, tick - 1);
    const first = ctx.mission?.first, time = first ? first.scriptTime(ctx, tick - 1) : tick - 1;
    if (time !== null) ctx.missionScriptRunner.tick(ctx, time);
  }
  if (!ctx.frozen) ctx.sideOrders.update(ctx, tick);
  const result = ctx.mission?.update(ctx, tick - 1);
  if (result) EventBus.emit('campaign:battle-over', result);
}

function creditsOfAll(ctx: GameContext): number[] {
  return Array.from({ length: ctx.totalPlayers }, (_, player) => ctx.harvestSystem.getSolaris(player));
}

function sampleStats(ctx: GameContext, tick: number): void {
  const units = new Array<number>(ctx.totalPlayers).fill(0);
  for (const eid of unitQuery(ctx.game.getWorld())) if (Health.current[eid] > 0 && Owner.playerId[eid] < ctx.totalPlayers) units[Owner.playerId[eid]]++;
  ctx.gameStats.sample(tick, creditsOfAll(ctx), units);
}

function recordHash(ctx: GameContext, tick: number): void {
  const hash = hashGame(ctx);
  ctx.hashTracker.record(tick, hash);
  ctx.checks.push([tick, hash]);
}
