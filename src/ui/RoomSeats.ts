/**
 * Who fights: as many rows as the map has places. I come first, the others fill the free places from above and the
 * computers from below, so that nothing moves under anybody's finger when somebody comes. Nodes stay for the same reason.
 */
import { HOUSES, HOUSE_IDS, SIDES, SIDE_IDS, STRENGTHS, type HouseId, type SideId, type SkirmishMap } from '../config/skirmish';
import { LONGEST_NAME, MODES, TEAMS, shownName } from '../net/roomRules';
import type { PersonId, RoomChange, RoomMode, RoomSide, RoomState, Way } from '../net/RoomState';
import { PALETTE } from '../rendering/SideColors';
import { el, setText } from './dom';
import { emblem } from './emblem';
import { glyph } from './glyphs';
import { liveChoice, menuButton } from './menuScreen';

export interface RoomShown { state: RoomState; me: PersonId; map: SkirmishMap; wayTo(person: PersonId): Way | null }
interface Part { element: HTMLElement; draw(shown: RoomShown): void }
type Ask = (change: RoomChange) => void;

const MODE_NAMES: Record<RoomMode, { name: string; says: string }> = {
  together: { name: 'Together', says: 'All of you against the computers' },
  against: { name: 'Against each other', says: 'Everybody for himself' },
  teams: { name: 'Teams', says: 'The same number fights together' },
};
const COLOUR_NAMES = ['Blue', 'Red', 'Pale green', 'Orange', 'Green', 'Violet', 'Yellow', 'Pink'];
const TYPING = 350;
/** ms in which one may still think better of it */
const SURE = 4000;
/** Of a game on one's own Wi-Fi: there it should be the first */
const WAYS: Record<Way, string> = { near: 'Direct on this Wi-Fi', direct: 'Direct', server: 'Over the server' };

export function roomSeats(ask: Ask): Part {
  const mode = liveChoice(MODES.map(value => ({ value, label: MODE_NAMES[value].name })), value => ask({ do: 'mode', mode: value }));
  const says = el('p', 'side-text'), mine = mySide(ask), rows = el('div', 'seats'), computers = new Map<number, Part>(), others = new Map<PersonId, Part>(), free: HTMLElement[] = [];
  const add = menuButton('btn add', '', () => ask({ do: 'addComputer' }));
  return {
    element: el('div', 'glass parties', [el('div', 'mode', [mode.element, says]), mine.element, rows, el('div', 'adding', [add])]),
    draw: shown => {
      const { state, me, map } = shown, { sides, people } = state;
      mode.mark(state.mode);
      setText(says, MODE_NAMES[state.mode].says);
      mine.draw(shown);
      const isLed = state.host !== undefined && state.host !== me;
      mode.element.inert = isLed;
      add.hidden = isLed;
      for (const id of computers.keys()) if (!sides.some(side => side.id === id)) computers.delete(id);
      for (const id of others.keys()) if (!people.some(person => person.id === id)) others.delete(id);
      const rowOf = (known: Map<number, Part>, id: number, make: (id: number, ask: Ask) => Part): HTMLElement => {
        const row = known.get(id) ?? make(id, ask);
        known.set(id, row);
        row.draw(shown);
        return row.element;
      };
      const isAlone = people.length < 2, places = Math.max(0, map.players - sides.length);
      while (free.length < places) free.push(el('div', 'party-row free', [el('i', 'chip'), el('span')]));
      free.forEach((row, i) => {
        row.classList.toggle('awaited', isAlone && i === 0);
        setText(row.lastElementChild as HTMLElement, isAlone && i === 0 ? 'Waiting for a friend' : 'Free place');
      });
      const hasPlace = (id: PersonId): boolean => sides.some(({ person }) => person === id), friends = people.filter(({ id }) => id !== me);
      arrange(rows, [
        ...[...friends.filter(({ id }) => hasPlace(id)), ...friends.filter(({ id }) => !hasPlace(id))].map(({ id }) => rowOf(others, id, personRow)),
        ...free.slice(0, places), ...sides.filter(({ person }) => person === null).map(({ id }) => rowOf(computers, id, computerRow)).reverse(),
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
  const isYou = el('span'), sides = el('small'), you = el('span', 'party-who', [isYou, sides]), teams = el('div', 'my-team', [el('span', 'party-who', 'Team'), team.element]);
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
      setText(isYou, state.people[index]?.name ? 'You' : 'Your name');
      if (!side) { setText(about, index < 0 ? '' : 'No place for you on this map'); return; }
      paint(chip, side, state);
      house.mark(side.house);
      ally.mark(side.ally);
      colour.mark(side.colour);
      team.mark(side.team);
      colour.buttons.forEach((node, i) => { node.disabled = state.sides.some(one => one.colour === i && one.person !== null && one.person !== me); });
      const { name, strengths } = HOUSES[side.house];
      // For a phone, which has no room for the line below
      setText(sides, side.ally ? `${name}, ${SIDES[side.ally].name}` : name);
      setText(about, side.ally ? `${name} with ${SIDES[side.ally].name}: ${SIDES[side.ally].brings}` : `${name}: ${strengths.join(', ')}`);
    },
  };
}

function personRow(id: PersonId, ask: Ask): Part {
  const chip = el('i', 'chip'), name = el('b', 'their-name'), note = el('small', 'their-note'), signs = el('span', 'their-signs');
  let shownSigns = '', side: RoomSide | undefined, isHere = true, sure: ReturnType<typeof setTimeout> | undefined;
  const remove = menuButton('btn pick remove', glyph('close', 18), () => {
    // Nobody waits for him, and he may come again; whom the host sends away may not
    if (!isHere && side) { ask({ do: 'removeComputer', side: side.id }); return; }
    if (sure) { ask({ do: 'sendAway', person: id }); return; }
    sure = setTimeout(calm, SURE);
    remove.classList.add('sure');
    setText(remove, 'Send away?');
  });
  const calm = (): void => {
    clearTimeout(sure);
    sure = undefined;
    remove.classList.remove('sure');
    remove.innerHTML = glyph('close', 18);
  };
  const element = el('div', 'party-row person', [chip, el('div', 'their-text', [name, note]), signs, remove]);
  return {
    element,
    draw: ({ state, me, wayTo }) => {
      const called = shownName(state, id), way = state.host === undefined ? null : wayTo(id);
      side = state.sides.find(({ person }) => person === id);
      isHere = state.people.some(person => person.id === id && person.isHere);
      if (side) paint(chip, side, state);
      element.classList.toggle('standing', !side);
      element.classList.toggle('away', !isHere);
      setText(name, called);
      name.title = called;
      setText(note, !side ? 'No place on this map' : way && isHere ? WAYS[way] : '');
      note.dataset.way = side && way || '';
      if (!isHere && sure) calm();
      remove.hidden = state.host !== me && (isHere || !side);
      remove.setAttribute('aria-label', isHere ? `Send ${called} away` : `Remove ${called}`);
      const wanted = side ? side.house + side.ally : '';
      if (shownSigns === wanted) return;
      shownSigns = wanted;
      signs.replaceChildren(...(side ? [side.house, side.ally] : []).filter(one => one !== '').map(one => {
        const sign = emblem(one);
        sign.title = one in HOUSES ? HOUSES[one as HouseId].name : SIDES[one as SideId].name;
        return sign;
      }));
    },
  };
}

function computerRow(id: number, ask: Ask): Part {
  const choose = (to: Extract<RoomChange, { do: 'side' }>['to']): void => ask({ do: 'side', side: id, to });
  let team = 1;
  const chip = menuButton('chip', '', () => choose({ team: team % TEAMS.length + 1 }));
  const house = houses(value => choose({ house: value })), strength = liveChoice(STRENGTHS.map(one => ({ value: one.id, label: one.name })), value => choose({ strength: value }));
  const remove = menuButton('btn pick remove', glyph('close', 18), () => ask({ do: 'removeComputer', side: id }));
  remove.setAttribute('aria-label', 'Remove this computer');
  const element = el('div', 'party-row computer', [chip, house.element, strength.element, remove]);
  return {
    element,
    draw: ({ state, me }) => {
      const side = state.sides.find(one => one.id === id)!;
      element.inert = state.host !== undefined && state.host !== me;
      team = side.team;
      paint(chip, side, state);
      chip.disabled = state.mode !== 'teams';
      chip.setAttribute('aria-label', `Computer, team ${team}`);
      house.mark(side.house);
      strength.mark(side.strength);
    },
  };
}
