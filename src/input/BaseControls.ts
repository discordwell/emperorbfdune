/** What the side bar and the panel want from the base becomes an order. They say at once why something cannot be had. */
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { getDisplayName, getShortName } from '../config/DisplayNames';
import { Health, Owner, Position, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { ownSide } from '../ui/Sides';
import { noRoom } from './BuildingPlacement';

/** The construction yard, another building, or the first units of a mission */
export function baseOf({ game, commands }: GameContext): { x: number; z: number } | null {
  const isMine = (eid: number): boolean => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0;
  const buildings = buildingQuery(game.getWorld()).filter(isMine);
  const base = buildings.find(eid => commands.isYard(eid)) ?? buildings[0] ?? unitQuery(game.getWorld()).find(isMine);
  return base === undefined ? null : { x: Position.x[base], z: Position.z[base] };
}

/** Can anything be built, or something become a yard? Not in a mission for a few men. */
export function hasBase({ game, commands }: GameContext): boolean {
  const world = game.getWorld(), isMine = (eid: number): boolean => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0;
  return buildingQuery(world).some(eid => isMine(eid) && (commands.isYard(eid) || commands.makesUnits(eid)))
    || unitQuery(world).some(eid => isMine(eid) && commands.unitDef(eid)?.name === 'MCV');
}

export function orderBuild(ctx: GameContext, name: string, isBuilding: boolean): boolean {
  const block = ctx.productionSystem.getBuildBlockReason(PLAYER, name, isBuilding), def = isBuilding ? ctx.gameRules.buildings.get(name) : undefined;
  if (block?.reason === 'upgrade' && chooseForUpgrade(ctx, name, block.detail.split(','))) return false;
  // Before the money is taken
  const why = block ? whatIsMissing(ctx, name, isBuilding) : def && !ctx.buildingPlacement.hasRoomFor(def) ? noRoom(def) : '';
  if (why) sayNo(ctx, why);
  else ctx.orders.give({ type: 'build', name });
  return !why;
}

/** A click on something that an upgrade is missing for: its building is chosen, and the panel has the button. */
function chooseForUpgrade({ game, commands, selectionManager, selectionPanel, productionSystem }: GameContext, name: string, makers: string[]): boolean {
  const own = buildingQuery(game.getWorld()).find(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && makers.includes(commands.buildingDef(eid)?.name ?? ''));
  if (own === undefined) return false;
  const building = commands.buildingDef(own)!.name, underway = productionSystem.getUpgradeProgress(PLAYER, building);
  selectionManager.select([own]);
  selectionPanel.addMessage(underway?.behind ? `The ${getShortName(building)} is upgraded after the ${getShortName(underway.behind)}` : underway ? `The ${getShortName(building)} is still being upgraded` : `${getShortName(name)}: first upgrade this ${getShortName(building)}`, 'var(--warn)');
  return true;
}

/** In place of a price: "Needs Barracks"; empty when it can be ordered. */
export function whatIsMissing(ctx: GameContext, name: string, isBuilding: boolean): string {
  const block = ctx.productionSystem.getBuildBlockReason(PLAYER, name, isBuilding);
  if (!block) return '';
  if (block.reason !== 'prereq' && block.reason !== 'upgrade') return block.detail;
  const wanted = block.detail.split(','), own = wanted.find(type => type.startsWith(ownSide(ctx).prefix));
  const underway = block.reason === 'upgrade' ? wanted.map(type => ctx.productionSystem.getUpgradeProgress(PLAYER, type)).find(upgrade => upgrade !== null) : null;
  if (underway) return underway.behind ? `Waits for the ${getShortName(underway.behind)}` : `Upgrading ${Math.round(underway.progress * 100)}%`;
  // "Needs Infantry Barracks" would be wrong where the barracks of a side house are meant
  return `${block.reason === 'upgrade' ? 'Upgrade' : 'Needs'} ${own ? getShortName(own) : getDisplayName(wanted[0])}`;
}

export function orderUpgrade(ctx: GameContext, name: string): boolean {
  const { productionSystem } = ctx, isPossible = productionSystem.canUpgrade(PLAYER, name), isPaid = canPayUpgrade(ctx, name);
  if (isPossible && isPaid) ctx.orders.give({ type: 'upgrade', name });
  else sayNo(ctx, isPossible ? 'Not enough money' : whyNoUpgrade(ctx, name));
  return isPossible && isPaid;
}

export function whyNoUpgrade({ productionSystem }: GameContext, name: string): string {
  return productionSystem.isUpgraded(PLAYER, name) ? 'Upgraded already' : productionSystem.isUpgrading(PLAYER, name) ? 'The upgrade is on its way' : 'Cannot upgrade now';
}

export function canPayUpgrade({ productionSystem, harvestSystem }: GameContext, name: string): boolean {
  return harvestSystem.getSolaris(PLAYER) >= productionSystem.getUpgradeCost(name);
}

export function orderFromGuild(ctx: GameContext, name: string): boolean {
  const refusal = ctx.productionSystem.getStarportRefusal(PLAYER, name);
  if (refusal) sayNo(ctx, refusal === 'Insufficient funds' ? 'Not enough money' : refusal);
  else ctx.orders.give({ type: 'starport', name });
  return !refusal;
}

function sayNo({ audioManager, selectionPanel }: GameContext, why: string): void {
  EventBus.emit('ui:sound', { cue: 'denied' });
  selectionPanel.addMessage(why, 'var(--bad)');
  audioManager.getDialogManager()?.trigger(why === 'Not enough money' ? 'insufficientFunds' : 'cannotBuild');
}
