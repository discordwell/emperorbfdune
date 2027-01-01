/**
 * Who fights: as many rows as the map has places. I come first, the others fill the free places from above and the
 * computers from below, so that nothing moves under anybody's finger when somebody comes. Nodes stay for the same reason.
 */
import { HOUSES, HOUSE_IDS, SIDES, SIDE_IDS, STRENGTHS, type HouseId, type SideId, type SkirmishMap } from '../config/skirmish';
import { LONGEST_NAME, MODES, TEAMS, shownName } from '../net/roomRules';
import type { Person, PersonId, RoomChange, RoomMode, RoomSide, RoomState } from '../net/RoomState';
import { PALETTE } from '../rendering/SideColors';
import { el, setText } from './dom';
import { emblem } from './emblem';
import { glyph } from './glyphs';
import { liveChoice, menuButton } from './menuScreen';

export interface RoomShown { state: RoomState; me: PersonId; map: SkirmishMap }
interface Part { element: HTMLElement; draw(shown: RoomShown): void }
type Ask = (change: RoomChange) => void;

const MODE_NAMES: Record<RoomMode, { name: string; says: string }> = {
  together: { name: 'Together', says: 'All of you against the computers' },
  against: { name: 'Against each other', says: 'Everybody for himself' },
  teams: { name: 'Teams', says: 'The same number fights together' },
};
const COLOUR_NAMES = ['Blue', 'Red', 'Pale green', 'Orange', 'Green', 'Violet', 'Yellow', 'Pink'];
const TYPING = 350;

export function roomSeats(ask: Ask): Part {
  const mode = liveChoice(MODES.map(value => ({ value, label: MODE_NAMES[value].name })), value => ask({ do: 'mode', mode: value }));
  const says = el('p', 'side-text'), mine = mySide(ask), rows = el('div', 'seats'), others = new Map<number, Part>(), free: HTMLElement[] = [];
  const add = menuButton('btn add', '', () => ask({ do: 'addComputer' }));
  return {
    element: el('div', 'glass parties', [el('div', 'mode', [mode.element, says]), mine.element, rows, el('div', 'adding', [add])]),
    draw: shown => {
      const { state, me, map } = shown, { sides, people } = state;
      mode.mark(state.mode);
      setText(says, MODE_NAMES[state.mode].says);
      mine.draw(shown);
      for (const id of others.keys()) if (!sides.some(side => side.id === id)) others.delete(id);
      const rowsOf = (isWanted: (side: RoomSide) => boolean): HTMLElement[] => sides.filter(isWanted).map(side => {
        let row = others.get(side.id);
        if (!row) others.set(side.id, row = side.person === null ? computerRow(side.id, ask) : personRow(side.id, ask));
        row.draw(shown);
        return row.element;
      });
      const isAlone = people.length < 2, places = Math.max(0, map.players - sides.length);
      while (free.length < places) free.push(el('div', 'party-row free', [el('i', 'chip'), el('span')]));
      free.forEach((row, i) => {
        row.classList.toggle('awaited', isAlone && i === 0);
        setText(row.lastElementChild as HTMLElement, isAlone && i === 0 ? 'Waiting for a friend' : 'Free place');
      });
      const standing = people.filter(person => person.id !== me && !sides.some(side => side.person === person.id));
      arrange(rows, [
        ...rowsOf(side => side.person !== null && side.person !== me), ...standing.map(person => standingRow(state, person)),
        ...free.slice(0, places), ...rowsOf(side => side.person === null).reverse(),
      ]);
      add.disabled = places === 0;
      setText(add, places ? '+ Computer' : `Room for ${map.players}`);
    },
  };
}

/** Puts them in this order and touches only what stands elsewhere: a button that is taken out and put back loses its press. */
function arrange(parent: HTMLElement, nodes: HTMLElement[]): void {
  for (const node of [...parent.children]) if (!nodes.includes(node as HTMLElement)) node.remove();
  nodes.forEach((node, i) => { if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null); });
}

const houses = (ask: (house: HouseId) => void) => liveChoice(HOUSE_IDS.map(id => ({ value: id, label: [emblem(id)], title: HOUSES[id].name })), ask, 'btn pick');

function paint(chip: HTMLElement, { colour, team }: RoomSide, { mode }: RoomState): void {
  chip.style.setProperty('--owner', PALETTE[colour]);
  setText(chip, mode === 'teams' ? String(team) : '');
}

function mySide(ask: Ask): Part {
  const field = el('input', 'my-name'), chip = el('i', 'chip'), about = el('p', 'side-text');
  Object.assign(field, { type: 'text', maxLength: LONGEST_NAME, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done' });
  field.setAttribute('aria-label', 'Your name');
  let typed: ReturnType<typeof setTimeout> | undefined, unnamed = '', side: RoomSide | undefined;
  const tell = (): void => { clearTimeout(typed); typed = undefined; ask({ do: 'name', name: field.value.trim() === unnamed ? '' : field.value }); };
  field.onfocus = () => field.select();
  field.oninput = () => { clearTimeout(typed); typed = setTimeout(tell, TYPING); };
  field.onblur = tell;
  field.onkeydown = event => { if (event.key === 'Enter') field.blur(); };

  const choose = (to: Extract<RoomChange, { do: 'side' }>['to']): void => { if (side) ask({ do: 'side', side: side.id, to }); };
  const house = houses(value => choose({ house: value }));
  const ally = liveChoice<SideId | ''>(
    [...SIDE_IDS.map(id => ({ value: id, label: [emblem(id)], title: SIDES[id].name })), { value: '', label: 'None', title: 'No side house' }],
    value => choose({ ally: value }), 'btn pick',
  );
  const colour = liveChoice(COLOUR_NAMES.map((title, value) => {
    const spot = el('i');
    spot.style.background = PALETTE[value];
    return { value, label: [spot], title };
  }), value => choose({ colour: value }), 'btn pick colour');
  const team = liveChoice(TEAMS.map(value => ({ value, label: String(value), title: `Team ${value}` })), value => choose({ team: value }), 'btn pick team');
  const you = el('span', 'party-who', 'You'), teams = el('div', 'my-team', [el('span', 'party-who', 'Team'), team.element]);
  const choices = el('div', 'my-choices', [
    el('div', 'party-row houses-row', [house.element, ally.element]), about,
    el('div', 'party-row colours-row', [colour.element]),
  ]);
  return {
    element: el('div', 'party you', [el('div', 'party-row', [chip, field, you, teams]), choices]),
    draw: ({ state, me }) => {
      const index = state.people.findIndex(person => person.id === me);
      side = state.sides.find(one => one.person === me);
      if (index >= 0) {
        unnamed = `Player ${index + 1}`;
        if (document.activeElement !== field && typed === undefined) field.value = shownName(state, me);
      }
      choices.inert = side === undefined;
      teams.hidden = state.mode !== 'teams' || !side;
      you.hidden = !teams.hidden;
      setText(you, state.people[index]?.name ? 'You' : 'Your name');
      if (!side) { setText(about, index < 0 ? '' : 'No place for you on this map'); return; }
      paint(chip, side, state);
      house.mark(side.house);
      ally.mark(side.ally);
      colour.mark(side.colour);
      team.mark(side.team);
      colour.buttons.forEach((node, i) => { node.disabled = state.sides.some(one => one.colour === i && one.person !== null && one.person !== me); });
      const { name, strengths } = HOUSES[side.house];
      setText(about, side.ally ? `${name} with ${SIDES[side.ally].name}: ${SIDES[side.ally].brings}` : `${name}: ${strengths.join(', ')}`);
    },
  };
}

function personRow(id: number, ask: Ask): Part {
  const chip = el('i', 'chip'), name = el('b', 'their-name'), signs = el('span', 'their-signs');
  const remove = menuButton('btn pick remove', glyph('close', 18), () => ask({ do: 'removeComputer', side: id }));
  const element = el('div', 'party-row person', [chip, name, signs, remove]);
  let shownSigns = '';
  return {
    element,
    draw: ({ state }) => {
      const side = state.sides.find(one => one.id === id)!, { isHere } = state.people.find(one => one.id === side.person)!, called = shownName(state, side.person!);
      paint(chip, side, state);
      setText(name, called);
      name.title = called;
      element.classList.toggle('away', !isHere);
      remove.hidden = isHere;
      remove.setAttribute('aria-label', `Remove ${called}`);
      if (shownSigns === side.house + side.ally) return;
      shownSigns = side.house + side.ally;
      signs.replaceChildren(...[side.house, side.ally].filter(one => one !== '').map(one => {
        const sign = emblem(one);
        sign.title = one in HOUSES ? HOUSES[one as HouseId].name : SIDES[one as SideId].name;
        return sign;
      }));
    },
  };
}

function standingRow(state: RoomState, { id, isHere }: Person): HTMLElement {
  return el('div', `party-row person${isHere ? '' : ' away'}`, [el('i', 'chip'), el('b', 'their-name', [shownName(state, id)]), el('span', 'no-place', 'No place on this map')]);
}

function computerRow(id: number, ask: Ask): Part {
  const choose = (to: Extract<RoomChange, { do: 'side' }>['to']): void => ask({ do: 'side', side: id, to });
  let team = 1;
  const chip = menuButton('chip', '', () => choose({ team: team % TEAMS.length + 1 }));
  const house = houses(value => choose({ house: value })), strength = liveChoice(STRENGTHS.map(one => ({ value: one.id, label: one.name })), value => choose({ strength: value }));
  const remove = menuButton('btn pick remove', glyph('close', 18), () => ask({ do: 'removeComputer', side: id }));
  remove.setAttribute('aria-label', 'Remove this computer');
  return {
    element: el('div', 'party-row computer', [chip, house.element, strength.element, remove]),
    draw: ({ state }) => {
      const side = state.sides.find(one => one.id === id)!;
      team = side.team;
      paint(chip, side, state);
      chip.disabled = state.mode !== 'teams';
      chip.setAttribute('aria-label', `Computer, team ${team}`);
      house.mark(side.house);
      strength.mark(side.strength);
    },
  };
}
