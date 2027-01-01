/**
 * A player who has no income and not the money to get one again is told so, and what he can still do.
 * Before, he sat in front of 77 solaris for seven minutes until the last wave came.
 */
import type { GameContext } from '../core/GameContext';
import type { CampaignBattle } from './Battle';
import { RETREAT_UNITS } from './Retreat';
import { Harvester, Health, Owner, UnitType, hasComponent, unitQuery } from '../core/ECS';
import { PLAYER } from '../simulation/Diplomacy';
import { getShortName } from '../config/DisplayNames';

const LOOK_EVERY = 125;
/** A harvester that fell may be replaced, a delivery may be on its way: so many looks it has to stay like that */
const SURE_AFTER = 4;

export class NoWayBack {
  private looks = 0;
  private told = false;

  constructor(private battle: CampaignBattle) {}

  update(ctx: GameContext, tick: number): void {
    if (tick % LOOK_EVERY !== 0 || this.battle.special || ctx.mission?.retreat.isRetreating(PLAYER)) return;
    const lack = lackOf(ctx, this.battle.player.house);
    this.looks = lack ? this.looks + 1 : 0;
    if (!lack) this.told = false;
    if (!lack || this.told || this.looks < SURE_AFTER) return;
    this.told = true;
    const sell = lack.canPay ? 'Sell what you can spare, or win' : 'Win';
    const retreat = this.battle.player.canRetreat ? ` Or save your troops for the next battle: Menu, Retreat. ${RETREAT_UNITS} of them that reach the light become a new army.` : '';
    ctx.report.say({ key: 'NoWayBack', text: `Mentat : ${lack.text} ${sell} with the troops you have.${retreat}` });
  }
}

/** What he would have to buy to earn money again and cannot pay; null while he earns, or could. `canPay`: with more money somebody could make it */
function lackOf(ctx: GameContext, house: string): { text: string; canPay: boolean } | null {
  const { productionSystem: production, harvestSystem, typeRegistry } = ctx;
  if (production.isBarren) return null;
  const world = ctx.game.getWorld();
  const own = [...production.getPlayerBuildings(PLAYER)?.keys() ?? []], has = (kind: string) => own.some(name => name.endsWith(kind));
  const units = [...unitQuery(world)].filter(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0);
  const refinery = has('Refinery'), factory = has('Factory');
  const yard = has('ConYard') || units.some(eid => typeRegistry.unitTypeNames[UnitType.id[eid]] === 'MCV');
  if (refinery && units.some(eid => hasComponent(world, Harvester, eid))) return null;
  // It is paid already, and waits for its place or is being built
  const coming = [...ctx.finishedBuildings[PLAYER] ?? [], ...production.getQueue(PLAYER, true).filter(item => !item.waitsForMoney).map(item => item.typeName)];
  if (coming.some(name => name.endsWith('Refinery'))) return null;

  // A new refinery brings its harvester with it. Harvesters and MCVs come from a factory, and that from the yard
  if (!factory && !yard) return { text: `We have no income any more, and nobody who could build a ${refinery ? 'harvester' : 'refinery'}.`, canPay: false };
  const needed = refinery ? [...factory ? [] : [`${house}Factory`], 'Harvester'] : [...yard ? [] : ['MCV'], `${house}Refinery`];
  const price = needed.reduce((sum, name) => sum + production.getAdjustedCost(PLAYER, name, name.startsWith(house)), 0);
  const cash = Math.floor(harvestSystem.getSolaris(PLAYER));
  if (cash >= price) return null;
  const names = needed.map(name => `${name === 'MCV' ? 'an' : 'a'} ${getShortName(name)}`).join(' and ');
  return { text: `We have no income any more: ${names} would cost ${price.toLocaleString('en-US')} Solaris, and we have ${cash.toLocaleString('en-US')}.`, canPay: true };
}
