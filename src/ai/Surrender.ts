import type { GameContext } from '../core/GameContext';
import { Health, Owner, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { NOBODY } from '../simulation/combat/Damage';
import type { Army } from './Army';
import type { Book, Kind } from './Book';
import type { Manner } from './houses/Manner';
import type { AINote } from './Notes';
import type { Roster } from './Roster';
import { MINUTE } from './Skill';

/** Below this share of what the strongest enemy has in arms and buildings there is no way back. */
const HOPELESS = 0.2;
/** Whoever has none of these, and no yard that he can use, will never make anything again. */
const MAKERS = ['Factory', 'Barracks', 'Starport'];
/**
 * From this minute on whoever has been worn down for so many minutes gives up, whatever still stands: with an army worth less than this part
 * of an enemy's, until it is worth more than that other part. Turrets do not count: behind them one held out for an hour. But only while
 * enemies are in his base, or were so many minutes ago: whoever builds up a great army at home gets his battle.
 */
const LATE = 11, WORN_FOR = 4, WORN = 0.2, RECOVERED = 0.35, VISITED = 2;
const LAST_WORDS: Record<Manner['end'], string> = { charges: 'makes a last charge with everybody', stands: 'makes a last stand at its yard', scatters: 'scatters in all directions' };
/** Steps from one explosion to the next. */
const NEXT_FALL = 12;

/** Whoever has lost his yard for good, or has had no army worth the name for minutes, does not have himself hunted down building by building: everybody makes one last charge, and when that is over, after a minute at most, he gives up. */
export class Surrender {
  private hadYard = false;
  private chargeSince = 0;
  private hasGivenUp = false;
  /** Since when he is worn down, 0 when he is not */
  private wornSince = 0;
  /** When enemies were last in his base */
  private visited = -Infinity;

  constructor(private ctx: GameContext, private player: number, private house: string, private book: Book, private roster: Roster, private army: Army, private note: (note: AINote) => void, private end: Manner['end']) {}

  /** True once he has given up: nobody thinks for him any more. */
  think(step: number): boolean {
    if (this.hasGivenUp) { if (step % NEXT_FALL === 0) this.fall(); return true; }
    if (step % 50 !== 0) return false;
    if (!this.isHopeless(step)) { this.chargeSince = 0; return false; }
    const { fighters } = this.roster;
    if (this.chargeSince === 0) {
      this.chargeSince = step;
      if (fighters.length > 0) this.note({ kind: 'attack', text: LAST_WORDS[this.end], units: fighters.length });
    }
    if (step - this.chargeSince < MINUTE && (fighters.length > 0 || this.canMake())) { this.army.lastHour(this.end); return false; }
    this.hasGivenUp = true;
    this.note({ kind: 'retreat', text: 'gives up' });
    EventBus.emit('player:surrendered', { owner: this.player });
    return true;
  }

  /** A yard or an MCV without money and without a refinery is nothing but something to look for: one hid in a corner of the map for three quarters of an hour. */
  private canBeginAgain(): boolean {
    const { productionSystem, harvestSystem } = this.ctx, { player, house } = this;
    return this.roster.has(`${house}Refinery`) > 0 || harvestSystem.getSolaris(player) >= productionSystem.getAdjustedCost(player, `${house}Refinery`, true);
  }

  private canMake(): boolean { return MAKERS.some(type => this.roster.has(this.house + type) > 0); }

  private isHopeless(step: number): boolean {
    const { ctx, roster, house } = this;
    // Who stands in for a person holds his side until he is back
    if (ctx.mission || ctx.sides[this.player].person !== undefined) return false;
    if (this.isWornDown(step)) return true;
    if (roster.has(`${house}ConYard`) > 0) this.hadYard = true;
    if (!this.hadYard || (roster.has(`${house}ConYard`) + roster.has('MCV') > 0 && this.canBeginAgain())) return false;
    if (!this.canMake()) return true;
    if (ctx.productionSystem.getQueue(this.player, false).some(item => item.typeName === 'MCV')) return false;
    // Harvesters and carryalls win no battle
    return this.share(kind => kind.building !== null || kind.armed) < HOPELESS;
  }

  private isWornDown(step: number): boolean {
    const share = step < LATE * MINUTE ? Infinity : this.share(kind => kind.unit !== null && kind.armed);
    if (share > (this.wornSince ? RECOVERED : WORN)) this.wornSince = 0;
    else this.wornSince ||= step;
    if (this.army.inDanger) this.visited = step;
    return this.wornSince > 0 && step - this.wornSince >= WORN_FOR * MINUTE && step - this.visited < VISITED * MINUTE;
  }

  /** What he has of these, as a part of what the strongest enemy has. */
  private share(counts: (kind: Kind) => boolean): number {
    const { ctx } = this, worth = new Array<number>(ctx.totalPlayers).fill(0), world = ctx.game.getWorld();
    for (const eid of [...unitQuery(world), ...buildingQuery(world)]) {
      const kind = this.book.of(eid), owner = Owner.playerId[eid];
      if (Health.current[eid] > 0 && owner < worth.length && counts(kind)) worth[owner] += kind.cost;
    }
    const strongest = Math.max(...worth.filter((_, player) => ctx.diplomacy.isEnemy(this.player, player)));
    return strongest > 0 ? worth[this.player] / strongest : Infinity;
  }

  /** One building after the other blows up, many at a time where there are many, and last of all the walls and whoever is left. The player has won: with each wall by itself he waited up to a minute and a half for it. */
  private fall(): void {
    const { ctx } = this, world = ctx.game.getWorld(), { damage } = ctx.combatSystem, isHis = (eid: number): boolean => Owner.playerId[eid] === this.player && Health.current[eid] > 0;
    const all = Array.from(buildingQuery(world)).filter(isHis), houses = all.filter(eid => !ctx.commands.buildingDef(eid)?.wall);
    const next = houses.length > 0 ? houses.slice(0, Math.ceil(houses.length / 4)) : [...all, ...Array.from(unitQuery(world)).filter(isHis)];
    for (const eid of next) damage.take(eid, Infinity, NOBODY, 'explode');
  }
}
