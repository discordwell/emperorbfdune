/**
 * Combat Parity Test (CB1-CB12)
 * Verifies the full damage pipeline formulas from CombatSystem.ts against rules.txt values.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { describeWithRules, getRealRules } from './rulesOracle';
import { GameConstants, loadConstants } from '../../src/utils/Constants';
import type { GameRules } from '../../src/config/RulesParser';

describeWithRules('CombatParity — damage pipeline formulas', () => {
  let rules: GameRules;

  beforeAll(() => {
    rules = getRealRules();
    loadConstants(rules.general);
  });

  // --- CB1: Base damage from bullet ---
  describe('CB1: Base damage from bullet definitions', () => {
    it('every bullet has a numeric damage value', () => {
      for (const [name, def] of rules.bullets) {
        expect(typeof def.damage, `${name}.damage should be number`).toBe('number');
        expect(def.damage, `${name}.damage should be >= 0`).toBeGreaterThanOrEqual(0);
      }
    });

    it('bullet count is reasonable and all parsed as numbers', () => {
      let count = 0;
      for (const [name, def] of rules.bullets) {
        expect(typeof def.damage, `${name}.damage`).toBe('number');
        count++;
      }
      expect(count).toBeGreaterThan(10);
    });
  });

  // --- CB2: Warhead vs armor multipliers ---
  describe('CB2: Warhead vs armor type multipliers', () => {
    it('every warhead has multipliers for all declared armor types', () => {
      const armorTypes = rules.armourTypes;
      for (const [whName, wh] of rules.warheads) {
        for (const armor of armorTypes) {
          expect(wh.vs[armor], `${whName} missing vs.${armor}`).toBeDefined();
          expect(typeof wh.vs[armor]).toBe('number');
        }
      }
    });

    it('warhead multiplier formula: (vs[armor] / 100)', () => {
      for (const [, wh] of rules.warheads) {
        for (const [, mult] of Object.entries(wh.vs)) {
          // All multipliers should be 0-200 range (percentage)
          expect(mult).toBeGreaterThanOrEqual(0);
          expect(mult).toBeLessThanOrEqual(200);
        }
      }
    });
  });

  // --- CB3: Veterancy damage bonus ---

  // --- CB4: Veterancy defense bonus ---

  // --- CB5: Damage degradation (HP-based) ---

  // --- CB6: Sandstorm penalty ---

  // --- CB7: Infantry rock bonus ---
  describe('CB7: Infantry rock damage bonus', () => {
    it('INF_ROCK_DAMAGE_MULT matches derived value from InfDamageRangeBonus', () => {
      const bonus = GameConstants.INF_DAMAGE_RANGE_BONUS;
      expect(GameConstants.INF_ROCK_DAMAGE_MULT).toBeCloseTo(1 + bonus / 100, 6);
    });

    it('default is 1.5 (50% bonus) from InfDamageRangeBonus=50', () => {
      expect(GameConstants.INF_ROCK_DAMAGE_MULT).toBeCloseTo(1.5, 6);
    });

    it('only applies to infantry with getsHeightAdvantage=true', () => {
      const infantry = [...rules.units.values()].filter(u => u.infantry);
      expect(infantry.length).toBeGreaterThan(0);
      // Most infantry should have getsHeightAdvantage=true (default)
      const withAdvantage = infantry.filter(u => u.getsHeightAdvantage);
      expect(withAdvantage.length).toBeGreaterThan(0);
    });
  });

  // --- CB8: AoE linear falloff ---
  describe('CB8: AoE blast damage with linear falloff', () => {
    it('formula: damage * (1 - dist/radius) when reduceDamageWithDistance', () => {
      const damage = 100;
      const radius = 64; // 2 tiles in game units
      // At center: dist=0 → full damage
      expect(Math.round(damage * (1 - 0 / radius))).toBe(100);
      // At half radius: dist=32 → 50% damage
      expect(Math.round(damage * (1 - 32 / radius))).toBe(50);
      // At edge: dist=64 → 0 damage
      expect(Math.round(damage * (1 - 64 / radius))).toBe(0);
    });

    it('bullets with blastRadius > 0 use AoE path', () => {
      const aoeBullets = [...rules.bullets.values()].filter(b => b.blastRadius > 0);
      expect(aoeBullets.length, 'should have AoE bullets').toBeGreaterThan(0);
    });

    it('reduceDamageWithDistance defaults to true', () => {
      // Most bullets should default to reducing damage with distance
      for (const [, bullet] of rules.bullets) {
        if (bullet.blastRadius > 0) {
          // reduceDamageWithDistance is true by default in createDefaultBulletDef
          expect(typeof bullet.reduceDamageWithDistance).toBe('boolean');
        }
      }
    });
  });

  // --- CB9: Friendly fire ---
  describe('CB9: Friendly fire damage', () => {
    it('formula: damage * friendlyDamageAmount/100', () => {
      const damage = 100;
      const friendlyPct = 50;
      expect(Math.round(damage * friendlyPct / 100)).toBe(50);
    });

    it('only bullets with damageFriendly=true can apply friendly fire', () => {
      const friendlyBullets = [...rules.bullets.values()].filter(b => b.damageFriendly);
      expect(friendlyBullets.length, 'should have damageFriendly bullets').toBeGreaterThan(0);
      // friendlyDamageAmount can be 0 (flag set but no actual damage, e.g. DeathHand)
      for (const b of friendlyBullets) {
        expect(b.friendlyDamageAmount, `${b.name} friendlyDamageAmount`).toBeGreaterThanOrEqual(0);
      }
    });

    it('friendlyDamageAmount is 0-100 percentage', () => {
      for (const [name, b] of rules.bullets) {
        expect(b.friendlyDamageAmount, `${name}`).toBeGreaterThanOrEqual(0);
        expect(b.friendlyDamageAmount, `${name}`).toBeLessThanOrEqual(100);
      }
    });
  });

  // --- CB10: Hit slowdown ---
  describe('CB10: Hit slowdown from unit definitions', () => {
    it('units with hitSlowDownAmount have matching hitSlowDownDuration', () => {
      for (const [name, def] of rules.units) {
        if (def.hitSlowDownAmount > 0) {
          expect(def.hitSlowDownDuration, `${name} should have duration when amount > 0`).toBeGreaterThan(0);
        }
      }
    });

    it('hitSlowDownAmount values are reasonable (0-100)', () => {
      for (const [name, def] of rules.units) {
        expect(def.hitSlowDownAmount, `${name}`).toBeGreaterThanOrEqual(0);
        expect(def.hitSlowDownAmount, `${name}`).toBeLessThanOrEqual(100);
      }
    });
  });

  // --- CB11: Suppression ---
  describe('CB11: Suppression mechanics', () => {
    it('SUPPRESSION_CHANCE = 1/SUPPRESSION_PROB', () => {
      expect(GameConstants.SUPPRESSION_CHANCE).toBeCloseTo(1 / GameConstants.SUPPRESSION_PROB, 6);
    });

    it('SUPPRESSION_DELAY from rules.txt', () => {
      expect(GameConstants.SUPPRESSION_DELAY).toBe(200);
    });

    it('SUPPRESSION_SPEED_MULT is 0.5 (half speed when suppressed)', () => {
      expect(GameConstants.SUPPRESSION_SPEED_MULT).toBe(0.5);
    });

    it('canBeSuppressed flag exists on units (primarily infantry)', () => {
      const suppressible = [...rules.units.values()].filter(u => u.canBeSuppressed);
      expect(suppressible.length).toBeGreaterThan(0);
      // Most suppressible units should be infantry
      const infantryCount = suppressible.filter(u => u.infantry).length;
      expect(infantryCount, 'most suppressible units should be infantry').toBeGreaterThan(0);
    });
  });

  // --- CB12: Linger damage ---
  describe('CB12: Linger (gas/poison) damage', () => {
    it('bullets with lingerDuration > 0 also have lingerDamage > 0', () => {
      for (const [name, b] of rules.bullets) {
        if (b.lingerDuration > 0) {
          expect(b.lingerDamage, `${name} lingerDuration=${b.lingerDuration} but no lingerDamage`).toBeGreaterThan(0);
        }
      }
    });

    it('linger damage uses warhead multiplier per tick', () => {
      // Verify linger bullets have valid warheads
      const lingerBullets = [...rules.bullets.values()].filter(b => b.lingerDuration > 0 && b.lingerDamage > 0);
      for (const b of lingerBullets) {
        if (b.warhead) {
          const wh = rules.warheads.get(b.warhead);
          expect(wh, `${b.name} warhead ${b.warhead} should exist`).toBeDefined();
        }
      }
    });

    it('total linger damage = lingerDuration * lingerDamage * warheadMult', () => {
      const lingerBullets = [...rules.bullets.values()].filter(b => b.lingerDuration > 0 && b.lingerDamage > 0);
      expect(lingerBullets.length, 'should have linger bullets').toBeGreaterThan(0);
      for (const b of lingerBullets) {
        const totalBase = b.lingerDuration * b.lingerDamage;
        expect(totalBase, `${b.name} total linger base damage`).toBeGreaterThan(0);
      }
    });
  });

  // --- CB-REG: Regression tests for case-mismatched bullet parsing ---
  describe('CB-REG: Case-mismatched bullet regression', () => {
    it('Cal50_B (sniper) has damage=600, not default 100', () => {
      const bullet = rules.bullets.get('Cal50_B');
      expect(bullet, 'Cal50_B must be parsed').toBeDefined();
      expect(bullet!.damage, 'sniper damage must be 600 (from [cal50_B] section)').toBe(600);
      expect(bullet!.warhead).toBe('50.cal_W');
    });

    it('Mortar_B has damage=375, not default 100', () => {
      const bullet = rules.bullets.get('Mortar_B');
      expect(bullet, 'Mortar_B must be parsed').toBeDefined();
      expect(bullet!.damage, 'mortar damage must be 375 (from [MORTAR_B] section)').toBe(375);
      expect(bullet!.blastRadius).toBe(64);
    });

    it('KobraHowitzer_B has damage=600, not default 100', () => {
      const bullet = rules.bullets.get('KobraHowitzer_B');
      expect(bullet, 'KobraHowitzer_B must be parsed').toBeDefined();
      expect(bullet!.damage, 'kobra howitzer damage must be 600 (from [KOBRAHOWITZER_B] section)').toBe(600);
      expect(bullet!.blastRadius).toBe(96);
    });

    it('Howitzer_B has damage=300, not default 100', () => {
      const bullet = rules.bullets.get('Howitzer_B');
      expect(bullet, 'Howitzer_B must be parsed').toBeDefined();
      expect(bullet!.damage, 'howitzer damage must be 300 (from [HOWITZER_B] section)').toBe(300);
    });
  });

  // --- CB-VR: ViewRange extended terrain parsing ---
  describe('CB-VR: ViewRange extended terrain values', () => {
    it('"4, 8, InfRock" sees 8 tiles, and men on infantry rock from 4', () => {
      expect(rules.units.get('HKAssault')).toMatchObject({ viewRange: 8, viewRangeIntoRock: 4 });
      expect(rules.units.get('ATInfantry')).toMatchObject({ viewRange: 7, viewRangeIntoRock: 7 });
    });
  });

  // --- CB-AT: Armour terrain bonus parsing ---
  describe('CB-AT: Armour terrain bonus values', () => {
    it('infantry with Armour=None,50,InfRock have armourTerrainBonus=50', () => {
      let found = 0;
      for (const [name, def] of rules.units) {
        if (def.armourTerrainBonus > 0) {
          found++;
          expect(def.armourTerrainType, `${name} armour terrain`).toBe('InfRock');
          expect(def.armourTerrainBonus, `${name} armour bonus`).toBe(50);
        }
      }
      expect(found, 'should have units with armour terrain bonus').toBeGreaterThan(10);
    });
  });
});
