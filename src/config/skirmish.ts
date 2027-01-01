import type { BattleSetup } from '../core/Session';
import type { Difficulty, SharedSide } from '../ui/HouseSelect';
import { GameConstants } from '../utils/Constants';
import { getSkirmishMaps, type MapManifest } from './MapLoader';
import { isShared, sidesOf } from './sides';

/**
 * What is chosen for a skirmish. It is remembered for the next time, and it is the page's address while the battle
 * runs, so that "again" is a reload and a script can start any battle:
 *   /?skirmish=AT&side=FR&map=M1&enemies=HK:hard,OR:easy&money=5000&units=50&win=conyard&place=2&seed=7
 * Everything but `skirmish` may be left out. `strength=easy` stands for all enemies that have none of their own.
 * Several people: `people=Anna,Ben` lead the first sides, `teams=1,1,2` makes allies, `colours=` and `places=` are lists for
 * all sides too, `enemies=HK:hard:FR` names a side house as well, and `sit=1` says at which side this screen sits.
 * Shorter, for tests: /?skirmish=AT,M29,HK:hard,OR names the house, the map and the enemies; without the house one watches.
 */
export interface Skirmish {
  house: HouseId;
  side: SideId | '';
  map: string;
  /** The other sides: computers, and people where `people` has more than one. */
  enemies: { house: HouseId; strength: Difficulty; side?: SideId }[];
  money: number;
  units: number;
  win: 'annihilate' | 'conyard';
  /** Number of the starting place on the map, from 1; 0 for any. */
  place: number;
  /** The player only watches: the first of the enemies takes the first place. */
  watch: boolean;
  seed: number;
  /** Several people: what they are called; they lead the first sides. */
  people?: string[];
  /** For each side, from the first on; 0 or left out: an enemy of all, the colour of the house, any place. Colours are counted from 1. */
  teams?: number[];
  colours?: number[];
  places?: number[];
}

export type HouseId = 'AT' | 'HK' | 'OR';
export type SideId = 'FR' | 'IM' | 'GU' | 'IX' | 'TL';

export const HOUSES: Record<HouseId, { name: string; planet: string; strengths: string[] }> = {
  AT: { name: 'Atreides', planet: 'Caladan', strengths: ['Loyal infantry', 'Long range', 'Sonic tanks'] },
  HK: { name: 'Harkonnen', planet: 'Giedi Prime', strengths: ['Heavy armour', 'Fire and missiles', 'Slow and strong'] },
  OR: { name: 'Ordos', planet: 'Draconis IV', strengths: ['Fast hovercraft', 'Gas and mind control', 'Shields that mend'] },
};
export const HOUSE_IDS = Object.keys(HOUSES) as HouseId[];

/** What each side house brings, from the units of rules.txt. */
export const SIDES: Record<SideId, { name: string; brings: string }> = {
  FR: { name: 'Fremen', brings: 'Hidden warriors, worm riders' },
  IM: { name: 'Sardaukar', brings: 'Elite heavy infantry' },
  GU: { name: 'Guild', brings: 'NIAB tank, Maker' },
  IX: { name: 'Ix', brings: 'Infiltrator, Projector' },
  TL: { name: 'Tleilaxu', brings: 'Contaminator, Leech' },
};
export const SIDE_IDS = Object.keys(SIDES) as SideId[];

export const STRENGTHS: { id: Difficulty; name: string }[] = [
  { id: 'easy', name: 'Easy' }, { id: 'normal', name: 'Normal' }, { id: 'hard', name: 'Hard' },
];

/** What the strength of the enemies does to the player's prices. They go by the first enemy. */
export function pricesAgainst([first, ...others]: Difficulty[]): string {
  const percent = GameConstants.EASY_BUILD_COST;
  const pays = first === 'easy' ? `you pay ${percent === 50 ? 'half' : `${percent}%`} for units and the first buildings` : 'you pay full prices';
  return others.some(one => one !== first) ? `Enemy 1 sets your prices: ${pays}` : `${STRENGTHS.find(one => one.id === first)!.name}: ${pays}`;
}

/** How many computers find a place on a map for so many players: who only watches takes none. */
export const mostComputers = ({ watch }: Pick<Skirmish, 'watch'>, players: number): number => players - (watch ? 0 : 1);

/** Why it cannot begin yet, or empty. */
export const whatIsMissingFor = ({ watch, enemies }: Pick<Skirmish, 'watch' | 'enemies'>): string => watch && enemies.length < 2 ? 'Needs two players' : '';

export const MONEY = [3000, 5000, 10000, 20000, 30000];
/** What a battle takes where no spice brings in more. */
export const MONEY_WITHOUT_SPICE = 20000;
export const UNIT_LIMITS = [25, 50, 100, 999];

/** The names that the original's own list shows; the map files are called "KOTH1" and "_JF_S_2-4p". */
const MAP_NAMES: Record<string, string> = {
  M1: 'Koth Crater', M2: 'Cradle Basin', M3: 'Knife Fight', M6: 'Sandy Pass', M8: 'Focal Point',
  M11: 'Ruins of Calea Berm', M12: 'Samapa', M13: 'Worm Garden', M14: 'Spice Bowl', M15: 'Crunch',
  M16: 'Divided Country', M17: 'Sihaya', M18: 'Mohan Desert', M19: 'Crag March', M21: 'Patchwork Mesa',
  M22: 'Canyon Channel', M24: 'Arged Desert', M25: 'Aprit Chard', M26: "S'Tan Cliffs", M28: 'To Nimila',
  M29: 'Fishers Plain', M30: "Da'Ja Sada", M31: 'Broken Plain', M41: 'Triskele', M42: 'Twin Capital',
  M43: 'Besieged', M44: 'Street Fight', M45: 'Giedi Prime: Oil Field', M46: 'Giedi Prime: Three Bridges',
  M47: 'Caladan: Peninsula', M48: 'Caladan: River Delta', M50: 'Draconis: Plain', M51: 'Draconis: Coastline',
  M56: 'Temple Valley',
};

export interface SkirmishMap { id: string; name: string; width: number; height: number; players: number; places: number[][] }

export function skirmishMaps(manifest: MapManifest): SkirmishMap[] {
  return getSkirmishMaps(manifest)
    .map(([id, entry]) => ({
      id, name: MAP_NAMES[id] ?? entry.name, width: entry.w, height: entry.h,
      players: Math.max(2, entry.spawnPoints?.length ?? 2), places: entry.spawnPoints ?? [],
    }))
    .sort((a, b) => a.players - b.players || a.name.localeCompare(b.name));
}

export const mapName = (id: string): string => MAP_NAMES[id] ?? id;

const FIRST: Skirmish = {
  house: 'AT', side: 'FR', map: 'M1', enemies: [{ house: 'HK', strength: 'normal' }],
  money: 5000, units: 50, win: 'annihilate', place: 0, watch: false, seed: 0,
};

const isHouse = (id: string): id is HouseId => Object.hasOwn(HOUSES, id);
const isSide = (id: string): id is SideId => Object.hasOwn(SIDES, id);
const isStrength = (id: string): id is Difficulty => STRENGTHS.some(s => s.id === id);

/** The battle that an address asks for, or null. */
export function askedSkirmish(query: string): Skirmish | null {
  const asked = new URLSearchParams(query);
  const [house, map, ...others] = asked.get('skirmish')?.split(',') ?? [];
  if (house === undefined) return null;
  if (map) asked.set('map', map);
  if (others.length) asked.set('enemies', others.join(','));
  if (map && !house) asked.set('watch', '1');
  return read(house.toUpperCase(), asked);
}

function read(house: string, asked: URLSearchParams): Skirmish {
  const number = (name: string, otherwise: number): number => {
    const value = Number(asked.get(name));
    return asked.has(name) && Number.isFinite(value) && value >= 0 ? Math.floor(value) : otherwise;
  };
  const side = asked.get('side')?.toUpperCase() ?? '';
  const all = asked.get('strength') ?? '';
  const strength = isStrength(all) ? all : 'normal';
  const enemies = (asked.get('enemies') ?? '').split(',').flatMap(one => {
    const [id, own = '', ally = ''] = one.split(':');
    const enemy = id.toUpperCase(), friend = ally.toUpperCase();
    return isHouse(enemy) ? [{ house: enemy, strength: isStrength(own) ? own : strength, ...isSide(friend) ? { side: friend } : {} }] : [];
  });
  const mine = isHouse(house) ? house : FIRST.house, list = (name: string): string[] | undefined => asked.get(name)?.split(',');
  const numbers = (name: string): number[] | undefined => list(name)?.map(one => Math.max(0, Math.floor(Number(one)) || 0));
  return {
    house: mine, side: isSide(side) ? side : '', map: asked.get('map')?.toUpperCase() ?? FIRST.map,
    enemies: enemies.length ? enemies : [{ house: mine === 'HK' ? 'AT' : 'HK', strength }],
    money: number('money', FIRST.money), units: number('units', FIRST.units),
    win: asked.get('win') === 'conyard' ? 'conyard' : 'annihilate',
    place: number('place', 0), watch: asked.has('watch'), seed: number('seed', 0),
    people: list('people'), teams: numbers('teams'), colours: numbers('colours'), places: numbers('places'),
  };
}

const LISTS = ['people', 'teams', 'colours', 'places'] as const;

/** Which side sits at this screen, if the address says so. */
export function askedSeat(query: string): number | null {
  const seat = new URLSearchParams(query).get('sit');
  return seat === null ? null : Math.max(0, Math.floor(Number(seat)) || 0);
}

export function skirmishAddress(battle: Skirmish, seat = 0): string {
  const query = new URLSearchParams({ skirmish: battle.house });
  if (battle.side) query.set('side', battle.side);
  query.set('map', battle.map);
  query.set('enemies', battle.enemies.map(enemy => `${enemy.house}:${enemy.strength}${enemy.side ? `:${enemy.side}` : ''}`).join(','));
  query.set('money', String(battle.money));
  query.set('units', String(battle.units));
  if (battle.win === 'conyard') query.set('win', 'conyard');
  if (battle.place) query.set('place', String(battle.place));
  if (battle.watch) query.set('watch', '1');
  if (battle.seed) query.set('seed', String(battle.seed));
  for (const name of LISTS) if (battle[name]?.length) query.set(name, battle[name].join(','));
  if (seat) query.set('sit', String(seat));
  return `/?${query.toString().replaceAll('%3A', ':').replaceAll('%2C', ',')}`;
}

const REMEMBERED = 'ebfd_skirmish';

export function rememberedSkirmish(): Skirmish {
  return askedSkirmish((localStorage.getItem(REMEMBERED) ?? '').slice(1)) ?? structuredClone(FIRST);
}

export function rememberSkirmish(battle: Skirmish): void {
  localStorage.setItem(REMEMBERED, skirmishAddress(battle));
}

/** As the game itself wants it. Each battle without a seed of its own is a new one. */
export function skirmishSetup(battle: Skirmish): BattleSetup {
  // Prices go by the first computer
  const first = battle.enemies.slice((battle.people?.length ?? 1) - 1)[0] ?? { house: battle.enemies[0].house, strength: 'normal' };
  const shared = (side: number): SharedSide => {
    const colour = battle.colours?.[side];
    return { person: battle.people?.[side], team: battle.teams?.[side] || undefined, colour: colour ? colour - 1 : undefined, startPlace: battle.places?.[side] || undefined };
  };
  return {
    house: {
      id: battle.house.toLowerCase(), name: HOUSES[battle.house].name, prefix: battle.house,
      enemyPrefix: first.house, enemyName: HOUSES[first.house].name,
      subhouse: battle.side ? { prefix: battle.side, name: SIDES[battle.side].name } : undefined,
      difficulty: first.strength,
      gameMode: battle.watch ? 'observer' : 'skirmish',
      skirmishOptions: { startingCredits: battle.money, unitCap: battle.units, victoryCondition: battle.win },
      opponents: battle.enemies.map((enemy, i) => ({ prefix: enemy.house, difficulty: enemy.strength, ...enemy.side ? { subhouse: enemy.side } : {}, ...shared(i + 1) })),
      ...shared(0),
      startPlace: battle.watch ? 0 : battle.places?.[0] || battle.place,
    },
    mapId: battle.map, seed: battle.seed || 1 + Math.floor(Math.random() * 1e6), battle: null,
  };
}

/** And back, for the address of a battle that runs. */
export function skirmishOf({ house, mapId, seed }: BattleSetup): Skirmish {
  const options = house.skirmishOptions, sides = sidesOf(house), together = isShared(sides);
  const list = <T>(of: (side: SharedSide) => T): T[] | undefined => (together ? sides.map(of) : undefined);
  return {
    house: house.prefix as HouseId, side: (house.subhouse?.prefix ?? '') as SideId | '', map: mapId,
    enemies: (house.opponents ?? []).map(one => ({ house: one.prefix as HouseId, strength: one.difficulty, ...together && one.subhouse ? { side: one.subhouse as SideId } : {} })),
    money: options?.startingCredits ?? FIRST.money, units: options?.unitCap ?? FIRST.units, win: options?.victoryCondition ?? FIRST.win,
    place: house.startPlace ?? 0, watch: house.gameMode === 'observer', seed,
    people: together ? sides.flatMap(({ person }) => (person === undefined ? [] : [person.replaceAll(',', ' ')])) : undefined,
    teams: list(({ team }) => team ?? 0), colours: list(({ colour }) => (colour === undefined ? 0 : colour + 1)), places: list(({ startPlace }) => startPlace ?? 0),
  };
}
