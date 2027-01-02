/** How one gives orders, in the words of whatever the player has in his hand: a mouse, the mouse of 2001, or a finger. */
export interface Words { click: string; Click: string; order: string; Order: string; unpack: string; attack: string; frame: string; all: string; look: string; map: string }

const MOUSE: Words = {
  click: 'click', Click: 'Click', order: 'right click', Order: 'Right click', unpack: 'press D', attack: 'press A',
  frame: 'hold the left button and drag a box around them', all: 'press F2',
  look: 'Push the mouse against the edge of the screen, or hold an arrow key. Both buttons held turn and tilt the view, Home sets it right.', map: 'A click on the radar takes you there at once.',
};
/** The setting for the mouse of 2001: the left button orders as well */
const MOUSE_OF_2001: Words = { ...MOUSE, order: 'click', Order: 'Click' };
const FINGER: Words = {
  click: 'tap', Click: 'Tap', order: 'tap', Order: 'Tap', unpack: 'press Deploy', attack: 'press Attack',
  frame: 'hold a finger on the ground, then drag a box around them', all: 'press the sign with the three men', look: 'Move the view with one finger, zoom and turn it with two.', map: 'A tap on the radar takes you there at once.',
};

/** For a mission that hands over a transport. */
export function transportLine(): string {
  const { Order, unpack } = wordsOfHand();
  return `A transport is yours now. Select your men and ${Order.toLowerCase()} it: they get in. Select it and ${unpack}: they get out.`;
}

const WORDS = { finger: FINGER, left: MOUSE_OF_2001, right: MOUSE };
/** What the player's hand is on, and with which button the mouse gives orders */
export type Hand = keyof typeof WORDS;

export const wordsOfHand = (): Words => WORDS[handNow()];

export function handNow(): Hand {
  if (toldToWorker) return toldToWorker;
  // Without a page there is no hand: battles in Node
  const isFinger = globalThis.document?.body.classList.contains('touch') === true;
  return isFinger ? 'finger' : ordersByLeft() ? 'left' : 'right';
}

/** The rules in their worker have no page: it tells them. */
let toldToWorker: Hand | null = null;
export const tellHand = (hand: Hand): void => { toldToWorker = hand; };

function ordersByLeft(): boolean {
  try { return JSON.parse(globalThis.localStorage?.getItem('ebfd_settings') ?? '{}').leftClickOrders === true; } catch { return false; }
}
