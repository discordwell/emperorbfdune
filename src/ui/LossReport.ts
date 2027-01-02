/**
 * What the player loses in a fight, in one line that counts up: how many, by whom and where. When the numbers know an
 * answer to an enemy, a second line says it, once in a battle: to a turret when the first men come near it, to others when
 * as many as an army fell to them, in one fight or in several.
 */
import type { GameContext } from '../core/GameContext';
import { BuildingType, Owner, Position, UnitType, hasComponent, unitQuery } from '../core/ECS';
import type { DeathType } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { answerTo, plural } from '../config/Matchups';
import { PLAYER } from '../core/Me';
import { NEUTRAL } from '../simulation/Diplomacy';
import { TILE_SIZE } from '../utils/MathUtils';
import { poolRadius } from '../simulation/Hazards';
import { placesOf, type Place } from './Places';
import { ownSide } from './Sides';
import { hurtsOwn } from './Standing';

/** So many are an army */
const MANY = 5;
/** Steps without a loss after which the next one belongs to another fight, and how near to each other losses are one fight, in world units */
const LULL = 12 * 25, NEAR = 60;
/** Share of the fight that one kind of enemy has in it, to be named */
const NAMED = 0.2;
/** Of whom so large a share of the fallen is, he is no answer */
const TRIED = 0.25;

/** World units before the reach of a turret: men who march need some seconds to be stopped */
const AHEAD = 10 * TILE_SIZE;

/** Deaths that nobody fires at anybody */
const OWN_FIRE = 'own fire', TAKEN = 'taken over', FALLOUT = 'fallout', EXPLOSION = 'explosion', POISON = 'poison', OWN_VINE = 'own vine', BLAST_OF = 'blast of ';
type Doom = DeathType | typeof OWN_FIRE | typeof TAKEN | typeof FALLOUT | typeof EXPLOSION | typeof POISON | typeof OWN_VINE;
const DOOMS: Partial<Record<Doom, { one: string; many: string }>> = {
  swallowed: { one: 'eaten by a worm', many: 'a worm' }, storm: { one: 'lost in the sandstorm', many: 'a sandstorm' },
  leeched: { one: 'eaten up by a Leech', many: 'Leeches' },
  // Fedaykins with their sound weapon felled a dozen of the player's own men, and it read like an enemy's work
  [OWN_FIRE]: { one: 'lost to your own fire', many: 'your own fire' },
  [TAKEN]: { one: 'lost to a vehicle that your gas had taken over', many: 'vehicles that your gas had taken over' },
  // Twenty-six new units walked out of their factory into what a Death Hand had left, and the player looked for an enemy
  [FALLOUT]: { one: 'lost in the fallout', many: 'the fallout' }, [EXPLOSION]: { one: 'lost in an explosion', many: 'an explosion' }, [POISON]: { one: 'lost on poisoned ground', many: 'poisoned ground' },
  // Somebody stormed a base that his own catapult shelled, and looked for an enemy with poison
  [OWN_VINE]: { one: 'lost in your own burning Inkvine', many: 'your own burning Inkvine' },
};
/** Said once, when an army has fallen to it */
const OWN_FAULTS: Partial<Record<Doom, string>> = {
  // Of forty-three who fell in a won battle sixteen fell to their own tanks, all sent at one building, and the line that counted them gave no advice
  [OWN_FIRE]: 'Your own fire hits your men too: send the tanks first',
  [OWN_VINE]: 'Shots set your Inkvine on fire: keep your men out of it',
};

interface Fight {
  key: string;
  last: number;
  at: Place;
  /** Type names, one for each who fell */
  fell: string[];
  /** Type names of their enemies, or a doom, and how many fell to each */
  by: Map<string, number>;
  killers: Set<number>;
}

/** Type names of who fell to one kind of enemy, and how many of them were run over */
interface Toll { fell: string[]; crushed: number }

export class LossReport {
  private fights: Fight[] = [];
  private count = 0;
  /** What each kind of enemy has cost in the whole battle. Rocket Turrets took a few each time, and the word about them came after twenty minutes. */
  private tolls = new Map<string, Toll>();
  /** Enemies about whom everything was said */
  private answered = new Set<string>();

  constructor(private readonly ctx: GameContext) {}

  /** A unit of the player fell. `killer` is an entity, or -1. */
  fell(name: string, killer: number, at: Place, death?: DeathType): void {
    const { ctx } = this, step = ctx.game.getTickCount(), { where, lookAt } = placesOf(ctx);
    this.fights = this.fights.filter(({ last }) => step - last <= LULL);
    let fight = this.fights.find(other => Math.hypot(other.at.x - at.x, other.at.z - at.z) < NEAR);
    if (!fight) this.fights.push(fight = { key: `losses ${++this.count}`, last: step, at, fell: [], by: new Map(), killers: new Set() });
    const cause: Doom | undefined = death && DOOMS[death] ? death : killer < 0 ? ctx.combatSystem.damage.bursting < 0 ? this.poisonAt(at) ?? (death === 'explode' || death === 'normal' || !death ? EXPLOSION : undefined) : undefined
      : Owner.playerId[killer] !== PLAYER ? undefined : ctx.specials.deviated.has(killer) ? TAKEN : OWN_FIRE;
    // Five men stood beside a Palace when it fell, and nobody learned to stand back from the next one
    const burst = cause || killer >= 0 ? undefined : this.typeOf(ctx.combatSystem.damage.bursting);
    const doom = cause && DOOMS[cause], by = cause ?? (burst ? BLAST_OF + burst : this.typeOf(killer));
    fight.last = step;
    fight.at = at;
    fight.fell.push(name);
    if (by) fight.by.set(by, (fight.by.get(by) ?? 0) + 1);
    if (!doom && killer >= 0) fight.killers.add(killer);

    const count = fight.fell.length, to = this.enemies(fight);
    const text = count === 1 ? `${getShortName(name)} ${doom?.one ?? `lost${burst ? ` in${to.slice(3)}` : to}`}` : `${count} units lost${to}`;
    ctx.selectionPanel.feed.tell({ text: `${text}, ${where(at)}`, weight: 'loss', key: fight.key, isSame: true, go: lookAt(at) });
    const fault = cause && OWN_FAULTS[cause];
    if (fault && fight.by.get(cause)! >= MANY && !this.answered.has(cause)) {
      this.answered.add(cause);
      ctx.selectionPanel.feed.tell({ text: fault, weight: 'warning' });
    }
    // Who belongs to nobody is no enemy to arm against
    if (!by || doom || killer < 0 || Owner.playerId[killer] === NEUTRAL) return;
    const toll = this.tolls.get(by) ?? { fell: [], crushed: 0 };
    this.tolls.set(by, toll);
    toll.fell.push(name);
    if (death === 'crush') toll.crushed++;
    if (toll.fell.length >= MANY) this.answer(by, toll);
  }

  /**
   * Several times a second. Eleven men burned before one Flame-Turret in five seconds, and only then the player read what
   * reaches farther: now he reads it when they come near one that he knows, or that shows itself by its first shot. Only if
   * he has such units or can order them, and these men are others.
   */
  watchTurrets(): void {
    const { combatSystem: { arsenal, fighters }, diplomacy, game, productionSystem, remembered, selectionPanel } = this.ctx;
    const turrets = remembered.all().filter(({ type, owner }) => arsenal.reachOf(type) > 0 && !this.answered.has(type) && diplomacy.isEnemy(PLAYER, owner));
    if (turrets.length === 0) return;
    const own = unitQuery(game.getWorld()).filter(eid => Owner.playerId[eid] === PLAYER && fighters.lives(eid)), nameOf = (eid: number): string => fighters.of(eid).name;
    const army = own.filter(eid => fighters.of(eid).guns.length > 0 && !fighters.flies[eid]);
    for (const { type, x, z } of turrets) {
      const near = new Set(army.filter(eid => Math.hypot(Position.x[eid] - x, Position.z[eid] - z) < arsenal.reachOf(type) + AHEAD).map(nameOf));
      if (this.answered.has(type) || [...near].every(kind => this.answerOf(type, [kind]))) continue;
      const there = new Set(own.map(nameOf));
      const answer = this.answerOf(type, this.ownKinds().filter(kind => there.has(kind) || !productionSystem.getBuildBlockReason(PLAYER, kind, false)));
      if (!answer) continue;
      this.answered.add(type);
      // "It can hardly hurt Buzzsaws" was good news to somebody with sixty men, and fifty of them fell in thirteen seconds
      const who = plural(getShortName(answer.name));
      selectionPanel.feed.tell({ text: `${getShortName(type)} ahead: ${there.has(answer.name) ? 'send' : 'build'} ${who} first${answer.isFarther ? ', they reach farther' : ', it hardly hurts them'}`, weight: 'warning', go: placesOf(this.ctx).lookAt({ x, z }) });
    }
  }

  private answerOf(enemy: string, kinds: readonly string[]): ReturnType<typeof answerTo> {
    return answerTo(this.ctx.combatSystem.arsenal, this.ctx.gameRules.armourTypes, enemy, kinds);
  }

  /** What the player's house sends over the ground, the simplest first */
  private ownKinds(): string[] {
    const { gameRules } = this.ctx, house = ownSide(this.ctx);
    return [...gameRules.units.values()].filter(unit => unit.name.startsWith(house.prefix) && unit.primaryBuilding && !unit.canFly).sort((a, b) => a.techLevel - b.techLevel).map(({ name }) => name);
  }

  private poisonAt(at: Place): typeof FALLOUT | typeof POISON | typeof OWN_VINE | undefined {
    const pool = this.ctx.groundSplats.find(one => hurtsOwn(one) && Math.hypot(one.x - at.x, one.z - at.z) < poolRadius(this.ctx, one.type));
    return pool && (pool.type === 'fallout' ? FALLOUT : pool.ownerPlayerId === PLAYER ? OWN_VINE : POISON);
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
    names.splice(0, names.length, ...[...new Set(names)].filter((name, _, all) => name !== 'a Leech' || !all.includes('Leeches')));
    if (names.length === 0) return '';
    if (named.reduce((sum, [, n]) => sum + n, 0) < total * (1 - NAMED)) names.push('others');
    return ` to ${names.length > 2 ? `${names[0]}, ${names[1]} and ${names[2]}` : names.join(' and ')}`;
  }

  private answer(worst: string, { fell, crushed }: Toll): void {
    if (this.answered.has(worst)) return;
    this.answered.add(worst);
    // Seven Buzzsaws ran over fifty-nine of sixty-one men in the first mission, and nobody said what to do about it
    if (crushed > fell.length / 2) { this.ctx.selectionPanel.feed.tell({ text: `${plural(getShortName(worst))} run men over: send vehicles against them`, weight: 'warning' }); return; }
    const { gameRules, productionSystem, selectionPanel } = this.ctx;
    const isTried = (name: string) => fell.filter(fallen => fallen === name).length >= fell.length * TRIED;
    const own = this.ownKinds().filter(name => !isTried(name));
    // What he can have now, then what he can get in this battle
    const reasons = new Map(own.map(name => [name, productionSystem.getBuildBlockReason(PLAYER, name, false)?.reason]));
    const wait = (name: string) => (reasons.get(name) === 'prereq' ? 1 : 0), tech = productionSystem.getPlayerTechLevel(PLAYER);
    const choices = own.filter(name => gameRules.units.get(name)!.techLevel <= tech && !['tech', 'never'].includes(reasons.get(name) ?? '')).sort((a, b) => wait(a) - wait(b));
    const answer = this.answerOf(worst, choices);
    if (!answer) return;
    const who = plural(getShortName(answer.name)), them = plural(getShortName(worst));
    selectionPanel.feed.tell({ text: `Against ${them}: ${who}, ${answer.isFarther ? 'they reach farther' : 'hardly hurt by them'}`, weight: 'warning' });
  }
}
