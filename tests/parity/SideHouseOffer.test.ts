import fs from 'fs';
import path from 'path';
import { expect, it } from 'vitest';
import { describeWithRules, loadRawRulesText, MAIN_FACTIONS, RULES_PATH } from './rulesOracle';
import { parseRules } from '../../src/config/RulesParser';
import { markOffered, parseArtIni } from '../../src/config/ArtIniParser';
import { ProductionSystem } from '../../src/simulation/ProductionSystem';

/** All that a side house brings into a match: one building and what it makes. */
const SIDE_HOUSES: Record<string, string[]> = {
  FR: ['FRCamp', 'FRFremen', 'FRADVFremen'],
  IM: ['IMBarracks', 'IMSardaukar', 'IMADVSardaukar'],
  IX: ['IXResCentre', 'IXInfiltrator', 'IXProjector'],
  TL: ['TLFleshVat', 'TLContaminator', 'TLLeech'],
  GU: ['GUPalace', 'GUMaker', 'GUNIABTank'],
};

/**
 * With a side house its mission buildings and scenery came into the build panel, and the computer
 * could buy them too: a second Windtrap, Refinery and Wall from Ix, a Monument from the Sardaukar.
 */
describeWithRules('What a side house adds', () => {
  const rules = parseRules(loadRawRulesText());
  markOffered(rules, parseArtIni(fs.readFileSync(path.join(path.dirname(RULES_PATH), 'ArtIni.txt'), 'latin1')));

  /** Everything one can ever buy that starts with the prefix, with a full base and all upgrades. */
  function onSale(player: number, house: string, side: string): string[] {
    const production = new ProductionSystem(rules, { getSolaris: () => 1e6, spendSolaris: () => true, addSolaris: () => {} } as any);
    production.setDifficulty(player, 'normal');
    for (const [name, def] of rules.buildings) {
      if (name === `${house}ConYard` || ((name.startsWith(house) || name === SIDE_HOUSES[side][0]) && def.offered)) {
        production.addPlayerBuilding(player, name);
        production.startUpgrade(player, name);
      }
    }
    for (let i = 0; i < 200000 && production.getUpgradeProgress(player); i++) production.update();
    return [
      ...[...rules.buildings.keys()].filter((name) => production.canBuild(player, name, true)),
      ...[...rules.units.keys()].filter((name) => production.canBuild(player, name, false)),
    ].filter((name) => name.startsWith(side));
  }

  for (const house of MAIN_FACTIONS) {
    for (const side of Object.keys(SIDE_HOUSES)) {
      it(`${house} with ${side}: one building and its units, for player and computer`, () => {
        expect(onSale(0, house, side).sort()).toEqual([...SIDE_HOUSES[side]].sort());
        expect(onSale(1, house, side).sort()).toEqual([...SIDE_HOUSES[side]].sort());
      });
    }
  }
});
