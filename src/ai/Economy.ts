import type { GameContext } from '../core/GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import { isLarge } from '../config/LargeBattle';
import { isForSale } from '../config/UnitDefs';
import { simRng } from '../utils/DeterministicRNG';
import { Health } from '../core/ECS';
import { startRepair } from '../simulation/Repairs';
import type { Army } from './Army';
import type { Book, Kind } from './Book';
import type { Director } from './Director';
import type { Manner } from './houses/Manner';
import type { Point } from './Ground';
import type { Roster } from './Roster';
import type { Sight } from './Sight';
import { BONUS_UNTIL, LEFT_ALONE, MINUTE, grown, type Skill } from './Skill';
import type { Opening, Step } from './Openings';
import type { Settlers } from './Settlers';
import { TILE_SIZE } from '../utils/MathUtils';
import type { Specials } from './Specials';
import { isHeldByEnemy } from '../simulation/Doors';
import { spiceNear, siteFor } from './Sites';

const SUB_BUILDING: Record<string, string> = { FR: 'FRCamp', IM: 'IMBarracks', IX: 'IXResCentre', TL: 'TLFleshVat', GU: 'GUPalace' };
const TURRETS: Record<string, string[]> = {
  AT: ['ATRocketTurret', 'ATPillbox'], HK: ['HKGunTurret', 'HKFlameTurret'], OR: ['ORPopUpTurret', 'ORGasTurret'],
};
/** What it goes on to after the opening, in this order. */
const LATER: Step[] = [
  'RefineryDock', 'RefineryDock', 'upgrade Factory', 'sub', 'MCV', 'Refinery', 'upgrade Barracks', 'turret', 'RefineryDock', 'Hanger', 'RefineryDock', 'upgrade sub',
  'Barracks', 'Refinery', 'RefineryDock', 'Starport', 'turret', 'Factory', 'upgrade ConYard', 'Palace', 'Refinery', 'RefineryDock', 'RefineryDock', 'upgrade Hanger', 'turret', 'Refinery',
];
/** The unit that decides the late battles of a house and that it cannot build without a starport */
const PRIZES: Record<string, string> = { HK: 'HKDevastator' };

/** What the prize needs, and what comes before it. Who saves for it builds nothing else until that stands: the other houses have their best as soon as the factory is upgraded. */
const WAY_TO_PRIZE: Step[] = ['RefineryDock', 'RefineryDock', 'upgrade Factory', 'sub', 'upgrade Barracks', 'Hanger', 'Starport'];

/** Opening and what comes after it, with a turret before the first dear upgrade and another before the hangar. */
function planOf(opening: Opening, house: string, first: Step[], later: Step[]): Step[] {
  const plan = [...first, ...opening.steps, ...later];
  if (PRIZES[house]) { // it cannot be built without a starport
    plan.splice(plan.indexOf('Starport'), 1);
    plan.splice(plan.indexOf('Hanger') + 1, 0, 'Starport');
  }
  for (const mark of ['Hanger', 'upgrade Factory'] as const) plan.splice(plan.indexOf(mark), 0, 'turret');
  return plan;
}

/** Nothing is built so near to armed enemies, in tiles: it would only be shot at. */
const CLEAR_OF_ENEMIES = 15;
/** So long it does not ask again for a building that found no room. */
const NO_ROOM = 0.5 * MINUTE;
/** What lies in the bank is for bad days: an attack on the base, until so long after it. */
const BAD_DAYS = 2 * MINUTE;
/** Solaris that a harvester brings in a minute, carefully reckoned. */
const HARVESTER_INCOME = 600;
/** The enemy that a player expects who has seen nothing: worth in Solaris by armour. */
const EXPECTED: Record<string, number> = { None: 1200, Light: 500, Medium: 800, Heavy: 900, Building: 600 };

interface EnemyMix {
  /** Worth by armour */
  armour: Float32Array;
  /** What its weapons do to each armour */
  hits: Float32Array;
  /** Worth of its armed aircraft */
  air: number;
  /** Worth of each type of fighter that was seen in the last minutes, and of all of them */
  fighters: Map<Kind, number>;
  seen: number;
}

/** What was measured of who beats whom counts half when fighters of so much worth have been seen, and more the more there are. */
const UNSURE = 1500;

/**
 * The price counts to this power: in a fight of many not everybody gets to shoot, so one good unit is better than its price
 * in cheap ones. Found by comparing with two things: what each unit destroyed in some fifty battles, and armies of equal price.
 */
const PRICE_COUNTS = 0.75;
/** Of what it trains otherwise, while it is spent after a great attack. */
const SPENT = 0.3;
/** Worth of fighters for each minute that it keeps up with cheap men while everything else goes into spice: the first attack may come at minute 3. */
const FIRST_GUARD = 1300;
/** So much in the bank, and another factory is built. */
const MORE_DOORS = 2500;
/** Who has grown to more than so many times what he was builds them, too, however simple he is: two factories cannot make such an army. */
const MANY = 2;
/** Part of the units that he may have which harvesters and carryalls take at most; and with room for fewer than so many he looks at each twice. */
const WORKERS = 0.3, CRAMPED = 10;
/** With an army worth less than this he saves for no crew. */
const FEW = 1200;
/** So much more he likes men on foot while he arms for a great attack. */
const CROWD = 2;
/** Units on a ship; what it leaves in the bank; and how much dearer than usual something may be. */
const SHIP = 6, SPARE = 1200, FAIR = 1.15;
/** Who costs no more than this does not wait for a building that is saved for. */
const CHEAP = 200;
/** Units below this share of the best value are left alone while money is short; men who do less than that of the best vehicle always, and vehicles that do less than `USEFUL` of it. */
const DECENT = 0.5, USEFUL = 0.33;

interface Purchase { sort: 'building' | 'unit' | 'upgrade'; name: string; cost: number; }

/** So many pads, and a refinery for every two of them. */
function spiceFirst(pads: number): Step[] {
  return Array.from({ length: pads }, (_x, i): Step[] => i > 0 && i % 2 === 0 ? ['Refinery', 'RefineryDock'] : ['RefineryDock']).flat();
}

/** What it can do without when it has to sell, the first first, and how many of them it keeps. */
const DISPENSABLE: [type: string, keep: number][] = [['Starport', 0], ['Hanger', 0], ['Factory', 1], ['Barracks', 1]];

/** Buys everything: power, refineries, harvesters, upgrades, turrets and the army, and finds places for the buildings. */
export class Economy {
  /** Solaris spent on growth and on the army; the opening says how they should stand to each other. */
  private growthSpent = 0;
  private armySpent = 0;
  private catalogue: Kind[];
  /** Places where the base was hit: turrets go there */
  private hits: { x: number; z: number; step: number }[] = [];
  private nextUnitAt = 0;
  private nextShip = 0;
  /** Things bought so far */
  bought = 0;
  private hadRefinery = false;
  private mcvs = 0;
  /** How often it has ordered each kind of building */
  private raised = new Map<string, number>();
  private plan: Step[];
  /** How gladly its house buys each unit */
  private likes: Record<string, number>;
  private firstGuns: Step[];
  private wayToPrize: Step[];
  private badUntil = 0;
  private besieged = false;
  /** What it has laid aside, the step at which it last did, and all that it had until then, spent or not */
  private saved = 0;
  private savedAt = 0;
  private earned = 0;
  /** Step after which it buys the next scout */
  private scoutsAgain = MINUTE;
  /** Buildings that found no place, with the step after which it tries again */
  private noRoom = new Map<string, number>();

  constructor(
    private ctx: GameContext, private player: number, private house: string, private subhouse: string,
    private skill: Skill, private opening: Opening,
    private book: Book, private roster: Roster, private sight: Sight,
    private settlers: Settlers, private specials: Specials, private army: Army, private director: Director, { likes, opens = [], builds = LATER, apart = [] }: Manner,
  ) {
    this.likes = likes;
    this.plan = planOf(opening, house, opens, builds);
    this.firstGuns = Array.from({ length: skill.guns }, () => 'turret');
    this.wayToPrize = PRIZES[house] && skill.savesForPrize ? [...opening.steps, ...WAY_TO_PRIZE] : [];
    this.catalogue = [...ctx.gameRules.units.values()]
      .filter(def => isForSale(def) && (def.name.startsWith(house) || (subhouse && def.name.startsWith(subhouse))))
      .map(def => book.named(def.name))
      .filter(kind => kind.armed && !kind.unit!.engineer && !kind.unit!.apc && !apart.includes(kind.name)); // troop carriers are bought for what they carry
  }

  /** The base was hit here. */
  hitAt(x: number, z: number, step: number): void {
    this.hits.push({ x, z, step });
    if (this.hits.length > 12) this.hits.shift();
  }

  /** A building of its own was shot down. */
  lost(): void { this.badUntil = this.ctx.game.getTickCount() + 2 * BAD_DAYS; }

  /** `atTheGate`: the enemy's army is near, or in the base already, which is `inDanger` */
  think(step: number, inDanger: boolean, atTheGate: boolean): void {
    this.besieged = inDanger;
    if (atTheGate) this.badUntil = Math.max(this.badUntil, step + BAD_DAYS);
    if (this.roster.buildings.length === 0) return;
    if (this.skill.bonus > 0 && step < BONUS_UNTIL * MINUTE) this.ctx.harvestSystem.addSolaris(this.player, this.skill.bonus * this.skill.economyEvery / MINUTE);
    this.layAside(step);
    this.mend();
    let budget = this.money();
    const must = this.mustHave(), earns = this.roster.has(`${this.house}Refinery`) > 0;
    this.hadRefinery ||= earns;
    if (must) {
      // Nothing comes in any more: only a sale can pay for a new start
      const cash = this.cash();
      if (this.hadRefinery && !earns && !inDanger && must.cost > cash) { this.sellFor(must.cost - cash); return; }
      if (this.buy(must, cash)) { this.saved = Math.min(this.saved, cash - must.cost); return; }
      if (!inDanger && must.cost >= cash) return;
      budget = inDanger ? this.money() : Math.min(budget, cash - must.cost);
    }
    if (this.skill.shrewd && step > this.nextShip) this.buyByShip(step);
    budget -= this.equip();
    const army = this.nextUnits(step);
    if (inDanger) {
      for (const purchase of army) if (this.buyForArmy(purchase, budget)) budget -= purchase.cost;
      // With one factory it cannot spend its money fast enough to break a siege
      if (this.skill.shrewd && budget > MORE_DOORS) {
        const { purchase } = this.nextGrowth(step, 0);
        if (purchase && this.buy(purchase, budget)) this.growthSpent += purchase.cost;
      }
      return;
    }

    const outgunned = this.skill.shrewd && this.enemyArmy(step) > this.roster.worth(this.roster.fighters) * 1.2 + 500;
    const firstPads = this.skill.boom;
    const boom = !outgunned && this.roster.has(`${this.house}Refinery`) > 0 && this.roster.has(`${this.house}RefineryDock`) < firstPads;
    const { purchase: growth, saving } = this.nextGrowth(step, boom ? firstPads : 0);
    if (this.skill.invests && !boom && !this.isBad(step)) {
      for (const purchase of army) { this.buyForArmy(purchase, budget); budget -= purchase.cost; }
      // What the army leaves over goes into buildings, too
      if (growth) this.grow(growth, Math.min(this.cash(), this.saved + Math.max(0, budget)) - saving);
      return;
    }
    const share = this.army.isArming(step) ? 0 : outgunned ? 0.2 : this.growthShare(step);
    if (boom || this.growthSpent <= share * (this.growthSpent + this.armySpent)) {
      // What cannot be paid or built yet is saved for: the army may only have what is left over. But a few good men cost next to nothing
      while (army.length > 0 && army[0].cost <= CHEAP && (!boom || this.roster.worth(this.roster.fighters) < FIRST_GUARD * step / MINUTE)) { const men = army.shift()!; if (this.buyForArmy(men, budget)) budget -= men.cost; }
      budget -= saving;
      if (growth) this.grow(growth, budget);
      if (growth) budget -= growth.cost;
      for (const purchase of army) { this.buyForArmy(purchase, budget); budget -= purchase.cost; }
    } else {
      for (const purchase of army) { this.buyForArmy(purchase, budget); budget -= purchase.cost; }
      if (growth) this.grow(growth, budget);
    }
  }

  /** Whom the next venture lacks, out of everything that lies there and beside the limits of the army, unless this is measured. Gives back what it cost. */
  private equip(): number {
    const { isMeasured } = this.skill;
    if (isMeasured && this.hasEnough()) return 0;
    let spent = 0;
    const prize = this.skill.shrewd ? this.prize() : null, saved = prize && !this.queued(prize.kind.name) ? prize.kind.cost : 0; // Hard does not give away what it saves for its best
    for (const name of this.director.wishes(this.cash())) {
      const wish = this.unit(name);
      if (wish && !this.queued(name) && (isMeasured ? this.buyForArmy(wish, this.cash() - saved) : this.buy(wish, this.cash() - saved))) spent += wish.cost;
    }
    return spent;
  }

  /** The first turrets are paid from everything that there is and delay no other building. */
  private grow(purchase: Purchase, budget: number): void {
    const isFirstGun = this.turrets() < this.skill.guns && TURRETS[this.house]?.includes(purchase.name);
    if (!this.buy(purchase, isFirstGun ? this.cash() : budget) || isFirstGun) return;
    this.growthSpent += purchase.cost;
    this.saved = Math.max(0, this.saved - purchase.cost);
  }

  /** Sells one building that it can spare, if all of them together would bring so much. */
  private sellFor(missing: number): void {
    const spare = DISPENSABLE.flatMap(([type, keep]) => this.roster.buildings.filter(b => b.kind.name === this.house + type).slice(keep));
    const worth = spare.reduce((sum, b) => sum + b.kind.cost * 0.5 * Health.current[b.eid] / Health.max[b.eid], 0);
    if (spare.length > 0 && worth >= missing) this.ctx.sellBuilding(spare[0].eid);
  }

  private buyForArmy(purchase: Purchase, budget: number): boolean {
    const step = this.ctx.game.getTickCount();
    if (step < this.nextUnitAt || !this.buy(purchase, budget)) return false;
    this.nextUnitAt = step + this.pauseAfter(purchase.cost);
    this.armySpent += purchase.cost;
    return true;
  }

  /** Steps until the next unit, after one at this price */
  private pauseAfter(cost: number): number {
    const step = this.ctx.game.getTickCount();
    if (!this.skill.isMeasured && (this.army.isArming(step) || this.army.isOutgunned(step))) return 0;
    return Math.max(this.skill.trainEvery, cost / this.skill.trainWorth * MINUTE) / grown(this.skill, step / MINUTE) / (this.army.isSpent(step) ? SPENT : 1);
  }

  private get grown(): number { return grown(this.skill, this.ctx.game.getTickCount() / MINUTE); }

  /** Worth of the enemy fighters it saw lately. */
  private enemyArmy(step: number): number {
    let worth = 0;
    for (const known of this.sight.enemies.values()) if (known.kind.unit && known.kind.armed && step - known.step < 2.5 * MINUTE) worth += known.kind.cost;
    return worth;
  }

  private money(): number {
    return this.cash() - this.saved;
  }

  /** Of what has come in since it last looked, half at most: a poor player needs his men first. */
  private layAside(step: number): void {
    const { purse, purseGrowth } = this.skill, minutes = (step - this.savedAt) / MINUTE, all = this.cash() + this.growthSpent + this.armySpent;
    const part = Math.min(purseGrowth * minutes, Math.max(0, all - this.earned) / 2);
    this.saved = this.isBad(step) ? 0 : Math.min(purse, this.saved + (this.skill.invests ? part : purse));
    this.savedAt = step;
    this.earned = all;
  }

  /** With an enemy at the gate, few fighters or no refinery nothing is laid aside. */
  private isBad(step: number): boolean {
    return step < this.badUntil || this.army.isArming(step) || this.army.isOutgunned(step) || this.roster.fighters.length < 6 || !this.roster.has(`${this.house}Refinery`);
  }

  /** With what lies in the purse. */
  private cash(): number { return this.ctx.harvestSystem.getSolaris(this.player) - this.ctx.productionSystem.getOwed(this.player); }

  /** As many fighters as it can look after. */
  private hasEnough(): boolean {
    const { fighters } = this.roster;
    const { maxUnits, isMeasured } = this.skill, step = this.ctx.game.getTickCount(), beside = isMeasured ? { count: 0, worth: 0 } : this.director;
    return fighters.length - beside.count >= maxUnits || this.roster.worth(fighters) - beside.worth >= Math.max(this.army.armsFor(step), this.army.mostWorth(step));
  }

  private growthShare(step: number): number {
    const { growth, purse, purseGrowth } = this.skill, late = purse / purseGrowth; // whoever is slow at first needs longer for his base
    return Math.max(0.2, growth - Math.max(0, step / MINUTE - 10 - late) * 0.03);
  }

  private buy(purchase: Purchase, budget: number): boolean {
    if (purchase.cost > budget || (purchase.sort === 'building' && !this.hasRoom(purchase.name))) return false;
    const { productionSystem } = this.ctx;
    const ordered = purchase.sort === 'upgrade' ? productionSystem.startUpgrade(this.player, purchase.name)
      : productionSystem.startProduction(this.player, purchase.name, purchase.sort === 'building');
    if (!ordered) return false;
    this.bought++;
    if (purchase.name === 'MCV') this.mcvs++;
    if (purchase.sort === 'building') this.raised.set(purchase.name, (this.raised.get(purchase.name) ?? 0) + 1);
    return true;
  }

  // --- What to buy ---

  /** What comes before everything else: power, a harvester, a refinery, a yard. */
  private mustHave(): Purchase | null {
    const { house, roster } = this;
    if (!roster.has(`${house}ConYard`)) {
      if (roster.has(`${house}Refinery`) && roster.harvesters.length === 0) return this.unit('Harvester');
      return roster.has('MCV') ? null : this.mcv();
    }
    if (this.isBuildingBusy()) return roster.harvesters.length === 0 ? this.unit('Harvester') : null;
    const power = this.ctx.productionSystem.getPowerInfo(this.player);
    // A yard that has just unpacked needs no power itself, but nothing else can be built without a windtrap
    if (power.produced < power.consumed || !roster.has(`${house}SmWindtrap`)) return this.building(`${house}SmWindtrap`);
    const refinery = roster.has(`${house}Refinery`) ? null : this.building(`${house}Refinery`);
    const harvester = roster.harvesters.length > 0 ? null : this.unit('Harvester');
    if (refinery ?? harvester) return refinery ?? harvester;
    for (const type of ['Barracks', 'Factory']) if (!roster.has(house + type)) return this.building(house + type);
    return null;
  }

  /**
   * The next step of the opening, and after it of the common list, that is not done yet. While the yard is busy the next
   * building has to wait; `saving` is what must be put aside now to pay for it then, and only what is over buys an upgrade.
   */
  private nextGrowth(step: number, firstPads: number): { purchase: Purchase | null; saving: number } {
    const busy = this.isBuildingBusy();
    let saving = 0;
    // Who has more money than his doors can turn into an army needs more doors: a second and a third work at full speed
    const doors: Step[] = (this.skill.shrewd || this.grown > MANY) && this.money() > MORE_DOORS && firstPads === 0 && !this.hasEnough() ? ['Factory', 'Barracks', 'Factory', 'Barracks'] : [];
    const settles: Step[] = step > this.skill.settles * MINUTE ? this.isRich() ? ['MCV', 'MCV'] : ['MCV'] : [];
    for (const plan of [spiceFirst(firstPads), this.firstGuns, settles, doors, this.wayToPrize, this.plan]) {
      const wanted = new Map<Step, number>();
      for (const next of plan) {
        const n = (wanted.get(next) ?? 0) + 1;
        wanted.set(next, n);
        if (this.isDone(next, n)) continue;
        const purchase = this.purchaseFor(next, step);
        if (!purchase) continue;
        if (purchase.sort !== 'building' || !busy) return { purchase, saving };
        if (saving === 0) saving = Math.max(0, purchase.cost - this.incomeUntilYardIsFree()) || 1;
        if (plan === this.wayToPrize) return { purchase: null, saving };
      }
    }
    return { purchase: null, saving };
  }

  private incomeUntilYardIsFree(): number {
    const { productionSystem, gameRules } = this.ctx, [item] = productionSystem.getQueue(this.player, true);
    const left = (1 - item.progress) * productionSystem.getBuildTime(this.player, gameRules.buildings.get(item.typeName)!);
    return left / MINUTE * this.roster.harvesters.length * HARVESTER_INCOME;
  }

  /** Is the n-th wish for this step fulfilled, or not worth fulfilling? */
  private isDone(next: Step, n: number): boolean {
    const { house, roster, skill } = this, refineries = roster.has(`${house}Refinery`);
    /** Every further base has its own refinery with a pad, and a gun; and whoever sees a great army before him earns more for a greater one of his own */
    const further = Math.max(0, roster.has(`${house}ConYard`) - 1), more = further + this.army.answers;
    if (next === 'RefineryDock') return roster.has(`${house}RefineryDock`) >= Math.min(n, 2 * refineries, skill.pads + more) || this.isFullOfHarvesters();
    if (next === 'Refinery') return refineries >= Math.min(1 + n, skill.refineries + more) || (refineries > 0 && this.isFullOfHarvesters());
    if (next === 'turret') {
      return this.turrets() >= Math.min(n + Math.floor(this.hits.length / 4), skill.turrets) + further + (this.isRich() ? 1 : 0);
    }
    if (next.startsWith('upgrade ')) {
      const name = this.nameOf(next.slice(8) as Step);
      return !roster.has(name) || !this.ctx.gameRules.buildings.get(name)?.upgradable || this.ctx.productionSystem.isUpgraded(this.player, name)
        || this.ctx.productionSystem.getUpgradeProgress(this.player, name) !== null;
    }
    if (next === 'MCV') { // nobody founds a second base while the first one is shot at
      return this.besieged || this.mcvs >= skill.mcvs || this.roster.has(`${house}ConYard`) + roster.has('MCV') + this.queued('MCV') >= Math.min(1 + n, skill.bases + (this.isRich() ? 1 : 0)) || this.settlers.places.length === 0;
    }
    const name = this.nameOf(next);
    // A second barracks or factory works faster; of the others one is enough
    return !name || roster.has(name) >= (next === 'Barracks' || next === 'Factory' ? 1 + n : next === 'SmWindtrap' ? n : 1);
  }

  /** Harvesters and their carryalls count against the limit of units too: of fifty they took twenty-six, and 130,000 solaris lay beside two dozen fighters. */
  private isFullOfHarvesters(): boolean {
    const { roster, ctx: { productionSystem }, player } = this, work = roster.harvesters.length + roster.has('Carryall');
    return work + 2 > WORKERS * (productionSystem.roomForUnits(player) + roster.size);
  }

  /** Nobody has come to hurt him, and he may not spend it all on his army: then a further base and a gun more */
  private isRich(): boolean { return this.skill.answers > 0 && this.cash() > LEFT_ALONE; }

  /** Little room is left, but much money: then only the best that can be had is worth a place. */
  private isCramped(): boolean { return this.ctx.productionSystem.roomForUnits(this.player) < CRAMPED && this.money() > MORE_DOORS; }

  private isLarge(): boolean {
    return this.roster.buildings.filter(({ kind: { building } }) => !building!.wall && !building!.dockable && building!.powerGenerated === 0).length >= this.skill.maxBuildings;
  }

  private nameOf(next: Step): string {
    return next === 'sub' ? SUB_BUILDING[this.subhouse] ?? '' : this.house + next;
  }

  private purchaseFor(next: Step, step: number): Purchase | null {
    if (next.startsWith('upgrade ')) return this.upgrade(this.nameOf(next.slice(8) as Step));
    if (next !== 'RefineryDock' && next !== 'SmWindtrap' && this.isLarge()) return null;
    if (next === 'MCV') return this.mcv();
    const turrets = TURRETS[this.house] ?? [], names = next !== 'turret' ? [this.nameOf(next)] : this.turrets() > 0 ? turrets : [...turrets].reverse(); // a cheap one first
    for (const name of names) {
      if ((this.noRoom.get(name) ?? 0) > step) continue;
      const purchase = this.building(name);
      if (purchase) return purchase;
    }
    return null;
  }

  private building(name: string): Purchase | null {
    const { gameRules, productionSystem } = this.ctx, def = gameRules.buildings.get(name);
    if (!def || !this.isOpen(name, true)) return null;
    const isSmall = def.wall || def.dockable || def.powerGenerated > 0, most = this.skill.rises * (TURRETS[this.house]?.includes(name) ? 2 : 1);
    if (!isSmall && (this.raised.get(name) ?? 0) >= most) return null;
    const power = productionSystem.getPowerInfo(this.player);
    if (def.powerUsed > 0 && power.produced < power.consumed + def.powerUsed) return this.building(`${this.house}SmWindtrap`);
    return { sort: 'building', name, cost: productionSystem.getAdjustedCost(this.player, name, true) };
  }

  private unit(name: string): Purchase | null {
    if (!this.isOpen(name, false)) return null;
    return { sort: 'unit', name, cost: this.ctx.productionSystem.getAdjustedCost(this.player, name, false) };
  }

  private mcv(): Purchase | null { return this.mcvs < this.skill.mcvs ? this.unit('MCV') : null; }

  private upgrade(name: string): Purchase | null {
    const def = this.ctx.gameRules.buildings.get(name);
    if (!def?.upgradable || !this.roster.has(name)) return null;
    if (def.upgradeTechLevel > this.ctx.productionSystem.getPlayerTechLevel(this.player)) return null;
    return { sort: 'upgrade', name, cost: this.ctx.productionSystem.getUpgradeCost(name) };
  }

  /** Could it be bought if money were no question? */
  private isOpen(name: string, building: boolean): boolean {
    return this.ctx.productionSystem.canBuild(this.player, name, building);
  }

  private isBuildingBusy(): boolean {
    return this.ctx.productionSystem.getQueue(this.player, true).length > 0;
  }

  private queued(name: string): number {
    return this.ctx.productionSystem.getQueue(this.player, false).filter(item => item.typeName === name).length;
  }

  private turrets(): number {
    return this.roster.buildings.filter(b => b.kind.armed).length;
  }

  // --- The army ---

  private nextUnits(step: number): Purchase[] {
    const { roster, skill, ctx } = this, list: Purchase[] = [];
    const scouts = `${this.house}Scout`, lookouts = skill.scouts + (skill.spotters ? skill.fronts : 0);
    if (step > this.scoutsAgain && roster.has(scouts) + this.queued(scouts) < lookouts && this.isOpen(scouts, false)) {
      this.scoutsAgain = step + 20 * 25;
      list.push(this.unit(scouts)!);
    }
    const prize = this.prize();
    // There is always room for the best unit of the house
    if (this.hasEnough()) return prize && !this.queued(prize.kind.name) ? [...list, this.unit(prize.kind.name)!] : list;
    // Both queues at once, and the one with the better unit first: nobody saves for a tank while better men could be had
    const enemy = this.enemyMix(step), picks: { kind: Kind; value: number }[] = [], open = this.catalogue.filter(kind => this.isOpen(kind.name, false));
    for (const sort of ['vehicle', 'infantry'] as const) {
      // Three barracks have a man ready sooner than it looks again
      const doors = Math.min(3, roster.has(this.house + (sort === 'infantry' ? 'Barracks' : 'Factory')));
      if (ctx.productionSystem.getQueue(this.player, false, sort).length >= skill.queue * doors + (sort === 'infantry' && skill.shrewd ? 1 : 0)) continue;
      for (let i = 0; i < skill.batch; i++) {
        const pick = i === 0 && prize && prize.kind.infantry === (sort === 'infantry') ? prize : this.bestUnit(open, sort === 'infantry', enemy);
        if (pick) picks.push(pick);
      }
    }
    picks.sort((a, b) => b.value - a.value);
    if (this.isCramped()) picks.splice(1);
    for (const { kind } of picks) list.push({ sort: 'unit', name: kind.name, cost: ctx.productionSystem.getAdjustedCost(this.player, kind.name, false) });
    const wish = this.specials.wishes(step).find(name => !this.queued(name) && this.isOpen(name, false));
    if (wish) list.push(this.unit(wish)!);
    return list;
  }

  /** Its best unit comes first and is saved for, until it makes up its share of the army; and who is missing in a crew of the Director's. */
  private prize(): { kind: Kind; value: number } | null {
    const { roster, director, book } = this, [name, share] = Object.entries(this.skill.prized).find(([name]) => name.startsWith(this.house)) ?? ['', 0], army = roster.worth(roster.fighters);
    if (name && this.isOpen(name, false) && (roster.has(name) + this.queued(name)) * book.named(name).cost <= share * army) return { kind: book.named(name), value: Infinity };
    const missing = army - director.worth >= FEW ? director.lacks(this.ctx.game.getTickCount()) : undefined;
    return missing && !this.queued(missing) ? { kind: book.named(missing), value: Infinity } : null;
  }

  /** Worth of what it knows of the enemy by armour, mixed with what one has to expect. */
  private enemyMix(step: number): EnemyMix {
    const types = this.ctx.gameRules.armourTypes;
    const armour = new Float32Array(types.length), hits = new Float32Array(types.length).fill(100);
    const fighters = new Map<Kind, number>();
    let air = 0, seen = 0;
    types.forEach((type, i) => { armour[i] = EXPECTED[type] ?? 0; });
    if (this.skill.counters) {
      for (const known of this.sight.enemies.values()) {
        if (known.kind.unit && step - known.step > 3 * MINUTE) continue;
        // What does not fight back does not decide what to buy: harvesters and carryalls are everywhere
        const worth = known.kind.armed ? known.kind.cost : 100;
        armour[known.kind.armour] += worth;
        if (known.kind.flies && known.kind.armed) air += worth;
        if (known.kind.armed) for (let i = 0; i < hits.length; i++) hits[i] += known.kind.ground[i] * known.kind.cost / 500;
        if (known.kind.armed && known.kind.unit) { fighters.set(known.kind, (fighters.get(known.kind) ?? 0) + worth); seen += worth; }
      }
    }
    return { armour, hits, air, fighters, seen };
  }

  /** What a unit does to this enemy for its price, whichever queue it comes from: by its numbers, and by what was measured against the fighters that were seen. */
  private valueOf(kind: Kind, enemy: EnemyMix, wealth: number): number {
    return this.byNumbers(kind, enemy, wealth) * Math.pow(this.measured(kind, enemy), this.skill.measured);
  }

  private measured(kind: Kind, enemy: EnemyMix): number {
    return Math.exp(this.book.against(kind, enemy.fighters) * enemy.seen / (enemy.seen + UNSURE));
  }

  private byNumbers(kind: Kind, enemy: EnemyMix, wealth: number): number {
    const total = enemy.armour.reduce((a, b) => a + b, 0), usual = enemy.hits.reduce((a, b) => a + b, 0) / enemy.hits.length;
    let damage = 0;
    for (let i = 0; i < kind.ground.length; i++) damage += kind.ground[i] * enemy.armour[i] / total;
    const health = kind.health * usual / Math.max(1, enemy.hits[kind.armour]);
    return Math.sqrt(damage * health * kind.edge) / Math.pow(kind.cost, PRICE_COUNTS * (1 - 0.75 * wealth));
  }

  /** `open`: what it could buy now, of both sorts */
  private bestUnit(open: Kind[], infantry: boolean, enemy: EnemyMix): { kind: Kind; value: number } | null {
    const army = Math.max(1, this.roster.worth(this.roster.fighters));
    // The more money, the less the price counts and the more what one unit and one place in the queue can do
    const wealth = Math.max(0, Math.min(1, (this.money() - 1500) / 6000)), isPoor = wealth <= 0.3;
    // Nobody fills a queue only because it is free. Who has to count his money leaves what does less than half of the best by its numbers
    const least = isPoor ? Math.max(...open.map(kind => this.byNumbers(kind, enemy, wealth))) * DECENT : 0;
    // A full purse is no reason either to buy what only falls before the enemy that it has seen. The prize is no yardstick: it can rarely be paid
    const worthOf = (kind: Kind) => this.byNumbers(kind, enemy, 0) * this.measured(kind, enemy);
    const bestVehicle = Math.max(...open.filter(kind => !kind.infantry && kind.name !== PRIZES[this.house]).map(worthOf));
    let best: { kind: Kind; value: number } | null = null, bestScore = 0;
    for (const kind of open) {
      if (kind.infantry !== infantry) continue;
      const value = this.valueOf(kind, enemy, wealth), taste = this.taste(kind);
      if (this.byNumbers(kind, enemy, wealth) * Math.max(1, taste) < least || worthOf(kind) < bestVehicle * (kind.infantry ? DECENT : USEFUL)) continue;
      const share = this.roster.has(kind.name) * kind.cost / army;
      let score = value * taste / (1 + 2.5 * share) * simRng.float(0.6, 1.4);
      if (enemy.air > 0 && kind.hitsAir) score *= 1 + Math.min(1.5, enemy.air / 1500);
      if (score > bestScore) { best = { kind, value: value * taste }; bestScore = score; }
    }
    return best;
  }

  private taste(kind: Kind): number {
    const { infantry, light, tank } = this.opening.taste;
    // For a great attack he wants many: a few tanks are no army to look at
    const crowd = this.army.isArming(this.ctx.game.getTickCount()) ? CROWD : 1;
    return (this.likes[kind.name] ?? 1) * (kind.infantry ? infantry * crowd : kind.speed >= 12 && kind.cost < 600 ? light : tank);
  }

  // --- The Guild's ship ---

  /** With money to spare, and while a ship is being loaded, it takes the best of what the Guild sells at a fair price. */
  private buyByShip(step: number): void {
    const { productionSystem } = this.ctx, offers = productionSystem.getStarportOffers(this.player);
    if (offers.length === 0 || step < this.nextUnitAt || this.hasEnough()) return;
    const enemy = this.enemyMix(step);
    const wares = offers.filter(offer => offer.stock > 0 && offer.price <= this.book.named(offer.name).cost * FAIR)
      .map(offer => ({ ...offer, kind: this.catalogue.find(kind => kind.name === offer.name) }))
      .filter((ware): ware is typeof ware & { kind: Kind } => ware.kind !== undefined)
      .sort((a, b) => this.valueOf(b.kind, enemy, 1) / b.price * b.kind.cost - this.valueOf(a.kind, enemy, 1) / a.price * a.kind.cost);
    let left = SHIP;
    for (const ware of wares.slice(0, 3)) {
      for (let i = 0; i < ware.stock && left > 0 && this.money() > ware.price + SPARE; i++) {
        if (!productionSystem.buyFromStarport(this.player, ware.name)) break;
        this.armySpent += ware.price;
        this.nextUnitAt = Math.max(step, this.nextUnitAt) + this.pauseAfter(ware.price);
        left--;
      }
    }
    if (left < SHIP) this.nextShip = step + 30 * 25;
  }

  // --- Where to build ---

  /** Where a finished building goes; null when there is no room. */
  placeFor(def: BuildingDef, home: Point, front: Point): Point | null {
    const step = this.ctx.game.getTickCount();
    const dir = Math.hypot(front.x - home.x, front.z - home.z) || 1;
    const ahead = (d: number): Point => ({ x: home.x + (front.x - home.x) / dir * d, z: home.z + (front.z - home.z) / dir * d });
    const bases = this.roster.buildings.filter(b => b.kind.name.endsWith('ConYard'));
    let base = home, wish: Point = { x: home.x + simRng.float(-16, 16), z: home.z + simRng.float(-16, 16) };
    if (def.refinery) {
      const best = spiceNear(this.ctx, this.player, bases.length > 0 ? bases : [home], this.roster.buildings.filter(b => b.kind.building!.refinery));
      if (best) { wish = best.spice; base = best.base; }
    } else if (def.turretAttach) {
      // A yard far from home that has none comes first
      const bare = bases.find(b => Math.hypot(b.x - home.x, b.z - home.z) > 30 * TILE_SIZE && !this.roster.buildings.some(t => t.kind.armed && Math.hypot(t.x - b.x, t.z - b.z) < 14 * TILE_SIZE));
      if (bare) { const site = this.siteAt(def, bare, bare, bare); if (site) return site; }
      const hit = this.hits.length > 0 && simRng.random() < 0.6 ? this.hits[Math.floor(simRng.random() * this.hits.length)] : null;
      const side = simRng.float(-24, 24), at = ahead(30);
      if (hit) base = this.roster.buildings.reduce((a, b) => Math.hypot(a.x - hit.x, a.z - hit.z) < Math.hypot(b.x - hit.x, b.z - hit.z) ? a : b);
      wish = hit ?? { x: at.x - (front.z - home.z) / dir * side, z: at.z + (front.x - home.x) / dir * side };
    } else if (def.powerGenerated > 0) {
      wish = ahead(-24);
    } else if (def.canBePrimary) {
      // The second of a kind stands at a yard that has none, so that not everything falls with the first base. In a large battle the men who come out there began wars with the neighbour
      const bare = isLarge(this.ctx.house) ? undefined : bases.find(b => Math.hypot(b.x - home.x, b.z - home.z) > 30 * TILE_SIZE && !this.roster.buildings.some(other => other.kind.name === def.name && Math.hypot(other.x - b.x, other.z - b.z) < 30 * TILE_SIZE));
      if (bare && this.roster.has(def.name) > 0) { const site = this.siteAt(def, bare, bare, bare); if (site) return site; }
      wish = ahead(12);
    }
    const site = this.siteAt(def, wish, base, home);
    if (!site) this.noRoom.set(def.name, step + NO_ROOM);
    return site;
  }

  /** At this base, or else at one of the others, the nearest first: the rock at home fills up. Never beside enemies that it sees. */
  private siteAt(def: BuildingDef, wish: Point, base: Point, home: Point): Point | null {
    const { ctx, player } = this, armed = [...this.sight.enemies.values()].filter(e => e.kind.unit && e.kind.armed && this.sight.isVisible(e));
    const isClear = (site: Point) => armed.every(e => Math.hypot(e.x - site.x, e.z - site.z) > CLEAR_OF_ENEMIES * TILE_SIZE) && !isHeldByEnemy(ctx, def, player, site);
    if (def.dockable) {
      const dock = ctx.buildingGrid.findSite(def, home.x, home.z, player);
      return dock && isClear(dock) ? dock : null;
    }
    const far = (b: Point) => Math.hypot(b.x - home.x, b.z - home.z);
    const others = this.roster.buildings.filter(b => (b.kind.name.endsWith('ConYard') || b.kind.building!.refinery) && Math.hypot(b.x - base.x, b.z - base.z) > 30);
    let site = siteFor(ctx, def, wish, base, player, isClear);
    for (const other of others.sort((a, b) => far(a) - far(b))) site ??= siteFor(ctx, def, other, other, player, isClear);
    return site;
  }

  /** Asked before it is ordered: a yard that finds out at the end has worked a minute for nothing. */
  private hasRoom(name: string): boolean {
    const step = this.ctx.game.getTickCount(), def = this.ctx.gameRules.buildings.get(name)!;
    if ((this.noRoom.get(name) ?? 0) > step) return false;
    const { buildings } = this.roster, home = buildings.find(b => b.kind.name.endsWith('ConYard')) ?? buildings[0];
    if (home && this.siteAt(def, home, home, home)) return true;
    this.noRoom.set(name, step + NO_ROOM);
    return false;
  }

  // --- Repairs ---

  /** The hurt buildings, the dear ones first. */
  private mend(): void {
    const { repairingBuildings } = this.ctx;
    let hands = this.skill.repairs - this.roster.buildings.filter(b => repairingBuildings.has(b.eid)).length;
    if (hands <= 0 || this.money() < 300) return;
    const hurt = this.roster.buildings
      .filter(b => Health.current[b.eid] < Health.max[b.eid] * 0.8 && !repairingBuildings.has(b.eid))
      .sort((a, b) => b.kind.cost - a.kind.cost);
    for (const { eid } of hurt) if (hands-- > 0) startRepair(this.ctx, eid);
  }
}
