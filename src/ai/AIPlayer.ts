import type { Temper } from '../campaign/Battle';
import type { GameSystem } from '../core/Game';
import type { GameContext } from '../core/GameContext';
import type { World } from '../core/ECS';
import type { BuildingDef } from '../config/BuildingDefs';
import { isLarge } from '../config/LargeBattle';
import { EventBus } from '../core/EventBus';
import { TILE_SIZE } from '../utils/MathUtils';
import { Army, type Matter, type Mood } from './Army';
import { bookOf, type Book } from './Book';
import { Director } from './Director';
import { GreatArmy } from './GreatArmy';
import { Economy } from './Economy';
import { Ways, groundOf, type Ground, type Point } from './Ground';
import { Hands } from './Hands';
import { LEGIONS, ledBy, mannerOf } from './houses';
import type { Manner } from './houses/Manner';
import type { AINote } from './Notes';
import { OPENINGS, chooseOpening, type Opening } from './Openings';
import { Roster } from './Roster';
import { Settlers } from './Settlers';
import { Sight } from './Sight';
import { Specials } from './Specials';
import { MINUTE, SKILLS, campaignSkill, enlarged, skirmishSkill, tempered, type Skill, type Strength } from './Skill';
import { Surrender } from './Surrender';

export interface AISetup {
  player: number;
  house: string;
  subhouse: string;
  strength: Strength;
  opening?: string;
  /** How the computer fights this battle of the campaign, and the tech level of its chapter */
  temper?: Temper;
  tech?: number;
  /** The territory belongs to the player, and the computer has come to take it */
  attacks?: boolean;
}

/** The steps between two looks at the ways through the map. */
const NEW_WAYS = 250;
/** Of the way to the enemy so much is before its own base. */
const OWN_SIDE = 0.4;
/** Where somebody is hit one looks so many times sooner. */
const PRESSING = 4;

const mannerIn = (ctx: GameContext, { house, subhouse }: AISetup): Manner => isLarge(ctx.house) ? LEGIONS : mannerOf(house, subhouse);

/** A computer player. It knows only what its Sight has seen, and gives the same orders as a person. */
export class AIPlayer implements GameSystem {
  static readonly transient = ['onNote', 'note'];

  /** Hears what it decides */
  onNote: ((note: AINote) => void) | null = null;
  /** A save knows this function by name (core/save/GameState.ts). */
  readonly note = (note: AINote): void => this.onNote?.(note);
  readonly playerId: number;
  private base: Point = { x: 0, z: 0 };
  private skill: Skill;
  private mind: Mind | null = null;
  private mood: Mood = 'normal';

  constructor(private ctx: GameContext, private setup: AISetup) {
    this.playerId = setup.player;
    this.skill = this.skillOfBattle();
  }

  private skillOfBattle(): Skill {
    const { ctx, setup } = this, { strength } = setup, foes = ctx.sides.filter((_, side) => ctx.diplomacy.isEnemy(setup.player, side)).length;
    const usual = ctx.setup.battle ? campaignSkill(strength)
      : isLarge(ctx.house) ? enlarged(SKILLS[strength], strength, ctx.house.skirmishOptions!.unitCap) : skirmishSkill(strength, foes, ctx.house.gameMode === 'observer');
    const skill = ledBy(mannerIn(ctx, setup), setup.temper ? tempered(usual, setup.temper, setup.tech ?? 1, setup.attacks === true) : usual);
    // Who stands in for a person lives on what that one has
    return ctx.sides[setup.player].person === undefined ? skill : { ...skill, bonus: 0 };
  }

  init(_world: World): void {
    EventBus.on('combat:hit', ({ entityId, targetOwner, attackerOwner, attackerEntity, x, z }) => {
      if (targetOwner === this.playerId && attackerOwner !== targetOwner) this.mind?.hitAt(entityId, x, z, attackerEntity);
    });
    EventBus.on('building:destroyed', ({ owner, x, z, taken }) => {
      if (owner === this.playerId) this.mind?.economy.lost();
      else if (!taken && this.ctx.diplomacy.isEnemy(this.playerId, owner)) this.mind?.army.fell({ x, z });
    });
  }

  /** What a mission script tells it; 'normal' gives it back its own judgement. */
  setBehaviour(mood: Mood): void { this.mood = mood; }

  /** Where it lives, or shall found its base. */
  setBasePosition(x: number, z: number): void {
    this.base = { x, z };
    if (this.mind) this.mind.army.home = this.base;
  }

  getBasePosition(): Point { return this.base; }

  // --- Thinking ---

  update(_world: World, _dt: number): void {
    if (this.ctx.leaders.isPerson(this.playerId)) return;
    const step = this.ctx.game.getTickCount();
    if (this.ctx.missionScriptRunner && step < 2) return; // the script puts up its base at the end of the first step
    this.mind ??= this.wakeUp();
    const flare = this.ctx.mission?.retreat.state(this.playerId)?.at;
    if (flare) { if (step % 50 === 0) this.mind.flee(flare); return; }
    this.mind.army.mood = this.mood;
    this.mind.update(step + this.playerId * 3);
    this.base = this.mind.army.home;
  }

  /** A person leads from now on. What it knew and planned is gone: when it takes over again it begins with what it finds. */
  letGo(): void { this.mind = null; }

  /** In a save of an older version: it begins with what it finds, and with the skill that it has today. */
  beginAnew(): void {
    this.skill = this.skillOfBattle();
    this.mind = null;
  }

  private wakeUp(): Mind {
    const { ctx, setup } = this;
    const size = Math.max(ctx.terrain.getMapWidth(), ctx.terrain.getMapHeight());
    const opening = OPENINGS.find(o => o.name === setup.opening) ?? chooseOpening(setup.house, size, setup.temper?.style);
    this.note({ kind: 'opening', text: opening.text, opening: opening.name });
    return new Mind(ctx, setup, this.skill, opening, this.getBasePosition(), this.note);
  }

  /** Where a finished building goes; null when there is no room. */
  getNextBuildingPlacement(_typeName: string, def: BuildingDef): Point | null {
    this.mind ??= this.wakeUp();
    return this.mind.placeFor(def);
  }
}

/** Everything a computer player knows and plans, and when it thinks about what. */
export class Mind {
  readonly army: Army;
  private book: Book;
  private ground: Ground;
  private sight: Sight;
  private roster: Roster;
  private ways: Ways;
  readonly economy: Economy;
  private specials: Specials;
  private surrender: Surrender;
  private settlers: Settlers;
  private director: Director;
  private waysStep = -Infinity;
  private waysBusy = false;
  private hands: Hands;
  /** When each matter was last looked after, and until when it has its hands full */
  private seen = new Map<unknown, number>();
  private busyUntil = 0;

  constructor(private ctx: GameContext, setup: AISetup, private skill: Skill, opening: Opening, base: Point, note: (note: AINote) => void) {
    const manner = mannerIn(ctx, setup);
    this.book = bookOf(ctx);
    this.ground = groundOf(ctx);
    this.sight = new Sight(ctx, setup.player, this.book);
    this.roster = new Roster(ctx, setup.player, this.book, manner.apart);
    this.ways = new Ways(this.ground);
    const hands = this.hands = new Hands(ctx);
    this.settlers = new Settlers(ctx, setup.player, setup.house, this.book, this.roster, this.sight, this.ground, this.ways, hands, note);
    this.army = new (isLarge(ctx.house) ? GreatArmy : Army)(ctx, setup.player, skill, opening, this.book, this.roster, this.sight, this.ways, hands, note);
    this.specials = new Specials(ctx, setup.player, setup.house, setup.subhouse, skill, this.book, this.roster, this.sight, this.ways, this.army, hands, note, manner);
    this.director = new Director({ ctx, player: setup.player, house: setup.house, subhouse: setup.subhouse, skill, book: this.book, roster: this.roster, sight: this.sight, ways: this.ways, army: this.army, hands, note }, manner.ventures);
    this.economy = new Economy(ctx, setup.player, setup.house, setup.subhouse, skill, opening, this.book, this.roster, this.sight, this.settlers, this.specials, this.army, this.director, manner);
    this.surrender = new Surrender(ctx, setup.player, setup.house, this.book, this.roster, this.army, note, manner.end);
    this.army.home = this.army.front = base;
    this.roster.read();
    this.findHome();
  }

  update(step: number): void {
    if (step % 12 === 0) { this.roster.read(); this.sight.look(step, 0); }
    if (step % 12 === 6) this.sight.look(step, 1);
    if (this.surrender.think(step)) return;
    this.findWays(step);
    if (this.skill.orders < Infinity) { this.oneByOne(step); return; }
    if (step % this.skill.economyEvery === 1) { this.roster.read(); this.economy.think(step, this.army.inDanger, this.army.isThreatened(step)); }
    if (step % 25 === 9) { this.specials.tend(); this.specials.think(step); }
    if (step % 50 === 21) this.settlers.think(step, this.army.home);
    if (step % 25 === 16 && !isLarge(this.ctx.house)) { this.roster.read(); this.director.think(step); }
    if (step % this.skill.armyEvery === 3) { this.roster.read(); this.army.think(step); }
    this.army.goOn(step);
  }

  /** The battle is lost: everybody to the place from where they get away. */
  flee(to: Point): void {
    this.roster.read();
    this.hands.firing.clear();
    const all = [...this.roster.fighters, ...this.roster.helpers, ...this.roster.harvesters];
    this.hands.move(all.filter(eid => !this.hands.isGoingTo(eid, to.x, to.z, 12 * TILE_SIZE)), to.x, to.z);
  }

  /** As a person plays: he looks after one thing at a time, and every order takes him a moment. What he does not look at goes on by itself. */
  private oneByOne(step: number): void {
    const { army, economy, specials, hands } = this;
    if (step % 25 === 3) { this.roster.read(); army.keepUp(step); this.settlers.drive(); specials.tend(); }
    if (step < this.busyUntil || step % 3 !== 0) return;
    this.roster.read();
    const matters: Matter[] = [
      ...army.matters(step),
      ...this.director.matters(step),
      { key: 'shop', pressing: army.inDanger, see: () => economy.think(step, army.inDanger, army.isThreatened(step)) },
      { key: 'specials', pressing: false, see: () => specials.think(step) },
      { key: 'settlers', pressing: this.settlers.isPressing(), see: () => this.settlers.think(step, army.home) },
    ];
    const waited = (matter: Matter) => (step - (this.seen.get(matter.key) ?? 0)) * (matter.pressing ? PRESSING : 1);
    const next = matters.reduce((a, b) => waited(b) > waited(a) ? b : a), before = hands.given + economy.bought;
    next.see();
    for (const key of this.seen.keys()) if (!matters.some(matter => matter.key === key)) this.seen.delete(key);
    this.seen.set(next.key, step);
    this.busyUntil = step + Math.max(0.5, hands.given + economy.bought - before) * MINUTE / this.skill.orders; // a look without an order is quicker
  }

  hitAt(eid: number, x: number, z: number, attacker: number): void {
    const step = this.ctx.game.getTickCount();
    this.army.hitAt(eid, x, z, step, attacker);
    if (this.roster.isBuilding(eid)) this.economy.hitAt(x, z, step);
  }

  placeFor(def: BuildingDef): Point | null {
    return this.economy.placeFor(def, this.army.home, this.army.front);
  }

  /** The yard, or the middle of what stands, or of what is left to fight. */
  private findHome(): void {
    const { army, roster } = this;
    const far = (b: Point) => Math.hypot(b.x - army.home.x, b.z - army.home.z);
    const [yard] = roster.buildings.filter(b => b.kind.name.endsWith('ConYard')).sort((a, b) => far(a) - far(b));
    if (yard) army.home = { x: yard.x, z: yard.z };
    else if (roster.buildings.length > 0) army.home = roster.middle(roster.buildings.map(b => b.eid));
    else if (roster.fighters.length > 0 && army.home.x === 0) army.home = roster.middle(roster.fighters);
  }

  private findWays(step: number): void {
    if (this.waysBusy) {
      if (!this.ways.work(500)) return;
      this.waysBusy = false;
      const way = this.ways.to(this.army.enemyPlace());
      if (way.length > 0) this.army.front = this.frontOn(way, step);
    } else if (step - this.waysStep > NEW_WAYS) {
      this.waysStep = step;
      this.waysBusy = true;
      this.findHome();
      this.ground.update();
      this.ways.begin(this.army.home, danger => this.paintDanger(danger));
    }
  }

  /** Where the reserve stands: some way out, but on its own side. Halfway to somebody who lands near by, twenty men shot him before he had given an order. */
  private frontOn(way: Point[], step: number): Point {
    const { home } = this.army;
    if (this.ctx.setup.battle && step < this.skill.campaign.stayHome * MINUTE) return home;
    const to = way[way.length - 1], far = (p: Point) => Math.hypot(p.x - home.x, p.z - home.z);
    return way.slice(0, 3).reverse().find(p => far(p) < far(to) * OWN_SIDE) ?? way[0];
  }

  private paintDanger(danger: Float32Array): void {
    for (const known of this.sight.enemies.values()) {
      if (known.kind.building && !known.kind.building.wall) this.ground.paint(danger, known.x, known.z, 14 * TILE_SIZE, 0.6);
      if (known.kind.armed && (known.kind.building || this.sight.isVisible(known))) {
        this.ground.paint(danger, known.x, known.z, known.kind.range + 4 * TILE_SIZE, known.kind.building ? 4 : 1.5);
      }
    }
  }
}
