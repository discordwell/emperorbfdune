import { Health } from '../../core/ECS';
import type { GameContext } from '../../core/GameContext';
import type { Army } from '../Army';
import type { Book, Kind } from '../Book';
import type { Point, Ways } from '../Ground';
import type { Hands } from '../Hands';
import { walkOn, type March } from '../March';
import type { AINote } from '../Notes';
import type { Roster } from '../Roster';
import type { Sight, Sighting } from '../Sight';
import { MINUTE, type Skill } from '../Skill';
import { TILE_SIZE } from '../../utils/MathUtils';

const T = TILE_SIZE;

/** What a computer player knows and has, for everybody who plans for him. */
export interface Staff {
  ctx: GameContext;
  player: number;
  house: string;
  subhouse: string;
  skill: Skill;
  book: Book;
  roster: Roster;
  sight: Sight;
  ways: Ways;
  army: Army;
  hands: Hands;
  note: (note: AINote) => void;
}

/** Some who keep together, and what they are doing: every kind begins with 'go' and may end with 'home' */
export interface Party extends March {
  stage: string;
  /** Step at which this stage began */
  stageSince: number;
  goal: Point;
  /** The building or harvester that it is about, -1 for none */
  target: number;
}

/**
 * Something small that he undertakes beside his waves, with a handful of men and a purpose, so that the other side never knows what comes
 * next: a look at a base, a field of spice taken, a bomb under a turret. It is plain data, so that it can be saved; what it does
 * stands in its `VentureKind`, which is found by its name.
 */
export interface Venture extends Party {
  kind: string;
  startWorth: number;
  /** What a kind has to remember beside that */
  memo: Record<string, number>;
  /** When they do not all go the same way: who goes with whom. An empty one stays in its place */
  parties?: Party[];
}

/** Where a venture goes. `way`: round whom it should not meet; without one it takes the usual way. */
export interface Aim extends Point { target?: number; way?: Point[]; name: string }

export interface VentureKind {
  name: string;
  /** For the diary: "sends 3 Trike <text> <name of the aim>" */
  text: string;
  /** Minute of the battle from which on he thinks of it */
  from: number;
  /** One or two of them are enough to take a building: with a bomb, or because they come for nothing else. See `Skill.ventures` */
  razes?: true;
  /** How many go at least and at most; he sends more when he has seen a large army */
  size: [least: number, most: number];
  /** How much there is to gain by it now, from what he has seen: 1 as usual, 0 not now. */
  wants(staff: Staff, step: number): number;
  /** How well such a unit suits, 0 when it is of no use. The best that he can build is bought for it. */
  suits?(kind: Kind, staff: Staff): number;
  /** Or just these, one name for each man, also such as have no weapon. The first is the one without whom it makes no sense, and `size` says how many go at least. `times`: as many as usual, or more */
  crew?(staff: Staff, times: number): string[];
  /** He goes for it also, or only, while the enemy stands in his base: then nobody waits for anybody, and whoever is there slips out. A house that has such a thing does nothing else meanwhile */
  slips?: 'also' | 'only';
  /** Its crew does nothing else (`apart` in houses/): every so many minutes at most they go, whatever else happens. Who is missing among them is saved for */
  every?: number;
  aim(staff: Staff, units: number[], step: number): Aim | null;
  /** One thought about it; false when it is over and whoever is left goes back to the army. */
  lead(staff: Staff, venture: Venture, step: number): boolean;
}

// --- What most of them do ---

export function enter(party: Party, stage: string, step: number): void {
  party.stage = stage;
  party.stageSince = step;
  party.ordered = -1;
}

export const minutesIn = (party: Party, step: number): number => (step - party.stageSince) / MINUTE;

export const middleOf = (staff: Staff, party: Party): Point => staff.roster.middle(party.units);

/** Share of what set out that is still there, by price */
export const left = (staff: Staff, venture: Venture): number => staff.roster.worth(venture.units) / venture.startWorth;

/** Nobody who is badly hit is sent out again. */
export const isFit = (eid: number): boolean => Health.current[eid] > Health.max[eid] * 0.6;

/** Enemies whom they see around them, the nearest first. */
export function around(staff: Staff, at: Point, tiles: number): Sighting[] {
  const far = (e: Sighting) => Math.hypot(e.x - at.x, e.z - at.z);
  return staff.sight.around(at.x, at.z, tiles * T, 25).filter(e => staff.sight.isVisible(e) && !e.kind.building?.wall).sort((a, b) => far(a) - far(b) || a.eid - b.eid);
}

/** Along its way; true at the end of it. `quietly`: past enemies whom they meet. */
export function goOn(staff: Staff, party: Party, step: number, quietly = true): boolean {
  // Who stands still though he was sent gets no nearer to this point
  if (party.ordered === party.leg && party.units.every(eid => staff.hands.isIdle(eid))) party.leg++;
  if (party.leg >= party.way.length) return true;
  walkOn(party, step, staff.hands, staff.roster, { waits: true, fights: !quietly });
  return false;
}

/** Another way, from where the way to this place and the way home part. */
export function setWay(party: Party, way: Point[], step: number): void {
  Object.assign(party, { way, leg: Math.min(1, Math.max(0, way.length - 1)), ordered: -1, since: step });
}

/** A new stage along a new way, and the order for it at once: it takes him seconds until he looks at them again. */
export function setOut(staff: Staff, party: Party, stage: string, way: Point[], step: number): void {
  setWay(party, way, step);
  enter(party, stage, step);
  goOn(staff, party, step);
}

/** The way home for some of them, or for all */
export const homeward = (staff: Staff, party: Party, step: number, stage = 'home'): void => setOut(staff, party, stage, [...staff.ways.to(middleOf(staff, party)).reverse(), staff.army.front], step);

/** Turns back; `lead` of every kind gives the stage 'home' to `goHome`. */
export function turnBack(staff: Staff, venture: Venture, step: number, why: string): true {
  homeward(staff, venture, step);
  staff.note({ kind: 'retreat', text: `${why} (${venture.kind})`, units: venture.units.length });
  return true;
}

/** False once they are there, or nearly so: from then on they belong to the army again. */
export function goHome(staff: Staff, party: Party, step: number): boolean {
  return !goOn(staff, party, step) && staff.hands.distance(party.units[0], staff.army.home.x, staff.army.home.z) > 20 * T && minutesIn(party, step) < 3;
}

/** Everybody at this one, whoever is not at it already. */
export const allAt = (staff: Staff, party: Party, target: Sighting): void => staff.hands.attack(party.units.filter(eid => staff.book.damage(staff.book.of(eid), target.kind) > 0), target.eid);
