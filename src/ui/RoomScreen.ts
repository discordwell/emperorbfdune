/** The room in which friends meet before a battle that they fight together. */
import { loadMapManifest } from '../config/MapLoader';
import { MONEY_WITHOUT_SPICE, skirmishMaps, type SkirmishMap } from '../config/skirmish';
import { EventBus } from '../core/EventBus';
import { waitingCampaign } from '../net/enterRoom';
import { keepMyChoices, myChoices } from '../net/myChoices';
import { change, cleanName, shownName, whatIsMissing, type MyChoices } from '../net/roomRules';
import type { RoomChange, RoomState, RoomView } from '../net/RoomState';
import { PALETTE } from '../rendering/SideColors';
import type { MenuStage } from './MenuStage';
import { el, setHouseTint, setText } from './dom';
import { menuButton, openPage } from './menuScreen';
import { roomInvite } from './RoomInvite';
import { roomSeats } from './RoomSeats';
import { roomTalk } from './RoomTalk';
import { mapPanel, rulesPanel, showSetupScene } from './setupParts';
import './room.css';

/** So long a change of mine stands on my screen although the room says something else. */
const ANSWER = 3000;
/** Done twice these do something else, so they wait for the answer. */
const WAITS: RoomChange['do'][] = ['addComputer', 'begin', 'hold'];

/** 'begin' when the countdown has ended, null when the player has left. */
export async function showRoom(stage: MenuStage, room: RoomView): Promise<'begin' | null> {
  const maps = skirmishMaps(await loadMapManifest());
  await showSetupScene(stage);

  return new Promise(resolve => {
    /** What I have chosen and the room has not confirmed yet: it stays as it is under my finger. */
    let unanswered: { change: RoomChange; version: number; isLate: boolean; timer: ReturnType<typeof setTimeout> }[] = [];
    const title = document.title;
    let before: RoomState | null = null, isIn = false;

    const ask = (wanted: RoomChange): void => {
      keep(wanted, room);
      if (!WAITS.includes(wanted.do)) {
        const one = { change: wanted, version: room.state.version, isLate: false, timer: setTimeout(() => { one.isLate = true; draw(); }, ANSWER) };
        unanswered.push(one);
      }
      room.ask(wanted);
      draw();
    };
    /** The room as it is with what I have just chosen. */
    const shownState = (): RoomState => {
      let { state } = room;
      unanswered = unanswered.filter(({ change: wanted, version, isLate, timer }) => {
        // As long as the room is silent mine is the newest
        if (isLate && room.state.version > version) return false;
        const after = change(state, room.me, wanted, maps), isOpen = after !== state;
        if (!isOpen) clearTimeout(timer);
        state = after;
        return isOpen;
      });
      return state.begins === room.state.begins ? state : { ...state, begins: room.state.begins };
    };

    let isMyMap = false;
    const chooseMap = (map: SkirmishMap): void => { isMyMap = true; ask({ do: 'map', map: map.id }); };
    const seats = roomSeats(ask), rules = rulesPanel(to => ask({ do: 'rules', to }));
    const ground = mapPanel(maps, chooseMap, place => {
      const mine = room.state.sides.find(side => side.person === room.me);
      if (mine) ask({ do: 'side', side: mine.id, to: { place: shownState().sides.find(side => side.id === mine.id)?.place === place ? 0 : place } });
    });
    const invite = roomInvite(room.link), talk = roomTalk(room);
    seats.element.append(talk.element);
    const begin = menuButton('btn go start', '', () => ask({ do: 'begin' })), stop = menuButton('btn danger stop', 'Stop', () => ask({ do: 'hold' }));
    const back = menuButton('fe-btn', waitingCampaign() ? 'Back to the campaign' : 'Back', () => finish(null));
    const body = el('div', 'room-body', [seats.element, ground.element, rules.element]);
    const page = openPage(el('div', 'screen setup room', [
      el('h1', 'title', 'Play together'), invite.element, body, el('footer', '', [back, stop, begin]),
    ]), () => { if (room.state.begins) ask({ do: 'hold' }); else finish(null); }, invite.button);
    page.element.dataset.page = 'room';

    const draw = (): void => {
      const state = shownState(), { me, line } = room, map = maps.find(one => one.id === state.map) ?? maps[0];
      const mine = state.sides.find(side => side.person === me);
      const trouble = line === 'joining' ? 'Joining room' : line === 'lost' ? 'Line lost' : state.people.some(person => person.id === me) ? '' : 'The room is full';
      const missing = trouble || whatIsMissing(state, maps), isAlone = state.people.length < 2;
      setHouseTint(mine?.house ?? '');
      body.inert = trouble !== '';
      page.element.classList.toggle('waiting', isAlone);
      invite.draw(trouble, isAlone);
      seats.draw({ state, me, map });
      rules.draw(state);
      talk.draw();
      ground.draw({
        map, least: state.people.length,
        marks: state.sides.filter(side => side.place).map(side => ({
          place: side.place, isMine: side === mine, colour: PALETTE[side.colour], name: side.person === null ? 'Computer' : shownName(state, side.person),
        })),
        words: mine?.place ? `You start at ${mine.place}` : 'Press a number to start there',
        whenRead: isMyMap ? hasSpice => {
          if (!hasSpice && shownState().money < MONEY_WITHOUT_SPICE) ask({ do: 'rules', to: { money: MONEY_WITHOUT_SPICE }, isForMap: true });
        } : undefined,
      });
      isMyMap = false;
      const { begins } = state;
      setText(begin, begins !== null && !trouble ? `Begins in ${begins}` : missing || 'Begin for all');
      begin.disabled = missing !== '';
      begin.classList.toggle('counting', begins !== null);
      stop.hidden = begins === null;
      back.hidden = !stop.hidden;
    };

    const hear = (): void => {
      const { state } = room;
      if (state.begins === 0) return finish('begin');
      if (before && state.begins && state.begins !== before.begins) EventBus.emit('ui:sound', { cue: 'slider' });
      const newcomer = before && state.people.find(person => person.id !== room.me && !before!.people.some(other => other.id === person.id));
      if (newcomer) {
        EventBus.emit('ui:sound', { cue: 'buildingReady' });
        // He has gone to send the link, and sees only the names of his windows
        if (document.hidden) document.title = 'A friend is here';
      }
      before = state;
      if (!isIn && room.line === 'open' && state.people.some(person => person.id === room.me)) {
        isIn = true;
        const [first] = state.people;
        if (first.id !== room.me) {
          page.element.classList.add('guest');
          invite.welcome(shownName(state, first.id));
          invite.button.blur();
        }
        introduce(room, ask);
      }
      draw();
    };
    const look = (): void => { if (!document.hidden) document.title = title; };
    document.addEventListener('visibilitychange', look);

    const finish = (result: 'begin' | null): void => {
      room.onChange = null;
      for (const { timer } of unanswered) clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
      document.title = title;
      page.close();
      resolve(result);
    };
    room.onChange = hear;
    hear();
    ground.findChosen();
  });
}

/** Who comes in brings along what he was the last time. */
function introduce({ state, me }: RoomView, ask: (change: RoomChange) => void): void {
  const { name, house, ally, colour } = myChoices(), side = state.sides.find(one => one.person === me);
  // He has been here before, or the room was made with his choices
  if (!state.people.find(person => person.id === me)?.name) {
    if (name) ask({ do: 'name', name });
    if (side && house) ask({ do: 'side', side: side.id, to: { house } });
    if (side && ally !== undefined) ask({ do: 'side', side: side.id, to: { ally } });
    if (side && colour !== undefined) ask({ do: 'side', side: side.id, to: { colour } });
  }
}

/** For the next room */
function keep(wanted: RoomChange, { state, me }: RoomView): void {
  const more: MyChoices = {};
  switch (wanted.do) {
    case 'name': more.name = cleanName(wanted.name); break;
    case 'side': {
      const { house, ally, colour, strength } = wanted.to;
      if (state.sides.some(side => side.id === wanted.side && side.person === me)) Object.assign(more, { house, ally, colour });
      else if (strength) more.strength = strength;
      break;
    }
    case 'mode': more.mode = wanted.mode; break;
    case 'map': more.map = wanted.map; break;
    case 'rules': if (!wanted.isForMap) Object.assign(more, wanted.to); break;
  }
  keepMyChoices(JSON.parse(JSON.stringify(more)));
}
