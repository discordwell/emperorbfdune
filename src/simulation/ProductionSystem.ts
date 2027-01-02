import type { GameRules } from '../config/RulesParser';
import { isForSale, type UnitDef } from '../config/UnitDefs';
import type { BuildingDef } from '../config/BuildingDefs';
import { SCALES, type Scale } from '../config/LargeBattle';
import type { HarvestSystem } from './HarvestSystem';
import { EventBus } from '../core/EventBus';
import { GameConstants } from '../utils/Constants';
import { Starport, type Ship } from './Starport';

type Difficulty = 'easy' | 'normal' | 'hard';

const HIGHEST_TECH_LEVEL = 8;

/** Hangar, landing pad, starport and palace. On Easy the person gets units and the first buildings cheaper, but these and upgrades cost him what they cost everybody. */
const LATE_FROM = 5;
/** They take so many times their BuildTime. Every battle begins with a whole base and money for all of them, so the palace would stand after two minutes. */
const LATE_TAKES = 2.5;
/** What costs less may be paid before something dear that waits for its money, all of it together for so much of the dear one's price. */
const MAY_GO_BEFORE = 0.5;
/** So many factories or barracks work at full speed each; more than these add nothing. */
const MOST_MAKERS = 3;

/** The three lines in which a player's orders stand, each worked off from the front. */
export type Line = 'building' | 'infantry' | 'vehicle';
const LINES: readonly Line[] = ['building', 'infantry', 'vehicle'];
const MAKERS: Record<Line, string> = { building: 'ConYard', infantry: 'Barracks', vehicle: 'Factory' };

interface QueueItem {
  typeName: string;
  totalTime: number;
  elapsed: number;
  cost: number;
  /** The price is taken at the front of the line, and before that nothing is built. */
  paid: boolean;
  /** Steps it has stood at the front without money */
  waited: number;
  /** Money that went to cheaper things of the other lines meanwhile */
  passed: number;
}

interface Upgrade { typeName: string; totalTime: number; elapsed: number; cost: number; }

/** An item of a line as others see it. */
export interface Queued {
  typeName: string;
  progress: number;
  waitsForMoney: boolean;
  /** The money is there, but it is kept for this, which has waited longer. */
  keptFor: string | null;
}

export interface BuildBlock { reason: 'never' | 'prereq' | 'upgrade' | 'tech' | 'cap' | 'queue'; detail: string }

/** An upgrade that is paid. They run one after another: `behind` is the building whose turn it is before. */
export interface Underway { progress: number; behind: string | null }

/** Who among those that have waited longer does not let this one go before him */
function keeper(waiting: QueueItem[], item: QueueItem): QueueItem | undefined {
  return waiting.find(dear => dear.passed + item.cost > dear.cost * MAY_GO_BEFORE);
}

export class ProductionSystem {
  static readonly transient = ['unitCountCallback'];

  private rules: GameRules;
  private harvestSystem: HarvestSystem;

  private queues: Record<Line, Map<number, QueueItem[]>> = { building: new Map(), infantry: new Map(), vehicle: new Map() };
  private starport: Starport;

  // Built buildings per player (for tech tree checking) - count allows duplicates
  private playerBuildings = new Map<number, Map<string, number>>();

  // Power multiplier per player: 1.0 = full power, 0.5 = low power
  private powerMultipliers = new Map<number, number>();
  // Actual power generation/consumption values per player (for UI display)
  private powerInfo = new Map<number, { produced: number; consumed: number }>();
  // Unit count callback for population cap
  private unitCountCallback: ((playerId: number) => number) | null = null;
  private maxUnits = 50;
  private scale: Scale = SCALES.usual;
  // Upgraded buildings: playerId -> Set of building type names that have been upgraded
  private upgradedBuildings = new Map<number, Set<string>>();
  /** With which rank a kind of soldier leaves the barracks, where instructors have raised it: player -> kind -> rank. */
  private firstRanks = new Map<number, Record<string, number>>();
  private upgradeQueues = new Map<number, Upgrade[]>();
  // Repeat mode: auto-requeue completed unit types
  private repeatUnits = new Map<number, Set<string>>(); // playerId -> Set of type names

  // Difficulty-based cost/time multipliers per player
  private costMultipliers = new Map<number, number>();   // playerId -> multiplier
  private timeMultipliers = new Map<number, number>();   // playerId -> multiplier
  private techLevels = new Map<number, number>();
  private houses = new Map<number, Set<string>>();
  /** No spice on this map: what has to do with harvesting is not for sale. */
  private barren = false;

  constructor(rules: GameRules, harvestSystem: HarvestSystem) {
    this.rules = rules;
    this.harvestSystem = harvestSystem;
    this.starport = new Starport(rules);
  }

  private lineOf(typeName: string, isBuilding: boolean): Line {
    return isBuilding ? 'building' : this.rules.units.get(typeName)?.infantry ? 'infantry' : 'vehicle';
  }

  /** On Easy the person has a head start. Otherwise everybody pays the same: Hard is hard because the opponents play well. */
  setDifficulty(playerId: number, difficulty: Difficulty): void {
    const [cost, time] = difficulty === 'easy'
      ? [GameConstants.EASY_BUILD_COST, GameConstants.EASY_BUILD_TIME]
      : [GameConstants.NORMAL_BUILD_COST, GameConstants.NORMAL_BUILD_TIME];
    this.costMultipliers.set(playerId, cost / 100);
    this.timeMultipliers.set(playerId, time / 100);
  }

  /** Get the difficulty-adjusted cost for a unit or building (rounded to integer). */
  getAdjustedCost(playerId: number, typeName: string, isBuilding: boolean): number {
    const def = isBuilding ? this.rules.buildings.get(typeName) : this.rules.units.get(typeName);
    return def ? Math.round(def.cost * this.easing(this.costMultipliers, playerId, def)) : 0;
  }

  /** Steps that one factory, barracks or yard takes for it with full power. */
  getBuildTime(playerId: number, def: UnitDef | BuildingDef): number {
    const size = this.rules.buildings.get(def.name) === def ? this.scale.buildingTime : this.scale.unitTime;
    return Math.round(def.buildTime * size * (this.isLate(def) ? LATE_TAKES : 1) * this.easing(this.timeMultipliers, playerId, def));
  }

  private isLate(def: UnitDef | BuildingDef): boolean { return def.techLevel >= LATE_FROM && this.rules.buildings.get(def.name) === def; }

  private easing(multipliers: Map<number, number>, playerId: number, def: UnitDef | BuildingDef): number {
    return this.isLate(def) ? 1 : multipliers.get(playerId) ?? 1;
  }

  /** As long as the building itself took. A yard comes out of an MCV. */
  private getUpgradeTime(def: BuildingDef): number {
    return Math.round((def.buildTime || ([...this.rules.units.values()].find(unit => unit.mcv)?.buildTime ?? 0)) * this.scale.buildingTime);
  }

  getUpgradeCost(buildingType: string): number { return this.rules.buildings.get(buildingType)?.upgradeCost ?? 0; }

  /** What a player pays for units, as a part of their price in rules.txt. */
  getCostMultiplier(playerId: number): number {
    return this.costMultipliers.get(playerId) ?? 1.0;
  }

  setPowerMultiplier(playerId: number, multiplier: number): void {
    this.powerMultipliers.set(playerId, multiplier);
  }

  getPowerMultiplier(playerId: number): number {
    return this.powerMultipliers.get(playerId) ?? 1.0;
  }

  /** Store actual power generation/consumption values */
  setPowerInfo(playerId: number, produced: number, consumed: number): void {
    this.powerInfo.set(playerId, { produced, consumed });
  }

  /** Get power generation/consumption info for UI display */
  getPowerInfo(playerId: number): { produced: number; consumed: number; ratio: number } {
    const info = this.powerInfo.get(playerId);
    if (!info) return { produced: 0, consumed: 0, ratio: 1.0 };
    const ratio = info.consumed > 0 ? info.produced / info.consumed : (info.produced > 0 ? 2.0 : 1.0);
    return { produced: info.produced, consumed: info.consumed, ratio };
  }

  setUnitCountCallback(cb: (playerId: number) => number): void {
    this.unitCountCallback = cb;
  }

  /** How many more units the player may have. */
  roomForUnits(playerId: number): number {
    return this.maxUnits - (this.unitCountCallback?.(playerId) ?? 0);
  }

  setBarren(barren: boolean): void { this.barren = barren; }
  get isBarren(): boolean { return this.barren; }

  setMaxUnits(max: number): void {
    this.maxUnits = max;
  }

  setScale(scale: Scale): void { this.scale = scale; }
  /** So many units one click orders. */
  get unitsPerClick(): number { return this.scale.click; }

  toggleRepeat(playerId: number, typeName: string): boolean {
    if (!this.repeatUnits.has(playerId)) {
      this.repeatUnits.set(playerId, new Set());
    }
    const set = this.repeatUnits.get(playerId)!;
    if (set.has(typeName)) {
      set.delete(typeName);
      return false;
    }
    set.add(typeName);
    return true;
  }

  /** Another one leads this side now and decides for himself. */
  stopRepeating(playerId: number): void { this.repeatUnits.delete(playerId); }

  isOnRepeat(playerId: number, typeName: string): boolean {
    return this.repeatUnits.get(playerId)?.has(typeName) ?? false;
  }

  ownsBuilding(playerId: number, buildingType: string): boolean {
    const owned = this.playerBuildings.get(playerId);
    return owned ? (owned.get(buildingType) ?? 0) > 0 : false;
  }

  getPlayerBuildings(playerId: number): Map<string, number> | undefined {
    return this.playerBuildings.get(playerId);
  }

  /** Check if a building type can serve as a primary production facility (from rules.txt CanBePrimary). */
  canSetAsPrimary(buildingType: string): boolean {
    const def = this.rules.buildings.get(buildingType);
    return def?.canBePrimary ?? false;
  }

  ownsAnyBuildingSuffix(playerId: number, suffix: string): boolean {
    const owned = this.playerBuildings.get(playerId);
    if (!owned) return false;
    for (const bType of owned.keys()) {
      if (bType.endsWith(suffix) && (owned.get(bType) ?? 0) > 0) return true;
    }
    return false;
  }

  /** Count buildings with a given suffix for production speed bonuses */
  private countBuildingSuffix(playerId: number, suffix: string): number {
    const owned = this.playerBuildings.get(playerId);
    if (!owned) return 0;
    let total = 0;
    for (const [bType, count] of owned) {
      if (bType.endsWith(suffix) && count > 0) total += count;
    }
    return total;
  }

  /** How many times as fast as one factory, barracks or yard; 0 without any. The sides of the missions have neither: flesh vats and research centres make their people. */
  speedOf(playerId: number, line: Line): number {
    const makers = this.countBuildingSuffix(playerId, MAKERS[line]) || this.countOwnMakers(playerId, this.queues[line].get(playerId)?.[0]);
    if (line !== 'building' || makers < 2) return Math.min(makers, MOST_MAKERS);
    return 1.5 + (makers - 2) * 0.25;
  }

  private countOwnMakers(playerId: number, item: QueueItem | undefined): number {
    const def = item && this.rules.units.get(item.typeName), owned = this.playerBuildings.get(playerId);
    return def ? [def.primaryBuilding, ...def.primaryBuildingAlts].reduce((sum, name) => sum + (owned?.get(name) ?? 0), 0) : 0;
  }

  addPlayerBuilding(playerId: number, buildingType: string): void {
    if (!this.playerBuildings.has(playerId)) {
      this.playerBuildings.set(playerId, new Map());
    }
    const counts = this.playerBuildings.get(playerId)!;
    counts.set(buildingType, (counts.get(buildingType) ?? 0) + 1);
  }

  removePlayerBuilding(playerId: number, buildingType: string): void {
    const counts = this.playerBuildings.get(playerId);
    if (counts) {
      const current = counts.get(buildingType) ?? 0;
      if (current <= 1) {
        counts.delete(buildingType);
        // Cancel any in-progress upgrade if last building of this type is destroyed
        const queue = this.upgradeQueues.get(playerId);
        if (queue) {
          const idx = queue.findIndex(q => q.typeName === buildingType);
          if (idx >= 0) {
            const item = queue[idx];
            // Partial refund based on remaining time
            const refundRatio = item.totalTime > 0 ? 1 - item.elapsed / item.totalTime : 1;
            this.harvestSystem.addSolaris(playerId, Math.round(item.cost * Math.max(0, refundRatio)));
            queue.splice(idx, 1);
          }
        }
      } else {
        counts.set(buildingType, current - 1);
      }
      for (const line of LINES) if (buildingType.endsWith(MAKERS[line]) && this.speedOf(playerId, line) === 0) this.stopLine(playerId, line);
    }
  }

  /** The last yard, barracks or factory is gone: nothing in its line can go on, so what was paid for it comes back. */
  private stopLine(playerId: number, line: Line): void {
    const queue = this.queues[line].get(playerId) ?? [], refund = queue.reduce((sum, { paid, cost }) => sum + (paid ? cost : 0), 0);
    this.queues[line].delete(playerId);
    this.harvestSystem.addSolaris(playerId, refund);
    EventBus.emit('production:stopped', { owner: playerId, line, orders: queue.map(item => item.typeName), refund });
  }

  /** Could it be upgraded now, if money were no question? */
  canUpgrade(playerId: number, buildingType: string): boolean {
    const def = this.rules.buildings.get(buildingType);
    if (!def || !def.upgradable || def.dockable || def.upgradeTechLevel > this.getPlayerTechLevel(playerId)) return false;
    // Already upgraded?
    if (this.upgradedBuildings.get(playerId)?.has(buildingType)) return false;
    if (this.isUpgrading(playerId, buildingType)) return false;
    // Must own the building
    const owned = this.playerBuildings.get(playerId);
    if (!owned || (owned.get(buildingType) ?? 0) <= 0) return false;
    return true;
  }

  isUpgrading(playerId: number, buildingType: string): boolean { return this.upgradeQueues.get(playerId)?.some(q => q.typeName === buildingType) ?? false; }

  startUpgrade(playerId: number, buildingType: string): boolean {
    if (!this.canUpgrade(playerId, buildingType)) return false;
    const def = this.rules.buildings.get(buildingType)!;
    const cost = this.getUpgradeCost(buildingType);
    if (!this.harvestSystem.spendSolaris(playerId, cost)) return false;

    const queue = this.upgradeQueues.get(playerId) ?? [];
    queue.push({
      typeName: buildingType,
      totalTime: this.getUpgradeTime(def),
      elapsed: 0,
      cost,
    });
    this.upgradeQueues.set(playerId, queue);
    EventBus.emit('production:started', { unitType: `${buildingType} Upgrade`, owner: playerId, isBuilding: true });
    return true;
  }

  isUpgraded(playerId: number, buildingType: string): boolean {
    return this.upgradedBuildings.get(playerId)?.has(buildingType) ?? false;
  }

  /** The tech level of the battle: what TechLevel and UpgradeTechLevel in rules.txt are held against. */
  getPlayerTechLevel(playerId: number): number {
    return this.techLevels.get(playerId) ?? HIGHEST_TECH_LEVEL;
  }

  /** A mission allows less than a skirmish. */
  setTechLevel(playerId: number, level: number): void {
    this.techLevels.set(playerId, level);
  }

  /** Whose buildings a side may put up, by the names in rules.txt; without it everybody's. */
  setHouses(playerId: number, houses: string[]): void {
    this.houses.set(playerId, new Set(houses.map(house => house.toLowerCase())));
  }

  canBuild(playerId: number, typeName: string, isBuilding: boolean): boolean {
    return this.getBuildBlockReason(playerId, typeName, isBuilding) === null;
  }

  /**
   * Why it cannot be ordered, or null if it can. Money is no reason: what cannot be paid yet waits in its line.
   * `detail` of 'prereq' and 'upgrade' are the types of which one is needed, with commas between them; otherwise it is a text.
   */
  getBuildBlockReason(playerId: number, typeName: string, isBuilding: boolean): BuildBlock | null {
    const def = isBuilding ? this.rules.buildings.get(typeName) : this.rules.units.get(typeName);
    if (!def) return { reason: 'never', detail: 'Unknown type' };

    if (!def.offered || (!isBuilding && !isForSale(def as UnitDef))) {
      return { reason: 'never', detail: 'Not for sale' };
    }

    const houses = this.houses.get(playerId);
    // Units ask only for the building that makes them, also for a captured one
    if (isBuilding && houses && def.house && !houses.has(def.house.toLowerCase())) return { reason: 'never', detail: `Needs ${def.house}` };

    if (this.barren && def.disableIfNoSpiceOnMap) return { reason: 'never', detail: 'No spice here' };

    const owned = this.playerBuildings.get(playerId);
    // Each list names the same building of several houses (ATFactory, ORFactory, HKFactory): any one of them will do
    const makers = [def.primaryBuilding, ...def.primaryBuildingAlts].filter(name => name !== '');
    for (const wanted of [makers, def.secondaryBuildings]) {
      if (wanted.length > 0 && !wanted.some(name => (owned?.get(name) ?? 0) > 0)) return { reason: 'prereq', detail: wanted.join(',') };
    }
    if (def.upgradedPrimaryRequired && !makers.some(name => this.isUpgraded(playerId, name))) {
      return { reason: 'upgrade', detail: makers.join(',') };
    }
    if (def.techLevel > 0 && def.techLevel > this.getPlayerTechLevel(playerId)) {
      return { reason: 'tech', detail: `Tech ${def.techLevel}` };
    }
    if (!isBuilding && this.hasTooManyUnits(playerId)) return { reason: 'cap', detail: `Max ${this.maxUnits} units` };
    if ((this.queues[this.lineOf(typeName, isBuilding)].get(playerId)?.length ?? 0) >= this.scale.line) {
      return { reason: 'queue', detail: `No more than ${this.scale.line} at a time` };
    }
    return null;
  }

  /** Those in the lines and on ships count already. */
  private hasTooManyUnits(playerId: number): boolean {
    if (!this.unitCountCallback) return false;
    const ordered = this.getQueue(playerId, false).length + this.starport.underway(playerId).reduce((sum, ship) => sum + ship.goods.length, 0);
    return this.unitCountCallback(playerId) + ordered >= this.maxUnits;
  }

  startProduction(playerId: number, typeName: string, isBuilding: boolean): boolean {
    if (!this.canBuild(playerId, typeName, isBuilding)) return false;
    const def = (isBuilding ? this.rules.buildings : this.rules.units).get(typeName)!;
    const queues = this.queues[this.lineOf(typeName, isBuilding)], queue = queues.get(playerId) ?? [];
    queue.push({
      typeName, totalTime: this.getBuildTime(playerId, def), elapsed: 0,
      cost: this.getAdjustedCost(playerId, typeName, isBuilding), paid: false, waited: 0, passed: 0,
    });
    queues.set(playerId, queue);
    this.payFronts(playerId);
    return true;
  }

  /** The only refinery: without it no money comes in, and a tank for which there is not enough would wait for ever and keep what there is. */
  private bringsMoney(playerId: number, item: QueueItem): boolean {
    return this.rules.buildings.get(item.typeName)?.refinery === true && !this.ownsAnyBuildingSuffix(playerId, 'Refinery');
  }

  /** What stands unpaid at the front of its line, who has waited longest first. */
  private unpaidFronts(playerId: number): { line: Line; item: QueueItem }[] {
    return LINES.map(line => ({ line, item: this.queues[line].get(playerId)?.[0] }))
      .filter((front): front is { line: Line; item: QueueItem } => front.item?.paid === false && this.speedOf(playerId, front.line) > 0)
      .sort((a, b) => Number(this.bringsMoney(playerId, b.item)) - Number(this.bringsMoney(playerId, a.item)) || b.item.waited - a.item.waited);
  }

  /**
   * Takes the price of what stands at the front. Who has waited longest is paid first. What is cheaper may go before him
   * for a while, but not for ever: otherwise cheap men would go on eating up the money that a tank waits for.
   */
  private payFronts(playerId: number): void {
    const waiting: QueueItem[] = [];
    for (const { line, item } of this.unpaidFronts(playerId)) {
      if (keeper(waiting, item) || !this.harvestSystem.spendSolaris(playerId, item.cost)) { waiting.push(item); continue; }
      for (const dear of waiting) dear.passed += item.cost;
      item.paid = true;
      EventBus.emit('production:started', { unitType: item.typeName, owner: playerId, isBuilding: line === 'building' });
    }
  }

  /** For whom the money is kept that this item could be paid with, or null. */
  private keptFor(playerId: number, item: QueueItem): string | null {
    if (item.paid || this.harvestSystem.getSolaris(playerId) < item.cost) return null;
    const fronts = this.unpaidFronts(playerId).map(front => front.item);
    return keeper(fronts.slice(0, Math.max(0, fronts.indexOf(item))), item)?.typeName ?? null;
  }

  /** One after the other, for as long as its sign is lit: also after a time at the limit of units or without a barracks. */
  private repeatOrders(): void {
    for (const [playerId, types] of this.repeatUnits) for (const typeName of types) {
      const queue = this.queues[this.lineOf(typeName, false)].get(playerId);
      if (!queue?.some(item => item.typeName === typeName)) this.startProduction(playerId, typeName, false);
    }
  }

  /** What is ordered but not paid yet. */
  getOwed(playerId: number): number {
    let owed = 0;
    for (const line of LINES) for (const item of this.queues[line].get(playerId) ?? []) if (!item.paid) owed += item.cost;
    return owed;
  }

  update(): void {
    const players = new Set<number>();
    for (const line of LINES) {
      for (const [playerId, queue] of this.queues[line]) {
        if (queue.length === 0) continue;
        players.add(playerId);
        const item = queue[0];
        if (!item.paid) { item.waited++; continue; }
        item.elapsed += this.getPowerMultiplier(playerId) * this.speedOf(playerId, line);
        if (item.elapsed < item.totalTime) continue;
        queue.shift();
        const isBuilding = line === 'building';
        EventBus.emit('production:complete', { unitType: item.typeName, owner: playerId, buildingId: 0, isBuilding });
      }
    }
    this.repeatOrders();
    for (const playerId of players) this.payFronts(playerId);
    this.updateUpgrades();
    this.starport.updateMarket();
    this.starport.update({
      hasPort: playerId => this.ownsAnyBuildingSuffix(playerId, 'Starport'),
      lands: (owner, { goods }) => EventBus.emit('starport:landed', { owner, units: goods.map(good => good.name) }),
      letsOut: (owner, unit) => EventBus.emit('starport:letOut', { owner, unit }),
      turnsBack: (owner, { goods }) => {
        const refund = goods.reduce((sum, good) => sum + good.price, 0);
        this.harvestSystem.addSolaris(owner, refund);
        EventBus.emit('starport:turnedBack', { owner, refund });
      },
    });
  }

  private updateUpgrades(): void {
    for (const [playerId, queue] of this.upgradeQueues) {
      if (queue.length === 0) continue;
      const item = queue[0];
      const mult = this.powerMultipliers.get(playerId) ?? 1.0;
      item.elapsed += mult;
      if (item.elapsed >= item.totalTime) {
        queue.shift();
        if (!this.upgradedBuildings.has(playerId)) {
          this.upgradedBuildings.set(playerId, new Set());
        }
        this.upgradedBuildings.get(playerId)!.add(item.typeName);
        EventBus.emit('production:complete', { unitType: `${item.typeName} Upgrade`, owner: playerId, buildingId: 0, isBuilding: true });
      }
    }
  }

  /** The building whose upgrade runs now */
  upgradingNow(playerId: number): string | null { return this.upgradeQueues.get(playerId)?.[0]?.typeName ?? null; }

  getUpgradeProgress(playerId: number, buildingType: string): Underway | null {
    const item = this.upgradeQueues.get(playerId)?.find(q => q.typeName === buildingType), now = this.upgradingNow(playerId);
    return item ? { progress: item.totalTime > 0 ? Math.min(1, item.elapsed / item.totalTime) : 1, behind: now === buildingType ? null : now } : null;
  }

  /** What is being built in a line, or waits for money to begin; of both unit lines the men first. */
  getQueueProgress(playerId: number, isBuilding: boolean, unitType?: 'infantry' | 'vehicle'): Queued | null {
    if (!isBuilding && !unitType) return this.getQueueProgress(playerId, false, 'infantry') ?? this.getQueueProgress(playerId, false, 'vehicle');
    return this.getQueue(playerId, isBuilding, unitType)[0] ?? null;
  }

  /** A line from the front to the end; of units both lines, the men first, unless one is named. */
  getQueue(playerId: number, isBuilding: boolean, unitType?: 'infantry' | 'vehicle'): Queued[] {
    if (!isBuilding && !unitType) return [...this.getQueue(playerId, false, 'infantry'), ...this.getQueue(playerId, false, 'vehicle')];
    const line = isBuilding ? 'building' : unitType!;
    return (this.queues[line].get(playerId) ?? []).map((item, i) => ({
      typeName: item.typeName,
      progress: item.totalTime > 0 ? Math.min(1, item.elapsed / item.totalTime) : 0,
      waitsForMoney: i === 0 && !item.paid && this.speedOf(playerId, line) > 0,
      keptFor: i === 0 ? this.keptFor(playerId, item) : null,
    }));
  }

  // --- The starport ---

  /** What a player with a starport can buy there, at his prices. */
  getStarportOffers(playerId: number): { name: string; price: number; stock: number }[] {
    if (!this.ownsAnyBuildingSuffix(playerId, 'Starport')) return [];
    const mult = this.getCostMultiplier(playerId);
    return this.starport.offers().filter(({ name }) => !(this.barren && this.rules.units.get(name)?.disableIfNoSpiceOnMap))
      .map(offer => ({ ...offer, price: Math.round(offer.price * mult) }));
  }

  /** Why the starport does not sell this now, or null. */
  getStarportRefusal(playerId: number, unitName: string): string | null {
    if (!this.ownsAnyBuildingSuffix(playerId, 'Starport')) return 'No starport';
    const offer = this.getStarportOffers(playerId).find(({ name }) => name === unitName);
    if (!offer) return 'The Guild does not sell this';
    if (offer.stock <= 0) return 'Sold out: the Guild brings new ones in a while';
    if (this.hasTooManyUnits(playerId)) return `Max ${this.maxUnits} units`;
    if (this.harvestSystem.getSolaris(playerId) < offer.price) return 'Insufficient funds';
    return null;
  }

  /** Paid at once; the unit comes with the next ship. */
  buyFromStarport(playerId: number, unitName: string): boolean {
    const offer = this.getStarportOffers(playerId).find(({ name }) => name === unitName);
    if (!offer || this.getStarportRefusal(playerId, unitName)) return false;
    this.harvestSystem.spendSolaris(playerId, offer.price);
    this.starport.load(playerId, unitName, offer.price);
    EventBus.emit('starport:ordered', { owner: playerId, unit: unitName, price: offer.price });
    return true;
  }

  /** The ships on their way to a player, the next one first. */
  firstRank(playerId: number, unitType: string): number {
    return this.firstRanks.get(playerId)?.[unitType] ?? 0;
  }

  raiseFirstRank(playerId: number, unitType: string): void {
    this.firstRanks.set(playerId, { ...this.firstRanks.get(playerId), [unitType]: this.firstRank(playerId, unitType) + 1 });
  }

  getShips(playerId: number): readonly Ship[] { return this.starport.underway(playerId); }

  /** Steps until a unit that is bought at the Starport now arrives */
  getDeliveryTime(playerId: number): number { return this.starport.timeToDeliver(playerId); }

  // --- Save/Load ---

  /**
   * What is built again and again is so no longer; otherwise one is taken out of its line, and what was paid for it comes back in full:
   * the one at `index`, or the one before it if the line has moved up since the click, or else the last. False when there is none.
   */
  takeBack(playerId: number, typeName: string, index = -1): boolean {
    if (this.repeatUnits.get(playerId)?.delete(typeName)) return true;
    const queue = this.queues[this.lineOf(typeName, this.rules.buildings.has(typeName))].get(playerId) ?? [], names = queue.map(item => item.typeName);
    const near = index < 0 ? -1 : names.lastIndexOf(typeName, index), at = near < 0 ? names.lastIndexOf(typeName) : near;
    if (at < 0) return false;
    const [item] = queue.splice(at, 1);
    if (item.paid) this.harvestSystem.addSolaris(playerId, item.cost);
    return true;
  }
}
