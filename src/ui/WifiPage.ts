/** The games that are open on this Wi-Fi now, and hosting one. Lies over the main menu. */
import { EventBus } from '../core/EventBus';
import { keepMyChoices, myChoices } from '../net/myChoices';
import { Nearby, type NearbyGame } from '../net/Nearby';
import { cleanName, LONGEST_NAME } from '../net/roomRules';
import { el, setText } from './dom';
import { menuButton, openPage } from './menuScreen';
import './room.css';

/** 'host', or the room of the game that he joins */
export type WifiChoice = 'host' | { join: string };

export function showWifi(onChoose: (choice: WifiChoice) => void): void {
  const list = el('div', 'wifi-list'), says = el('p', 'wifi-says'), name = el('input');
  Object.assign(name, { type: 'text', maxLength: LONGEST_NAME, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done', value: myChoices().name ?? '', placeholder: 'Your name' });
  name.setAttribute('aria-label', 'Your name');
  const choose = (choice: WifiChoice): void => {
    const own = cleanName(name.value);
    // The list shows nothing else of him
    if (choice === 'host' && !own) { ask.hidden = false; name.focus(); return; }
    if (own) keepMyChoices({ name: own });
    close();
    onChoose(choice);
  };
  const ask = el('p', 'wifi-ask', 'The others see your name: write it first');
  ask.hidden = true;
  name.oninput = () => { ask.hidden = true; };
  name.onkeydown = ({ key }) => { if (key === 'Enter') choose('host'); };

  const rows = new Map<string, { element: HTMLButtonElement; draw(game: NearbyGame): void }>();
  const draw = (): void => {
    const { games } = nearby, isNew = rows.size > 0 || !list.hidden;
    for (const [room, { element }] of rows) if (!games?.some(game => game.room === room)) { element.remove(); rows.delete(room); }
    for (const game of games ?? []) {
      let row = rows.get(game.room);
      if (!row) {
        rows.set(game.room, row = gameRow(() => choose({ join: game.room })));
        list.append(row.element);
        if (isNew) EventBus.emit('ui:sound', { cue: 'buildingReady' });
      }
      row.draw(game);
    }
    setText(says, games === null ? 'Looking for games' : 'No game here yet. It comes up here by itself. With a link it works too: Play together');
    says.hidden = rows.size > 0;
    // Where there is one to join it is the second choice
    host.classList.toggle('go', rows.size === 0);
  };
  const host = menuButton('btn go', 'Host a game', () => choose('host'));
  const nearby = new Nearby(draw);
  const close = (): void => { nearby.close(); page.close(); };
  const page = openPage(el('div', 'screen over', [el('div', 'glass sheet wifi', [
    el('h2', 'title', 'Play on this Wi-Fi'), list, says,
    el('div', 'wifi-me', [name, host]), ask,
    el('div', 'row', [menuButton('btn', 'Back', close)]),
  ])]), close);
  page.element.dataset.page = 'wifi';
  draw();
}

/** One press joins. */
function gameRow(join: () => void): { element: HTMLButtonElement; draw(game: NearbyGame): void } {
  const host = el('b'), map = el('span'), act = el('b', 'wifi-join');
  const element = menuButton('wifi-game', [el('div', '', [host, map]), act], join);
  return {
    element,
    draw: ({ name, map: where, people, places }) => {
      const isFull = people >= places;
      setText(host, name || 'Somebody');
      setText(map, `${where}, ${people} of ${places} players`);
      setText(act, isFull ? 'Full' : 'Join');
      element.disabled = isFull;
    },
  };
}
