/**
 * What the player loses in a fight, in one line that counts up: how many, by whom and where. When an army dies and the
 * numbers know an answer to that enemy, a second line says it, once in a battle.
 */
import type { GameContext } from '../core/GameContext';
import { BuildingType, Owner, UnitType, hasComponent } from '../core/ECS';
import type { DeathType } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { answerTo, plural } from '../config/Matchups';
import { PLAYER } from '../simulation/Diplomacy';
import { placesOf, type Place } from './Places';

/** So many in one fight are an army */
const MANY = 5;
/** Steps without a loss after which the next one belongs to another fight, and how near to each other losses are one fight, in world units */
const LULL = 12 * 25, NEAR = 60;
/** Share of the fight that one kind of enemy has in it, to be named */
const NAMED = 0.2;
/** Of whom so large a share fell in this fight, he is no answer */
const TRIED = 0.25;

/** Deaths that nobody fires at anybody */
const OWN_FIRE = 'own fire', BLAST_OF = 'blast of ';
const DOOMS: Partial<Record<DeathType | typeof OWN_FIRE, { one: string; many: string }>> = {
  swallowed: { one: 'eaten by a worm', many: 'a worm' }, storm: { one: 'lost in the sandstorm', many: 'a sandstorm' },
  leeched: { one: 'eaten up by a Leech', many: 'Leeches' },
  // Fedaykins with their sound weapon felled a dozen of the player's own men, and it read like an enemy's work
  [OWN_FIRE]: { one: 'lost to your own fire', many: 'your own fire' },
};

interface Fight {
  key: string;
  last: number;
  at: Place;
  /** Type names, one for each who fell */
  fell: string[];
  /** How many of them were run over */
  crushed: number;
  /** Type names of their enemies, or a doom, and how many fell to each */
  by: Map<string, number>;
  killers: Set<number>;
}

export class LossReport {
  private fights: Fight[] = [];
  private count = 0;
  /** Enemies about whom everything was said */
  private answered = new Set<string>();

  constructor(private readonly ctx: GameContext) {}

  /** A unit of the player fell. `killer` is an entity, or -1. */
  fell(name: string, killer: number, at: Place, death?: DeathType): void {
    const { ctx } = this, step = ctx.game.getTickCount(), { where, lookAt } = placesOf(ctx);
    this.fights = this.fights.filter(({ last }) => step - last <= LULL);
    let fight = this.fights.find(other => Math.hypot(other.at.x - at.x, other.at.z - at.z) < NEAR);
    if (!fight) this.fights.push(fight = { key: `losses ${++this.count}`, last: step, at, fell: [], crushed: 0, by: new Map(), killers: new Set() });
    const isOwn = killer >= 0 && Owner.playerId[killer] === PLAYER, cause = death && DOOMS[death] ? death : isOwn ? OWN_FIRE : undefined;
    // Five men stood beside a Palace when it fell, and nobody learned to stand back from the next one
    const burst = cause || killer >= 0 ? undefined : this.typeOf(ctx.combatSystem.damage.bursting);
    const doom = cause && DOOMS[cause], by = cause ?? (burst ? BLAST_OF + burst : this.typeOf(killer));
    fight.last = step;
    fight.at = at;
    fight.fell.push(name);
    if (death === 'crush') fight.crushed++;
    if (by) fight.by.set(by, (fight.by.get(by) ?? 0) + 1);
    if (!doom && killer >= 0) fight.killers.add(killer);

    const count = fight.fell.length, to = this.enemies(fight);
    const text = count === 1 ? `${getShortName(name)} ${doom?.one ?? `lost${burst ? ` in${to.slice(3)}` : to}`}` : `${count} units lost${to}`;
    ctx.selectionPanel.feed.tell({ text: `${text}, ${where(at)}`, weight: 'loss', key: fight.key, isSame: true, go: lookAt(at) });
    if (count >= MANY) this.answer(fight);
  }

  private typeOf(eid: number): string | undefined {
    const { typeRegistry, game } = this.ctx, world = game.getWorld();
    if (eid < 0) return undefined;
    if (hasComponent(world, UnitType, eid)) return typeRegistry.unitTypeNames[UnitType.id[eid]];
    return hasComponent(world, BuildingType, eid) ? typeRegistry.buildingTypeNames[BuildingType.id[eid]] : undefined;
  }

  /** " to Buzzsaws and Flame-Turrets", the worst first */
  private enemies({ by, killers }: Fight): string {
    const all = [...by].sort((a, b) => b[1] - a[1]), total = all.reduce((sum, [, n]) => sum + n, 0);
    const named = all.filter(([, n], i) => i === 0 || (i === 1 && n >= total * NAMED));
    const names = named.map(([name]) => {
      const doom = DOOMS[name as DeathType];
      if (doom) return doom.many;
      if (name.startsWith(BLAST_OF)) { const what = getShortName(name.slice(BLAST_OF.length)); return `the blast of ${/^[AEIOU]/.test(what) ? 'an' : 'a'} ${what}`; }
      const short = getShortName(name);
      return killers.size === 1 && !short.endsWith('Infantry') ? `${/^[AEIOU]/.test(short) ? 'an' : 'a'} ${short}` : plural(short);
    });
    // Two types may share one name
    names.splice(0, names.length, ...new Set(names));
    if (names.length === 0) return '';
    if (named.reduce((sum, [, n]) => sum + n, 0) < total * (1 - NAMED)) names.push('others');
    return ` to ${names.length > 2 ? `${names[0]}, ${names[1]} and ${names[2]}` : names.join(' and ')}`;
  }

  private answer(fight: Fight): void {
    const worst = [...fight.by].filter(([name]) => !DOOMS[name as DeathType] && !name.startsWith(BLAST_OF)).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!worst || this.answered.has(worst)) return;
    this.answered.add(worst);
    // Seven Buzzsaws ran over fifty-nine of sixty-one men in the first mission, and nobody said what to do about it
    if (fight.crushed > fight.fell.length / 2) { this.ctx.selectionPanel.feed.tell({ text: `${plural(getShortName(worst))} run men over: send vehicles against them`, weight: 'warning' }); return; }
    const { gameRules, productionSystem, house, selectionPanel, combatSystem } = this.ctx;
    const isTried = (name: string) => fight.fell.filter(fallen => fallen === name).length >= fight.fell.length * TRIED;
    const own = [...gameRules.units.values()].filter(unit => unit.name.startsWith(house.prefix) && unit.primaryBuilding && !unit.canFly && !isTried(unit.name));
    // What he can have now, then what he can get in this battle
    const reasons = new Map(own.map(({ name }) => [name, productionSystem.getBuildBlockReason(PLAYER, name, false)?.reason]));
    const wait = (name: string) => (reasons.get(name) === 'prereq' ? 1 : 0), tech = productionSystem.getPlayerTechLevel(PLAYER);
    const choices = own.filter(unit => unit.techLevel <= tech && !['tech', 'never'].includes(reasons.get(unit.name) ?? ''))
      .sort((a, b) => wait(a.name) - wait(b.name) || a.techLevel - b.techLevel);
    const text = answerTo(combatSystem.arsenal, gameRules.armourTypes, worst, choices.map(({ name }) => name));
    if (text) selectionPanel.feed.tell({ text, weight: 'warning' });
  }
}
