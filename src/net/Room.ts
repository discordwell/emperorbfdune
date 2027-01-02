/**
 * The room of people who play together, over the real line. One of them leads and keeps the true state; the others ask
 * him for changes and see them at once, before he has answered. From the same room the battle begins, and whoever comes
 * back in the middle of it finds his way in here.
 */
import type { BattleResult } from '../campaign/Battle';
import type { SkirmishMap } from '../config/skirmish';
import type { KeptBattle } from '../core/save/SaveFile';
import { Battle, type BattleStart } from './Battle';
import { isCampaignRoom, newCampaignRoom, whatDiffers } from './campaignRoom';
import { Circle } from './Circle';
import { myChoices } from './myChoices';
import { ownCopyOf, type OwnCopy } from './ownCopy';
import { arrive, change, countDown, leave, lose, MOST_PEOPLE, newRoom, setupOf, shownName } from './roomRules';
import { thisGame } from './sameGame';
import type { PersonId, RoomChange, RoomState, RoomView, Way } from './RoomState';

/** What whoever leads writes down in the room for those who come when nobody is there. */
interface Note { room: RoomState; battle: BattleStart | null }

type Said =
  /** `heard`: how many of whose wishes are in it */
  | { say: 'room'; room: RoomState; heard: [PersonId, number][] }
  | { say: 'wish'; number: number; wish: RoomChange }
  /** `isRunning`: it has gone on for a while, and who hears this needs a state of it. */
  | { say: 'begin'; battle: BattleStart; isRunning: boolean }
  /** I go for good, and my place is free. */
  | { say: 'leave' }
  | { say: 'words'; text: string }
  /** I thought that I lead: how do things stand? */
  | { say: 'hello' };

/** The battle that begins, or goes on */
export interface Begun { battle: Battle; start: BattleStart; savedGame: KeptBattle | null }

const KEY = 'ebfd_room_';
/** ms for which the place of somebody who is gone is kept on a Wi-Fi: long enough to load the page anew */
const KEEPS_PLACE = 20_000;
/** ms */
const TEND_EVERY = 250;
/** Letters that the introducing program keeps */
const LONGEST_NOTE = 32_000;
/** ms in which somebody who still fights the battle is heard of, and then somebody who has kept it */
const OTHERS_HAVE_IT = 1500, NOBODY_HAS_IT = 6000;
/** ms that somebody who is there and has not said a word may take: he may have the battle, and be busy with it */
const SILENT = 15_000;
/** ms for which I stand still in a battle that whoever leads knows nothing of */
const STRAYED = 6000;
const LONGEST_WORDS = 200;
const isSaid = (content: unknown): content is Said => typeof content === 'object' && content !== null && 'say' in content && !('battle' in content && typeof (content as { battle: unknown }).battle === 'string');

export class Room implements RoomView {
  line: RoomView['line'] = 'joining';
  onChange: (() => void) | null = null;
  battle: Battle | null = null;
  /** There is no room for one more. */
  isFull = false;
  /** For the owner of a campaign: is it this battle that his campaign is in? Another one is called off. */
  isMine: ((battle: string) => boolean) | null = null;
  private truth: RoomState | null = null;
  private wishes: { number: number; wish: RoomChange }[] = [];
  private number = 0;
  private heard = new Map<PersonId, number>();
  private readonly circle: Circle;
  private readonly timer: ReturnType<typeof setInterval>;
  private second = 0;
  private resolveEntry!: () => void;
  private resolveBegun!: (begun: Begun) => void;
  /** The state of the room is known here. */
  readonly entered = new Promise<void>(resolve => { this.resolveEntry = resolve; });
  /** The countdown has ended, or the battle was running already. */
  readonly begun = new Promise<Begun>(resolve => { this.resolveBegun = resolve; });

  private constructor(readonly code: string, readonly key: string, private readonly maps: SkirmishMap[]) {
    this.circle = new Circle(code, key, {
      quick: (from, content) => this.battle?.hearQuick(from, content),
      sure: (from, content) => this.hear(from, content),
      arrived: id => this.greet(id),
      leader: () => this.leaderChanged(),
      note: (text, isAlone) => this.readNote(text, isAlone),
      line: isOpen => { this.line = isOpen ? 'open' : this.line === 'joining' ? 'joining' : 'lost'; this.onChange?.(); },
      full: () => { this.isFull = true; this.onChange?.(); },
    });
    this.timer = setInterval(() => this.tend(), TEND_EVERY);
    window.addEventListener('pagehide', this.goAway);
  }

  static async open(code: string, maps: SkirmishMap[]): Promise<Room> {
    const room = await Room.join(code, maps);
    await room.entered;
    return room;
  }

  /** At once, also when the line is not there yet. */
  static async join(code: string, maps: SkirmishMap[]): Promise<Room> {
    const room = new Room(code, await keyFor(code), maps);
    void room.entered.then(() => room.ask({ do: 'game', game: thisGame() }));
    return room;
  }

  get me(): PersonId { return this.circle.me; }
  get link(): string { return `${location.origin}/?room=${this.code}`; }
  get leads(): boolean { return this.circle.leads; }
  /** The room has answered, and `state` can be asked for. */
  get isIn(): boolean { return this.truth !== null; }
  get seed(): number { return this.battle?.start.setup.seed ?? 0; }

  /** As it is, with what I have wished for and the one who leads has not answered yet. */
  get state(): RoomState {
    let state = this.truth!;
    for (const { wish } of this.wishes) state = change(state, this.me, wish, this.maps);
    return state;
  }

  ask(wish: RoomChange): void {
    if (!this.truth || this.isFighting && !this.isHeardInBattle(wish)) return;
    if (this.leads) { this.set(change(this.truth, this.me, wish, this.maps)); return; }
    this.wishes.push({ number: ++this.number, wish });
    this.circle.sure(this.circle.leader, { say: 'wish', number: this.number, wish } satisfies Said);
    this.onChange?.();
  }

  /** Somebody who comes into the battle of a campaign says then who he is. */
  private isHeardInBattle(wish: RoomChange): boolean { return this.truth!.campaign !== undefined && (wish.do === 'name' || wish.do === 'game'); }

  readonly words: { who: PersonId; text: string }[] = [];

  say(text: string): void {
    this.circle.tellAll({ say: 'words', text } satisfies Said);
    this.hearWords(this.me, text);
  }

  private hearWords(who: PersonId, text: string): void {
    this.words.push({ who, text: text.slice(0, LONGEST_WORDS) });
    this.onChange?.();
  }

  // --- Leading ------------------------------------------------------------------

  private set(state: RoomState): void {
    if (state === this.truth) return;
    this.truth = state;
    this.seatAll();
    this.tell();
    this.onChange?.();
    if (state.begins === 0 && !this.isFighting) this.begin();
  }

  private tell(): void {
    this.circle.tellAll({ say: 'room', room: this.truth!, heard: [...this.heard] } satisfies Said);
    this.write();
  }

  private write(): void { this.circle.write(noteOf(this.truth!, this.isFighting ? this.battle!.start : null)); }

  /** All who are in the room of a campaign lead its side, also who has come in the middle of the battle. */
  private seatAll(): void {
    if (this.truth?.campaign && this.isFighting) this.battle!.seatAll(this.truth.people.map(({ id }) => [id, shownName(this.truth!, id)]));
  }

  private get isFighting(): boolean { return this.battle !== null && !this.battle.isOver; }

  /** From what this browser has kept. */
  private goOn(room: RoomState, start: BattleStart, own: OwnCopy): void {
    this.truth = room;
    const battle = this.battle = this.fight(new Battle(start, this.circle, true));
    battle.takeOwnCopy(own);
    battle.leaderChanged();
    for (const id of this.circle.others) this.greet(id);
    this.resolveEntry();
    this.resolveBegun({ battle, start, savedGame: own.saved });
  }

  private fight(battle: Battle): Battle {
    battle.onOver = result => this.battleOver(result);
    battle.namer = id => this.truth ? shownName(this.truth, id) : `Player ${id}`;
    return battle;
  }

  /** The room is open again, also for those who still look at the result. */
  private battleOver(result: BattleResult | null): void {
    if (this.truth) this.truth = { ...this.truth, begins: null, version: this.truth.version + 1 };
    if (this.truth?.campaign) this.truth.campaign = { ...this.truth.campaign, fight: null, result: result && { battle: this.battle!.id, result } };
    if (this.leads) this.tell();
  }

  private begin(): void {
    const room = this.truth!, seed = 1 + crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
    const people = room.people.filter(({ id }) => room.sides.some(side => side.person === id)), fight = room.campaign?.fight;
    const start: BattleStart = fight ? {
      ...fight, seats: room.people.filter(({ id, isHere }) => isHere && !whatDiffers(room, id)).map(({ id }) => [id, 0]), names: room.people.map(({ id }) => [id, shownName(room, id)]),
    } : {
      id: crypto.getRandomValues(new Uint32Array(1))[0].toString(36), setup: setupOf(room, seed, this.maps),
      seats: people.map(({ id }) => [id, room.sides.findIndex(side => side.person === id)]), names: room.people.map(({ id }) => [id, shownName(room, id)]),
    };
    const said: Said = { say: 'begin', battle: start, isRunning: false };
    this.circle.tellAll(said);
    // The owner of a campaign waits for nobody: whose line is gone just now finds the battle when he is back
    if (fight) for (const { id } of room.people) if (!this.circle.isHere(id)) this.circle.sure(id, { ...said, battle: { ...start, seats: [...start.seats.filter(([person]) => person !== id), [id, 0]] } } satisfies Said);
    if (this.battle) { this.circle.write(noteOf(room, start)); this.follow(); return; }
    this.enterBattle(start, true);
    this.circle.raise();
    this.write();
  }

  /** The others begin again while I still look at the result: a new page finds the battle running. */
  private follow(): void { setTimeout(() => location.replace(this.link), 600); }

  private enterBattle(start: BattleStart, isNew: boolean): void {
    if (this.battle) { if (this.battle.isOver && this.battle.id !== start.id) this.follow(); return; }
    if (this.isMine?.(start.id) === false) { this.circle.tellAll({ battle: start.id, say: 'callOff' }); return; }
    // With another game it would be another battle. He goes, see campaign/Guest.ts
    if (this.truth?.campaign && whatDiffers(this.truth, this.me, thisGame())) return;
    const battle = this.battle = this.fight(new Battle(start, this.circle, isNew));
    // Who began it was silent while he loaded it, and I have taken the lead before I heard of it
    if (this.leads && this.truth && this.truth.begins !== 0) this.set(fighting(this.truth, start));
    if (isNew) { this.resolveBegun({ battle, start, savedGame: null }); return; }
    void battle.askForState().then(savedGame => this.resolveBegun({ battle, start, savedGame }));
  }

  // --- Hearing ------------------------------------------------------------------

  private hear(from: PersonId, content: unknown): void {
    if (!isSaid(content)) { this.battle?.hearSure(from, content); return; }
    switch (content.say) {
      case 'room': {
        if (this.leads) return;
        this.truth = content.room;
        const heard = new Map(content.heard).get(this.me) ?? 0;
        this.number = Math.max(this.number, heard);
        this.wishes = this.wishes.filter(({ number }) => number > heard);
        this.seatAll();
        this.resolveEntry();
        this.onChange?.();
        return;
      }
      case 'wish':
        if (!this.leads || !this.truth || this.isFighting && !this.isHeardInBattle(content.wish) || content.number <= (this.heard.get(from) ?? 0)) return;
        this.heard.set(from, content.number);
        this.truth = change(this.truth, from, content.wish, this.maps);
        this.seatAll();
        this.tell();
        this.onChange?.();
        if (this.truth.begins === 0 && !this.isFighting) this.begin();
        return;
      case 'begin':
        this.enterBattle(content.battle, !content.isRunning);
        return;
      case 'leave':
        this.left.add(from);
        return;
      case 'words':
        if (typeof content.text === 'string') this.hearWords(from, content.text);
        return;
      case 'hello': this.greet(from);
    }
  }

  private readonly left = new Set<PersonId>();

  /** Somebody new, or somebody with a new page: who leads tells him how things stand. */
  private greet(id: PersonId): void {
    this.left.delete(id);
    this.battle?.welcome(id);
    if (!this.leads || !this.truth) return;
    if (this.isFighting) {
      if (this.truth.campaign) {
        this.heard.delete(id);
        this.truth = arrive(this.truth, id, this.maps);
        this.seatAll();
        this.tell();
      }
      this.circle.sure(id, { say: 'room', room: this.truth, heard: [] } satisfies Said);
      this.circle.sure(id, { say: 'begin', battle: this.battle!.start, isRunning: true } satisfies Said);
      return;
    }
    // His new page counts its wishes from the beginning
    this.heard.delete(id);
    this.truth = arrive(this.truth, id, this.maps);
    this.tell();
    this.onChange?.();
  }

  private readNote(text: string | null, isAlone: boolean): void {
    let note: Note | null = null;
    try { note = text === null ? null : JSON.parse(text) as Note; } catch { /* of another version */ }
    if (note && !this.truth) this.noted = note;
    if (note?.battle) void ownCopyOf(note.battle.id).then(own => { this.ownCopy = own; this.patience = own ? OTHERS_HAVE_IT : NOBODY_HAS_IT; });
    else this.patience = isAlone ? 0 : OTHERS_HAVE_IT;
  }

  /** Nobody leads, and I know nothing: after a while I begin from what is written in the room, or from what I have kept of its battle. */
  private beginAlone(): void {
    if (this.truth || this.battle || this.circle.canLead) return;
    this.waited = this.circle.leaderlessFor > 0 ? this.waited + TEND_EVERY : 0;
    if (this.waited < (this.circle.isSomebodySilent ? Math.max(SILENT, this.patience) : this.patience)) return;
    if (this.noted?.battle && !this.ownCopy) this.noted = { ...this.noted, battle: null };
    this.circle.canLead = true;
  }
  private patience = Infinity;
  /** ms for which this page has listened and heard nobody lead. While it stood still to load something it heard nothing at all. */
  private waited = 0;
  private noted: Note | null = null;
  /** I have led until now. */
  private led = false;
  private ownCopy: OwnCopy | null = null;

  private leaderChanged(): void {
    const { led } = this;
    this.led = this.leads;
    this.battle?.leaderChanged();
    if (this.isFighting && !this.truth?.campaign) return;
    if (this.leads) {
      if (!this.truth && this.noted?.battle && this.ownCopy) { this.goOn(this.noted.room, this.noted.battle, this.ownCopy); return; }
      if (!this.truth) this.truth = this.noted ? { ...this.noted.room, begins: null, people: this.noted.room.people.map(person => ({ ...person, isHere: false })) } : isCampaignRoom(this.code) ? newCampaignRoom() : newRoom(this.maps, myChoices(), this.me);
      // What I have wished for myself nobody else has to answer now
      const wished = this.state;
      this.wishes = [];
      this.heard.clear();
      this.truth = arrive(wished, this.me, this.maps);
      for (const id of this.circle.others) this.truth = arrive(this.truth, id, this.maps);
      this.seatAll();
      this.tell();
      this.resolveEntry();
    } else if (this.circle.leader) {
      // Or I know nothing yet: when I came in he did not lead, and has not told me
      if (led || !this.truth) this.circle.sure(this.circle.leader, { say: 'hello' } satisfies Said);
      for (const { number, wish } of this.wishes) this.circle.sure(this.circle.leader, { say: 'wish', number, wish } satisfies Said);
    }
    this.onChange?.();
  }

  /** I came back into the battle, and while I waited for its state the last one who had it has gone. */
  private goOnAlone(): void {
    const { battle } = this;
    if (!battle?.waitsForState || this.circle.leaderlessFor < SILENT) return;
    if (this.ownCopy) { battle.takeOwnCopy(this.ownCopy); return; }
    // Nobody has it any more: the room is open again
    this.circle.write(JSON.stringify({ room: { ...this.truth!, begins: null }, battle: null } satisfies Note));
    clearInterval(this.timer);
    setTimeout(() => location.reload(), 500);
  }

  /** Who led has gone in the very moment in which the battle began, and nobody was told which. */
  private takeBack(): void { if (this.truth?.begins === 0 && !this.battle && this.circle.leaderlessFor > SILENT) this.truth = { ...this.truth, begins: null, version: this.truth.version + 1 }; }

  /** The others have seen the end and are in the room again, and nobody sends me what I have missed of it: I go there too. */
  private comeAway(): void {
    const { battle } = this, isLost = this.isFighting && !this.leads && this.truth !== null && this.truth.begins !== 0 && this.circle.isHere(this.circle.leader);
    this.strayed = isLost && battle!.played === this.playedLast ? this.strayed + TEND_EVERY : 0;
    this.playedLast = battle?.played ?? 0;
    if (this.strayed < STRAYED) return;
    clearInterval(this.timer);
    location.reload();
  }
  private waysBefore = '';
  private strayed = 0;
  private playedLast = 0;

  /** ms for which each of the people has not been heard */
  private readonly awayFor = new Map<PersonId, number>();

  private tend(): void {
    this.takeBack();
    this.comeAway();
    this.beginAlone();
    this.goOnAlone();
    this.advertise();
    this.tellWays();
    // At 0 the battle has begun, and who leads is about to tell it
    if (this.truth && (this.battle ? this.battle.isOver : this.truth.begins !== 0)) this.circle.canLead = true;
    if (!this.leads || !this.truth) return;
    let state = this.truth;
    for (const { id, isHere } of state.people) {
      if (id === this.me) continue;
      if (this.left.has(id)) { state = leave(state, id, this.maps); continue; }
      // On a Wi-Fi nobody keeps an empty place for long: who went to the main menu from the page of the result has told nobody that he goes, and was the host still
      const gone = isHere || this.circle.isHere(id) || this.isFighting ? 0 : (this.awayFor.get(id) ?? 0) + TEND_EVERY;
      this.awayFor.set(id, gone);
      if (gone > KEEPS_PLACE && state.host !== undefined) { state = leave(state, id, this.maps); continue; }
      if (isHere && !this.circle.isHere(id)) state = lose(state, id);
      if (!isHere && this.circle.isHere(id)) state = arrive(state, id, this.maps);
    }
    // Who came while the battle ran is one of the people now
    if (!this.isFighting) for (const id of this.circle.others) if (!this.left.has(id) && !state.people.some(person => person.id === id)) state = arrive(state, id, this.maps);
    if (!this.isFighting && state.begins && ++this.second >= 4) { this.second = 0; state = countDown(state); }
    if (!state.begins) this.second = 0;
    this.set(state);
  }

  /** The host lets those on his Wi-Fi see the room for as long as somebody can come in. */
  private advertise(): void {
    const { truth, me } = this, map = this.maps.find(({ id }) => id === truth?.map);
    const isOpen = truth !== null && map !== undefined && truth.host === me && truth.begins === null && !this.isFighting;
    this.circle.show(isOpen ? { name: shownName(truth, me), map: map.name, people: truth.people.length, places: Math.min(MOST_PEOPLE, map.players) } : null);
  }

  wayTo(person: PersonId): Way | null { return this.circle.wayTo(person); }

  private tellWays(): void {
    const ways = this.circle.others.map(id => this.wayTo(id)).join();
    if (ways === this.waysBefore) return;
    this.waysBefore = ways;
    this.onChange?.();
  }

  private readonly goAway = (): void => this.circle.bye();

  /** `forGood`: my place is free. Else I may come back to it. */
  leave(forGood = false): void {
    window.removeEventListener('pagehide', this.goAway);
    clearInterval(this.timer);
    this.battle?.stop();
    if (!forGood) { this.circle.end(); return; }
    this.circle.tellAll({ say: 'leave' } satisfies Said);
    forget(this.code);
    setTimeout(() => this.circle.end(), 400);
  }
}

/** The room while this battle is fought */
function fighting(room: RoomState, { id, setup }: BattleStart): RoomState {
  const { campaign } = room;
  return { ...room, version: room.version + 1, begins: 0, ...campaign && { campaign: { ...campaign, fight: { id, setup }, result: null } } };
}

function noteOf(room: RoomState, battle: BattleStart | null): string {
  const note = JSON.stringify({ room, battle } satisfies Note);
  // After many battles a campaign is too long. Its owner has it, and brings it along
  return note.length > LONGEST_NOTE && room.campaign ? JSON.stringify({ room: { ...room, campaign: { ...room.campaign, progress: null } }, battle } satisfies Note) : note;
}

/** Who this window is in that room: what it has entered with (keyFor). */
export const keyIn = (code: string): string | null => sessionStorage.getItem(KEY + code);

/**
 * The same browser is the same person in this room for as long as it is remembered. A second window of it is somebody
 * else: one may try things out alone.
 */
async function keyFor(code: string): Promise<string> {
  const name = KEY + code, own = sessionStorage.getItem(name);
  const fresh = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  const key = own ?? localStorage.getItem(name) ?? fresh();
  const isMine = await claim(name + key);
  const mine = isMine ? key : fresh();
  if (!isMine) void claim(name + mine);
  sessionStorage.setItem(name, mine);
  if (!localStorage.getItem(name)) localStorage.setItem(name, mine);
  return mine;
}

/** What this page holds: it may leave a room and come in again. */
const held = new Set<string>();

/** False when another window of this browser holds it. It is held as long as this page is open. */
function claim(name: string): Promise<boolean> {
  if (!('locks' in navigator) || held.has(name)) return Promise.resolve(true);
  return new Promise(resolve => {
    void navigator.locks.request(name, { ifAvailable: true }, lock => {
      if (lock) held.add(name);
      resolve(lock !== null);
      return lock && new Promise(() => {});
    });
  });
}

/** Who has left for good and comes again is somebody new. */
function forget(code: string): void {
  sessionStorage.removeItem(KEY + code);
  localStorage.removeItem(KEY + code);
}
