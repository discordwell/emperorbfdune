import type { GameContext } from '../core/GameContext';
import { SAVE_SAYS, describeSave, exportBattle, importBattle, newSlot, saveBattle } from '../core/save/SaveGames';
import { SAVE_VERSION, canOpen, undoesCampaign } from '../core/save/SaveFile';
import { closeBattle } from '../core/save/OpenBattles';
import { deleteSave, listSaves, type StoredSave } from '../core/save/SaveStore';
import { SaveMismatch } from '../core/save/StateImage';
import { el } from './dom';
import { menuButton, openPage } from './menuScreen';

interface SavePageOptions {
  /** The campaign has gone on by the defeat alone, which one wants to undo */
  isAfterDefeat?: boolean;
  onLoad: (slot: string) => void;
  /** The battle that can be saved here, and what comes after that */
  ctx?: GameContext;
  onSaved?: () => void;
  /** Stands on the page from the beginning */
  note?: string;
}

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** The list of saved games; in a battle with a line above it for a new one. */
export function showSaves({ onLoad, ctx, onSaved, isAfterDefeat = false, note = '' }: SavePageOptions): Promise<void> {
  return new Promise(resolve => {
    const grid = el('div', 'saves');
    const message = el('p', 'label');
    message.setAttribute('role', 'status');
    const say = (text: string): void => { message.textContent = text; };
    say(note);

    const card = (save: StoredSave): HTMLElement => {
      const { slot, info } = save, { name, note } = describeSave(save);
      const picture = info.picture ? el('img') : el('i', 'no-picture');
      if (picture instanceof HTMLImageElement) { picture.src = info.picture!; picture.alt = ''; }
      const title = el('b'), about = el('span');
      title.textContent = name;
      about.textContent = note;
      let isWarned = false;
      const go = menuButton('btn', 'Load', () => {
        if (isWarned || isAfterDefeat || !undoesCampaign(info)) { load(slot); return; }
        isWarned = true;
        go.textContent = 'Load it?';
        go.classList.add('danger');
        say('The campaign goes back to this battle. What came after it is lost.');
      });
      let sure = false;
      const remove = menuButton('btn', 'Delete', () => {
        if (!sure) { sure = true; remove.textContent = 'Really?'; remove.classList.add('danger'); return; }
        void deleteSave(slot).then(() => { closeBattle(slot); return draw(); }, () => say('It cannot be deleted'));
      });
      return el('div', 'save-card', [
        picture, el('div', 'save-text', [title, about.textContent ? about : null, el('span', '', WHEN.format(info.time))]),
        canOpen(info) ? go : el('span', 'label', info.version < SAVE_VERSION ? 'Older version' : 'Other version'), remove,
      ]);
    };
    const draw = async (): Promise<void> => {
      try {
        const saves = await listSaves();
        grid.replaceChildren(...(saves.length ? saves.map(card) : [el('p', 'label', 'No saved games')]));
      } catch (error) {
        console.error('The saves cannot be read:', error);
        grid.replaceChildren(el('p', 'label', 'This browser keeps no saved games here'));
      }
    };

    let newSave: HTMLElement | null = null, first: HTMLElement | undefined;
    if (ctx) {
      const name = el('input');
      name.type = 'text';
      name.maxLength = 40;
      name.placeholder = 'Name, if you like';
      name.setAttribute('aria-label', 'Name');
      const write = async (): Promise<void> => {
        const title = name.value.trim();
        name.value = '';
        const result = await saveBattle(ctx, newSlot(), title);
        if (result === 'saved' && page.element.isConnected) { close(); onSaved?.(); return; }
        say(SAVE_SAYS[result]);
        await draw();
      };
      name.addEventListener('keydown', e => { if (e.key === 'Enter') void write(); });
      // With a finger the keys would cover half the page
      if (matchMedia('(pointer: fine)').matches) first = name;
      newSave = el('div', 'row new-save', [name, menuButton('btn go', 'Save', () => void write())]);
    }

    const importFile = el('input');
    importFile.type = 'file';
    importFile.accept = '.ebfd';
    importFile.hidden = true;
    importFile.onchange = async () => {
      const [file] = importFile.files ?? [];
      if (!file) return;
      try {
        load(await importBattle(file));
      } catch (error) {
        say(error instanceof SaveMismatch ? error.message : 'This file cannot be read');
      }
    };

    const close = (): void => { page.close(); resolve(); };
    const load = (slot: string): void => { close(); onLoad(slot); };
    const page = openPage(el('div', 'screen over', [el('div', 'glass sheet', [
      el('h2', 'title', ctx ? 'Save game' : 'Load game'), newSave, message, grid,
      el('div', 'row', [
        menuButton('btn', 'Back', close),
        menuButton('btn', 'From a file', () => importFile.click()), importFile,
        ctx ? menuButton('btn', 'To a file', () => void exportBattle(ctx).catch(() => say('The file cannot be written'))) : null,
      ]),
    ])]), close, first);
    page.element.dataset.page = 'saves';
    void draw();
  });
}
