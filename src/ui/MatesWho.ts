/** The people in a battle, each at a screen of his own, and how each of them is just now. */
import type { GameContext } from '../core/GameContext';
import type { Battle } from '../net/Battle';
import type { PersonId } from '../net/RoomState';
import type { Relation } from '../simulation/Diplomacy';
import { personColour } from './SameSide';
import { plain, relationOf } from './Sides';

export interface Mate {
  id: PersonId;
  name: string;
  /** Null: there was no place for him, and he watches. */
  side: number | null;
  /** The one that his side has on the radar */
  colour: string;
  relation: Relation | 'me';
}

/** 'computer': it leads his side, because he is away or has left. */
export type Sign = 'fine' | 'slow' | 'away' | 'computer' | 'out';

/** ms there and back from which one feels that orders come late */
const SLOW = 500;
const ORDER: Mate['relation'][] = ['me', 'friend', 'neutral', 'enemy'];

export function mateOf(ctx: GameContext, battle: Battle, id: PersonId): Mate {
  const side = battle.seats.find(([person]) => person === id)?.[1] ?? null;
  return {
    id, side, name: plain(battle.nameOf(id)), colour: side === null ? '#f0dc9c' : battle.isShared(id) ? personColour(id) : ctx.minimapRenderer.colourOf(side),
    relation: id === battle.me ? 'me' : side === null || battle.mySide === null ? 'neutral' : side === battle.mySide ? 'friend' : relationOf(ctx, side),
  };
}

/** I myself first, then my allies. Who comes later to watch is not among them. */
export function matesOf(ctx: GameContext, battle: Battle): Mate[] {
  return [...new Set([battle.me, ...battle.start.names.map(([id]) => id)])].map(id => mateOf(ctx, battle, id)).sort((a, b) => ORDER.indexOf(a.relation) - ORDER.indexOf(b.relation));
}

export function signOf({ victorySystem }: GameContext, battle: Battle, { id, side }: Mate): Sign {
  if (side !== null && victorySystem.isBeaten(side)) return 'out';
  if (battle.standing.replaced.includes(id)) return battle.isShared(id) ? 'away' : 'computer';
  if (!battle.isHere(id)) return 'away';
  return battle.roundTrip(id) > SLOW ? 'slow' : 'fine';
}

/** Lets a new value through only when it has lasted for so many ms: what comes and goes in a moment is not worth a sign. */
export class Steady<T extends string> {
  private next: T;
  private since = 0;

  /** `longer`: some values have to last for another time */
  constructor(private shown: T, private readonly lasts: number, private readonly longer: Partial<Record<T, number>> = {}) { this.next = shown; }

  see(value: T, now: number): T {
    if (value !== this.next) { this.next = value; this.since = now; }
    if (now - this.since >= (this.longer[value] ?? this.lasts)) this.shown = value;
    return this.shown;
  }
}

/** "Ben, Anna and 2 more" */
export function named(names: readonly string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0] ?? '';
}
