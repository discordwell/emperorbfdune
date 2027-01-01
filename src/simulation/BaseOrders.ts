import type { GameContext } from '../core/GameContext';
import type { BaseOrder, Order } from './Commands';
import { EventBus } from '../core/EventBus';
import { originOf, footprintOf, positionOf } from './BuildingGrid';
import { packYard, raiseBuilding, raiseWall } from './Arrivals';
import { isHeldByEnemy } from './Doors';
import { toggleRepair } from './Repairs';

type OfType<K> = BaseOrder extends infer O ? O extends { type: infer T } ? K extends T ? O : never : never : never;
type Rules = { [K in BaseOrder['type']]: (ctx: GameContext, player: number, order: OfType<K>) => void };

/** What an order to the base does. Everything is checked here again: since the click the money may be gone or the site taken. */
const RULES: Rules = {
  build: (ctx, player, { name }) => { ctx.productionSystem.startProduction(player, name, ctx.gameRules.buildings.has(name)); },
  repeat: (ctx, player, { name }) => { ctx.productionSystem.toggleRepeat(player, name); },
  upgrade: (ctx, player, { name }) => { ctx.productionSystem.startUpgrade(player, name); },
  starport: (ctx, player, { name }) => { ctx.productionSystem.buyFromStarport(player, name); },
  cancel: (ctx, player, { name, index, line }) => {
    const isBuilding = line === 'building', units = isBuilding ? undefined : line;
    // The queue may have moved up since the click
    const queue = ctx.productionSystem.getQueue(player, isBuilding, units);
    const at = queue[index]?.typeName === name ? index : queue.findIndex(item => item.typeName === name);
    ctx.productionSystem.cancelQueueItem(player, isBuilding, at, units);
  },
  place: (ctx, player, { name, x, z }) => {
    const def = ctx.gameRules.buildings.get(name), { buildingGrid } = ctx;
    if (!def || !takeFinished(ctx, player, name)) return;
    const { tx, tz } = originOf(footprintOf(def), x, z);
    if (buildingGrid.fits(def, tx, tz) && buildingGrid.isNearOwn(def, tx, tz, player) && !isHeldByEnemy(ctx, def, player, { x, z })) {
      raiseBuilding(ctx, def, player, { x, z });
    } else {
      waitForPlace(ctx, player, name);
    }
  },
  wall: (ctx, player, { name, tiles }) => {
    const def = ctx.gameRules.buildings.get(name), { buildingGrid } = ctx;
    if (!def?.wall) return;
    const free = tiles.filter(({ tx, tz }) => buildingGrid.fits(def, tx, tz) && buildingGrid.isNearOwn(def, tx, tz, player)
      && !isHeldByEnemy(ctx, def, player, positionOf(footprintOf(def), tx, tz)));
    if (free.length === 0) return;
    const paid = takeFinished(ctx, player, name);
    if (raiseWall(ctx, def, player, free, paid) < free.length) EventBus.emit('money:short', { owner: player });
  },
  giveBack: (ctx, player, { name }) => {
    if (takeFinished(ctx, player, name)) ctx.harvestSystem.addSolaris(player, ctx.productionSystem.getAdjustedCost(player, name, true));
  },
  sell: (ctx, _player, { eids }) => { for (const eid of eids) ctx.sellBuilding(eid); },
  repair: (ctx, _player, { eids }) => { for (const eid of eids) toggleRepair(ctx, eid); },
  primary: (ctx, _player, { eids }) => { if (ctx.commands.makesUnits(eids[0])) ctx.commands.togglePrimary(eids[0]); },
  pack: (ctx, _player, { eids }) => { for (const eid of eids) packYard(ctx, eid); },
  palace: (ctx, player, { x, z }) => { ctx.superweaponSystem.fire(player, x, z); },
};

export function isBaseOrder(order: Order): order is BaseOrder {
  return order.type in RULES;
}

export function carryOutBaseOrder(ctx: GameContext, player: number, order: BaseOrder): void {
  (RULES[order.type] as (ctx: GameContext, player: number, order: BaseOrder) => void)(ctx, player, order);
}

/** A finished and paid building waits until its player places it. */
export function waitForPlace(ctx: GameContext, player: number, name: string): void {
  (ctx.finishedBuildings[player] ??= []).push(name);
  EventBus.emit('building:waits', { owner: player, typeName: name });
}

function takeFinished(ctx: GameContext, player: number, name: string): boolean {
  const list = ctx.finishedBuildings[player] ?? [], at = list.indexOf(name);
  if (at >= 0) list.splice(at, 1);
  return at >= 0;
}
