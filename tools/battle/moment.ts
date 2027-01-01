/** What goes on in a battle right now. A save has to hold each of these things in the middle of it. */
import { AttackTarget, Health, unitQuery } from '../../src/core/ECS';
import type { GameContext } from '../../src/core/GameContext';

export function sceneOf(ctx: GameContext): string[] {
  const { combatSystem, productionSystem, specials } = ctx;
  // Some of it only the systems themselves know
  const inside = ctx as unknown as {
    harvestSystem: { carryalls: { trips: Map<number, { flight: number }> } };
    superweaponSystem: { strikes: unknown[] };
    deliverySystem: { flights: unknown[] };
    movement: { nav: { job: unknown } };
  };
  const players = Array.from({ length: ctx.totalPlayers }, (_, player) => player);
  const scene: Record<string, boolean> = {
    fight: unitQuery(ctx.game.getWorld()).some(eid => Health.current[eid] > 0 && AttackTarget.active[eid] === 1),
    shots: combatSystem.shots.count > 10,
    worm: ctx.sandwormSystem.getWorms().length > 0,
    storm: ctx.sandstorm.at !== null,
    carryall: [...inside.harvestSystem.carryalls.trips.values()].some(trip => trip.flight === 3),
    rising: ctx.rising.size > 0,
    ship: players.some(player => productionSystem.getShips(player).length > 0),
    delivery: inside.deliverySystem.flights.length > 0,
    palace: inside.superweaponSystem.strikes.length > 0,
    sinking: ctx.descendingUnits.size > 0,
    poison: ctx.groundSplats.length > 0,
    repair: ctx.repairingBuildings.size > 0,
    aboard: specials.passengers.size > 0 || specials.boarding.size > 0,
    setup: specials.settingUp.size > 0,
    fuse: specials.fuses.size > 0 || specials.calling.size > 0,
    deviated: specials.deviated.size > 0 || specials.larvae.size > 0,
    replica: specials.replicas.size > 0 || specials.asleep.size > 0,
    rearming: ctx.rearmingAircraft.size > 0,
    dead: ctx.processedDeaths.size > 0,
    path: inside.movement.nav.job !== null,
    script: ctx.missionScriptRunner !== null,
    shown: ctx.frozen,
  };
  return Object.keys(scene).filter(name => scene[name]);
}
