import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ProductionSystem } from '../../src/simulation/ProductionSystem';
import { parseRules, type GameRules } from '../../src/config/RulesParser';
import { EventBus } from '../../src/core/EventBus';
import { GameConstants } from '../../src/utils/Constants';

// Minimal HarvestSystem mock that satisfies ProductionSystem's needs
class MockHarvestSystem {
  private solaris = new Map<number, number>();

  getSolaris(playerId: number): number {
    return this.solaris.get(playerId) ?? 0;
  }

  addSolaris(playerId: number, amount: number): void {
    this.solaris.set(playerId, (this.solaris.get(playerId) ?? 0) + amount);
  }

  spendSolaris(playerId: number, amount: number): boolean {
    const current = this.solaris.get(playerId) ?? 0;
    if (current < amount) return false;
    this.solaris.set(playerId, current - amount);
    return true;
  }
}

const RULES_TEXT = `
[General]
EasyBuildCost=50
NormalBuildCost=100
HardBuildCost=125
EasyBuildTime=75
NormalBuildTime=100
HardBuildTime=125

[HouseTypes]
Atreides

[TerrainTypes]
Sand
Rock

[ArmourTypes]
None
Building

[UnitTypes]
ATLightInf
ATCombatTank
ATHarvester

[BuildingTypes]
ATConYard
ATBarracks
ATFactory
ATRefinery
ATHanger

[TurretTypes]
[BulletTypes]
[WarheadTypes]

[ATLightInf]
House=Atreides
Cost=50
BuildTime=100
Health=80
Infantry=true
TechLevel=1
PrimaryBuilding=ATBarracks

[ATCombatTank]
House=Atreides
Cost=500
BuildTime=400
Health=600
TechLevel=3
PrimaryBuilding=ATFactory
Starportable=true

[ATHarvester]
House=Atreides
Cost=1000
BuildTime=500
Health=800
TechLevel=2
PrimaryBuilding=ATFactory

[ATConYard]
House=Atreides
Cost=5000
BuildTime=1000
Health=3000
TechLevel=1

[ATBarracks]
House=Atreides
Cost=300
BuildTime=200
Health=1500
TechLevel=1
PrimaryBuilding=ATConYard
UpgradeCost=500
UpgradeTechLevel=3

[ATFactory]
House=Atreides
Cost=600
BuildTime=300
Health=2000
TechLevel=2
PrimaryBuilding=ATConYard
SecondaryBuilding=ATBarracks
UpgradeCost=400
UpgradeTechLevel=4

[ATHanger]
House=Atreides
Cost=1300
BuildTime=540
Health=2000
TechLevel=5
PrimaryBuilding=ATConYard

[ATRefinery]
House=Atreides
Cost=1500
BuildTime=400
Health=2000
TechLevel=1
PrimaryBuilding=ATConYard
Refinery=true
GetUnitWhenBuilt=ATHarvester
`;

describe('ProductionSystem', () => {
  let rules: GameRules;
  let harvest: MockHarvestSystem;
  let production: ProductionSystem;

  beforeEach(() => {
    EventBus.clear();
    rules = parseRules(RULES_TEXT);
    harvest = new MockHarvestSystem();
    production = new ProductionSystem(rules, harvest as any);

    // Give player 0 some starting money and basic buildings
    harvest.addSolaris(0, 10000);
    production.addPlayerBuilding(0, 'ATConYard');
    production.addPlayerBuilding(0, 'ATBarracks');
  });

  describe('canBuild', () => {
    it('allows building when prerequisites are met', () => {
      expect(production.canBuild(0, 'ATLightInf', false)).toBe(true);
    });

    it('blocks when missing primary building', () => {
      expect(production.canBuild(0, 'ATCombatTank', false)).toBe(false);
    });

    it('blocks when missing secondary building', () => {
      // ATFactory requires ATConYard (primary) + ATBarracks (secondary) + tech 2
      // Give player factory first to reach tech 2, then test secondary prereq
      production.addPlayerBuilding(0, 'ATFactory');
      expect(production.canBuild(0, 'ATFactory', true)).toBe(true);

      // Remove barracks - now factory should be blocked (missing secondary)
      production.removePlayerBuilding(0, 'ATBarracks');
      expect(production.canBuild(0, 'ATFactory', true)).toBe(false);
    });

    it('blocks at population cap', () => {
      production.setUnitCountCallback(() => 50);
      production.setMaxUnits(50);
      expect(production.canBuild(0, 'ATLightInf', false)).toBe(false);
    });

    it('allows buildings at pop cap', () => {
      production.setUnitCountCallback(() => 50);
      production.setMaxUnits(50);
      expect(production.canBuild(0, 'ATBarracks', true)).toBe(true);
    });
  });

  describe('getBuildBlockReason', () => {
    it('returns null when buildable', () => {
      expect(production.getBuildBlockReason(0, 'ATLightInf', false)).toBeNull();
    });

    it('returns prereq reason when missing building', () => {
      const reason = production.getBuildBlockReason(0, 'ATCombatTank', false);
      expect(reason?.reason).toBe('prereq');
    });

    it('returns cap reason at population limit', () => {
      production.setUnitCountCallback(() => 50);
      production.setMaxUnits(50);
      const reason = production.getBuildBlockReason(0, 'ATLightInf', false);
      expect(reason?.reason).toBe('cap');
    });
  });

  describe('startProduction', () => {
    it('starts production and deducts cost', () => {
      expect(production.startProduction(0, 'ATLightInf', false)).toBe(true);
      expect(harvest.getSolaris(0)).toBe(9950); // 10000 - 50
    });

    it('takes no more than 30 in a line', () => {
      for (let i = 0; i < 30; i++) {
        expect(production.startProduction(0, 'ATLightInf', false)).toBe(true);
      }
      expect(production.startProduction(0, 'ATLightInf', false)).toBe(false);
    });

    it('lets what cannot be paid wait in its line until the money is there', () => {
      harvest.spendSolaris(0, 10000);
      expect(production.startProduction(0, 'ATLightInf', false)).toBe(true);
      for (let i = 0; i < 200; i++) production.update();
      expect(production.getQueue(0, false)).toEqual([{ typeName: 'ATLightInf', progress: 0, waitsForMoney: true, keptFor: null }]);
      harvest.addSolaris(0, 60);
      for (let i = 0; i < 101; i++) production.update();
      expect(production.getQueue(0, false)).toEqual([]);
      expect(harvest.getSolaris(0)).toBe(10);
    });

    it('takes the price when an item comes to the front, and says what is still owed', () => {
      for (let i = 0; i < 3; i++) production.startProduction(0, 'ATLightInf', false);
      expect(harvest.getSolaris(0)).toBe(9950);
      expect(production.getOwed(0)).toBe(100);
      for (let i = 0; i < 100; i++) production.update();
      expect(harvest.getSolaris(0)).toBe(9900);
    });

    it('does not let cheap men eat up the money that a tank waits for', () => {
      harvest.spendSolaris(0, 10000);
      production.addPlayerBuilding(0, 'ATFactory');
      production.startProduction(0, 'ATCombatTank', false);
      for (let i = 0; i < 30; i++) production.startProduction(0, 'ATLightInf', false);
      for (let i = 0; i < 1000; i++) { harvest.addSolaris(0, 1); production.update(); }
      expect(production.getQueueProgress(0, false, 'vehicle')?.progress ?? 1).toBeGreaterThan(0.4);
    });

    it('makes a cheap man at once although a tank waits for its money, and after some of them says what it saves for', () => {
      harvest.spendSolaris(0, 9600);
      production.addPlayerBuilding(0, 'ATFactory');
      production.startProduction(0, 'ATCombatTank', false); // 500
      production.update();
      for (let i = 0; i < 6; i++) production.startProduction(0, 'ATLightInf', false); // 50 each
      production.update();
      expect(production.getQueueProgress(0, false, 'infantry')).toMatchObject({ waitsForMoney: false, progress: 0.01 });
      for (let i = 0; i < 500; i++) production.update();
      expect(production.getQueueProgress(0, false, 'infantry')).toMatchObject({ waitsForMoney: true, keptFor: 'ATCombatTank' });
      expect(production.getQueueProgress(0, false, 'vehicle')).toMatchObject({ waitsForMoney: true, keptFor: null });
    });

    // With 1,722 in hand and a tank for 1,750 in the line nothing was ever bought again: no refinery, no money, no refinery
    it('pays the only refinery before a tank that waits for its money', () => {
      rules.units.get('ATCombatTank')!.cost = 1750;
      harvest.spendSolaris(0, 10000 - 1722);
      production.addPlayerBuilding(0, 'ATFactory');
      production.startProduction(0, 'ATCombatTank', false);
      for (let i = 0; i < 200; i++) production.update();
      production.startProduction(0, 'ATRefinery', true);
      production.update();
      expect(production.getQueueProgress(0, true)).toMatchObject({ waitsForMoney: false });
    });

    it('emits production:started event', () => {
      const handler = vi.fn();
      EventBus.on('production:started', handler);
      production.startProduction(0, 'ATLightInf', false);
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ unitType: 'ATLightInf', owner: 0, isBuilding: false })
      );
    });
  });

  describe('update and completion', () => {
    it('completes production after enough ticks', () => {
      const handler = vi.fn();
      EventBus.on('production:complete', handler);

      production.startProduction(0, 'ATLightInf', false);
      // Infantry build time is 100 ticks
      for (let i = 0; i < 100; i++) {
        production.update();
      }
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ unitType: 'ATLightInf', owner: 0, isBuilding: false })
      );
    });

    it('building queue processes separately from unit queues', () => {
      const handler = vi.fn();
      EventBus.on('production:complete', handler);

      production.startProduction(0, 'ATBarracks', true);
      production.startProduction(0, 'ATLightInf', false);

      // Both should progress simultaneously
      for (let i = 0; i < 100; i++) {
        production.update();
      }
      // Infantry should complete at tick 100
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledWith(
        expect.objectContaining({ unitType: 'ATLightInf', isBuilding: false })
      );
    });
  });

  describe('difficulty multipliers', () => {
    it('easy difficulty halves unit cost', () => {
      production.setDifficulty(0, 'easy');
      const cost = production.getAdjustedCost(0, 'ATLightInf', false);
      expect(cost).toBe(25); // 50 * 0.5
    });

    it('on Easy what comes late costs and takes as much as on Normal, and so do upgrades', () => {
      production.setDifficulty(0, 'easy');
      expect(production.getAdjustedCost(0, 'ATBarracks', true)).toBe(150);
      expect(production.getAdjustedCost(0, 'ATHanger', true)).toBe(1300);
      const hangar = rules.buildings.get('ATHanger')!, barracks = rules.buildings.get('ATBarracks')!;
      expect(production.getBuildTime(0, hangar)).toBe(production.getBuildTime(1, hangar));
      production.startUpgrade(0, 'ATBarracks');
      expect(harvest.getSolaris(0)).toBe(9500);
      for (let i = 1; i < barracks.buildTime; i++) production.update();
      expect(production.isUpgraded(0, 'ATBarracks')).toBe(false);
      production.update();
      expect(production.isUpgraded(0, 'ATBarracks')).toBe(true);
    });

    it('on hard the person pays what the computer players pay', () => {
      production.setDifficulty(0, 'hard');
      expect(production.getAdjustedCost(0, 'ATLightInf', false)).toBe(production.getAdjustedCost(1, 'ATLightInf', false));
    });

    it('normal difficulty is 100%', () => {
      production.setDifficulty(0, 'normal');
      const cost = production.getAdjustedCost(0, 'ATLightInf', false);
      expect(cost).toBe(50);
    });
  });

  describe('tech level', () => {
    it('is the highest unless a mission sets it, whatever has been built', () => {
      expect(production.getPlayerTechLevel(0)).toBe(8);
      production.setTechLevel(0, 2);
      expect(production.getPlayerTechLevel(0)).toBe(2);
      expect(production.canUpgrade(0, 'ATBarracks')).toBe(false); // UpgradeTechLevel 3
    });
  });

  describe('upgrades', () => {
    it('can upgrade building with upgrade cost', () => {
      expect(production.canUpgrade(0, 'ATBarracks')).toBe(true);
    });

    it('is there to be seen also while the money is short, but does not begin', () => {
      harvest.spendSolaris(0, 9600);
      expect(production.canUpgrade(0, 'ATBarracks')).toBe(true);
      expect(production.startUpgrade(0, 'ATBarracks')).toBe(false);
      expect(harvest.getSolaris(0)).toBe(400);
    });

    it('cannot upgrade non-upgradable building', () => {
      expect(production.canUpgrade(0, 'ATConYard')).toBe(false);
    });

    it('cannot upgrade building player does not own', () => {
      expect(production.canUpgrade(1, 'ATBarracks')).toBe(false);
    });

    it('startUpgrade deducts cost and creates queue item', () => {
      expect(production.startUpgrade(0, 'ATBarracks')).toBe(true);
      expect(harvest.getSolaris(0)).toBe(9500); // 10000 - 500
    });

    it('upgrade completes and sets upgraded flag', () => {
      production.startUpgrade(0, 'ATBarracks');
      expect(production.isUpgraded(0, 'ATBarracks')).toBe(false);

      for (let i = 0; i < 200; i++) {
        production.update();
      }
      expect(production.isUpgraded(0, 'ATBarracks')).toBe(true);
    });

    it('run one after another, and who waits says behind whom', () => {
      production.addPlayerBuilding(0, 'ATFactory');
      production.startUpgrade(0, 'ATFactory');
      production.startUpgrade(0, 'ATBarracks');
      for (let i = 0; i < 150; i++) production.update();
      expect(production.getUpgradeProgress(0, 'ATFactory')).toEqual({ progress: 0.5, behind: null });
      expect(production.getUpgradeProgress(0, 'ATBarracks')).toEqual({ progress: 0, behind: 'ATFactory' });
      for (let i = 0; i < 250; i++) production.update();
      expect(production.getUpgradeProgress(0, 'ATBarracks')).toEqual({ progress: 0.5, behind: null });
    });

    it('cannot upgrade already upgraded building', () => {
      production.startUpgrade(0, 'ATBarracks');
      for (let i = 0; i < 100; i++) production.update();
      expect(production.canUpgrade(0, 'ATBarracks')).toBe(false);
    });
  });

  describe('several factories', () => {
    it('work at full speed each, up to three', () => {
      const made = (barracks: number) => {
        const line = new ProductionSystem(rules, harvest as any);
        for (let i = 0; i < barracks; i++) line.addPlayerBuilding(1, 'ATBarracks');
        let count = 0;
        const counted = () => { count++; };
        EventBus.on('production:complete', counted);
        harvest.addSolaris(1, 10000);
        for (let i = 0; i < 30; i++) line.startProduction(1, 'ATLightInf', false);
        for (let i = 0; i < 600; i++) line.update();
        EventBus.off('production:complete', counted);
        return count;
      };
      expect([1, 2, 3, 4].map(made)).toEqual([6, 12, 17, 17]);
    });

    it('pauses production when no production building exists', () => {
      const handler = vi.fn();
      EventBus.on('production:complete', handler);

      production.startProduction(0, 'ATLightInf', false);

      // Remove all barracks (infantry production building)
      production.removePlayerBuilding(0, 'ATBarracks');

      // Tick 200 times - should not complete because factory speed = 0
      for (let i = 0; i < 200; i++) {
        production.update();
      }
      expect(handler).not.toHaveBeenCalled();
    });
  });

  describe('when the last barracks is gone', () => {
    it('what stood in its line is struck off and what was paid for it comes back', () => {
      const told = vi.fn();
      EventBus.on('production:stopped', told);
      production.addPlayerBuilding(0, 'ATBarracks');
      for (let i = 0; i < 2; i++) production.startProduction(0, 'ATLightInf', false);
      for (let i = 0; i < 20; i++) production.update();
      production.removePlayerBuilding(0, 'ATBarracks');
      expect(production.getQueue(0, false)).toHaveLength(2);
      production.removePlayerBuilding(0, 'ATBarracks');
      expect(production.getQueue(0, false)).toHaveLength(0);
      expect(harvest.getSolaris(0)).toBe(10000);
      expect(told).toHaveBeenCalledWith({ owner: 0, line: 'infantry', orders: ['ATLightInf', 'ATLightInf'], refund: 50 });
    });
  });

  describe('a right click takes back', () => {
    it('gives back in full what was paid, also for what is half done', () => {
      production.startProduction(0, 'ATLightInf', false);
      production.startProduction(0, 'ATLightInf', false);
      for (let i = 0; i < 50; i++) production.update();
      expect(harvest.getSolaris(0)).toBe(9950);
      production.takeBack(0, 'ATLightInf');
      expect(harvest.getSolaris(0)).toBe(9950);
      production.takeBack(0, 'ATLightInf');
      expect(harvest.getSolaris(0)).toBe(10000);
      expect(production.takeBack(0, 'ATLightInf')).toBe(false);
    });

    it('first the building again and again, then one with each click, all of them from the same picture', () => {
      production.toggleRepeat(0, 'ATLightInf');
      for (let i = 0; i < 6; i++) production.startProduction(0, 'ATLightInf', false);
      production.takeBack(0, 'ATLightInf', 5);
      expect([production.isOnRepeat(0, 'ATLightInf'), production.getQueue(0, false).length]).toEqual([false, 6]);
      for (let i = 0; i < 6; i++) production.takeBack(0, 'ATLightInf', 5);
      expect(production.getQueue(0, false)).toHaveLength(0);
    });
  });

  describe('repeat mode', () => {
    it('toggles repeat on and off', () => {
      expect(production.toggleRepeat(0, 'ATLightInf')).toBe(true);
      expect(production.isOnRepeat(0, 'ATLightInf')).toBe(true);
      expect(production.toggleRepeat(0, 'ATLightInf')).toBe(false);
      expect(production.isOnRepeat(0, 'ATLightInf')).toBe(false);
    });

    it('fills exactly to the population cap (no off-by-one)', () => {
      // In the real game, production:complete is emitted synchronously and its
      // handler spawns the unit synchronously, so the unit-count callback sees
      // the new unit immediately. Model that: the callback returns a counter that
      // the production:complete listener increments. The repeat-requeue gate used
      // to add +1 on top of this already-counted unit, stopping one short of the
      // cap (e.g. 2/3). With the fix it should fill exactly to the cap.
      let liveUnits = 0;
      production.setUnitCountCallback(() => liveUnits);
      production.setMaxUnits(3);
      EventBus.on('production:complete', ({ isBuilding }) => {
        if (!isBuilding) liveUnits++;
      });

      production.toggleRepeat(0, 'ATLightInf');
      production.startProduction(0, 'ATLightInf', false);

      // ATLightInf build time is 100 ticks; run well past steady state.
      for (let i = 0; i < 600; i++) production.update();

      expect(liveUnits).toBe(3); // was 2 before the off-by-one fix

      // The sign stayed lit at the limit, and nothing came any more after losses
      liveUnits = 1;
      for (let i = 0; i < 600; i++) production.update();
      expect(liveUnits).toBe(3);
    });
  });

  describe('building tracking', () => {
    it('tracks building counts', () => {
      expect(production.ownsBuilding(0, 'ATConYard')).toBe(true);
      expect(production.ownsBuilding(0, 'ATFactory')).toBe(false);
    });

    it('handles multiple buildings of same type', () => {
      production.addPlayerBuilding(0, 'ATBarracks');
      expect(production.ownsBuilding(0, 'ATBarracks')).toBe(true);
      production.removePlayerBuilding(0, 'ATBarracks');
      expect(production.ownsBuilding(0, 'ATBarracks')).toBe(true); // still one left
      production.removePlayerBuilding(0, 'ATBarracks');
      expect(production.ownsBuilding(0, 'ATBarracks')).toBe(false);
    });

    it('ownsAnyBuildingSuffix works', () => {
      expect(production.ownsAnyBuildingSuffix(0, 'ConYard')).toBe(true);
      expect(production.ownsAnyBuildingSuffix(0, 'Factory')).toBe(false);
    });
  });

  describe('power info', () => {
    it('returns default values when no power info set', () => {
      const info = production.getPowerInfo(0);
      expect(info.produced).toBe(0);
      expect(info.consumed).toBe(0);
      expect(info.ratio).toBe(1.0);
    });

    it('stores and retrieves power generation/consumption', () => {
      production.setPowerInfo(0, 300, 200);
      const info = production.getPowerInfo(0);
      expect(info.produced).toBe(300);
      expect(info.consumed).toBe(200);
      expect(info.ratio).toBe(1.5);
    });

    it('handles zero consumption (ratio = 2.0)', () => {
      production.setPowerInfo(0, 100, 0);
      const info = production.getPowerInfo(0);
      expect(info.ratio).toBe(2.0);
    });

    it('handles low power (ratio < 1)', () => {
      production.setPowerInfo(0, 50, 200);
      const info = production.getPowerInfo(0);
      expect(info.ratio).toBe(0.25);
    });

    it('tracks per-player power independently', () => {
      production.setPowerInfo(0, 300, 100);
      production.setPowerInfo(1, 50, 200);
      expect(production.getPowerInfo(0).ratio).toBe(3.0);
      expect(production.getPowerInfo(1).ratio).toBe(0.25);
    });
  });

  describe('secondaryBuildings OR logic', () => {
    it('allows building when player owns ANY secondary building alternative', () => {
      // ATFactory has SecondaryBuilding=ATBarracks — player already owns ATBarracks
      production.addPlayerBuilding(0, 'ATFactory');
      expect(production.canBuild(0, 'ATFactory', true)).toBe(true);
    });

    it('blocks when player owns NONE of the secondary building alternatives', () => {
      // Remove barracks entirely
      production.removePlayerBuilding(0, 'ATBarracks');
      expect(production.canBuild(0, 'ATFactory', true)).toBe(false);
      const reason = production.getBuildBlockReason(0, 'ATFactory', true);
      expect(reason?.reason).toBe('prereq');
    });
  });

  describe('primaryBuildingAlts for units', () => {
    // Use a separate rules text that has a unit with multi-faction PrimaryBuilding alternatives
    const MULTI_FACTION_RULES = `
[General]
EasyBuildCost=50
NormalBuildCost=100
HardBuildCost=125
EasyBuildTime=75
NormalBuildTime=100
HardBuildTime=125

[HouseTypes]
Atreides
Harkonnen
Ordos

[TerrainTypes]
Sand
Rock

[ArmourTypes]
None
Building

[UnitTypes]
Harvester

[BuildingTypes]
ATConYard
ATFactory
HKFactory
ORFactory

[Harvester]
Cost=1000
BuildTime=500
Health=800
TechLevel=2
PrimaryBuilding=HKFactory,ATFactory,ORFactory

[ATConYard]
House=Atreides
Cost=5000
BuildTime=1000
Health=3000
TechLevel=1

[ATFactory]
House=Atreides
Cost=600
BuildTime=300
Health=2000
TechLevel=2
PrimaryBuilding=ATConYard

[HKFactory]
House=Harkonnen
Cost=600
BuildTime=300
Health=2000
TechLevel=2
PrimaryBuilding=ATConYard

[ORFactory]
House=Ordos
Cost=600
BuildTime=300
Health=2000
TechLevel=2
PrimaryBuilding=ATConYard

[TurretTypes]
[BulletTypes]
[WarheadTypes]
`;

    it('allows unit production with any alternative primaryBuilding', () => {
      const altRules = parseRules(MULTI_FACTION_RULES);
      const altHarvest = new MockHarvestSystem();
      altHarvest.addSolaris(0, 10000);
      const altProd = new ProductionSystem(altRules, altHarvest as any);
      altProd.addPlayerBuilding(0, 'ATConYard');
      altProd.addPlayerBuilding(0, 'ATFactory'); // Not HKFactory (the primary), but an alt

      // Harvester has PrimaryBuilding=HKFactory,ATFactory,ORFactory
      // Player owns ATFactory (an alt), should be buildable
      expect(altProd.canBuild(0, 'Harvester', false)).toBe(true);
    });

    it('blocks unit when no alternative primaryBuilding is owned', () => {
      const altRules = parseRules(MULTI_FACTION_RULES);
      const altHarvest = new MockHarvestSystem();
      altHarvest.addSolaris(0, 10000);
      const altProd = new ProductionSystem(altRules, altHarvest as any);
      altProd.addPlayerBuilding(0, 'ATConYard'); // Only ConYard, no factory

      // Player doesn't own ANY of HKFactory, ATFactory, ORFactory
      expect(altProd.canBuild(0, 'Harvester', false)).toBe(false);
      const reason = altProd.getBuildBlockReason(0, 'Harvester', false);
      expect(reason?.reason).toBe('prereq');
      expect(reason?.detail.split(',').sort()).toEqual(['ATFactory', 'HKFactory', 'ORFactory']);
    });
  });

  describe('case-insensitive building reference normalization', () => {
    const CASE_MISMATCH_RULES = `
[General]
EasyBuildCost=50
NormalBuildCost=100
HardBuildCost=125
EasyBuildTime=75
NormalBuildTime=100
HardBuildTime=125

[HouseTypes]
Atreides

[TerrainTypes]
Sand
Rock

[ArmourTypes]
None
Building

[UnitTypes]
ATScout

[BuildingTypes]
ATConYard
ATSmWindtrap
ATBarracks

[ATScout]
House=Atreides
Cost=50
BuildTime=100
Health=80
Infantry=true
TechLevel=1
PrimaryBuilding=ATBarracks

[ATConYard]
House=Atreides
Cost=5000
BuildTime=1000
Health=3000
TechLevel=1

[ATSmWindtrap]
House=Atreides
Cost=300
BuildTime=200
Health=1000
TechLevel=1
PrimaryBuilding=ATConYard

[ATBarracks]
House=Atreides
Cost=300
BuildTime=200
Health=1500
TechLevel=1
PrimaryBuilding=ATConYard
SecondaryBuilding=ATSMWindtrap

[TurretTypes]
[BulletTypes]
[WarheadTypes]
`;

    it('normalizes mismatched case in SecondaryBuilding references', () => {
      // ATBarracks has SecondaryBuilding=ATSMWindtrap but the building is named ATSmWindtrap
      const caseRules = parseRules(CASE_MISMATCH_RULES);

      // After normalization, the secondaryBuildings ref should match the canonical name
      const barracksDef = caseRules.buildings.get('ATBarracks')!;
      expect(barracksDef.secondaryBuildings).toContain('ATSmWindtrap');
      expect(barracksDef.secondaryBuildings).not.toContain('ATSMWindtrap');
    });

    it('allows building when secondary ref is case-normalized', () => {
      const caseRules = parseRules(CASE_MISMATCH_RULES);
      const caseHarvest = new MockHarvestSystem();
      caseHarvest.addSolaris(0, 10000);
      const caseProd = new ProductionSystem(caseRules, caseHarvest as any);
      caseProd.addPlayerBuilding(0, 'ATConYard');
      caseProd.addPlayerBuilding(0, 'ATSmWindtrap');

      // Should succeed because case-normalization maps ATSMWindtrap → ATSmWindtrap
      expect(caseProd.canBuild(0, 'ATBarracks', true)).toBe(true);
    });

    it('normalizes unit primaryBuildingAlts case too', () => {
      // Rules where a unit has a case-mismatched alternative in PrimaryBuilding
      const UNIT_ALT_CASE_RULES = `
[General]
EasyBuildCost=50
NormalBuildCost=100
HardBuildCost=125
EasyBuildTime=75
NormalBuildTime=100
HardBuildTime=125

[HouseTypes]
Atreides

[TerrainTypes]
Sand
Rock

[ArmourTypes]
None
Building

[UnitTypes]
Harvester

[BuildingTypes]
ATConYard
ATFactory

[Harvester]
Cost=1000
BuildTime=500
Health=800
TechLevel=2
PrimaryBuilding=ATConYard,ATFACTORY

[ATConYard]
House=Atreides
Cost=5000
BuildTime=1000
Health=3000
TechLevel=1

[ATFactory]
House=Atreides
Cost=600
BuildTime=300
Health=2000
TechLevel=2
PrimaryBuilding=ATConYard

[TurretTypes]
[BulletTypes]
[WarheadTypes]
`;
      const rules = parseRules(UNIT_ALT_CASE_RULES);
      const harvDef = rules.units.get('Harvester')!;
      // ATFACTORY should be normalized to ATFactory
      expect(harvDef.primaryBuildingAlts).toContain('ATFactory');
      expect(harvDef.primaryBuildingAlts).not.toContain('ATFACTORY');
    });
  });

  describe('the starport', () => {
    let landed: string[][];
    beforeEach(() => {
      production.addPlayerBuilding(0, 'ATStarport');
      production.addPlayerBuilding(0, 'ATFactory');
      production.update();
      landed = [];
      EventBus.on('starport:landed', ({ units }) => landed.push(units));
    });

    it('brings what is bought together on one ship, beside the factory and whatever the power', () => {
      production.setPowerMultiplier(0, 0.5);
      for (let i = 0; i < 5; i++) production.startProduction(0, 'ATCombatTank', false);
      for (let i = 0; i < 3; i++) {
        expect(production.buyFromStarport(0, 'ATCombatTank')).toBe(true);
        for (let j = 0; j < 50; j++) production.update();
      }
      for (let i = 150; i < GameConstants.FRIGATE_COUNTDOWN; i++) production.update();
      expect(landed).toEqual([['ATCombatTank', 'ATCombatTank', 'ATCombatTank']]);
      expect(production.getQueue(0, false)).toHaveLength(2);
    });

    it('says before one buys when it will be there, also while a ship is still loading', () => {
      const wait = (steps: number) => { for (let i = 0; i < steps; i++) production.update(); };
      for (const [pause, comes] of [[0, 1], [100, 2], [400, 0]]) {
        landed.length = 0;
        if (pause > 0) production.buyFromStarport(0, 'ATCombatTank');
        wait(pause);
        const promised = production.getDeliveryTime(0);
        production.buyFromStarport(0, 'ATCombatTank');
        wait(promised - 1);
        if (comes > 0) expect(landed).toEqual([]);
        else expect(landed.splice(0)).toHaveLength(1); // the first ship did not wait for it
        wait(1);
        expect(landed).toEqual([Array(comes || 1).fill('ATCombatTank')]);
      }
    });

    it('says why it does not sell', () => {
      for (let i = 0; i < GameConstants.STARPORT_MAX_DELIVERY_SINGLE; i++) expect(production.getStarportRefusal(0, 'ATCombatTank')).toBeNull(), production.buyFromStarport(0, 'ATCombatTank');
      expect(production.getStarportRefusal(0, 'ATCombatTank')).toMatch(/Sold out/);
      const credits = harvest.getSolaris(0);
      expect(production.buyFromStarport(0, 'ATCombatTank')).toBe(false);
      expect(harvest.getSolaris(0)).toBe(credits);
      expect(production.getStarportRefusal(1, 'ATCombatTank')).toBe('No starport');
    });

    it('lets out one after the other, leaves, and pays back what is still aboard when the starport falls', () => {
      const out: string[] = [], credits = harvest.getSolaris(0), price = production.getStarportOffers(0).find(({ name }) => name === 'ATCombatTank')!.price;
      EventBus.on('starport:letOut', ({ unit }) => out.push(unit));
      for (let i = 0; i < 3; i++) production.buyFromStarport(0, 'ATCombatTank');
      for (let i = 0; i < GameConstants.FRIGATE_COUNTDOWN + 30; i++) production.update();
      expect(out).toHaveLength(1);
      expect(production.getShips(0)[0].goods).toHaveLength(2);
      production.removePlayerBuilding(0, 'ATStarport');
      production.update();
      expect(production.getShips(0)).toHaveLength(0);
      expect(harvest.getSolaris(0)).toBe(credits - price);
    });

    it('pays back when the starport is gone and the ship finds no place to land', () => {
      const credits = harvest.getSolaris(0);
      production.buyFromStarport(0, 'ATCombatTank');
      production.removePlayerBuilding(0, 'ATStarport');
      for (let i = 0; i < GameConstants.FRIGATE_COUNTDOWN + GameConstants.FRIGATE_TIMEOUT; i++) production.update();
      expect(landed).toEqual([]);
      expect(harvest.getSolaris(0)).toBe(credits);
    });
  });
});
