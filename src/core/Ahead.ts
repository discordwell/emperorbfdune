/**
 * What the first picture of a battle needs begins to come as soon as somebody knows which battle it will be: from the address
 * before the game's texts are read, and in the menu while the player still chooses. So the ground is made, the models of
 * the first base stand ready and the worker of the rules has the map when the battle is set up. Whatever was not expected is
 * loaded then, as ever.
 */
import type { WebGLRenderer } from 'three';
import { expectMap, loadMap } from '../config/MapLoader';
import { isOwnMap } from '../config/ownMaps';
import { sidesOf } from '../config/sides';
import type { Skirmish } from '../config/skirmish';
import { dropGrounds } from '../import/files';
import { expectGround } from '../rendering/Ground';
import { expectModels, loadModel } from '../rendering/original/OriginalModel';
import { translateAhead } from '../rendering/translateAhead';
import { filesOf } from '../rendering/UnitRenderer';
import { pause } from '../utils/Later';
import { typesAtStart } from './FreshGameSpawn';
import type { GameData } from './GameData';
import type { HouseChoice } from '../ui/HouseSelect';

export interface Likely {
  mapId: string;
  /** Whose first bases will be seen; none in a mission, which has an army of its own */
  houses: readonly string[];
}

/** Who only watches sees the bases of all. */
export const likelySkirmish = ({ map, house, watch, enemies }: Pick<Skirmish, 'map' | 'house' | 'watch' | 'enemies'>): Likely => ({ mapId: map, houses: watch ? enemies.map(enemy => enemy.house) : [house] });
export const housesSeen = (house: HouseChoice, seat = 0): string[] =>
  house.gameMode === 'observer' ? sidesOf(house).slice(1).map(({ prefix }) => prefix) : [sidesOf(house)[seat]?.prefix ?? house.prefix];

let map = '', data: GameData | null = null;
let tellRules: (mapId: string) => void = () => {};
/** Until the texts are read nobody knows the names of their models. */
const houses = new Set<string>(), asked = new Set<string>();
let models: Promise<void> = Promise.resolve();

/** `tell`: the worker of the rules reads the map too. */
export function expectWith(tell: (mapId: string) => void): void { tellRules = tell; }

let card: WebGLRenderer | null = null;
export function expectOn(renderer: WebGLRenderer, isHurried: boolean): void {
  card = renderer;
  if (map) void translate(isHurried);
}

async function translate(isHurried: boolean): Promise<void> {
  if (!isHurried) await pause();
  if (card) translateAhead(card);
}

/** `isHurried`: nothing else is going on, as while a battle is loaded. Otherwise the work is done in pauses between two pictures. */
export function expectBattle(next: Likely, isHurried = false): void {
  clearTimeout(timer);
  if (next.mapId !== map) {
    map = next.mapId;
    dropGrounds();
    // A map that the player has drawn comes with the battle
    if (!isOwnMap(map)) {
      expectMap(map);
      tellRules(map);
      void makeGround(map, isHurried);
    }
    void translate(isHurried);
  }
  for (const house of next.houses) houses.add(house);
  makeModels(isHurried);
}

/** ms in which a player who goes through a list in the menu takes the next one */
const CALM = 250;
let timer: ReturnType<typeof setTimeout> | undefined;
/** What is chosen in the menu now: it may be something else in a moment. */
export function expectSoon(next: Likely): void {
  clearTimeout(timer);
  timer = setTimeout(() => expectBattle(next), CALM);
}

/** From the texts of the rules */
export function expectFrom(read: GameData, isHurried: boolean): void {
  data = read;
  makeModels(isHurried);
}

async function makeGround(mapId: string, isHurried: boolean): Promise<void> {
  const read = await loadMap(mapId);
  // The player has chosen another one meanwhile
  if (read && mapId === map) await expectGround(mapId, read.width, read.height, isHurried ? undefined : pause);
}

function makeModels(isHurried: boolean): void {
  if (!data) return;
  const { gameRules, artMap } = data;
  const types = [...houses].filter(house => !asked.has(house)).flatMap(house => { asked.add(house); return typesAtStart(gameRules, house); });
  const wanted = [...new Set(types.flatMap(name => artMap.get(name)?.xaf ?? []))].map(xaf => filesOf(xaf, 'h0'));
  if (wanted.length === 0) return;
  void expectModels(wanted);
  // Who asks for one of them in the battle hears of its fault
  const make = (files: string[]): Promise<unknown> => loadModel(...files).catch(() => null);
  models = models.then(async () => {
    if (isHurried) await Promise.all(wanted.map(make));
    else for (const files of wanted) { await pause(); await make(files); }
  });
}
