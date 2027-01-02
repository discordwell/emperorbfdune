/**
 * One step of the rules as one piece of memory: packed in their worker, read into the twin on the page. The pieces go
 * back and forth and are used again. In a pause there is one after each order: the next step has begun, and the rest of it waits.
 *
 *   head | who came and went | spice that changed | rows by unit | rows by shot and its gun | rows by cell | small state | events
 */
import { Did, Owner, Selectable, entityIds, keepJournal, repeat, unitQuery } from '../core/ECS';
import { EventBus, type EventMap, type EventName } from '../core/EventBus';
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import type { RecordedOrder } from '../core/Orders';
import { scopeOfBattle } from '../core/save/GameState';
import { captureWorld } from '../core/save/WorldState';
import type { Gun } from '../simulation/combat/Arsenal';
import type { Call } from './letters';
import { Known, PacketReader, PacketWriter, Words, type Word } from './codec';
import { BY_CELL, BY_ENTITY, BY_SHOT } from './columns';
import { TOLD } from './told';

const enum Head { Step, Begun, Asked, Due, Sent, Every, Ids, Journal, Fallen, Spice, Shots, Cells, State, Events, Length }

export interface Packet { memory: ArrayBuffer; fresh: Word[] }
export interface When {
  /** The last step that is over */
  step: number;
  /** In a pause: the one after it has begun, its orders are carried out */
  hasBegun: boolean;
  /** It has carried out orders of a person, who waits to see it */
  isAsked: boolean;
  /** When it was to be done (NaN: long ago, show it at once), and when it went off, by the clock of the worker in ms */
  due: number;
  sent: number;
  /** ms from one step to the next */
  every: number;
}

export const whenOf = ({ memory }: Packet): When => {
  const head = new Float64Array(memory, 0, Head.Length);
  return { step: head[Head.Step], hasBegun: head[Head.Begun] === 1, isAsked: head[Head.Asked] === 1, due: head[Head.Due], sent: head[Head.Sent], every: head[Head.Every] };
};

/** Every row begins where a number of eight bytes may begin. */
const room = (bytes: number): number => bytes + 7 & ~7;
/** Of the person's own units: whether they attack on their way, and whom they follow. */
interface Errands { attacks: Uint8Array; follows: Int32Array }
const errands = (): Errands => ({ attacks: new Uint8Array(1024), follows: new Int32Array(1024) });

const COMMAND = 'order', CALL = 'call';

/** What stands before the first step, beside its packet: who is there, and the ground */
export interface Beginning { world: Omit<ReturnType<typeof captureWorld>, 'columns'>; ground: Uint8Array; spice: Float32Array }

export function beginningOf(ctx: GameContext): Beginning {
  const { columns: _columns, ...world } = captureWorld(ctx.game.getWorld()), { terrain } = ctx;
  return { world, ground: terrain['terrainData'].slice(), spice: terrain['spiceAmount'].slice() };
}

/** In the worker, after each step. */
export class Packer {
  private journal = keepJournal();
  private words: Words;
  private state: PacketWriter;
  private events: PacketWriter;
  private last = TOLD.map(() => new Uint32Array(0));
  private spice: number[] = [];
  /** Who died in this step, with the weapons he had before it */
  private fallen: number[] = [];
  private errands = errands();
  private plansAt = -1;
  private orders = 0;
  /** Names of the events that the page wants to hear */
  asked = new Set<string>();

  constructor(private ctx: GameContext) {
    const scope = scopeOfBattle(ctx), { terrain } = ctx;
    this.words = new Words(scope);
    this.state = new PacketWriter(scope, this.words);
    this.events = new PacketWriter(scope, this.words);
    this.orders = ctx.orders.record.length;
    const setSpice = terrain.setSpice.bind(terrain);
    terrain.setSpice = (tx, tz, amount) => { setSpice(tx, tz, amount); this.spice.push(tx, tz, amount); };
    EventBus.onlooker = (event, data) => this.tell(event, data);
  }

  private tell(event: EventName, data: unknown): void {
    if (event === 'unit:died') this.fallen.push((data as EventMap['unit:died']).entityId);
    if (!this.asked.has(event)) return;
    // In a large battle a hundred are hit in each step, and the page only says whom of its own and of its friends' it was
    if (event === 'unit:damaged' && !this.ctx.combatSystem.fighters.isFriend(PLAYER, (data as EventMap['unit:damaged']).entityId)) return;
    this.events.value(event);
    this.events.whole(data);
    this.end(this.ctx.combatSystem.damage.bursting);
  }

  /** What only at this moment says what has just blown up, and whether it was ordered at another screen */
  private end(bursting = -1): void {
    this.events.number(bursting);
    this.events.number(this.ctx.orders.isOfOther ? 1 : 0);
  }

  /** The rules ask something of the picture: a mission moves the camera. It stands among the events of the step. */
  call(call: Call): void {
    this.events.value(CALL);
    this.events.whole(call);
    this.end();
  }

  /** Another state has taken the place of the one that the page knows. What is called by a number keeps it. */
  beginAgain(): void {
    this.last = TOLD.map(() => new Uint32Array(0));
    this.state.begin(true);
    this.plansAt = -1;
    this.orders = this.ctx.orders.record.length;
    this.forget();
  }

  /** What was told before the page had a picture of the battle is no news. */
  forget(): void { this.events.length = this.journal.length = this.spice.length = this.fallen.length = 0; }

  pack({ step, hasBegun, due, every }: Omit<When, 'sent' | 'isAsked'>, memory: ArrayBuffer | undefined): Packet {
    const { ctx, state, events, journal, spice, fallen } = this, { shots } = ctx.combatSystem, ids = entityIds().count;
    this.write();
    const orders = ctx.orders.record.slice(this.orders);
    for (const order of orders) { events.value(COMMAND); events.whole(order); this.end(); }
    this.orders = ctx.orders.record.length;
    this.lookAtErrands(ids);

    const cells = BY_CELL[0](ctx).length, { attacks, follows } = this.errands;
    let size = Head.Length * 8 + room(journal.length * 4) + room(fallen.length * 4) + spice.length * 8;
    for (const row of BY_ENTITY) size += room(ids * row(ctx).BYTES_PER_ELEMENT);
    size += room(ids) + room(ids * 4);
    for (const row of BY_SHOT) size += room(shots.count * row(ctx).BYTES_PER_ELEMENT);
    size += room(shots.count * 4);
    for (const row of BY_CELL) size += room(cells * row(ctx).BYTES_PER_ELEMENT);
    size += (state.length + events.length) * 8;
    if (!memory || memory.byteLength < size) memory = new ArrayBuffer(room(size * 1.25));

    const bytes = new Uint8Array(memory), words = new Uint32Array(memory), numbers = new Float64Array(memory);
    numbers.set([step, hasBegun ? 1 : 0, orders.length > 0 ? 1 : 0, due, 0, every, ids, journal.length, fallen.length, spice.length, shots.count, cells, state.length, events.length]);
    let at = Head.Length * 8;
    const put = (row: ArrayBufferView & { BYTES_PER_ELEMENT: number; length: number }, count: number): void => {
      const size = row.BYTES_PER_ELEMENT;
      bytes.set(new Uint8Array(row.buffer, row.byteOffset, Math.min(count, row.length) * size), at);
      at += room(count * size);
    };
    words.set(journal, at / 4); at += room(journal.length * 4);
    words.set(fallen, at / 4); at += room(fallen.length * 4);
    numbers.set(spice, at / 8); at += spice.length * 8;
    for (const row of BY_ENTITY) put(row(ctx), ids);
    put(attacks, ids); put(follows, ids);
    for (const row of BY_SHOT) put(row(ctx), shots.count);
    for (let i = 0; i < shots.count; i++) words[at / 4 + i] = this.words.ofObject(shots.gun[i])!;
    at += room(shots.count * 4);
    for (const row of BY_CELL) put(row(ctx), cells);
    for (const part of [state, events]) { words.set(part.since(0), at / 4); at += part.length * 8; }

    state.length = 0;
    this.forget();
    const fresh = this.words.fresh.splice(0);
    numbers[Head.Sent] = performance.now();
    return { memory, fresh };
  }

  /** The small state, as far as it is not what was sent last. */
  private write(): void {
    const { ctx, state, last } = this;
    state.begin();
    for (let i = 0; i < TOLD.length; i++) {
      const { name, field, holder } = TOLD[i], from = state.length, holds = holder(ctx);
      if (!holds) continue;
      state.value(name);
      state.whole(holds[field], i);
      const now = state.since(from);
      if (isSame(now, last[i])) state.length = from;
      else last[i] = now.slice();
    }
    // All orders of all units are many. They change seldom
    const { commands } = ctx;
    if (commands.version === this.plansAt) return;
    this.plansAt = commands.version;
    state.value('commands.plans');
    state.whole(commands['plans']);
  }

  private lookAtErrands(ids: number): void {
    const { combatSystem } = this.ctx;
    if (this.errands.attacks.length < ids) this.errands = { attacks: new Uint8Array(ids * 2), follows: new Int32Array(ids * 2) };
    const { attacks, follows } = this.errands;
    attacks.fill(0);
    follows.fill(-1);
    for (const eid of unitQuery(this.ctx.game.getWorld())) {
      if (Owner.playerId[eid] !== PLAYER) continue;
      if (combatSystem.isAttackMove(eid)) attacks[eid] = 1;
      follows[eid] = combatSystem.getEscortTarget(eid) ?? -1;
    }
  }
}

function isSame(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Does on the page what the rules have asked for. What is no function is a field that gets this value. */
export function answer(ctx: GameContext, [whom, what, args]: Call): void {
  const on = (whom === '' ? ctx : ctx[whom as keyof GameContext]) as unknown as Record<string, unknown>;
  if (typeof on[what] === 'function') (on[what] as (...args: unknown[]) => void)(...args); else on[what] = args[0];
}

/** On the page: fills the twin with what has come. */
export class Unpacker {
  private reader: PacketReader;
  private known = new Map<string, Known>();
  private told = new Map(TOLD.map(told => [told.name, told]));
  private errands = errands();
  private readonly heard = new Known();
  /** The rules have asked something of the page since somebody set this back. */
  wasCalled = false;
  /** The fallen who have their weapons back for a moment */
  private armed = new Set<number>();

  constructor(private ctx: GameContext) {
    this.reader = new PacketReader(scopeOfBattle(ctx));
    const { combatSystem, terrain } = ctx;
    combatSystem.isAttackMove = eid => this.errands.attacks[eid] === 1;
    combatSystem.getEscortTarget = eid => { const whom = this.errands.follows[eid] ?? -1; return whom < 0 ? undefined : whom; };
    // The rules count the spice of each field, and do it elsewhere
    terrain.onSpiceChange = null;
  }

  /** Of a step that nobody shall see: only the names that it gives count on. */
  skip({ fresh }: Packet): void { this.reader.learn(fresh); }

  /** `isNews`: its events are told. */
  apply({ memory, fresh }: Packet, isNews = true): void {
    const { ctx, reader } = this, { combatSystem, movement, terrain } = ctx, { fighters, shots } = combatSystem;
    reader.learn(fresh);
    const head = new Float64Array(memory, 0, Head.Length), ids = head[Head.Ids];
    let at = Head.Length * 8;
    const world = ctx.game.getWorld();

    const journal = new Uint32Array(memory, at, head[Head.Journal]);
    repeat(world, journal);
    for (const entry of journal) if ((entry & 7) === Did.Add) Selectable.selected[entry >> 8] = 0;
    at += room(journal.byteLength);
    const fallen = new Uint32Array(memory, at, head[Head.Fallen]), had = Array.from(fallen, eid => ({ eid, loadout: fighters.loadout[eid], deployed: fighters.deployed[eid] }));
    at += room(fallen.byteLength);
    const spice = new Float64Array(memory, at, head[Head.Spice]);
    for (let i = 0; i < spice.length; i += 3) terrain.setSpice(spice[i], spice[i + 1], spice[i + 2]);
    at += spice.byteLength;

    const take = (row: ArrayLike<number> & ArrayBufferView & { BYTES_PER_ELEMENT: number; set(from: ArrayLike<number>): void }, count: number): void => {
      row.set(new (row.constructor as Uint8ArrayConstructor)(memory, at, Math.min(count, row.length)));
      at += room(count * row.BYTES_PER_ELEMENT);
    };
    movement['ensure'](ids);
    if (this.errands.attacks.length < ids) this.errands = { attacks: new Uint8Array(ids * 2), follows: new Int32Array(ids * 2) };
    for (const row of BY_ENTITY) take(row(ctx), ids);
    take(this.errands.attacks, ids); take(this.errands.follows, ids);
    const count = shots.count = head[Head.Shots];
    for (const row of BY_SHOT) take(row(ctx), count);
    const guns = new Uint32Array(memory, at, count);
    shots.gun.length = count;
    for (let i = 0; i < count; i++) shots.gun[i] = reader.word(guns[i]) as Gun;
    at += room(guns.byteLength);
    // Before the first step nobody has looked
    const cells = head[Head.Cells];
    for (const row of BY_CELL) if (cells > 0) take(row(ctx), cells);

    reader.open(memory, at / 8, head[Head.State]);
    while (!reader.isAtEnd) this.part(reader.value() as string);
    at += head[Head.State] * 8;
    this.follow();

    if (isNews) {
      // Who fell in this step may have shot before: until his end is told he has his weapons
      for (const one of had) if (fighters.loadout[one.eid] < 0 && one.loadout >= 0) this.arm(one.eid, one);
      reader.open(memory, at / 8, head[Head.Events]);
      while (!reader.isAtEnd) this.event();
      for (const eid of this.armed) this.arm(eid, null);
      combatSystem.damage.bursting = -1;
      ctx.orders.isOfOther = false;
    }
  }

  private arm(eid: number, as: { loadout: number; deployed: number } | null): void {
    const { fighters } = this.ctx.combatSystem;
    fighters.loadout[eid] = as?.loadout ?? -1;
    fighters.deployed[eid] = as?.deployed ?? 0;
    if (as) this.armed.add(eid); else this.armed.delete(eid);
  }

  private part(name: string): void {
    const { ctx, reader } = this, told = this.told.get(name);
    const holder = (told ? told.holder(ctx) : ctx.commands) as Record<string, unknown>, field = told ? told.field : 'plans';
    let known = this.known.get(name);
    if (!known) this.known.set(name, known = new Known());
    holder[field] = reader.part(holder[field], known);
  }

  /** What follows from the rest, and the rules keep for themselves. */
  private follow(): void {
    const { ctx } = this, { buildings } = ctx.combatSystem.nearby, { fighters } = ctx.combatSystem, world = ctx.game.getWorld();
    ctx.buildingGrid.update(world);
    buildings.length = 0;
    for (const is of ctx.buildingGrid['standing']) if (fighters.lives(is >> 8)) buildings.push(is >> 8);
  }

  private event(): void {
    const { ctx, reader } = this, name = reader.value() as string;
    const value = reader.part(undefined, this.heard, true), bursting = reader.number();
    ctx.orders.isOfOther = reader.number() === 1;
    if (name === COMMAND) { ctx.orders.record.push(value as RecordedOrder); return; }
    if (name === CALL) { answer(ctx, value as Call); this.wasCalled = true; return; }
    if (name === 'unit:died') {
      const { entityId } = value as EventMap['unit:died'];
      if (this.armed.has(entityId)) this.arm(entityId, null);
      Selectable.selected[entityId] = 0;
    }
    ctx.combatSystem.damage.bursting = bursting;
    EventBus.emit(name as EventName, value as never);
  }
}
