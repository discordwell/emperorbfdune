/** Two people may lead one army. Each sees whom the other has in hand, as thin rings in his colour, and where he has just sent them. */
import { Health, Owner } from '../core/ECS';
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import type { Battle } from '../net/Battle';
import type { PersonId } from '../net/RoomState';
import type { Order, UnitOrder } from '../simulation/Commands';
import type { Mate, Tone } from '../rendering/battle/Orders';
import { PALETTE, sideColor } from '../rendering/SideColors';
import { plain } from './Sides';

/** ms between two looks at my own selection: only a change is sent */
const LOOK_EVERY = 200;
/** ms in which who has just come says his name */
const HAS_A_NAME = 2500;
/** Steps behind the others from which on their orders are old news */
const LATE = 75;

/** For people who lead the same side: colours that are none of a house come first. */
const COLOURS = [6, 7, 3, 2, 5, 4, 1, 0];
export const personColour = (person: PersonId): string => PALETTE[COLOURS[(person - 1) % COLOURS.length]];

/** In a battle the colour of the side itself is taken already. */
function toneOf(person: PersonId, mine: string): Tone {
  const colour = personColour(person) === mine ? '#ffffff' : personColour(person);
  return [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16) / 255) as unknown as Tone;
}

const isOfUnits = (order: Order): order is UnitOrder => 'eids' in order && ('x' in order || 'target' in order);

export function watchHands(ctx: GameContext, together: Battle): void {
  const { orders: picture } = ctx.effectsManager, hands = new Map<PersonId, number[]>();
  const isMate = (id: PersonId): boolean => id !== together.me && together.seats.some(([person, side]) => person === id && side === PLAYER);
  let said = '';
  setInterval(() => {
    const mates = together.seats.map(([id]) => id).filter(id => isMate(id) && together.isHere(id));
    const eids = ctx.selectionManager.getSelectedEntities(), now = JSON.stringify([mates, eids]);
    if (now === said) return;
    said = now;
    if (mates.length === 0) return;
    together.tell({ kind: 'chosen', eids: [...eids] });
  }, LOOK_EVERY);
  together.onSeated.push(who => setTimeout(() => ctx.selectionPanel.addMessage(`${plain(together.nameOf(who))} is here and leads with you`, 'var(--good)'), HAS_A_NAME));
  together.onHand = (who, { eids }) => { if (isMate(who)) hands.set(who, eids); };
  together.onOrder = (who, order) => { if (isMate(who) && isOfUnits(order) && together.behind < LATE) picture.showMates(order, toneOf(who, sideColor(PLAYER))); };
  ctx.selectionManager.isInOtherHand = eid => [...hands].some(([who, eids]) => together.isHere(who) && eids.includes(eid));
  picture.getMates = () => [...hands].filter(([who]) => together.isHere(who)).map(([who, eids]): Mate => ({ tone: toneOf(who, sideColor(PLAYER)), eids: eids.filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] === PLAYER) }));
}
