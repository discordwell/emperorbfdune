import { describe, it, expect, beforeEach } from 'vitest';
import { ProductionSystem } from '../../src/simulation/ProductionSystem';
import { describeWithRules, getRealRules, MAIN_FACTIONS } from './rulesOracle';
import { MockHarvestSystem } from './mockHarvestSystem';
import { EventBus } from '../../src/core/EventBus';

describeWithRules('The way up', () => {
  for (const prefix of MAIN_FACTIONS) {
    it(`${prefix} gets from its yard to its palace and its best tank`, () => {
      EventBus.clear();
      const harvest = new MockHarvestSystem();
      harvest.addSolaris(0, 1_000_000);
      const production = new ProductionSystem(getRealRules(), harvest as any);
      production.addPlayerBuilding(0, `${prefix}ConYard`);
      for (const type of ['SmWindtrap', 'Refinery', 'Barracks', 'Factory', 'Hanger', 'Starport', 'Palace']) {
        expect(production.canBuild(0, prefix + type, true), type).toBe(true);
        production.addPlayerBuilding(0, prefix + type);
      }
      expect(production.canBuild(0, { AT: 'ATSonicTank', HK: 'HKDevastator', OR: 'ORDeviator' }[prefix], false)).toBe(true);
    });
  }
});

describeWithRules('What a house with every building can buy', () => {
  const rules = getRealRules();
  let production: ProductionSystem;

  beforeEach(() => {
    EventBus.clear();
    const harvest = new MockHarvestSystem();
    harvest.addSolaris(0, 1_000_000);
    production = new ProductionSystem(rules, harvest as any);
  });

  for (const prefix of MAIN_FACTIONS) {
    describe(prefix, () => {
      beforeEach(() => {
        for (const name of rules.buildings.keys()) {
          if (!name.startsWith(prefix)) continue;
          production.addPlayerBuilding(0, name);
          production.startUpgrade(0, name);
        }
        for (let i = 0; i < 20000; i++) production.update();
      });

      it('sells every unit of the house that has a building to make it, engineers and the heaviest tanks too', () => {
        const refused = [...rules.units.values()]
          .filter(def => def.house === rules.units.get(`${prefix}Scout`)!.house && def.primaryBuilding && def.cost > 0)
          .filter(def => !production.canBuild(0, def.name, false));
        expect(refused.map(def => def.name)).toEqual([]);
        expect(production.canBuild(0, `${prefix}Engineer`, false)).toBe(true);
        expect(production.canBuild(0, { AT: 'ATSonicTank', HK: 'HKDevastator', OR: 'ORDeviator' }[prefix], false)).toBe(true);
        expect(production.canBuild(0, 'MCV', false)).toBe(true);
      });

      it('does not sell generals, frigates and palace weapons', () => {
        const weapon = { AT: 'ATHawkWeapon', HK: 'HKDeathHand', OR: 'ORBeamWeapon' }[prefix];
        for (const name of [`${prefix}General`, 'Frigate', weapon]) {
          expect(rules.units.has(name)).toBe(true);
          expect(production.canBuild(0, name, false)).toBe(false);
        }
      });
    });
  }
});
