/** Who plays this campaign with me: a button in the corner of all its screens, and the page behind it with the link, my name and all who are there. */
import { EventBus } from '../../core/EventBus';
import { keepMyChoices, myChoices } from '../../net/myChoices';
import { cleanName, LONGEST_NAME, shownName } from '../../net/roomRules';
import type { Room } from '../../net/Room';
import type { Person, RoomState } from '../../net/RoomState';
import { whatDiffers } from '../../net/campaignRoom';
import { el, setText } from '../dom';
import { menuButton, openPage, sureButton, type MenuPage } from '../menuScreen';
import { roomInvite } from '../RoomInvite';
import { roomTalk } from '../RoomTalk';
import { personColour } from '../SameSide';
import type { CampaignStage } from './CampaignStage';

/** Left out for a guest */
export interface HostActs { open(): Promise<unknown>; close(): void; duel(): void }

const TYPING = 350;

export class Company {
  private room: Room | null = null;
  private page: MenuPage | null = null;
  private drawPage: () => void = () => {};
  /** Who was there at the last look */
  private there: Person[] = [];
  private talk: ReturnType<typeof roomTalk> | null = null;
  private readonly corner = menuButton('fe-btn company', 'With a friend', () => void this.press());
  private readonly title = document.title;

  constructor(private readonly stage: CampaignStage, private readonly host: HostActs | null = null) {
    stage.addCorner(this.corner);
    stage.onClose(() => { this.page?.close(); document.removeEventListener('visibilitychange', this.look); document.title = this.title; });
    document.addEventListener('visibilitychange', this.look);
  }

  private readonly look = (): void => { if (!document.hidden) document.title = this.title; };

  enter(room: Room): void {
    this.room = room;
    void room.entered.then(() => {
      const { name } = myChoices();
      if (name && !me(room)?.name) room.ask({ do: 'name', name });
    });
    this.talk?.element.remove();
    this.stage.addCorner((this.talk = roomTalk(room, 'company-talk')).element);
    this.draw();
  }

  private async press(): Promise<void> {
    if (!this.room) await this.host?.open();
    if (this.room && !this.page) this.show(this.room);
  }

  draw(): void {
    const { room, host } = this;
    this.drawPage();
    if (room?.isIn) this.talk?.draw();
    const wasThere = this.there, others = room?.isIn ? room.state.people.filter(({ id, isHere }) => id !== room.me && isHere) : [];
    this.there = others;
    const newcomer = others.find(({ id }) => !wasThere.some(person => person.id === id));
    if (newcomer && host) {
      EventBus.emit('ui:sound', { cue: 'buildingReady' });
      // The owner has gone to send the link, and sees only the names of his windows
      if (document.hidden) document.title = 'A friend is here';
    }
    const trouble = room ? troubleOf(room) : '', isUnnamed = !!room?.isIn && !me(room)?.name;
    this.corner.classList.toggle('trouble', trouble !== '');
    setText(this.corner, !room ? 'With a friend' : trouble || (isUnnamed && !host ? 'Your name?' : others.length ? `${named(room.state, others)} ${others.length > 1 ? 'are' : 'is'} here` : host ? 'Waiting for a friend' : 'Who is here'));
  }

  private show(room: Room): void {
    const invite = roomInvite(room.link), list = el('div', 'who'), says = el('p'), title = el('h2', 'title', 'Play with a friend');
    const talk = roomTalk(room), field = el('input'), close = (): void => { this.page?.close(); this.page = null; this.drawPage = () => {}; };
    Object.assign(field, { type: 'text', maxLength: LONGEST_NAME, autocomplete: 'off', spellcheck: false, enterKeyHint: 'done', value: me(room)?.name || myChoices().name || '', placeholder: 'Your name' });
    field.setAttribute('aria-label', 'Your name');
    let typed: ReturnType<typeof setTimeout> | undefined;
    const tell = (): void => {
      clearTimeout(typed);
      const name = cleanName(field.value);
      keepMyChoices({ name });
      if (room.isIn && name !== me(room)?.name) room.ask({ do: 'name', name });
    };
    field.oninput = () => { clearTimeout(typed); typed = setTimeout(tell, TYPING); };
    field.onblur = tell;
    field.onkeydown = event => { if (event.key === 'Enter') field.blur(); };
    const duel = menuButton('btn', 'Fight each other', () => { duel.disabled = true; this.host?.duel(); });
    this.page = openPage(el('div', 'screen over', [el('div', 'glass sheet company-page', [
      title, says, invite.element,
      el('div', 'my-row', [el('span', '', 'You'), field]), list, talk.element,
      el('div', 'row', [
        this.host ? sureButton('btn', 'Play alone', 'The link ends. Really?', () => { close(); this.host!.close(); this.room = null; this.talk?.element.remove(); this.talk = null; this.draw(); }) : null,
        duel,
        menuButton('btn go', 'Done', close),
      ]),
    ])]), close, invite.button);
    this.page.element.dataset.page = 'company';
    this.drawPage = () => {
      const people = room.isIn ? room.state.people : [], owner = room.isIn ? room.state.campaign!.owner : 0, trouble = troubleOf(room);
      if (!this.host && owner) setText(title, `Campaign of ${shownName(room.state, owner)}`);
      setText(says, 'You both lead the same army');
      invite.draw(trouble, people.length < 2);
      duel.hidden = !this.host || trouble !== '' || !people.some(({ id, isHere }) => id !== room.me && isHere);
      if (room.isIn) talk.draw();
      list.replaceChildren(...people.filter(({ id }) => id !== room.me).map(({ id, isHere }) => {
        const chip = el('i', 'chip');
        chip.style.setProperty('--owner', personColour(id));
        const differs = whatDiffers(room.state, id);
        return el('div', `who-row${isHere ? '' : ' away'}`, [chip, el('b', '', [shownName(room.state, id)]), el('small', '', [differs === 'files' ? 'has other game files' : differs ? 'has another version' : isHere ? id === owner ? 'chooses the battles' : 'is here' : 'is away'])]);
      }));
    };
    this.drawPage();
  }
}

const me = (room: Room): Person | undefined => room.isIn ? room.state.people.find(({ id }) => id === room.me) : undefined;

function troubleOf(room: Room): string {
  if (room.isFull) return 'The room is full';
  return room.line === 'joining' ? 'Joining the room' : room.line === 'lost' ? 'Line lost' : '';
}

/** "Ben", "Ben and Cleo", "Ben and 2 others" */
function named(state: RoomState, people: readonly Person[]): string {
  const [first, second] = people.map(({ id }) => shownName(state, id));
  return people.length > 2 ? `${first} and ${people.length - 1} others` : people.length === 2 ? `${first} and ${second}` : first;
}
