/** One battle without a picture, started as the page starts it (src/core/Session.ts). */
import { loadGameTexts } from '../../src/campaign/GameTexts';
import { readFileSync } from 'node:fs';
import { parseRules, type GameRules } from '../../src/config/RulesParser';
import { markOffered, parseArtIni } from '../../src/config/ArtIniParser';
import type { DrawnMap } from '../../src/config/DrawnMap';
import { HOUSES, type HouseId } from '../../src/config/skirmish';
import type { BattleSize } from '../../src/config/LargeBattle';
import { loadConstants, loadSpiceMoundConfig } from '../../src/utils/Constants';
import { buildTypeRegistries } from '../../src/core/TypeRegistry';
import { startSession, type BattleSetup, type SessionResources, type SessionSetup } from '../../src/core/Session';
import { EventBus } from '../../src/core/EventBus';
import { CORRECTIONS, RANKS, type Correction } from '../../src/simulation/combat/Damage';
import type { GameContext } from '../../src/core/GameContext';
import type { OpponentConfig, SharedSide } from '../../src/ui/HouseSelect';
import { AudioManager } from './view-stubs';

export interface Skirmish {
  /** The person's house; without one the computer players fight among themselves. */
  person?: string;
  /** What side 0 has where several people play: its person's name, team, colour and place. The other sides have it in `players`. */
  shared?: SharedSide;
  map: string;
  /** One computer player each, e.g. { prefix: 'AT', difficulty: 'hard' }, from player 1 on. */
  players: OpponentConfig[];
  seed: number;
  credits?: number;
  unitCap?: number;
  /** Prefix of the person's side house */
  subhouse?: string;
  victoryCondition?: 'annihilate' | 'conyard';
  size?: BattleSize;
  /** A map out of the editor, in place of one of the game's */
  drawn?: DrawnMap;
  /** The first two players change their start places. */
  swapPlaces?: boolean;
  /** 'empty': no bases and nobody thinks, for tests of orders and weapons. */
  start?: 'bases' | 'empty';
}

export function setupOf({ person, map, players, seed, credits = 5000, unitCap = 200, subhouse, victoryCondition = 'annihilate', size, swapPlaces, shared, drawn }: Skirmish): BattleSetup {
  const nameOf = (prefix: string) => HOUSES[prefix as HouseId]?.name ?? prefix;
  const prefix = person ?? players[0].prefix, enemyPrefix = players[person ? 0 : 1]?.prefix ?? prefix;
  return {
    house: {
      id: prefix.toLowerCase(), name: nameOf(prefix), prefix, enemyPrefix, enemyName: nameOf(enemyPrefix),
      difficulty: (shared ? players.find(one => one.person === undefined) : players[0])?.difficulty ?? 'normal', gameMode: person ? 'skirmish' : 'observer', opponents: players,
      skirmishOptions: { startingCredits: credits, unitCap, victoryCondition, ...size && { size } },
      subhouse: subhouse ? { prefix: subhouse, name: subhouse } : undefined,
      startPlace: swapPlaces ? 2 : undefined,
      ...shared,
    },
    mapId: map, seed, battle: null, drawn,
  };
}

let resources: SessionResources | null = null;

/** The game's data, as every battle in Node needs it. */
export function resourcesOf(root: string): SessionResources {
  return resources ??= readResources(root);
}

function readResources(root: string): SessionResources {
  installBrowserStandIns(root);
  const read = (file: string) => readFileSync(`${root}/extracted/MODEL0001/${file}`, 'latin1');
  const gameRules = parseRules(read('rules.txt')), artMap = parseArtIni(read('ArtIni.txt'));
  markOffered(gameRules, artMap);
  tryCorrections(gameRules);
  loadConstants(gameRules.general);
  loadSpiceMoundConfig(gameRules.spiceMound);
  return { gameRules, artMap, typeRegistry: buildTypeRegistries(gameRules), audioManager: new AudioManager(), renderer: null!, engine: process.env.ENGINE === 'old' ? 'old' : 'rust' };
}

export async function startBattle(root: string, setup: SessionSetup): Promise<GameContext> {
  EventBus.clear(); // of the battle before
  const resources = resourcesOf(root);
  await loadGameTexts(); // as src/index.ts does: marks and messages with names are part of a saved mission
  return startSession(resources, setup, () => {});
}

export function createBattle(root: string, { start, ...skirmish }: Skirmish): Promise<GameContext> {
  return startBattle(root, { ...setupOf(skirmish), savedGame: null, start });
}

/** Other numbers than those in Damage.ts, for one battle: what is named takes the place of the entry there. */
export interface Setting { units?: Record<string, Correction>; ranks?: Partial<typeof RANKS> }

const PARTS = { damage: 0, blast: 0, reach: 0, pause: 0 } satisfies Required<Correction>;

/** Takes the `Setting` in the environment variable BATTLE_CORRECTIONS and refuses names that nothing answers to, there and in Damage.ts. */
function tryCorrections(rules: GameRules): void {
  const { units = {}, ranks = {}, ...rest }: Setting = JSON.parse(process.env.BATTLE_CORRECTIONS || '{}');
  Object.assign(CORRECTIONS, units);
  const unknown = [
    ...Object.keys(rest), ...Object.keys(ranks).filter(key => !(key in RANKS)),
    ...Object.keys(CORRECTIONS).filter(name => !rules.turrets.has(name) && !(rules.units.get(name) ?? rules.buildings.get(name))?.turretAttach),
    ...Object.values(CORRECTIONS).flatMap(entry => Object.keys(entry).filter(key => !(key in PARTS))),
  ];
  if (unknown.length > 0) throw new Error(`Corrections: nothing armed and no number is called ${unknown.join(', ')}`);
  Object.assign(RANKS, ranks);
}

/** Advance one simulation step (40 ms of game time). */
export function step(ctx: GameContext): void {
  (ctx.game as unknown as { tick(): void }).tick();
}

function installBrowserStandIns(root: string): void {
  const g = globalThis as any;
  const element: any = new Proxy(function () {}, {
    get: (_t, key) => key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : element,
    apply: () => element, set: () => true,
  });
  g.document = {
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    createElement: () => element, addEventListener() {}, body: element, activeElement: null,
  };
  g.window = { addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 720 };
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  g.requestAnimationFrame = () => 0;
  g.fetch = async (url: string) => {
    try {
      return new Response(readFileSync(root + decodeURIComponent(url)));
    } catch {
      return new Response(null, { status: 404 });
    }
  };
  if (!process.env.BATTLE_LOG) console.log = console.warn = () => {};
}
