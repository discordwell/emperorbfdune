/** A stand-in for a person: gives every kind of order all the time, sensible ones and foolish ones. */
import { BuildingType, Health, Owner, Position, buildingQuery, unitQuery } from '../../src/core/ECS';
import { DeterministicRNG } from '../../src/utils/DeterministicRNG';
import type { GameContext } from '../../src/core/GameContext';
import type { Order } from '../../src/simulation/Commands';
import { missionSetup } from '../../src/campaign/CampaignSetup';
import { loadGameTexts } from '../../src/campaign/GameTexts';
import { battleOf } from '../../src/campaign/SingleMission';
import { dataOf } from '../../src/core/save/GameState';
import { createBattle, resourcesOf, startBattle, type Skirmish } from './battle';
export { createBattle, startBattle, step } from './battle';
export { missionNames } from '../../src/campaign/SingleMission';
export { sceneOf } from './moment';
export { sitAt } from '../../src/core/Me';
export { skirmishAddress, skirmishOf } from '../../src/config/skirmish';
export { replayOf } from '../../src/core/ReplaySystem';
export { captureState } from '../../src/core/save/GameState';
export { captureBattle, packAtOnce, packBattle, unpackBattle } from '../../src/core/save/SaveFile';
export { differences, hashState } from '../../src/core/save/StateImage';

/** A skirmish, or a mission by its name. Whoever changes the game's data while it runs fails: a save would not keep that. */
export async function openBattle(root: string, battle: Skirmish | string): Promise<GameContext> {
  if (typeof battle === 'string') {
    resourcesOf(root);
    await loadGameTexts();
  }
  const ctx = typeof battle === 'string' ? await startBattle(root, { ...missionSetup(battleOf(battle), 'normal', 1), savedGame: null }) : await createBattle(root, battle);
  Object.values(dataOf(ctx)).forEach(freeze);
  return ctx;
}

function freeze(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value) || ArrayBuffer.isView(value)) return;
  const inside = value instanceof Map || value instanceof Set ? [...value.values()] : Object.values(value);
  if (!(value instanceof Map || value instanceof Set)) Object.freeze(value);
  inside.forEach(freeze);
}

/** Call the result before each step. `player`: the side that he leads. */
export function restlessPerson(ctx: GameContext, seed: number, player = 0): () => void {
  const dice = new DeterministicRNG(seed), world = ctx.game.getWorld(), production = ctx.productionSystem;
  const living = (eids: readonly number[], own: boolean) => eids.filter(eid => Health.current[eid] > 0 && (Owner.playerId[eid] === player) === own);
  const some = (eids: number[]) => { const share = dice.random(); return eids.filter(() => dice.random() < share); };
  const place = () => ({ x: dice.random() * ctx.terrain.getMapWidth() * 2, z: dice.random() * ctx.terrain.getMapHeight() * 2 });
  const names = (own: number[]) => own.map(eid => ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]]);

  const think = (): Order | null => {
    const units = living(unitQuery(world), true), yards = living(buildingQuery(world), true);
    const enemies = [...living(unitQuery(world), false), ...living(buildingQuery(world), false)];
    const eids = some(units), queue = dice.chance(0.3), home = yards[0];
    const waits = ctx.finishedBuildings[player]?.[0];
    if (waits && home !== undefined && dice.chance(0.5)) {
      const def = ctx.gameRules.buildings.get(waits)!, at = ctx.buildingGrid.findSite(def, Position.x[home], Position.z[home], player);
      if (def.wall) return { type: 'wall', name: waits, tiles: Array.from({ length: 6 }, (_, i) => ({ tx: Math.floor(Position.x[home] / 2) + 8 + i, tz: Math.floor(Position.z[home] / 2) })) };
      return at && dice.chance(0.9) ? { type: 'place', name: waits, ...at } : { type: dice.chance(0.5) ? 'giveBack' : 'place', name: waits, ...place() } as Order;
    }
    switch (dice.int(0, 21)) {
      case 0: case 1: return { type: 'move', eids, ...place(), queue };
      case 2: case 3: return { type: 'attackMove', eids, ...place(), queue };
      case 4: return { type: 'patrol', eids, ...place() };
      case 5: case 6: return enemies.length ? { type: 'attack', eids, target: dice.pick(enemies), queue } : null;
      case 7: return units.length ? { type: dice.chance(0.5) ? 'escort' : 'enter', eids, target: dice.pick(units) } : null;
      case 8: return { type: dice.pick(['stop', 'guard', 'scatter'] as const), eids };
      case 9: return { type: 'stance', eids, stance: dice.int(0, 2) };
      case 10: return { type: 'action', eids };
      case 11: return { type: 'rally', eids: some(yards), ...place() };
      case 12: return { type: 'repair', eids: some(yards) };
      case 13: return yards.length > 4 && dice.chance(0.15) ? { type: 'sell', eids: [dice.pick(yards)] } : null;
      case 14: {
        const name = names(yards).find(n => production.canUpgrade(player, n));
        return name ? { type: 'upgrade', name } : null;
      }
      case 15: {
        const line = dice.pick(['building', 'infantry', 'vehicle'] as const);
        const list = production.getQueue(player, line === 'building', line === 'building' ? undefined : line);
        const index = dice.int(0, 2);
        return list[index] && dice.chance(0.3) ? { type: 'cancel', line, index, name: list[index].typeName } : null;
      }
      case 16: {
        const offers = production.getStarportOffers(player);
        return offers.length ? { type: 'starport', name: dice.pick(offers).name } : null;
      }
      case 17: return { type: 'use', eids, ...place(), target: units.length && dice.chance(0.5) ? dice.pick(units) : undefined };
      case 18: return { type: 'palace', ...(enemies.length ? { x: Position.x[enemies[0]], z: Position.z[enemies[0]] } : place()) };
      default: {
        const rules = dice.chance(0.5) ? ctx.gameRules.buildings : ctx.gameRules.units;
        const can = [...rules.keys()].filter(n => production.canBuild(player, n, rules === ctx.gameRules.buildings));
        return can.length ? { type: dice.chance(0.97) ? 'build' : 'repeat', name: dice.pick(can) } : null;
      }
    }
  };
  return () => {
    if (!dice.chance(0.04)) return;
    const order = think();
    if (order) ctx.orders.give(order, player);
  };
}
