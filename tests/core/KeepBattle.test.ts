import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameContext } from '../../src/core/GameContext';
import type { StoredSave } from '../../src/core/save/SaveStore';

/**
 * A reload in the middle of a battle used to begin the same map again from 0:00, and the browser's Back threw the battle
 * away. The browser is played here by its storage, its history and a list of saves in place of its database.
 */
class Storage {
  [key: string]: unknown;
  getItem(key: string) { return (this[key] as string) ?? null; }
  setItem(key: string, value: string) { this[key] = value; }
  removeItem(key: string) { delete this[key]; }
}

const saves = new Map<string, { save: StoredSave; file: Uint8Array }>();
let local = new Storage(), session = new Storage(), history: { state: unknown; replaceState(state: unknown): void };
let leave: () => void, isFull = false;

vi.mock('../../src/core/save/SaveStore', () => ({
  listSaves: async () => [...saves.values()].map(({ save }) => save).sort((a, b) => b.info.time - a.info.time),
  writeSave: async (save: StoredSave, file: Uint8Array) => {
    await new Promise(done => setTimeout(done, 20));
    if (isFull) throw new Error('no room');
    saves.set(save.slot, { save, file });
  },
  leaveSave: (save: StoredSave, file: Uint8Array) => { saves.set(save.slot, { save, file }); },
  readSave: async (slot: string) => saves.get(slot)?.file,
  deleteSave: async (slot: string) => { saves.delete(slot); },
}));
vi.mock('../../src/core/save/SaveFile', () => {
  const pack = (saved: unknown) => new TextEncoder().encode(JSON.stringify(saved));
  return {
    captureBattle: (ctx: GameContext) => ({ orders: [...ctx.orders.record], info: { name: '', time: Date.now(), house: 'Atreides', place: 'Koth Crater', tick: ctx.game.getTickCount() } }),
    packBattle: async (saved: unknown) => pack(saved), packAtOnce: pack,
    openBattleFile: async (file: Uint8Array) => JSON.parse(new TextDecoder().decode(file)), undoesCampaign: () => false, canOpen: ({ version }: { version?: string }) => version !== 'older',
  };
});
/** The graphics card never gets round to it. */
vi.mock('../../src/rendering/smallPicture', () => ({ smallPicture: () => new Promise(() => {}), lastPicture: () => undefined, beginWithPicture: () => {} }));

const newTab = () => { session = new Storage(); history = { state: null, replaceState(state) { this.state = state; } }; };

/** A page that has just been loaded: the storage and this entry of the history are all it knows. */
async function freshPage() {
  vi.resetModules();
  leave = () => {};
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('history', history);
  vi.stubGlobal('document', { addEventListener: () => {}, hidden: false });
  vi.stubGlobal('window', { location: { replace() {}, reload() {} }, addEventListener: (name: string, run: () => void) => { if (name === 'pagehide') leave = run; } });
  return {
    ...await import('../../src/core/KeepBattle'), ...await import('../../src/core/save/SaveGames'), ...await import('../../src/core/save/OpenBattles'),
  };
}

function battleAt(tick: number) {
  const now = { tick, outcome: 'playing', draw: () => {} };
  const ctx = {
    game: { getTickCount: () => now.tick, get done() { return now.tick; }, addRenderSystem: ({ render }: { render: () => void }) => { now.draw = render; } }, victorySystem: { getOutcome: () => now.outcome }, mission: null, orders: { record: [], pending: [] },
    scene: { render: () => {} }, setup: { mapId: 'M1' }, selectionPanel: { addMessage: () => {} },
  } as unknown as GameContext;
  return { ctx, now };
}

async function playTo(tick: number, outcome = 'playing') {
  const page = await freshPage(), { ctx, now } = battleAt(0);
  page.keepBattle(ctx);
  Object.assign(now, { tick, outcome });
  return { page, ctx };
}

const goesOn = async () => (await (await freshPage()).takeRequestedBattle())?.info.tick ?? null;

describe('a battle when its page goes', () => {
  beforeEach(() => { saves.clear(); isFull = false; local = new Storage(); newTab(); });

  it('goes on after a reload where it was', async () => {
    await playTo(5000);
    leave();
    expect(await goesOn()).toBe(5000);
  });

  // In a pause the clock stands still, and the page was left with the orders that were given after the last look at it
  it('keeps what was ordered in a pause after it was kept', async () => {
    const { ctx } = await playTo(5000);
    leave();
    (ctx.orders.record as unknown[]).push({ tick: 5000 });
    leave();
    const [{ file }] = saves.values();
    expect(JSON.parse(new TextDecoder().decode(file)).orders).toHaveLength(1);
  });

  it('is offered by the main menu, which itself is no battle', async () => {
    await playTo(5000);
    leave();
    newTab();
    expect(await goesOn()).toBeNull();
    const menu = await freshPage();
    expect((await menu.battleToGoBackTo())?.note).toBe('Atreides, Koth Crater, 3:20');

    // Who goes back goes on with the same battle, and the menu does not offer its past
    menu.loadOnRestart((await menu.battleToGoBackTo())!.slot);
    expect(await goesOn()).toBe(5000);
    await playTo(6000);
    leave();
    expect(saves.size).toBe(1);
  });

  // Two autosaves of one battle: who had won it after loading a save by its name was led back to the older one
  it('is not offered from an older save when it was won from a later one', async () => {
    await playTo(5000);
    leave();
    newTab();
    expect(await (await freshPage()).battleToGoBackTo()).not.toBeNull();
    newTab();
    await playTo(8000, 'victory');
    leave();
    expect(await (await freshPage()).battleToGoBackTo()).toBeNull();
  });

  // The top button of the title led to a message again and again: the page still belonged to the battle that it could not open
  it('of an older version is not offered, and a page that cannot open it belongs to the title', async () => {
    await playTo(5000);
    leave();
    newTab();
    await new Promise(done => setTimeout(done, 5)); // a battle is named after the millisecond in which it began
    await playTo(7000);
    leave();
    const [older, last] = [...saves.values()].map(({ save }) => save);
    Object.assign(last.info, { version: 'older' });
    const page = await freshPage();
    expect((await page.battleToGoBackTo())?.slot).toBe(older.slot);

    expect(page.battleOfThisPage()).toBe(last.slot);
    page.leaveRefusedBattle();
    expect(await goesOn()).toBeNull();
    expect(saves.size).toBe(2); // nothing of the player's is deleted
  });

  it('gives its place in the history to the main menu, which has the same address in the campaign', async () => {
    const { page } = await playTo(5000);
    await page.toMainMenu();
    expect(await goesOn()).toBeNull();
  });

  // There was one autosave, and it was written over while the base was falling
  it('leaves an earlier autosave besides the last one', async () => {
    const page = await freshPage(), { ctx, now } = battleAt(0);
    page.keepBattle(ctx);
    for (const tick of [3000, 6000, 9000, 12000]) {
      now.tick = tick;
      now.draw();
      await vi.waitFor(() => expect([...saves.values()].some(({ save }) => save.info.tick === tick)).toBe(true));
      await new Promise(done => setTimeout(done, 50));
    }
    expect([...saves.values()].map(({ save }) => [page.describeSave(save).name, save.info.tick])).toEqual([['Autosave', 12000], ['Autosave, earlier', 6000]]);
  });

  it('does not come back when it is over or was begun again', async () => {
    await playTo(5000);
    leave();
    const { page, ctx } = await playTo(6000);
    page.restart(ctx);
    leave();
    expect(await goesOn()).toBeNull();
    expect((await freshPage()).battleAgain()).toEqual({ mapId: 'M1' });

    await playTo(7000);
    leave();
    await playTo(8000, 'victory');
    leave();
    expect(await goesOn()).toBeNull();
    expect(await (await freshPage()).battleToGoBackTo()).toBeNull();
    expect(saves.size).toBe(2); // but both stay in the list of saved games
  });

  it('is not written over the saved game that the player turns to', async () => {
    const { page, ctx } = await playTo(3000);
    await page.saveBattle(ctx, page.QUICK_SLOT);
    leave();
    const later = await playTo(9000);
    later.page.load(later.page.QUICK_SLOT);
    leave();
    expect([...saves.values()].map(({ save }) => save.info.tick)).toContain(9000); // what is left behind is not lost
    expect(await goesOn()).toBe(3000);
  });

  it('goes on with the save that F5 has just asked for, and not with an older one', async () => {
    const { page, ctx } = await playTo(3000);
    await page.quickSave(ctx);
    const later = await playTo(9000);
    void later.page.quickSave(later.ctx);
    await later.page.quickLoad(later.ctx);
    await new Promise(done => setTimeout(done, 1));
    expect(await goesOn()).toBe(9000);

    isFull = true;
    const last = await playTo(9500);
    void last.page.quickSave(last.ctx);
    await last.page.quickLoad(last.ctx);
    expect(session.getItem('ebfd_load')).toBeNull();
  });

  it('does not take the place of the battle in another tab', async () => {
    await playTo(5000);
    leave();
    const first = history, before = session;
    newTab();
    await new Promise(done => setTimeout(done, 2));
    await playTo(700);
    leave();
    [history, session] = [first, before];
    expect(await goesOn()).toBe(5000);
  });
});
