/**
 * The rules of the room: who gets a place, what may be changed, when it can begin. Every function gives a new state, or the
 * same object when nothing changes, and is the same on every machine. `maps` are those of config/skirmish.ts skirmishMaps().
 * People always come first in `sides`, so that the index of a side here is its number in the battle.
 */
import {
  HOUSES, HOUSE_IDS, MONEY, SIDES, SIDE_IDS, STRENGTHS, UNIT_LIMITS, type HouseId, type SideId, type Skirmish, type SkirmishMap,
} from '../config/skirmish';
import type { BattleSetup } from '../core/Session';
import type { Difficulty } from '../ui/HouseSelect';
import { DeterministicRNG } from '../utils/DeterministicRNG';
import { changeCampaign, comeIn } from './campaignRoom';
import type { PersonId, RoomChange, RoomMode, RoomSide, RoomState, SameGame } from './RoomState';

/** So many people find a place on the largest maps. */
export const MOST_PEOPLE = 8;
/** So many of PALETTE can be chosen: the last three look like the first ones. */
export const COLOURS = 8;
export const TEAMS = [1, 2, 3, 4];
export const MODES: RoomMode[] = ['together', 'against', 'teams'];
export const LONGEST_NAME = 20;
const SECONDS = 5;
const WINS: Skirmish['win'][] = ['annihilate', 'conyard'];
/** Colours are given in this order, those that look alike last. */
const GIVEN = [0, 1, 2, 6, 5, 7, 3, 4];

/** What a browser keeps of its last room. It may be old or broken: what the rules do not allow falls away. */
export interface MyChoices {
  name?: string;
  house?: HouseId;
  ally?: SideId | '';
  colour?: number;
  strength?: Difficulty;
  mode?: RoomMode;
  map?: string;
  money?: number;
  units?: number;
  win?: Skirmish['win'];
}

/** The room as the first one finds it: himself, room for a friend, and one computer against both, unless they fight each other. */
export function newRoom(maps: SkirmishMap[], mine: MyChoices, id: PersonId): RoomState {
  const map = maps.find(one => one.id === 'M1') ?? maps[0];
  let state = arrive({
    version: 0, people: [], mode: 'together', map: map.id, sides: [], money: 5000, units: 50, win: 'annihilate', begins: null,
  }, id, maps);
  const wish = (wanted: RoomChange): void => { state = change(state, id, wanted, maps); };
  const { name = '', house, ally, colour, strength, mode, money, units, win } = mine, me = state.sides[0].id;
  wish({ do: 'name', name });
  if (house !== undefined) wish({ do: 'side', side: me, to: { house } });
  if (ally !== undefined) wish({ do: 'side', side: me, to: { ally } });
  if (colour !== undefined) wish({ do: 'side', side: me, to: { colour } });
  if (mode) wish({ do: 'mode', mode });
  const last = maps.find(one => one.id === mine.map);
  // On a map for two the friend would take the place of the only enemy
  if (last && (last.players > 2 || state.mode !== 'together')) wish({ do: 'map', map: last.id });
  if (money !== undefined) wish({ do: 'rules', to: { money } });
  if (units !== undefined) wish({ do: 'rules', to: { units } });
  if (win !== undefined) wish({ do: 'rules', to: { win } });
  if (state.mode !== 'against') wish({ do: 'addComputer' });
  const computer = state.sides.find(side => side.person === null);
  if (computer && strength !== undefined) wish({ do: 'side', side: computer.id, to: { strength } });
  return { ...state, version: 1 };
}

/** Somebody has opened the link, or is back. He is not in `people` when the room is full or the battle has begun. */
export function arrive(state: RoomState, id: PersonId, maps: SkirmishMap[]): RoomState {
  const known = state.people.find(person => person.id === id);
  if (known) return known.isHere ? state : setHere(state, id, true);
  if (state.campaign) return comeIn(state, id);
  if (isBegun(state) || state.people.length >= MOST_PEOPLE || state.out?.includes(id)) return state;
  return next(state, seated({ ...state, people: [...state.people, { id, name: '', isHere: true }] }, maps));
}

/** The line to somebody is gone. He keeps his place. */
export function lose(state: RoomState, id: PersonId): RoomState {
  return state.people.some(person => person.id === id && person.isHere) ? setHere(state, id, false) : state;
}

/** Somebody has gone for good, and his place is free. */
export function leave(state: RoomState, id: PersonId, maps: SkirmishMap[]): RoomState {
  if (isBegun(state) && !state.campaign || !state.people.some(person => person.id === id)) return state;
  if (state.campaign) return next(state, { people: state.people.filter(person => person.id !== id) });
  const people = state.people.filter(person => person.id !== id);
  // Who came next is the host from then on, and his Wi-Fi goes on seeing the game
  return next(state, { ...seated({ ...state, people }, maps), host: state.host === id ? (people.find(person => person.isHere) ?? people[0])?.id : state.host });
}

/** `wanted` comes from the browsers of strangers, and late: what is impossible or outdated leaves the state as it is. */
export function change(state: RoomState, by: PersonId, wanted: unknown, maps: SkirmishMap[]): RoomState {
  if (isBegun(state) && !state.campaign || !state.people.some(person => person.id === by) || !isObject(wanted)) return state;
  // Each field is looked at below before it is used
  const asked = wanted as unknown as RoomChange;
  if (state.campaign && asked.do !== 'name' && asked.do !== 'game') return asked.do === 'campaign' || asked.do === 'fight' ? changeCampaign(state, by, asked) : state;
  if (state.host !== undefined && by !== state.host && !isOwnMatter(state, by, asked)) return state;
  switch (asked.do) {
    case 'name': return typeof asked.name === 'string' ? rename(state, by, cleanName(asked.name)) : state;
    case 'game': return isObject(asked.game) ? tellGame(state, by, asked.game) : state;
    case 'side': return isObject(asked.to) ? changeSide(state, by, asked.side, asked.to, maps) : state;
    case 'addComputer': {
      if (state.sides.length >= mapOf(state, maps).players) return state;
      return next(state, { sides: [...state.sides, newSide(state.sides, null, newId(state))] });
    }
    case 'removeComputer': {
      const side = state.sides.find(one => one.id === asked.side);
      if (!side) return state;
      // Nobody has to wait for somebody who does not come back
      if (side.person !== null) return state.people.some(({ id, isHere }) => id === side.person && !isHere) ? leave(state, side.person, maps) : state;
      return next(state, seated({ ...state, sides: state.sides.filter(one => one !== side) }, maps));
    }
    case 'mode': return MODES.includes(asked.mode) && asked.mode !== state.mode ? next(state, { mode: asked.mode, sides: sidesFor(asked.mode, state, maps) }) : state;
    case 'map': {
      const map = maps.find(one => one.id === asked.map);
      if (!map || map.id === state.map || map.players < state.people.length) return state;
      const sides = state.sides.map(side => ({ ...side, place: 0 }));
      return next(state, { ...seated({ ...state, map: map.id, sides }, maps), money: state.usualMoney ?? state.money, usualMoney: undefined });
    }
    case 'rules': {
      if (!isObject(asked.to)) return state;
      const { money = state.money, units = state.units, win = state.win } = asked.to;
      if (!MONEY.usual.includes(money) || !UNIT_LIMITS.usual.includes(units) || !WINS.includes(win)) return state;
      if (money === state.money && units === state.units && win === state.win) return state;
      const usualMoney = money === state.money ? state.usualMoney : asked.isForMap === true ? state.usualMoney ?? state.money : undefined;
      return next(state, { money, units, win, usualMoney });
    }
    case 'begin': return state.begins === null && !whatIsMissing(state, maps) ? next(state, { begins: SECONDS }) : state;
    case 'host': return state.host === undefined ? next(state, { host: by }) : state;
    case 'sendAway': {
      if (by !== state.host || asked.person === by || !state.people.some(({ id }) => id === asked.person)) return state;
      return next(leave(state, asked.person, maps), { out: [...state.out ?? [], asked.person] });
    }
    case 'hold': return state.begins === null ? state : next(state, {});
    default: return state;
  }
}

/** On a Wi-Fi strangers may come in: what is common to all only the host decides there, and when it begins. */
function isOwnMatter({ sides, people }: RoomState, by: PersonId, asked: RoomChange): boolean {
  if (asked.do === 'side') return sides.some(({ id, person }) => id === asked.side && person === by);
  // Nobody has to wait for somebody whose line is gone, be it the host
  if (asked.do === 'removeComputer') return people.some(({ id, isHere }) => !isHere && sides.some(side => side.id === asked.side && side.person === id));
  return asked.do === 'name' || asked.do === 'game' || asked.do === 'hold';
}

/** The leader calls it once a second. At 0 the battle begins, and nothing in the room changes any more but who is here. */
export function countDown(state: RoomState): RoomState {
  return state.begins ? next(state, { begins: state.begins - 1 }) : state;
}

/** Why it cannot begin yet, or empty. */
export function whatIsMissing(state: RoomState, maps: SkirmishMap[]): string {
  const { people, sides, mode } = state, away = people.find(person => !person.isHere);
  if (away) return `${shownName(state, away.id)} is away`;
  if (people.length < 2) return 'Waiting for a friend';
  const newest = Math.max(...people.map(({ game }) => game?.built ?? 0)), outdated = people.find(({ game }) => game && game.built < newest);
  if (outdated) return `${shownName(state, outdated.id)} must load the page again`;
  const [first, ...others] = people.filter(({ game }) => game), other = others.find(({ game }) => game!.files !== first.game!.files);
  if (other) return `${shownName(state, first.id)} and ${shownName(state, other.id)} have different game files`;
  if (people.some(person => sideOf(state, person.id) < 0)) return 'Choose a larger map';
  if (mode === 'together' && sides.every(side => side.person !== null)) return sides.length < mapOf(state, maps).players ? 'Add a computer' : 'Choose a larger map';
  if (mode === 'teams' && sides.every(side => side.team === sides[0].team)) return 'All are in one team';
  return '';
}

/** The battle that begins. Whoever has chosen no place gets one by chance, the same on every machine. */
export function setupOf(state: RoomState, seed: number, maps: SkirmishMap[]): BattleSetup {
  const chance = new DeterministicRNG(seed), map = mapOf(state, maps);
  const free = map.places.map((_, i) => i + 1).filter(place => !state.sides.some(side => side.place === place));
  const sides = state.sides.map(side => ({
    ...side, team: teamOf(state, side),
    startPlace: side.place || free.splice(Math.floor(chance.random() * free.length), 1)[0],
    person: side.person === null ? undefined : shownName(state, side.person),
  }));
  const [first, ...others] = sides, enemy = others.find(side => side.team === undefined || side.team !== first.team) ?? others[0];
  // It sets the prices of the people too
  const difficulty = state.sides.find(side => side.person === null)?.strength ?? 'normal';
  return {
    house: {
      id: first.house.toLowerCase(), name: HOUSES[first.house].name, prefix: first.house,
      enemyPrefix: enemy.house, enemyName: HOUSES[enemy.house].name,
      subhouse: first.ally ? { prefix: first.ally, name: SIDES[first.ally].name } : undefined,
      difficulty, gameMode: 'skirmish',
      skirmishOptions: { startingCredits: state.money, unitCap: state.units, victoryCondition: state.win },
      person: first.person, team: first.team, colour: first.colour, startPlace: first.startPlace,
      opponents: others.map(({ person, house, ally, strength, team, colour, startPlace }) => ({
        prefix: house, person, team, colour, startPlace,
        difficulty: person === undefined ? strength : difficulty,
        // Left out the game chooses one, which is right for a computer; a person may want none
        subhouse: person === undefined ? ally || undefined : ally,
      })),
    },
    mapId: map.id, seed, battle: null,
  };
}

/** Index of somebody's side, here and in the battle; -1 when the map has no place for him. */
export const sideOf = (state: RoomState, id: PersonId): number => state.sides.findIndex(side => side.person === id);

/** "Player 2" as long as nobody has written a name. */
export function shownName({ people }: RoomState, id: PersonId): string {
  const index = people.findIndex(person => person.id === id);
  return plain(people[index]?.name ?? '') || `Player ${index + 1}`;
}

/** What people call themselves comes from other computers, and the pages put it between tags: a name must never be a program there. */
export const plain = (name: string): string => String(name).replace(/[<>&"]/g, '').trim().slice(0, 24);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isBegun = (state: RoomState): boolean => state.begins === 0;
const mapOf = (state: RoomState, maps: SkirmishMap[]): SkirmishMap => maps.find(map => map.id === state.map) ?? maps[0];

/** Whatever changes stops the countdown. A campaign has none, and its battle goes on. */
const next = (state: RoomState, to: Partial<RoomState>): RoomState => ({ ...state, begins: state.campaign ? state.begins : null, ...to, version: state.version + 1 });

function setHere(state: RoomState, id: PersonId, isHere: boolean): RoomState {
  const people = state.people.map(person => person.id === id ? { ...person, isHere } : person);
  return next(state, { people, begins: isBegun(state) ? 0 : null });
}

function teamOf({ mode }: RoomState, side: RoomSide): number | undefined {
  if (mode === 'against') return undefined;
  return mode === 'teams' ? side.team : side.person === null ? 2 : 1;
}

/** Everybody in the room gets a side as long as the map has places. Computers give way, the newest first. */
function seated(state: RoomState, maps: SkirmishMap[]): Pick<RoomState, 'people' | 'map' | 'sides'> {
  const { people, map } = state, { players } = mapOf(state, maps);
  const led = state.sides.filter(side => people.some(person => person.id === side.person));
  const waiting = people.filter(person => !led.some(side => side.person === person.id)).slice(0, players - led.length);
  const computers = state.sides.filter(side => side.person === null).slice(0, players - led.length - waiting.length);
  let id = newId(state);
  for (const person of waiting) led.push(newSide([...led, ...computers], person.id, id++));
  return { people, map, sides: [...led, ...computers] };
}

/** Who fights each other wants no computer, unless he adds one; who fights together needs one; and teams are at least two. */
function sidesFor(mode: RoomMode, state: RoomState, maps: SkirmishMap[]): RoomSide[] {
  const { sides } = state, people = sides.filter(side => side.person !== null);
  if (mode === 'against') return people;
  if (mode === 'together') return people.length < sides.length || people.length >= mapOf(state, maps).players ? sides : [...sides, newSide(sides, null, newId(state))];
  return sides.every(side => side.team === sides[0].team) ? sides.map((side, i) => ({ ...side, team: i % 2 + 1 })) : sides;
}

/** Never that of a side that has just gone: a late change could still mean that one. */
const newId = ({ version, sides }: RoomState): number => Math.max(version, ...sides.map(side => side.id)) + 1;

function newSide(others: RoomSide[], person: PersonId | null, id: number): RoomSide {
  const house = HOUSE_IDS.find(one => !others.some(side => side.house === one)) ?? HOUSE_IDS[others.length % HOUSE_IDS.length];
  const inTeam = (team: number): number => others.filter(side => side.team === team).length;
  return {
    id, person, house, ally: person === null ? '' : 'FR', colour: freeColour(others, house), team: inTeam(2) < inTeam(1) ? 2 : 1, place: 0,
    strength: others.filter(side => side.person === null).at(-1)?.strength ?? 'normal',
  };
}

/** That of the house if nobody has it. */
function freeColour(others: RoomSide[], house: HouseId): number {
  return [HOUSE_IDS.indexOf(house), ...GIVEN].find(colour => !others.some(side => side.colour === colour)) ?? 0;
}

function tellGame(state: RoomState, id: PersonId, { built, files }: Partial<SameGame>): RoomState {
  const { game } = state.people.find(person => person.id === id)!;
  if (!Number.isFinite(built) || !Number.isFinite(files) || game?.built === built && game?.files === files) return state;
  return { ...state, version: state.version + 1, people: state.people.map(person => person.id === id ? { ...person, game: { built: built!, files: files! } } : person) };
}

function rename(state: RoomState, id: PersonId, name: string): RoomState {
  if (state.people.some(person => person.id === id && person.name === name)) return state;
  return next(state, { people: state.people.map(person => person.id === id ? { ...person, name } : person) });
}

/** In any alphabet, but without signs that turn the line around, break it or are not to be seen. */
export function cleanName(name: string): string {
  const shown = name.slice(0, 200).normalize().replace(/\s+/g, ' ').replace(/(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Cs}]/gu, '');
  return /[^\s\u200c\u200d]/.test(shown) ? [...shown.trim()].slice(0, LONGEST_NAME).join('').trim() : '';
}

function changeSide(state: RoomState, by: PersonId, id: unknown, to: Partial<RoomSide>, maps: SkirmishMap[]): RoomState {
  const old = state.sides.find(side => side.id === id);
  if (!old || (old.person !== null && old.person !== by)) return state;
  const { house = old.house, ally = old.ally, team = old.team, place = old.place, strength = old.strength } = to;
  const others = state.sides.filter(side => side !== old), ownColour = HOUSE_IDS.indexOf(house);
  // The colour goes with the house until somebody chooses another one
  const goesAlong = old.colour === HOUSE_IDS.indexOf(old.house) && !others.some(side => side.colour === ownColour && side.person !== null);
  const { colour = goesAlong && house !== old.house ? ownColour : old.colour } = to;
  const isPossible = HOUSE_IDS.includes(house) && (ally === '' || SIDE_IDS.includes(ally)) && TEAMS.includes(team)
    && isIndex(colour, COLOURS) && isIndex(place, mapOf(state, maps).places.length + 1)
    && STRENGTHS.some(one => one.id === strength) && (old.person === null || strength === old.strength);
  if (!isPossible) return state;
  const wears = others.find(side => side.colour === colour), stands = place ? others.find(side => side.place === place) : undefined;
  // What a person has is his; a computer changes with who wants it
  if ((wears && wears.person !== null) || (stands && stands.person !== null)) return state;
  const wanted: RoomSide = { ...old, house, ally, colour, team, place, strength };
  if (house === old.house && ally === old.ally && colour === old.colour && team === old.team && place === old.place && strength === old.strength) return state;
  return next(state, {
    sides: state.sides.map(side => side === old ? wanted : {
      ...side, colour: side === wears ? old.colour : side.colour, place: side === stands ? old.place : side.place,
    }),
  });
}

const isIndex = (value: unknown, count: number): boolean => Number.isInteger(value) && (value as number) >= 0 && (value as number) < count;
