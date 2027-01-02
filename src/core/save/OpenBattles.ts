/**
 * The battles that the player has left and not ended, by the slot of their autosave. This lies apart from the saves and
 * can be read and written at once, since a page that goes away waits for nothing.
 */
const KEY = 'ebfd_open_battles';
const AUTO = 'auto-', EARLIER = '-earlier';

export const isAutosave = (slot: string): boolean => slot.startsWith(AUTO);
/** An older autosave of the same battle. It never counts as open: who loads it goes on with an autosave of its own. */
export const earlierSlot = (slot: string): string => `${slot}${EARLIER}`;
export const isEarlier = (slot: string): boolean => slot.endsWith(EARLIER);

/** From the slot to what the main menu says about it, and which battle it is */
type Open = Record<string, string>;
/** Parts the two */
const MARK = '\u0000';

function read(): Open {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; }
}

export const isOpen = (slot: string): boolean => slot in read();

export function openBattle(slot: string, note: string, battle = ''): void {
  const { [slot]: _before, ...others } = read();
  localStorage.setItem(KEY, JSON.stringify({ ...others, [slot]: battle ? note + MARK + battle : note }));
}

/** Nobody wants to go back to it: it was won, lost or begun again. The save itself stays in the list. */
export function closeBattle(slot: string): void {
  const { [slot]: _closed, ...others } = read();
  localStorage.setItem(KEY, JSON.stringify(others));
}

/** All open autosaves of a battle that has ended: who had loaded a save by its name was offered the same battle again by the main menu. */
export function endBattle(battle: string): void {
  if (battle) localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(read()).filter(([, note]) => note.split(MARK)[1] !== battle))));
}

/** A look at the training is no battle that one wants back in the evening */
const LESSON_WAITS = 30 * 60_000;
/** When it began, or was loaded */
export const openedAt = (slot: string): number => Number(slot.slice(AUTO.length));
const isPast = (slot: string, note: string): boolean => /\bTraining\b/.test(note) && Date.now() - openedAt(slot) > LESSON_WAITS;

/** The one of these that was left last */
export function lastOpenBattle(slots: readonly string[]): { slot: string; note: string } | null {
  const last = Object.entries(read()).filter(([slot, note]) => slots.includes(slot) && !isPast(slot, note)).at(-1);
  return last ? { slot: last[0], note: last[1].split(MARK)[0] } : null;
}

/** For a battle that nobody goes back to from the main menu */
export const newAutosave = (): string => `${AUTO}${Date.now()}`;

/** This page's place in the browser's history is marked with its battle; a reload or the browser's Back finds it again. */
export function slotOfThisPage(): string {
  const slot = battleOfThisPage() ?? newAutosave();
  history.replaceState({ ...history.state, battle: slot }, '');
  return slot;
}

/** Who goes back to an open battle from the main menu goes on with it, and with its autosave. */
export function goOnWith(slot: string): void {
  if (isOpen(slot)) history.replaceState({ ...history.state, battle: slot }, '');
}

/** Null also when it is over or was begun again. */
export function battleOfThisPage(): string | null {
  const slot: string | undefined = history.state?.battle;
  return slot !== undefined && isOpen(slot) ? slot : null;
}
