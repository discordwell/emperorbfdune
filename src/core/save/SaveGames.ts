/** Saving and loading as the player knows them. Nothing here may ever stop the running battle. */
import { smallPicture } from '../../rendering/smallPicture';
import { takeBattle } from '../../twin/twin';
import { playedTime } from '../../ui/playedTime';
import type { GameContext } from '../GameContext';
import { canOpen, openBattleFile, packBattle, type KeptBattle, type SaveInfo } from './SaveFile';
import { listSaves, readSave, writeSave, type StoredSave } from './SaveStore';
import { battleOfThisPage, closeBattle, goOnWith, isAutosave, isEarlier, lastOpenBattle } from './OpenBattles';

/** F5 writes this one, always the same. */
export const QUICK_SLOT = 'quick';
/** The save that this page or the next one of this tab shall go on with */
const LOAD_KEY = 'ebfd_load';

export const newSlot = (): string => `save-${Date.now()}`;

export const storedAs = (slot: string, info: SaveInfo, file: Uint8Array): StoredSave => ({ slot, info, bytes: file.length });

/** What the player has called it, or what the game calls it, and which battle it is. */
export function describeSave({ slot, info }: StoredSave): { name: string; note: string } {
  const note = `${info.house}, ${info.place}, ${playedTime(info.tick)}`;
  const name = slot === QUICK_SLOT ? 'Quick save' : isAutosave(slot) ? isEarlier(slot) ? 'Autosave, earlier' : 'Autosave' : info.name;
  return name ? { name, note } : { name: note, note: '' };
}

export function isOver(ctx: GameContext): boolean {
  return ctx.victorySystem.getOutcome() !== 'playing' || !!ctx.mission?.end.decided;
}

export type SaveResult = 'saved' | 'over' | 'full' | 'failed' | 'others';

export const SAVE_SAYS: Record<SaveResult, string> = {
  saved: 'Saved', over: 'The battle is over', full: 'No room: delete an old game first', failed: 'Saving failed', others: 'A battle with others cannot be saved',
};

export function whyNot(error: unknown): SaveResult {
  console.error('Saving failed:', error);
  return error instanceof DOMException && error.name === 'QuotaExceededError' ? 'full' : 'failed';
}

let writing: Promise<SaveResult> | null = null;

/** The save that is on its way to the disk. A load waits for it. */
export const saveUnderway = (): Promise<SaveResult> | null => writing;

/** With others only the owner of a campaign may: alone he can go on from there, while a battle between people needs them all. */
export const maySave = (ctx: GameContext): boolean => !ctx.together || ctx.campaign?.isOwn === true;

/** The battle as it is when this is called. */
export function saveBattle(ctx: GameContext, slot: string, name = ''): Promise<SaveResult> {
  if (isOver(ctx)) return Promise.resolve('over');
  if (!maySave(ctx)) return Promise.resolve('others');
  const mine = writing = write(ctx, slot, name, writing);
  void mine.then(() => { if (writing === mine) writing = null; });
  return mine;
}

async function write(ctx: GameContext, slot: string, name: string, before: Promise<unknown> | null): Promise<SaveResult> {
  try {
    const taking = takeBattle(ctx, name);
    ctx.scene.render(1);
    const picture = smallPicture(ctx.scene).catch(() => undefined), saved = await taking;
    saved.info.picture = await soon(picture);
    await before;
    const file = await packBattle(saved);
    await writeSave(storedAs(slot, saved.info, file), file);
    if (!saved.info.picture) void picture.then(late => addPicture(slot, saved, late)).catch(() => {});
    return 'saved';
  } catch (error) {
    return whyNot(error);
  }
}

/** Nobody waits longer for a picture, in milliseconds. */
const PATIENCE = 1000;
const soon = (picture: Promise<string | undefined>): Promise<string | undefined> => Promise.race([picture, new Promise<undefined>(done => setTimeout(done, PATIENCE))]);

/** It came late. The save may have been deleted or written anew meanwhile. */
async function addPicture(slot: string, saved: KeptBattle, picture: string | undefined): Promise<void> {
  saved.info.picture = picture;
  const file = await packBattle(saved), now = (await listSaves()).find(save => save.slot === slot);
  if (picture && now?.info.time === saved.info.time) await writeSave(storedAs(slot, saved.info, file), file);
}

export async function quickSave(ctx: GameContext): Promise<void> {
  const result = await saveBattle(ctx, QUICK_SLOT);
  ctx.selectionPanel.addMessage(result === 'saved' ? ctx.together ? 'Game saved, for you alone' : 'Game saved, F8 loads it' : SAVE_SAYS[result], result === 'saved' ? '#44ff44' : '#ff4444');
}

export async function hasSave(slot: string): Promise<boolean> {
  return listSaves().then(saves => saves.some(save => save.slot === slot), () => false);
}

/** Hands the battle to the player as a file. */
export async function exportBattle(ctx: GameContext): Promise<void> {
  const taking = takeBattle(ctx, '');
  ctx.scene.render(1);
  const picture = smallPicture(ctx.scene).catch(() => undefined), saved = await taking;
  saved.info.picture = await soon(picture);
  const url = URL.createObjectURL(new Blob([await packBattle(saved)]));
  const link = document.createElement('a');
  link.href = url;
  link.download = `emperor-${new Date().toISOString().slice(0, 16).replaceAll(':', '-')}.ebfd`;
  link.click();
  URL.revokeObjectURL(url);
}

/** Puts a file among the saves. Throws with a reason for the player when it is none, or an old one. */
export async function importBattle(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const { info } = await openBattleFile(bytes);
  const slot = newSlot();
  await writeSave(storedAs(slot, { ...info, time: Date.now() }, bytes), bytes);
  return slot;
}

/** The battle that the player left last, of those that this version can go on with. */
export async function battleToGoBackTo(): Promise<{ slot: string; note: string } | null> {
  const slots = (await listSaves().catch(() => [])).filter(({ info }) => canOpen(info)).map(({ slot }) => slot);
  return lastOpenBattle(slots);
}

/** Names the save that takeRequestedBattle shall give, in this page or in the next one. */
export function askForSave(slot: string): void { sessionStorage.setItem(LOAD_KEY, slot); }

/** Out of a battle only a new page leads to another one. */
export async function loadOnRestart(slot: string): Promise<void> {
  await writing;
  askForSave(slot);
  window.location.replace('/');
}

/**
 * The battle that this page shall go on with: one that was asked for, or the one in which it was before it was loaded
 * again. Throws with a reason for the player when it cannot be loaded.
 */
export async function takeRequestedBattle(): Promise<KeptBattle | null> {
  const slot = sessionStorage.getItem(LOAD_KEY) ?? battleOfThisPage();
  sessionStorage.removeItem(LOAD_KEY);
  if (!slot) return null;
  goOnWith(slot);
  const file = await readSave(slot);
  if (!file) throw new Error(`There is no save ${slot}`);
  return openBattleFile(file);
}

/** The battle of this page cannot be opened: the page belongs to the main menu from now on, which does not offer it again. The save stays in the list. */
export function leaveRefusedBattle(): void {
  const slot = battleOfThisPage();
  if (slot) closeBattle(slot);
  history.replaceState(null, '', '/');
}
