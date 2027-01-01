import { el } from './dom';
import { menuButton, openPage } from './menuScreen';

/** Tells the player something before the game goes on; resolves when it was read. */
export function showNotice(text: string): Promise<void> {
  return new Promise(resolve => {
    const read = (): void => { page.close(); resolve(); };
    const page = openPage(el('div', 'screen over', [el('div', 'glass sheet', [el('p', '', [text]), el('div', 'row', [menuButton('btn go', 'OK', read)])])]), read);
  });
}
