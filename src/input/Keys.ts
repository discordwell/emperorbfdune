import type { GameContext } from '../core/GameContext';
import { LOOKS, lookNow, setLook } from '../rendering/Look';
import { byFinger } from '../ui/hand';
import { aimPalaceWeapon } from '../ui/PalaceWeapon';
import { baseOf } from './BaseControls';
import type { EventList } from './EventList';
import { ATTACK_ON_THE_WAY } from './Intent';
import { pressedAt } from './SelectionManager';

/** ms after the last thing was let go or lost in which Esc opens no menu: it was meant for that thing. */
const LET_GO = 1500;

type Group = 'Orders' | 'Choosing units' | 'Building' | 'View' | 'Game' | 'Together';

/** What the keys work on */
export interface Hands {
  ctx: GameContext;
  events: EventList;
  openMenu: () => void;
  toggleHelp: () => void;
  isHelpOpen: () => boolean;
  quickSave: () => void;
  quickLoad: () => void;
}

export interface Key {
  group: Group;
  /** As in "ctrl+a"; several with a space between */
  on: string;
  /** What the help says; without it the key is not listed */
  help?: [string, string];
  run: (hands: Hands, key: string) => void;
}

const SPEEDS = [0.5, 1, 2];
let lastKind = 0;
let lastInHand = -Infinity;

/** All keys of the battle in one table. The help shows the same table, so it cannot say anything that does not work. */
const KEYS: Key[] = [
  { group: 'Orders', on: 'a', help: ['A, then click', 'Attack what they meet on the way'], run: ({ ctx }) => ctx.commandManager.setMode({ kind: 'attackMove', label: ATTACK_ON_THE_WAY }) },
  { group: 'Orders', on: 's', help: ['S', 'Stop'], run: ({ ctx }) => ctx.commandManager.tell('stop') },
  { group: 'Orders', on: 'g', help: ['G', 'Guard this place'], run: ({ ctx }) => ctx.commandManager.tell('guard') },
  { group: 'Orders', on: 'f', help: ['F, then click', 'Follow a unit and guard it'], run: ({ ctx }) => ctx.commandManager.setMode({ kind: 'escort', label: 'Escort: choose one of your units' }) },
  { group: 'Orders', on: 'p', help: ['P, then click', 'Patrol to there and back'], run: ({ ctx }) => ctx.commandManager.setMode({ kind: 'patrol', label: 'Patrol: choose where to' }) },
  { group: 'Orders', on: 'v', help: ['V', 'Chase, defend, or hold still'], run: ({ ctx }) => ctx.commandManager.nextStance() },
  { group: 'Orders', on: 'x', help: ['X', 'Scatter'], run: ({ ctx }) => ctx.commandManager.tell('scatter') },
  { group: 'Orders', on: 'd', help: ['D', 'What a unit can do: deploy, unload, teleport'], run: ({ ctx }) => ctx.commandManager.tell('action') },
  { group: 'Orders', on: 'l', help: ['L', 'Soldiers nearby into the transport'], run: ({ ctx }) => ctx.commandManager.callAboard() },
  { group: 'Orders', on: 'c', help: ['C', 'Harvesters home'], run: ({ ctx }) => ctx.commandManager.sendHarvestersHome() },
  { group: 'Orders', on: 'n', help: ['N, then click', 'Fire the weapon of the palace'], run: ({ ctx }) => aimPalaceWeapon(ctx) },

  { group: 'Choosing units', on: 'f2 ctrl+a', help: ['F2', 'The army but for those on Hold Position; again: go there'], run: ({ ctx }) => ctx.selectionManager.selectArmy() },
  {
    group: 'Choosing units', on: 't', help: ['T', 'This kind on the screen; twice: everywhere'],
    run: ({ ctx }) => {
      const now = pressedAt(), isTwice = now - lastKind < 500;
      lastKind = now;
      ctx.selectionManager.selectKind(ctx.selectionManager.getSelectedEntities(), isTwice);
    },
  },
  { group: 'Choosing units', on: 'tab', help: ['Tab', 'Kind by kind through the chosen'], run: ({ ctx }) => ctx.selectionManager.nextKind() },
  { group: 'Choosing units', on: ',', help: [',', 'Next idle harvester'], run: ({ ctx }) => { if (!ctx.selectionManager.nextIdle('harvester')) ctx.selectionPanel.addMessage('All harvesters are at work'); } },
  { group: 'Choosing units', on: '.', help: ['.', 'Next idle fighter'], run: ({ ctx }) => { ctx.selectionManager.nextIdle('fighter'); } },
  { group: 'Choosing units', on: digits('ctrl+'), help: ['Ctrl 1-9', 'Make a group'], run: ({ ctx }, key) => ctx.selectionManager.setGroup(+key) },
  { group: 'Choosing units', on: digits(''), help: ['1-9', 'Take the group; twice: go there'], run: ({ ctx }, key) => ctx.selectionManager.recallGroup(+key) },
  { group: 'Choosing units', on: digits('shift+'), help: ['Shift 1-9', 'Add to the group'], run: ({ ctx }, key) => ctx.selectionManager.addToGroup(+key) },

  { group: 'Building', on: 'b', help: ['B', 'Place the finished building; again: the next one'], run: ({ ctx }) => ctx.buildingPlacement.takeNext() },
  { group: 'Building', on: 'z', help: ['Z', 'Next tab'], run: ({ ctx }) => ctx.sidebar.nextTab() },

  { group: 'View', on: ' ', help: ['Space', 'To the last event; again: the one before'], run: ({ ctx, events }) => { if (!events.goToNext()) toBase(ctx); } },
  { group: 'View', on: 'h', help: ['H', 'To your base'], run: ({ ctx }) => toBase(ctx) },
  { group: 'View', on: 'home', help: ['Home', 'The view as at the beginning'], run: ({ ctx }) => ctx.scene.straighten(ctx.scene.firstDistance) },
  { group: 'View', on: 'o', help: ['O', 'Look: original, sharp, rich'], run: ({ ctx }) => { const next = LOOKS[(LOOKS.findIndex(({ value }) => value === lookNow()) + 1) % LOOKS.length]; setLook(next.value); ctx.selectionPanel.addMessage(`Look: ${next.label.toLowerCase()}`); } },
  { group: 'View', on: 'f3 f4', help: ['F3 F4', 'To a place (Ctrl: remember it)'], run: ({ ctx }, key) => { const at = ctx.scene.bookmarks.get(key); if (at) ctx.scene.panTo(at.x, at.z); } },
  { group: 'View', on: 'ctrl+f3 ctrl+f4', run: ({ ctx }, key) => { const { x, z } = ctx.scene.getCameraTarget(); ctx.scene.bookmarks.set(key, { x, z }); ctx.selectionPanel.addMessage('Place remembered'); } },

  { group: 'Game', on: '- _', help: ['- =', 'Slower, faster'], run: ({ ctx }) => changeSpeed(ctx, -1) },
  { group: 'Game', on: '= +', run: ({ ctx }) => changeSpeed(ctx, 1) },
  { group: 'Game', on: 'f9 pause', help: ['F9', 'Pause; orders can still be given'], run: ({ ctx }) => ctx.game.pause() },
  { group: 'Game', on: 'f5', help: ['F5 F8', 'Save, load'], run: ({ quickSave }) => quickSave() },
  { group: 'Game', on: 'f8', run: ({ quickLoad }) => quickLoad() },
  { group: 'Game', on: 'f1 ? /', help: ['F1', 'This help'], run: ({ toggleHelp }) => toggleHelp() },
  {
    group: 'Game', on: 'escape', help: ['Esc', 'Never mind, let go, then the menu'],
    run: ({ ctx: { commandManager, buildingPlacement, selectionManager }, openMenu, toggleHelp, isHelpOpen }) => {
      if (isHelpOpen()) toggleHelp();
      else if (commandManager.getMode()) commandManager.setMode(null);
      else if (buildingPlacement.isActive()) buildingPlacement.back();
      else if (selectionManager.getSelectedEntities().length > 0) selectionManager.clear();
      else if (pressedAt() - lastInHand > LET_GO) openMenu();
    },
  },
];

const namesOf = (keys: Key[]): (readonly [string, Key])[] => keys.flatMap(key => key.on.split(/ (?=.)/).map(name => [name, key] as const));
const BY_NAME = new Map(namesOf(KEYS));

/** What only some battles have; a key that had another meaning loses that, also in the help. `fingers`: the same for the help on a phone. */
export function addKeys(keys: Key[], fingers: [string, string][]): void {
  const names = namesOf(keys), before = new Set(names.map(([name]) => BY_NAME.get(name)));
  KEYS.splice(0, KEYS.length, ...KEYS.filter(key => !before.has(key)), ...keys);
  for (const [name, key] of names) BY_NAME.set(name, key);
  TOUCH_ROWS.push(...fingers.map(([press, text]): Row => [keys[0].group, press, text]));
}

/** While a menu is open it takes all keys, see ui/menuScreen.ts. */
export function listenToKeys(hands: Hands): void {
  const { ctx } = hands, { commandManager, buildingPlacement, selectionManager } = ctx;
  ctx.game.addRenderSystem({
    render: () => { if (commandManager.getMode() || buildingPlacement.isActive() || selectionManager.getSelectedEntities().length > 0) lastInHand = performance.now(); },
  });
  // Also when it was let go of in another window
  for (const type of ['keyup', 'keydown', 'pointerdown'] as const) window.addEventListener(type, e => { if (!e.shiftKey) commandManager.endWithShift(); }, true);
  window.addEventListener('keydown', e => {
    const at = e.target as HTMLElement;
    if (at.tagName === 'INPUT' || at.tagName === 'TEXTAREA' || e.altKey || document.body.classList.contains('menu-open')) return;
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    const plain = digit ?? e.key.toLowerCase(), isCtrl = e.ctrlKey || e.metaKey;
    const key = BY_NAME.get((isCtrl ? 'ctrl+' : '') + ((digit || plain === 'enter') && e.shiftKey ? 'shift+' : '') + plain);
    // A plain letter that is no order is a button of the side bar
    if (!key && (e.repeat || !/^[a-z]$/.test(plain) || !ctx.sidebar.pressLetter(plain, e.shiftKey ? 5 : 1, isCtrl))) return;
    e.preventDefault();
    if (!e.repeat) key?.run(hands, plain);
  });
}

function digits(held: string): string {
  return [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => held + n).join(' ');
}

function changeSpeed(ctx: GameContext, step: number): void {
  const now = Math.max(0, SPEEDS.indexOf(ctx.game.getSpeed()));
  const speed = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, now + step))];
  ctx.game.setSpeed(speed);
}

export function toBase(ctx: GameContext): void {
  const at = baseOf(ctx);
  if (at) ctx.scene.panTo(at.x, at.z);
}

// --- The help ---

type Row = [Group, string, string];
const BUILD_ROWS: Row[] = [
  ['Building', 'Q W E R Y U', 'First six buttons'], ['Building', 'Shift + click', 'Five at once'], ['Building', 'Ctrl + click', 'Again and again'],
  ['Building', 'Right click', 'Take one back'],
];
const TOUCH_ROWS: Row[] = [
  ['Orders', 'Tap ground or enemy', 'Move, attack, harvest, capture'],
  ['Orders', 'Hold a button', 'What it does'],
  ['Choosing units', 'Tap', 'Choose a unit'],
  ['Choosing units', 'Tap twice', 'All of its kind on the screen'],
  ['Choosing units', 'Hold, then drag', 'All fighters in the box'],
  ['Choosing units', 'Hold on a unit', 'Add it or take it out'],
  ['Choosing units', 'The three men', 'The whole army; twice: go there'],
  ['Choosing units', '+ Group', 'Gives the chosen a number; tap it: choose them, twice: go there'],
  ['Building', 'Tap a tab', 'Open or close its list'],
  ['Building', 'Tap a picture', 'Build one, or one more'],
  ['Building', 'Hold a picture', 'What it is; take one back'],
  ['Building', 'Tap the building', 'Place it; tap or drag elsewhere: move it there'],
  ['Building', 'Tap one that stands', 'Repair, sell, and where its units go'],
  ['View', 'Drag', 'Move the map'],
  ['View', 'Two fingers', 'Zoom and turn'],
  ['View', 'Tap a message or sign', 'Look there'],
  ['View', 'Tap the radar', 'Look there; without an Outpost: to your base'],
];

const mouseRows = (order: string): Row[] => [
  ['Orders', order, 'Move, attack, harvest, get in: the pointer shows which'],
  ...(order === 'Click' ? [['Orders', 'Right click', 'Let go of what is chosen'] as Row] : []),
  ['Orders', `Shift + ${order.toLowerCase()}`, 'Afterwards, as many as you like'],
  ['Orders', `${order} on itself`, 'Deploy or unload'],
  ['Orders', `Ctrl + ${order.toLowerCase()}`, 'Fire there and at nothing else, even at bare ground'],
  ['Orders', `Alt + ${order.toLowerCase()}`, 'Drive there, whatever is there'],
  // The radar needs its left button for looking round, whichever gives the orders on the ground
  ['Orders', 'Radar: right click', 'Send them there'],
  ['Choosing units', 'Click, drag', 'One, or the fighters in the box'],
  ['Choosing units', 'Shift + click', 'Add or take out'],
  ['Choosing units', 'Double click', 'All of its kind on the screen'],
  ['View', 'Radar: click', 'Look there'],
  ['View', 'Arrows, edge', 'Scroll'],
  ['View', 'Wheel', 'Zoom to the pointer'],
  ['View', 'Hold right button', 'Drag the map'],
  ['View', 'Hold both buttons', 'Turn; up and down: tilt'],
  ['View', '[ ]', 'Turn'],
];

/** The page of keys, as HTML for a `.help` element. */
export function helpText(leftOrders: boolean): string {
  const rows: Row[] = byFinger()
    ? TOUCH_ROWS
    : [...mouseRows(leftOrders ? 'Click' : 'Right click'), ...BUILD_ROWS, ...KEYS.flatMap((key): Row[] => key.help ? [[key.group, ...key.help]] : []), ['Game', 'M', 'Music and sound off or on']];
  return [...new Set(rows.map(row => row[0]))].map(group => `<section><h3>${group}</h3><dl>`
    + rows.filter(row => row[0] === group).map(([, key, text]) => `<dt>${key}</dt><dd>${text}</dd>`).join('') + '</dl></section>').join('');
}
