/**
 * The enemy's base in the first mission of a campaign gets squads from outside
 * while the player learns to build and to defend himself. In the original its
 * dozen men stand alone, and the base is gone before the mentat has finished.
 * A departure from the original; the win stays the same: palace, outpost, hangar.
 */
import type { GameContext } from '../core/GameContext';
import type { House } from './Arrakis';
import type { CampaignBattle } from './Battle';
import { termsOf } from '../ai/Skill';
import { place, unitsWorth } from '../core/CampaignSpawn';
import { BuildingType, Health, Owner, buildingQuery } from '../core/ECS';
import { isLesson } from './Lesson';
import { entranceNear, placeOf } from './scripting/tok/ScriptPlaces';

const TICKS_PER_SECOND = 25;
/** What the first mission may bring: no tanks yet */
const TECH = 2;

export class Garrison {
  private sent = 0;

  constructor(private battle: CampaignBattle) {}

  update(ctx: GameContext, tick: number): void {
    if (this.battle.phase !== 0 || isLesson(this.battle)) return;
    const { squads, everySeconds, worth } = termsOf(ctx).firstGarrison;
    if (this.sent >= squads || tick < (this.sent + 1) * everySeconds * TICKS_PER_SECOND) return;
    this.sent++;
    const palace = this.palace(ctx);
    if (!palace) return;
    const door = entranceNear(ctx, placeOf(palace.eid));
    for (const name of unitsWorth(ctx, { house: palace.house, tech: TECH }, worth)) place(ctx, palace.side, name, door);
  }

  private palace(ctx: GameContext): { eid: number; side: number; house: House } | null {
    for (const eid of buildingQuery(ctx.game.getWorld())) {
      const side = Owner.playerId[eid];
      const name = /^(AT|HK|OR)Palace$/.exec(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? '');
      if (name && Health.current[eid] > 0 && ctx.diplomacy.isEnemy(side, 0)) return { eid, side, house: name[1] as House };
    }
    return null;
  }
}
