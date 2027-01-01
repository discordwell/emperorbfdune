/**
 * The lesson's lines about the controls, for the controls of this game: orders
 * go by right click or by a tap, a yard packs up by a button. They replace the
 * lines of the same key and are not spoken, because the recordings explain
 * another mouse.
 */
interface Words { click: string; Click: string; order: string; Order: string; unpack: string; select: string; look: string }

const MOUSE: Words = {
  click: 'click', Click: 'Click', order: 'right click', Order: 'Right click', unpack: 'press D',
  select: 'Hold the left button and drag a box around them',
  look: 'Move the view with the arrow keys, or push the mouse against the edge of the screen.',
};
/** The setting for the mouse of 2001: the left button orders as well */
const MOUSE_OF_2001: Words = { ...MOUSE, order: 'click', Order: 'Click' };
const FINGER: Words = {
  click: 'tap', Click: 'Tap', order: 'tap', Order: 'Tap', unpack: 'press Deploy',
  select: 'Hold a finger on the ground, then drag a box around them', look: 'Move the view with one finger.',
};

const LINES: Record<string, (words: Words) => string> = {
  attutorial8: () => 'The large number is your money. The pictures are what you can build and train. The round radar shows the whole map: press on it to look there.',
  attutorial9: ({ Click, click }) => `${Click} one of your units or buildings to select it. ${click === 'tap' ? 'The button with the cross' : 'A click on empty ground'} lets go of it.`,
  attutorial10: ({ Click }) => `One windtrap is damaged. ${Click} it, then press Repair in the panel at the bottom.`,
  attutorial11: ({ Click }) => `The damaged windtrap still waits. ${Click} it and press Repair in the panel at the bottom.`,
  attutorial13: ({ Click }) => `Your Construction Yard can travel. ${Click} it and press Pack up in the panel. It becomes an MCV.`,
  attutorial14: ({ Click }) => `${Click} the Construction Yard and press Pack up in the panel at the bottom.`,
  attutorial15: ({ order, look }) => `Send the MCV to the beacon, the yellow ring on the radar: ${order} beside it. ${look}`,
  attutorial17: ({ order, unpack }) => `Send the MCV back to where the beacon was: ${order} there. When it has arrived, ${unpack} to unpack it.`,
  attutorial19: ({ unpack }) => `This is the place. When the MCV has arrived, select it and ${unpack} to unpack it.`,
  attutorial21: ({ order, unpack }) => `That is too far from the beacon. Pack the yard up again, ${order} beside the beacon, and there ${unpack}.`,
  attutorial22: ({ Click, click }) => `The yard stands on new rock, so there is room for a Barracks. ${Click} Barracks among the buildings. When it says PLACE, ${click} it again, then ${click === 'tap' ? 'ground that turns green, then Place' : 'green ground'}.`,
  attutorial25: ({ click }) => `Open the tab with the soldier and ${click} Infantry until ten are ordered. Each ${click} is one man.`,
  attutorial26: () => 'Your first man. The number on the picture says how many are still to come.',
  attutorial27: ({ click }) => `More than half are there. ${click === 'tap' ? 'To take one order back, hold the picture' : 'A right click on the picture takes one order back'}.`,
  attutorial28: ({ select }) => `All ten are there. ${select} to select them together.`,
  attutorial30: ({ order }) => `Send the group to the new beacon, the yellow ring on the radar: ${order} beside it.`,
  attutorial34: ({ order }) => `Some of them are still alive and come for you. Select your men and ${order} an enemy.`,
  attutorial44: () => 'Now train one Scout. You find him in the tab with the soldier.',
  attutorial45: ({ click }) => `Open the tab with the soldier and ${click} Scout once.`,
  attutorial46: () => 'Nobody sees a Scout who stands still. Send yours to the new beacon, the yellow ring on the radar. If you lose him on the way, train another.',
  attutorial49: () => 'The next fight needs ten men. Train Infantry until you have ten.',
  attutorial51: ({ Order }) => `Take the Infantry to the beacon. ${Order} an enemy and they attack him. If too few are left, train more first.`,
};

/** What the player is to do. Such a line stays until the next one, and these until then too. */
const TASKS = ['13', '14', '15', '17', '19', '21', '22', '25', '28', '30', '34', '44', '45', '46', '49', '51', '57'];
/** To be done first, whatever else is open. Lesson.ts knows when each is done. */
const AT_ONCE = ['9', '10', '11', '64'];
/** With these something has been done, and the next task comes after a while. */
const ENDS = ['12', '31', '36', '37', '47', '52', '58'];

/** What a line of the lesson means for the task that the player sees. */
export function lessonTask(key: string): 'now' | 'first' | 'done' | undefined {
  const number = /^attutorial(\d+)$/.exec(key)?.[1];
  if (number === undefined) return undefined;
  return TASKS.includes(number) ? 'now' : AT_ONCE.includes(number) ? 'first' : ENDS.includes(number) ? 'done' : undefined;
}

/** Our own line for this key, in the words of whatever the player has in his hand. */
export function lessonLine(key: string): string | undefined {
  return LINES[key]?.(wordsOfHand());
}

/** For a mission that hands over a transport. */
export function transportLine(): string {
  const { Order, unpack } = wordsOfHand();
  return `A transport is yours now. Select your men and ${Order.toLowerCase()} it: they get in. Select it and ${unpack}: they get out.`;
}

function wordsOfHand(): Words {
  const isFinger = globalThis.matchMedia?.('(pointer: coarse)').matches;
  return isFinger ? FINGER : ordersByLeft() ? MOUSE_OF_2001 : MOUSE;
}

function ordersByLeft(): boolean {
  try { return JSON.parse(globalThis.localStorage?.getItem('ebfd_settings') ?? '{}').leftClickOrders === true; } catch { return false; }
}
