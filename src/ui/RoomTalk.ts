import type { RoomView } from '../net/RoomState';
import { shownName } from '../net/roomRules';
import { PALETTE } from '../rendering/SideColors';
import { EventBus } from '../core/EventBus';
import { el } from './dom';
import { personColour } from './SameSide';

/** What people say to each other before the battle. Not there as long as somebody is alone. */
export function roomTalk(room: RoomView, extra = ''): { element: HTMLElement; draw(): void } {
  const said = el('div', 'said'), input = el('input'), element = el('div', `room-talk ${extra}`, [said, input]);
  Object.assign(input, { type: 'text', maxLength: 200, placeholder: 'Say something', autocomplete: 'off', enterKeyHint: 'send' });
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    const text = input.value.trim();
    if (text) room.say(text);
    input.value = '';
  });
  let shown = 0;
  return {
    element,
    draw: () => {
      const { state, words, me } = room;
      element.hidden = state.people.length < 2 && words.length === 0;
      for (const { who, text } of words.slice(shown)) {
        const side = state.sides.find(({ person }) => person === who), line = el('p', '', [el('b', '', [who === me ? 'You' : shownName(state, who)]), el('span', '', [text])]);
        if (side || state.campaign) line.style.setProperty('--c', side ? PALETTE[side.colour] : personColour(who));
        said.append(line);
        if (who !== me) EventBus.emit('ui:sound', { cue: 'slider' });
      }
      if (shown !== words.length) {
        said.scrollTop = said.scrollHeight;
        // On a phone the words stood below the edge, and the friend waited for an answer
        if (words[words.length - 1].who !== me) element.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      shown = words.length;
    },
  };
}
