/**
 * Small state as rows of numbers, for a packet from the rules to their twin on the page.
 *
 * It writes what core/save/StateImage.ts writes, by the same declarations, but into memory that is used again, and reads
 * it into the objects that are there. Every value takes eight bytes: a number is itself, all else is a number that no sum
 * ever gives (NaN with a mark), with its kind and an argument in it. What both sides know by a name, strings, the game's
 * data and the systems, is a word: its number in a list that grows on both sides.
 *
 * Objects keep who they are: a worm or a ship that the picture has met is the same object after the next step. Of hundreds
 * in a list most are as they were: of such a one only its number is sent.
 */
import { NUMBERS, fieldsOf, hiddenOf, inside, isPlain, type Numbers, type PathKey, type Scope } from '../core/save/StateImage';

/** Something that is called by its number from now on */
export type Word = string | { data: readonly PathKey[] } | { part: string };

const MARK = 0x7ffe0000;
const enum Kind { Null, Undefined, True, False, Word, Same, Array, Map, Set, Object, Class, Numbers, Kept }

const TYPES = Object.values(NUMBERS);
const NOTHING: readonly string[] = [];

/** What the writer knows of an object: its number, the part in which it was written last; `isNamed`: it is a part itself, and has a name for all others */
interface Tag { id: number; part: number; isNamed: boolean; /** What was written of it, if it holds nothing but simple values: in which round and for which part of the state */ sent: Uint32Array | null; round: number; slot: number }

/** What is called by its number already */
export class Words {
  /** Those that the other side does not know yet: whoever sends them empties the list. */
  readonly fresh: Word[] = [];
  private numbers = new Map<unknown, number>();

  constructor(private scope: Scope) {}

  of(text: string): number { return this.numbers.get(text) ?? this.learn(text, text); }

  /** Undefined for an object that belongs to the state. */
  ofObject(value: object): number | undefined {
    const number = this.numbers.get(value);
    if (number !== undefined) return number;
    const part = this.scope.names.get(value), data = part === undefined ? this.scope.data.pathOf(value) : undefined;
    return part !== undefined ? this.learn(value, { part }) : data && this.learn(value, { data });
  }

  private learn(key: unknown, word: Word): number {
    const number = this.numbers.size;
    this.numbers.set(key, number);
    this.fresh.push(word);
    return number;
  }
}

export class PacketWriter {
  private numbers = new Float64Array(1024);
  private halves = new Uint32Array(this.numbers.buffer);
  /** So many values stand here. */
  length = 0;
  private tags = new WeakMap<object, Tag>();
  private lastId = 0;
  private part = 0;
  /** So many times the state was written */
  private round = 0;
  /** The part of the state that is written now, or -1 for an event */
  private slot = -1;
  private classes: Map<object, number>;

  constructor(scope: Scope, private words: Words) {
    this.classes = new Map(Object.values(scope.classes).map((type, i) => [type.prototype, i]));
  }

  /** What stands here, from a place on. */
  since(start: number): Uint32Array { return this.halves.subarray(start * 2, this.length * 2); }

  /** The state is written once more. All that was written the last time has come to the other side, or `isNew`: nobody knows that. */
  begin(isNew = false): void { this.round += isNew ? 2 : 1; }

  /** A whole part: an object that comes again in another part is written again. `slot`: which part of the state it is. */
  whole(value: unknown, slot = -1): void {
    this.part++;
    this.slot = slot;
    if (typeof value === 'object' && value !== null && !this.tags.has(value)) this.tags.set(value, this.tag(this.words.ofObject(value) !== undefined));
    if (typeof value === 'object' && value !== null) this.content(value, this.tags.get(value)!, NOTHING); else this.value(value);
  }

  private tag(isNamed: boolean): Tag { return { id: ++this.lastId, part: 0, isNamed, sent: null, round: 0, slot: -1 }; }

  value(value: unknown, hidden: readonly string[] = NOTHING): void {
    switch (typeof value) {
      case 'number': this.number(value); return;
      case 'string': this.mark(Kind.Word, this.words.of(value)); return;
      case 'boolean': this.mark(value ? Kind.True : Kind.False); return;
      case 'undefined': this.mark(Kind.Undefined); return;
      case 'object': if (value === null) this.mark(Kind.Null); else this.object(value, hidden); return;
      default: throw new Error(`The page cannot be told a ${typeof value}: say in the class that it is no state (core/save/StateImage.ts)`);
    }
  }

  number(value: number): void {
    if (this.length === this.numbers.length) this.grow(this.length + 1);
    this.numbers[this.length++] = value;
  }

  private mark(kind: Kind, argument = 0): void {
    if (this.length === this.numbers.length) this.grow(this.length + 1);
    this.halves[this.length * 2] = argument;
    this.halves[this.length * 2 + 1] = MARK | kind;
    this.length++;
  }

  private grow(least: number): void {
    const bigger = new Float64Array(Math.max(least, this.numbers.length * 2));
    // As bytes: a marked number must stay as it is
    new Uint32Array(bigger.buffer).set(this.halves);
    this.numbers = bigger;
    this.halves = new Uint32Array(bigger.buffer);
  }

  private object(value: object, hidden: readonly string[]): void {
    let tag = this.tags.get(value);
    if (!tag) {
      const word = this.words.ofObject(value);
      if (word !== undefined) { this.mark(Kind.Word, word); return; }
      this.tags.set(value, tag = this.tag(false));
    }
    if (tag.part === this.part) this.mark(Kind.Same, tag.id);
    else if (tag.isNamed) this.mark(Kind.Word, this.words.ofObject(value)!);
    else this.content(value, tag, hidden);
  }

  private content(value: object, tag: Tag, hidden: readonly string[]): void {
    tag.part = this.part;
    const from = this.length;

    if (Array.isArray(value)) {
      const each = inside(hidden, '[]');
      this.mark(Kind.Array, tag.id);
      this.number(value.length);
      for (let i = 0; i < value.length; i++) this.value(value[i], each);
    } else if (value instanceof Map) {
      const each = inside(hidden, '[]');
      this.mark(Kind.Map, tag.id);
      this.number(value.size);
      for (const [key, element] of value) { this.value(key); this.value(element, each); }
    } else if (value instanceof Set) {
      this.mark(Kind.Set, tag.id);
      this.number(value.size);
      for (const element of value) this.value(element);
    } else if (ArrayBuffer.isView(value)) this.list(value as Numbers, tag.id);
    else if (isPlain(value)) {
      const keys = Object.keys(value);
      this.mark(Kind.Object, tag.id);
      this.number(keys.length);
      for (const key of keys) { this.value(key); this.value((value as Record<string, unknown>)[key]); }
      this.keepIfSame(tag, from, value, keys);
    } else {
      const type = this.classes.get(Object.getPrototypeOf(value) as object), declared = hiddenOf(value), keys = fieldsOf(value, declared);
      if (type === undefined) throw new Error(`The page cannot be told an object of the class ${value.constructor?.name}: name the class in core/save/GameState.ts`);
      this.mark(Kind.Class, tag.id);
      this.number(type);
      this.number(keys.length);
      for (const key of keys) { this.value(key); this.value((value as Record<string, unknown>)[key], inside(declared, key)); }
      this.keepIfSame(tag, from, value, keys);
    }
  }

  /** It holds only simple values, and they are those that the other side had in this part after the last round: its number is enough. */
  private keepIfSame(tag: Tag, from: number, value: object, keys: readonly string[]): void {
    if (this.slot < 0) return;
    for (const key of keys) { const held = (value as Record<string, unknown>)[key]; if (typeof held === 'object' && held !== null) return; }
    const isThere = tag.round === this.round - 1 && tag.slot === this.slot, now = this.since(from), { sent } = tag;
    tag.round = this.round;
    tag.slot = this.slot;
    if (!sent || sent.length !== now.length) { tag.sent = now.slice(); return; }
    let isSame = true;
    for (let i = 0; i < now.length; i++) if (sent[i] !== now[i]) { isSame = false; sent[i] = now[i]; }
    if (!isSame || !isThere) return;
    this.length = from;
    this.mark(Kind.Kept, tag.id);
  }

  private list(list: Numbers, id: number): void {
    const words = Math.ceil(list.byteLength / 8);
    this.mark(Kind.Numbers, id);
    this.number(TYPES.findIndex(type => list instanceof type));
    this.number(list.length);
    if (this.length + words > this.numbers.length) this.grow(this.length + words);
    new Uint8Array(this.numbers.buffer, this.length * 8, list.byteLength).set(new Uint8Array(list.buffer, list.byteOffset, list.byteLength));
    this.length += words;
  }
}

/** The objects of one part by their numbers, as they were read last, and some that are gone */
export class Known {
  objects = new Map<number, object>();
  /** So many are in it now, as it was read last */
  count = 0;
}
/** When so many more stand there than twice what was read, those that are gone are forgotten. */
const GONE = 64;

export class PacketReader {
  private numbers = new Float64Array(0);
  private halves = new Uint32Array(0);
  private at = 0;
  private end = 0;
  private words: unknown[] = [];
  private byName: Map<string, object>;
  private classes: readonly { readonly prototype: object }[];
  private named = new WeakSet<object>();
  /** Of the objects that are being read, one inside the other */
  private keys: string[] = [];
  private now = new Map<number, object>();
  /** Only while those that are gone are left out: where the others come from */
  private before: Map<number, object> | null = null;
  private met = 0;
  private isPassing = false;

  constructor(private scope: Scope) {
    this.byName = new Map([...scope.names].map(([value, name]) => [name, value]));
    this.classes = Object.values(scope.classes);
  }

  learn(fresh: readonly Word[]): void {
    for (const word of fresh) this.words.push(typeof word === 'string' ? word : 'data' in word ? this.scope.data.resolve(word.data) : this.byName.get(word.part));
  }

  /** From now on it reads here: so many values, from the eighth byte `start` on. */
  open(memory: ArrayBuffer, start: number, length: number): void {
    this.numbers = new Float64Array(memory, 0, memory.byteLength >> 3);
    this.halves = new Uint32Array(memory, 0, memory.byteLength >> 2);
    this.at = start;
    this.end = start + length;
  }

  word(number: number): unknown { return this.words[number]; }

  get isAtEnd(): boolean { return this.at >= this.end; }

  /**
   * Reads the next value into `live` where that is of its kind, and returns what stands for it. `known` says who is who.
   * `isPassing`: its objects are in no state, like those of an event.
   */
  part(live: unknown, known: Known, isPassing = false): unknown {
    const isFull = known.objects.size > known.count * 2 + GONE;
    this.before = isFull ? known.objects : null;
    this.now = isFull ? known.objects = new Map() : known.objects;
    this.met = 0;
    this.isPassing = isPassing;
    const value = this.value(live);
    known.count = this.met;
    return value;
  }

  number(): number { return this.numbers[this.at++]; }

  value(live?: unknown): unknown {
    const half = this.halves[this.at * 2 + 1];
    if ((half & 0xffff0000) !== MARK) return this.numbers[this.at++];
    const argument = this.halves[this.at++ * 2];
    switch ((half & 0xffff) as Kind) {
      case Kind.Null: return null;
      case Kind.Undefined: return undefined;
      case Kind.True: return true;
      case Kind.False: return false;
      case Kind.Word: return this.words[argument];
      case Kind.Same: return this.now.get(argument);
      case Kind.Kept: {
        const kept = this.find(argument, undefined, Object.prototype);
        if (!kept) throw new Error('The rules say that something has not changed, and the page does not know it');
        return kept;
      }
      case Kind.Array: {
        const length = this.number(), list = this.find<unknown[]>(argument, live, Array.prototype) ?? this.keep(argument, []);
        list.length = length;
        for (let i = 0; i < length; i++) list[i] = this.value(list[i]);
        return list;
      }
      case Kind.Map: {
        const size = this.number(), map = this.find<Map<unknown, unknown>>(argument, live, Map.prototype) ?? this.keep(argument, new Map());
        map.clear();
        for (let i = 0; i < size; i++) { const key = this.value(); map.set(key, this.value()); }
        return map;
      }
      case Kind.Set: {
        const size = this.number(), set = this.find<Set<unknown>>(argument, live, Set.prototype) ?? this.keep(argument, new Set());
        set.clear();
        for (let i = 0; i < size; i++) set.add(this.value());
        return set;
      }
      case Kind.Object: return this.fields(this.find<Record<string, unknown>>(argument, live, Object.prototype) ?? this.keep(argument, {}), true);
      case Kind.Class: {
        const { prototype } = this.classes[this.number()];
        return this.fields(this.find<Record<string, unknown>>(argument, live, prototype) ?? this.keep(argument, Object.create(prototype) as Record<string, unknown>), false);
      }
      case Kind.Numbers: {
        const type = TYPES[this.number()], length = this.number(), same = this.find<Numbers>(argument, live, type.prototype);
        const list = same?.length === length ? same : this.keep(argument, new type(length));
        new Uint8Array(list.buffer, list.byteOffset, list.byteLength).set(new Uint8Array(this.numbers.buffer, this.at * 8, list.byteLength));
        this.at += Math.ceil(list.byteLength / 8);
        return list;
      }
    }
  }

  /** `isWhole`: nothing else is in this object. */
  private fields(object: Record<string, unknown>, isWhole: boolean): object {
    const count = this.number(), from = this.keys.length;
    for (let i = 0; i < count; i++) {
      const key = this.value() as string;
      this.keys.push(key);
      object[key] = this.value(object[key]);
    }
    if (isWhole && Object.keys(object).length !== count) for (const key of Object.keys(object)) if (!this.keys.includes(key, from)) delete object[key];
    this.keys.length = from;
    return object;
  }

  private keep<T extends object>(id: number, object: T): T {
    this.met++;
    this.now.set(id, object);
    if (!this.isPassing) this.named.add(object);
    return object;
  }

  /** The object with this number, or the one that the battle has in this place since it began. */
  private find<T extends object>(id: number, live: unknown, prototype: object): T | null {
    const known = this.now.get(id);
    if (known) { this.met++; return known as T; }
    const before = this.before?.get(id);
    if (before) return this.keep(id, before as T);
    if (typeof live !== 'object' || live === null || Object.getPrototypeOf(live) !== prototype || this.named.has(live) || this.scope.data.has(live)) return null;
    return this.keep(id, live as T);
  }
}
