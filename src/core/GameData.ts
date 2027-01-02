import { markOffered, parseArtIni, type ArtEntry } from '../config/ArtIniParser';
import { parseRules, type GameRules } from '../config/RulesParser';
import { loadConstants, loadSpiceMoundConfig } from '../utils/Constants';
import { buildTypeRegistries, type TypeRegistry } from './TypeRegistry';

/** The same for every battle */
export interface GameData { gameRules: GameRules; artMap: Map<string, ArtEntry>; typeRegistry: TypeRegistry }

/** From the texts of rules.txt and ArtIni.txt */
export function readGameData(rules: string, art: string): GameData {
  const gameRules = parseRules(rules), artMap = parseArtIni(art);
  markOffered(gameRules, artMap);
  loadConstants(gameRules.general);
  loadSpiceMoundConfig(gameRules.spiceMound);
  return { gameRules, artMap, typeRegistry: buildTypeRegistries(gameRules) };
}
