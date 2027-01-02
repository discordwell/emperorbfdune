import type { GameContext } from '../core/GameContext';
import { Health, Owner, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { NOBODY } from '../simulation/combat/Damage';
import type { Army } from './Army';
import type { Book } from './Book';
import type { AINote } from './Notes';
import type { Roster } from './Roster';
import { MINUTE } from './Skill';

/** Below this share of what the strongest enemy has in arms and buildings there is no way back. */
const HOPELESS = 0.2;
/** Whoever has none of these will never make anything again. */
const MAKERS = ['ConYard', 'Factory', 'Barracks', 'Starport'];
/** Steps from one explosion to the next. */
const NEXT_FALL = 12;

/** Whoever has lost his yard for good does not have himself hunted down building by building: everybody makes one last charge, and when that is over, after a minute at most, he gives up. */
export class Surrender {
  private hadYard = false;
  private chargeSince = 0;
  private hasGivenUp = false;

  constructor(private ctx: GameContext, private player: number, private house: string, private book: Book, private roster: Roster, private army: Army, private note: (note: AINote) => void) {}

  /** True once he has given up: nobody thinks for him any more. */
  think(step: number): boolean {
    if (this.hasGivenUp) { if (step % NEXT_FALL === 0) this.fall(); return true; }
    if (step % 50 !== 0) return false;
    if (!this.isHopeless()) { this.chargeSince = 0; return false; }
    const { fighters } = this.roster;
    if (this.chargeSince === 0) {
      this.chargeSince = step;
      if (fighters.length > 0) this.note({ kind: 'attack', text: 'makes a last charge with everybody', units: fighters.length });
    }
    if (step - this.chargeSince < MINUTE && (fighters.length > 0 || this.canMake())) { this.army.charge(); return false; }
    this.hasGivenUp = true;
    this.note({ kind: 'retreat', text: 'gives up' });
    EventBus.emit('player:surrendered', { owner: this.player });
    return true;
  }

  private canMake(): boolean { return MAKERS.some(type => this.roster.has(this.house + type) > 0); }

  private isHopeless(): boolean {
    const { ctx, roster, house } = this;
    if (ctx.mission) return false;
    if (roster.has(`${house}ConYard`) > 0) this.hadYard = true;
    if (!this.hadYard || roster.has(`${house}ConYard`) + roster.has('MCV') > 0) return false;
    if (!this.canMake()) return true;
    if (ctx.productionSystem.getQueue(this.player, false).some(item => item.typeName === 'MCV')) return false;
    // Harvesters and carryalls win no battle
    const worth = new Array<number>(ctx.totalPlayers).fill(0), world = ctx.game.getWorld();
    for (const eid of [...unitQuery(world), ...buildingQuery(world)]) {
      const kind = this.book.of(eid), owner = Owner.playerId[eid];
      if (Health.current[eid] > 0 && owner < worth.length && (kind.building || kind.armed)) worth[owner] += kind.cost;
    }
    return worth[this.player] < HOPELESS * Math.max(...worth.filter((_, player) => player !== this.player));
  }

  /** One building after the other blows up, many at a time where there are many, and last of all the walls and whoever is left. The player has won: with each wall by itself he waited up to a minute and a half for it. */
  private fall(): void {
    const { ctx } = this, world = ctx.game.getWorld(), { damage } = ctx.combatSystem, isHis = (eid: number): boolean => Owner.playerId[eid] === this.player && Health.current[eid] > 0;
    const all = Array.from(buildingQuery(world)).filter(isHis), houses = all.filter(eid => !ctx.commands.buildingDef(eid)?.wall);
    const next = houses.length > 0 ? houses.slice(0, Math.ceil(houses.length / 4)) : [...all, ...Array.from(unitQuery(world)).filter(isHis)];
    for (const eid of next) damage.take(eid, Infinity, NOBODY, 'explode');
  }
}
