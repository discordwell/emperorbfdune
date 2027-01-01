/**
 * Who fights whom.
 *
 * Side 0 is the player, 1 and up are the computer's houses. Mission scripts
 * make further sides (villagers, smugglers, a Sardaukar garrison): those keep
 * out of it until the script says otherwise. A relation has a direction: a
 * patrol may be fair game for the player without knowing it yet.
 */
export type Relation = 'enemy' | 'neutral' | 'friend';

export const PLAYER = 0;
export const ENEMY = 1;
/** Takes everybody for an enemy: wild garrisons and wrecks of the maps */
export const HOSTILE = 14;
/** Keeps out of everything */
export const NEUTRAL = 15;
/** The worms: everybody's enemy, whatever a script says */
export const DESERT = 255;

const SIDES = 16;
const CODES: readonly Relation[] = ['friend', 'neutral', 'enemy'];
const FRIEND = 0, BYSTANDER = 1, FOE = 2;

export class Diplomacy {
  /** One cell per pair, [from * SIDES + to]. Whoever stands outside the table belongs to the desert. */
  private cells = new Uint8Array(SIDES * SIDES).fill(BYSTANDER);
  /** For each side those with whose eyes it sees: a bit for itself and for each ally */
  private readonly eyes = Uint16Array.from({ length: SIDES }, (_, side) => 1 << side);
  /** The player and the computer's houses */
  private readonly players: number;

  constructor(private nextSide: number) {
    this.players = nextSide;
    for (let from = 0; from < SIDES; from++) for (let to = 0; to < SIDES; to++) {
      if (from === to) this.cells[from * SIDES + to] = FRIEND;
      else if (from < nextSide && to < nextSide) this.cells[from * SIDES + to] = FOE;
    }
  }

  createSide(): number {
    return this.nextSide++;
  }

  /** Made by a mission script, or the map's own: no player leads it */
  isUnled(side: number): boolean { return side >= this.players; }

  /** The computer's houses and the sides of scripts, the player included */
  get sideCount(): number {
    return this.nextSide;
  }

  set(from: number, to: number, relation: Relation): void {
    if (from !== to && from < SIDES && to < SIDES) this.cells[from * SIDES + to] = CODES.indexOf(relation);
  }

  /** Two sides of one team: friends who see what the other sees. In a mission a friend keeps his eyes to himself. */
  ally(one: number, other: number): void {
    this.set(one, other, 'friend');
    this.set(other, one, 'friend');
    this.eyes[one] |= 1 << other;
    this.eyes[other] |= 1 << one;
  }

  isAlly(one: number, other: number): boolean { return one !== other && (this.eyesOf(one) & 1 << other) !== 0; }

  /** A bit for each side whose sight `side` has */
  eyesOf(side: number): number { return side < SIDES ? this.eyes[side] : 0; }

  private code(from: number, to: number): number {
    if (from < SIDES && to < SIDES) return this.cells[from * SIDES + to];
    return from === to ? FRIEND : FOE;
  }

  get(from: number, to: number): Relation {
    return CODES[this.code(from, to)];
  }

  /** Does `from` open fire on `to` without being told? */
  isEnemy(from: number, to: number): boolean {
    return this.code(from, to) === FOE;
  }

  isFriend(from: number, to: number): boolean {
    return this.code(from, to) === FRIEND;
  }
}
