import { beginWithPicture, lastPicture, smallPicture } from '../rendering/smallPicture';
import { CLOSED } from '../import/closed';
import { showNotice } from '../ui/Notice';
import type { GameContext } from './GameContext';
import type { BattleSetup } from './Session';
import { closeBattle, earlierSlot, endBattle, isAutosave, isOpen, newAutosave, openBattle, slotOfThisPage } from './save/OpenBattles';
import { captureBattle, packAtOnce, packBattle, undoesCampaign, type SavedBattle } from './save/SaveFile';
import { QUICK_SLOT, SAVE_SAYS, describeSave, hasSave, isOver, loadOnRestart, maySave, saveBattle, saveUnderway, storedAs, whyNot } from './save/SaveGames';
import { deleteSave, leaveSave, listSaves, writeSave, type StoredSave } from './save/SaveStore';

/** Steps between two autosaves: two minutes at the usual speed; and between two small pictures for them */
const EVERY = 3000, PICTURE_EVERY = 750;
/** So many autosaves stay in the list: of battles that the player has left and can go back to, and of others */
const MOST_OPEN = 10, MOST_CLOSED = 6;
/** At each third autosave the one before it is kept as the earlier one: two to eight minutes old, for who notices late that the base falls */
const EARLIER_EVERY = 3;

/** The battle that is under way in this page */
let battle: { ctx: GameContext; slot: string } | null = null;
/** Step of the last look at it, and of the last that was written */
let takenAt = 0, writtenAt = 0;
/** Orders that the last written state holds: in a pause they become more while the step stays the same */
let writtenOrders = 0;
let kept = 0, lastKept: { saved: SavedBattle; file: Uint8Array<ArrayBuffer> } | null = null;

/**
 * Keeps the battle from now on: every two minutes, and when the page is left, loaded again or put away, as a phone does
 * before it throws a page out.
 */
export function keepBattle(ctx: GameContext): void {
  battle = { ctx, slot: slotOfThisPage() };
  takenAt = writtenAt = ctx.game.getTickCount();
  writtenOrders = ctx.orders.record.length;
  kept = 0;
  lastKept = null;
  void tidyUp(battle.slot).catch(error => console.error('Battles cannot be kept here:', error));
  // The first look at the state takes longer than all others: have it before the battle begins
  try { captureBattle(ctx, ''); } catch (error) { console.error('This battle cannot be saved:', error); }

  let isBusy = false, picturedAt = -Infinity;
  // After each picture of the game
  ctx.game.addRenderSystem({
    render: () => {
      if (!battle) return;
      const now = ctx.game.getTickCount();
      if (now - picturedAt >= PICTURE_EVERY) {
        picturedAt = now;
        smallPicture(ctx.scene).catch(() => {});
      }
      if (isBusy || now - takenAt < EVERY) return;
      if (isOver(ctx)) { ended(); return; }
      isBusy = true;
      void keepWhilePlaying(ctx, battle.slot).finally(() => { isBusy = false; });
    },
  });
  window.addEventListener('pagehide', keepAtOnce);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keepAtOnce(); });
}

async function keepWhilePlaying(ctx: GameContext, slot: string): Promise<void> {
  try {
    const saved = take(ctx), file = await packBattle(saved);
    // Meanwhile the page may have been put away and have kept a later moment, or the battle is over
    if (battle?.slot !== slot || writtenAt > saved.info.tick) return;
    await write(slot, saved, file);
    ctx.selectionPanel.addMessage('Autosaved', '#888');
    if (++kept % EARLIER_EVERY === 0 && lastKept) await writeSave(storedAs(earlierSlot(slot), lastKept.saved.info, lastKept.file), lastKept.file);
    lastKept = { saved, file };
  } catch (error) {
    ctx.selectionPanel.addMessage(`No autosave: ${SAVE_SAYS[whyNot(error)]}`, '#ff4444');
  }
}

/** Done when it returns: the browser gives a page that is being closed half a second or so. */
function keepAtOnce(): void {
  if (!battle) return;
  const { ctx, slot } = battle;
  if (isOver(ctx)) { ended(); return; }
  if (ctx.game.getTickCount() === writtenAt && ctx.orders.record.length === writtenOrders) return;
  try {
    const saved = take(ctx), file = packAtOnce(saved), save = storedAs(slot, saved.info, file);
    try {
      leaveSave(save, file);
      nowOpen(save, saved);
    } catch {
      // No room there: the database may still be quick enough
      write(slot, saved, file).catch(whyNot);
    }
  } catch (error) {
    whyNot(error);
  }
}

function take(ctx: GameContext): SavedBattle {
  takenAt = ctx.game.getTickCount();
  return captureBattle(ctx, '', lastPicture());
}

async function write(slot: string, saved: SavedBattle, file: Uint8Array<ArrayBuffer>): Promise<void> {
  const save = storedAs(slot, saved.info, file);
  await writeSave(save, file);
  if (battle?.slot === slot) nowOpen(save, saved); // and not over by now
}

/** From now on the main menu and this page's place in the browser's history lead back to it. */
function nowOpen(save: StoredSave, { orders }: SavedBattle): void {
  writtenAt = save.info.tick;
  writtenOrders = orders.length;
  openBattle(save.slot, describeSave(save).note, battle ? nameOf(battle.ctx) : '');
}

async function tidyUp(own: string): Promise<void> {
  const kept = (await listSaves()).filter(save => isAutosave(save.slot));
  beginWithPicture(kept.find(save => save.slot === own)?.info.picture);
  const others = kept.filter(save => save.slot !== own), open = others.filter(save => isOpen(save.slot)), closed = others.filter(save => !isOpen(save.slot));
  for (const { slot } of [...open.slice(MOST_OPEN), ...closed.slice(MOST_CLOSED)]) {
    closeBattle(slot);
    await deleteSave(slot);
  }
}

/** The same for all saves of one battle */
const nameOf = ({ setup }: GameContext): string => `${setup.mapId} ${setup.seed}`;

/** Won or lost: nobody wants to go back to any moment of it. */
function ended(): void {
  if (battle) endBattle(nameOf(battle.ctx));
  letGo();
}

/** The battle is over, or the player turns to another one: what the page does from now on is not kept. */
export function letGo(): void {
  if (battle) closeBattle(battle.slot);
  battle = null;
}

/** Turns to a saved game. What is left behind stays in the list as an autosave. */
export function load(slot: string): void {
  if (slot !== battle?.slot) keepAtOnce();
  letGo();
  void loadOnRestart(slot);
}

/** F8. When the save that F5 has just asked for fails, its message says so, and nothing older is loaded in its place. */
export async function quickLoad(ctx: GameContext): Promise<void> {
  const underway = saveUnderway();
  if (underway && await underway !== 'saved') return;
  const quick = (await listSaves()).find(({ slot }) => slot === QUICK_SLOT);
  if (quick && undoesCampaign(quick.info)) { ctx.selectionPanel.addMessage('The quick save is from an earlier battle: load it from the menu', 'var(--warn)'); return; }
  if (await hasSave(QUICK_SLOT)) load(QUICK_SLOT);
  else ctx.selectionPanel.addMessage('There is no quick save', 'var(--bad)');
}

const AGAIN = 'ebfd_again';

/** The same battle from its beginning. */
export function restart(ctx: GameContext): void {
  letGo();
  sessionStorage.setItem(AGAIN, JSON.stringify(ctx.setup));
  window.location.reload();
}

/** The battle that the last page wanted to begin again */
export function battleAgain(): BattleSetup | null {
  const setup = sessionStorage.getItem(AGAIN);
  sessionStorage.removeItem(AGAIN);
  return setup && JSON.parse(setup);
}

let isWarned = false;

/** Writes the battle down for somebody who goes. False when that fails: he is told once, and goes without it the next time. */
async function keepForLater(): Promise<boolean> {
  if (battle && !isOver(battle.ctx) && !isWarned) {
    const { ctx, slot } = battle;
    try {
      const saved = take(ctx);
      await write(slot, saved, await packBattle(saved));
    } catch (error) {
      isWarned = true;
      await showNotice(`This battle cannot be kept. ${SAVE_SAYS[whyNot(error)]}.`);
      return false;
    }
  }
  await saveUnderway();
  return true;
}

/** The main menu offers the way back. This page's place in the browser's history becomes the menu's. */
export async function toMainMenu(): Promise<void> {
  if (!await keepForLater()) return;
  // A battle of the campaign has the menu's address: with its mark the page would come back to the battle
  history.replaceState(null, '');
  window.location.replace('/');
}

/** ms in which a browser closes the tab, if it does */
const CLOSES = 400;

/**
 * Ends the game with its tab. A browser closes only a tab that a program has opened or in which nothing else was visited;
 * in any other the page loads itself anew and only says that one can close it (src/import/start.ts). From there one is
 * back where one was: the address and its place in the browser's history are still those of the battle.
 */
export async function exitGame(ctx: GameContext): Promise<void> {
  const { together } = ctx;
  if (!await keepForLater()) return;
  // The owner of a campaign, who fights it with friends: from such a save he can go on alone
  if (together && maySave(ctx)) await saveBattle(ctx, newAutosave());
  await together?.leave();
  window.close();
  await new Promise(done => setTimeout(done, CLOSES));
  sessionStorage.setItem(CLOSED, '1');
  window.location.reload();
}
