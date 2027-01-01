import fs from 'fs';
import path from 'path';
import { expect, it } from 'vitest';
import { describeWithRules, getRealRules, MAIN_FACTIONS, RULES_PATH } from './rulesOracle';
import { markOffered, parseArtIni } from '../../src/config/ArtIniParser';
import { ProductionSystem } from '../../src/simulation/ProductionSystem';

/**
 * TechLevel was compared with what the player owned. No upgrade gives more than 4, so in a skirmish
 * the Hangar (5), Starport (7) and Palace (8) could never be built, whatever one had paid for.
 */
describeWithRules('What a house can build in the end', () => {
  const rules = getRealRules();

  function buildEverything(prefix: string, missionTech?: number): Set<string> {
    const production = new ProductionSystem(rules, { getSolaris: () => 1e6, spendSolaris: () => true, addSolaris: () => {} } as any);
    if (missionTech !== undefined) production.setTechLevel(0, missionTech);
    const built = new Set([`${prefix}ConYard`]);
    production.addPlayerBuilding(0, `${prefix}ConYard`);
    for (let round = 0; round < 12; round++) {
      for (const [name, def] of rules.buildings) {
        if (!name.startsWith(prefix) || def.cost <= 0) continue;
        if (built.has(name)) production.startUpgrade(0, name);
        else if (production.canBuild(0, name, true)) { production.addPlayerBuilding(0, name); built.add(name); }
      }
      for (let i = 0; i < 20000; i++) production.update();
    }
    return built;
  }

  // The side bar sold one for 1000, ready in the same second: rules.txt names nothing that makes it, and no time
  it('no second Construction Yard from a button', () => {
    markOffered(rules, parseArtIni(fs.readFileSync(path.join(path.dirname(RULES_PATH), 'ArtIni.txt'), 'latin1')));
    for (const prefix of MAIN_FACTIONS) expect([...buildEverything(prefix)].filter(name => name.endsWith('ConYard'))).toEqual([`${prefix}ConYard`]);
    expect([...rules.buildings.values()].filter(def => def.name.endsWith('ConYard') && def.offered)).toEqual([]);
  });

  for (const prefix of MAIN_FACTIONS) {
    it(`${prefix} reaches its Palace in a skirmish`, () => {
      expect([...buildEverything(prefix)]).toEqual(expect.arrayContaining([`${prefix}Hanger`, `${prefix}Starport`, `${prefix}Palace`]));
    });

    it(`${prefix} gets no Hangar in a mission of tech 4`, () => {
      expect([...buildEverything(prefix, 4)]).not.toContain(`${prefix}Hanger`);
    });
  }
});
