import { BONUS_UNTIL, SKILLS } from '../ai/Skill';
import type { BattleSetup } from '../core/Session';
import type { Difficulty, SharedSide } from '../ui/HouseSelect';
import { GameConstants } from '../utils/Constants';
import { hasSpice, whatMapNeeds, unpackMap, type DrawnMap } from './DrawnMap';
import { LARGE_GROUND, LARGE_LIMITS, LARGE_MONEY, roomForSides, type BattleSize } from './LargeBattle';
import { getSkirmishMaps, type MapManifest, type MapManifestEntry } from './MapLoader';
import { isOwnMap, ownMap, ownMaps } from './ownMaps';
import { isShared, sidesOf } from './sides';

/**
 * What is chosen for a skirmish. It is remembered for the next time, and it is the page's address while the battle
 * runs, so that "again" is a reload and a script can start any battle:
 *   /?skirmish=AT&side=FR&map=M1&enemies=HK:hard,OR:easy&money=5000&units=50&win=conyard&place=2&seed=7
 *   /?skirmish=AT&map=M29&enemies=HK,OR,AT&size=large        armies of up to a thousand, see LargeBattle.ts
 * Everything but `skirmish` may be left out. `strength=easy` stands for all enemies that have none of their own.
 * Several people: `people=Anna,Ben` lead the first sides, `teams=1,1,2` makes allies, `colours=` and `places=` are lists for
 * all sides too, `enemies=HK:hard:FR` names a side house as well, and `sit=1` says at which side this screen sits.
 * Shorter, for tests: /?skirmish=AT,M29,HK:hard,OR names the house, the map and the enemies; without the house one watches.
 */
export interface Skirmish {
  house: HouseId;
  side: SideId | '';
  map: string;
  size: BattleSize;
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

/** What the strength of the enemies does to the player's prices, which go by the first enemy, and what Hard gets for nothing. */
export function pricesAgainst([first, ...others]: Difficulty[]): string {
  const percent = GameConstants.EASY_BUILD_COST;
  const pays = first === 'easy' ? `you pay ${percent === 50 ? 'half' : `${percent}%`} for units and the first buildings` : 'you pay full prices';
  const isMixed = others.some(one => one !== first), gift = [first, ...others].includes('hard') ? `. ${isMixed ? 'Hard' : 'He'} gets $${SKILLS.hard.bonus} a minute on top until ${BONUS_UNTIL}:00` : '';
  return (isMixed ? `Enemy 1 sets your prices: ${pays}` : `${STRENGTHS.find(one => one.id === first)!.name}: ${pays}`) + gift;
}

/** How many computers find a place on a map for so many players: who only watches takes none. */
export const mostComputers = ({ watch }: Pick<Skirmish, 'watch'>, players: number): number => players - (watch ? 0 : 1);

/** Why it cannot begin yet, or empty. */
export const whatIsMissingFor = ({ watch, enemies }: Pick<Skirmish, 'watch' | 'enemies'>, map?: Pick<SkirmishMap, 'drawn'>): string =>
  (map?.drawn && whatMapNeeds(unpackMap(map.drawn))) || (watch && enemies.length < 2 ? 'Needs two players' : '');

export const MONEY: Record<BattleSize, number[]> = { usual: [3000, 5000, 10000, 20000, 30000], large: LARGE_MONEY };
/** What a battle takes where no spice brings in more. */
export const MONEY_WITHOUT_SPICE = 20000;
export const UNIT_LIMITS: Record<BattleSize, number[]> = { usual: [25, 50, 100, 999], large: LARGE_LIMITS };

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

export interface SkirmishMap { id: string; name: string; width: number; height: number; players: number; places: number[][]; /** The player's own */ drawn?: DrawnMap }

export function skirmishMaps(manifest: MapManifest, size: BattleSize = 'usual'): SkirmishMap[] {
  const more = size === 'large' ? LARGE_GROUND.flatMap(id => manifest[id] ? [[id, manifest[id]] as [string, MapManifestEntry]] : []) : [];
  return [...getSkirmishMaps(manifest), ...more]
    .map(([id, entry]) => ({
      id, name: MAP_NAMES[id] ?? entry.name, width: entry.w, height: entry.h,
      players: Math.max(2, entry.spawnPoints?.length ?? 2), places: entry.spawnPoints ?? [],
    }))
    .sort((a, b) => a.players - b.players || a.name.localeCompare(b.name));
}

/** How many may fight there: one for each place, and in a large battle no more than the map has room for */
export const playersOn = (map: SkirmishMap, { size, units }: Pick<Skirmish, 'size' | 'units'>): number =>
  size === 'large' ? Math.min(map.players, roomForSides(map, units)) : map.players;

/** What the player has drawn, the newest first */
export const ownSkirmishMaps = (): SkirmishMap[] => ownMaps().reverse()
  .map(drawn => ({ id: drawn.id, name: drawn.name, width: drawn.width, height: drawn.height, players: Math.max(2, drawn.places.length), places: drawn.places, drawn }));

export const mapName = (id: string): string => MAP_NAMES[id] ?? id;

const FIRST: Skirmish = {
  house: 'AT', side: 'FR', map: 'M1', size: 'usual', enemies: [{ house: 'HK', strength: 'normal' }],
  money: 5000, units: 50, win: 'annihilate', place: 0, watch: false, seed: 0,
};
/** What a size begins with, until the player chooses otherwise */
export const USUAL_CHOICE: Record<BattleSize, { money: number; units: number }> = {
  usual: { money: FIRST.money, units: FIRST.units }, large: { money: 30000, units: 1000 },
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
  const mine = isHouse(house) ? house : FIRST.house, size = asked.get('size') === 'large' ? 'large' : 'usual', first = USUAL_CHOICE[size];
  const list = (name: string): string[] | undefined => asked.get(name)?.split(',');
  const numbers = (name: string): number[] | undefined => list(name)?.map(one => Math.max(0, Math.floor(Number(one)) || 0));
  return {
    house: mine, side: isSide(side) ? side : '', map: asked.get('map')?.toUpperCase() ?? FIRST.map, size,
    enemies: enemies.length ? enemies : [{ house: mine === 'HK' ? 'AT' : 'HK', strength }],
    money: number('money', first.money), units: number('units', first.units),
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
  if (battle.size === 'large') query.set('size', 'large');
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
const FIRST_LARGE: Skirmish = {
  ...FIRST, size: 'large', map: 'M29', ...USUAL_CHOICE.large,
  enemies: [{ house: 'HK', strength: 'normal' }, { house: 'OR', strength: 'normal' }, { house: 'AT', strength: 'normal' }],
};

/** The last one that was fought here, if any */
export const lastSkirmish = (size?: BattleSize): Skirmish | null => askedSkirmish((localStorage.getItem(size ? `${REMEMBERED}_${size}` : REMEMBERED) ?? '').slice(1));

/** The last one, or the last one of a size. A phone begins with the smallest of the large ones. */
export function rememberedSkirmish(size?: BattleSize, isPhone = false): Skirmish {
  return lastSkirmish(size) ?? structuredClone(size !== 'large' ? FIRST : isPhone ? { ...FIRST_LARGE, units: LARGE_LIMITS[0] } : FIRST_LARGE);
}

export function rememberSkirmish(battle: Skirmish): void {
  for (const key of [REMEMBERED, `${REMEMBERED}_${battle.size}`]) localStorage.setItem(key, skirmishAddress(battle));
}

/** A battle to try a drawn map: as the last one was set up, and at first against one enemy on Easy. */
export function trialOf(map: DrawnMap): Skirmish {
  const last: Skirmish = localStorage.getItem(REMEMBERED) ? rememberedSkirmish() : { ...FIRST, enemies: [{ house: 'HK', strength: 'easy' }] };
  // Whoever draws three starts wants to see all three used: the houses that are not there yet come first
  const foes = last.enemies.slice(0, map.places.length - 1), kinds = HOUSE_IDS.filter(house => house !== last.house);
  while (foes.length < map.places.length - 1) foes.push({ house: kinds.find(house => !foes.some(foe => foe.house === house)) ?? kinds[foes.length % kinds.length], strength: foes[0]?.strength ?? 'easy' });
  return {
    ...last, map: map.id, place: 1, watch: false, seed: 0, enemies: foes,
    money: hasSpice(unpackMap(map).tiles) ? last.money : Math.max(last.money, MONEY_WITHOUT_SPICE),
  };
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
      skirmishOptions: { startingCredits: battle.money, unitCap: battle.units, victoryCondition: battle.win, ...battle.size === 'large' && { size: battle.size } },
      opponents: battle.enemies.map((enemy, i) => ({ prefix: enemy.house, difficulty: enemy.strength, ...enemy.side ? { subhouse: enemy.side } : {}, ...shared(i + 1) })),
      ...shared(0),
      startPlace: battle.watch ? 0 : battle.places?.[0] || battle.place,
    },
    mapId: battle.map, seed: battle.seed || 1 + Math.floor(Math.random() * 1e6), battle: null, drawn: isOwnMap(battle.map) ? ownMap(battle.map) ?? undefined : undefined,
  };
}

/** And back, for the address of a battle that runs. */
export function skirmishOf({ house, mapId, seed }: BattleSetup): Skirmish {
  const options = house.skirmishOptions, sides = sidesOf(house), together = isShared(sides);
  const list = <T>(of: (side: SharedSide) => T): T[] | undefined => (together ? sides.map(of) : undefined);
  return {
    house: house.prefix as HouseId, side: (house.subhouse?.prefix ?? '') as SideId | '', map: mapId, size: options?.size ?? 'usual',
    enemies: (house.opponents ?? []).map(one => ({ house: one.prefix as HouseId, strength: one.difficulty, ...together && one.subhouse ? { side: one.subhouse as SideId } : {} })),
    money: options?.startingCredits ?? FIRST.money, units: options?.unitCap ?? FIRST.units, win: options?.victoryCondition ?? FIRST.win,
    place: house.startPlace ?? 0, watch: house.gameMode === 'observer', seed,
    people: together ? sides.flatMap(({ person }) => (person === undefined ? [] : [person.replaceAll(',', ' ')])) : undefined,
    teams: list(({ team }) => team ?? 0), colours: list(({ colour }) => (colour === undefined ? 0 : colour + 1)), places: list(({ startPlace }) => startPlace ?? 0),
  };
}
