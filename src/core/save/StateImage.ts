/**
 * Writes objects down and puts them back, without knowing what they are for.
 *
 * Everything reachable from the parts is written: numbers, strings, arrays,
 * Maps, Sets, typed arrays, plain objects and the classes of the scope. What
 * is neither writable nor declared throws and names its path, so state that
 * somebody adds later cannot be lost without a word.
 *
 * A class declares its exceptions:
 *   static readonly transient = ['worker', 'dying[].mesh'];  // not written: functions, pictures, caches
 *   static readonly state = ['target', 'zoom'];              // only these: a class that mostly draws
 *
 * Objects met twice are written once. The game's data (rules, AI scripts, map)
 * and the systems are written as their name or path, never copied.
 */

export type Numbers = Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array;
type Primitive = number | string | boolean | null;
/** A primitive, or a list that starts with its kind (see `Writer.composite`). */
export type Node = Primitive | NodeList;
interface NodeList extends Array<Node> {}

export interface StateImage {
  parts: Record<string, Node>;
  /** The contents of the typed arrays, referred to by number. */
  blobs: Numbers[];
}

type Constructor = { readonly prototype: object };

export interface Scope {
  /** Systems and pictures: referred to by name. */
  names: ReadonlyMap<object, string>;
  /** The game's data: referred to by path. */
  data: DataPaths;
  /** Classes whose objects occur inside the state. */
  classes: Readonly<Record<string, Constructor>>;
}

export const NUMBERS: Record<string, new (length: number) => Numbers> = {
  Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array,
};

/** The save does not fit this version of the game. */
export class SaveMismatch extends Error {}

export function isPlain(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// --- The game's data -------------------------------------------------------

export type PathKey = string | number;

/** Finds the path of every object inside the game's data, and the object of every path. */
export class DataPaths {
  private paths = new Map<object, PathKey[]>();

  constructor(private roots: Record<string, object | null>) {
    for (const [name, root] of Object.entries(roots)) if (root) this.walk(root, [name]);
  }

  has(value: object): boolean {
    return this.paths.has(value);
  }

  pathOf(value: object): readonly PathKey[] | undefined {
    return this.paths.get(value);
  }

  resolve(path: readonly PathKey[]): object {
    let at: unknown = this.roots;
    for (const key of path) at = at instanceof Map ? at.get(key) : (at as Record<PathKey, unknown> | undefined)?.[key];
    if (typeof at !== 'object' || at === null) throw new SaveMismatch(`The game has no data at ${path.join('.')}`);
    return at;
  }

  private walk(value: unknown, path: PathKey[]): void {
    if (typeof value !== 'object' || value === null || this.paths.has(value)) return;
    const inside = value instanceof Map ? value.entries()
      : Array.isArray(value) ? value.entries()
      : isPlain(value) ? Object.entries(value)
      : null;
    if (!inside && !(value instanceof Set) && !ArrayBuffer.isView(value)) return;
    this.paths.set(value, path);
    for (const [key, child] of inside ?? []) {
      if (typeof key === 'string' || typeof key === 'number') this.walk(child, [...path, key]);
    }
  }
}

// --- What the classes declare ----------------------------------------------

interface Declarations { transient?: readonly string[]; state?: readonly string[] }

/** The own fields of an object that belong to the state. */
export function fieldsOf(value: object, hidden: readonly string[]): string[] {
  const { state } = value.constructor as Declarations;
  return state ? [...state] : Object.keys(value).filter(key => !hidden.includes(key));
}

export function hiddenOf(value: object): readonly string[] {
  return (value.constructor as Declarations).transient ?? NOTHING;
}

const NOTHING: readonly string[] = [];

/** 'dying[].mesh' seen from inside the field `dying` is '[].mesh', and from inside its elements 'mesh'. */
export function inside(hidden: readonly string[], prefix: string): readonly string[] {
  if (hidden.length === 0) return NOTHING;
  return hidden.filter(entry => entry.startsWith(prefix) && entry.length > prefix.length)
    .map(entry => entry.slice(prefix.length).replace(/^\./, ''));
}

// --- Writing ---------------------------------------------------------------

/** The systems keep lists with room for 100,000 entities: how long the list is without the equal numbers at its end. */
function usedLength(numbers: Numbers): number {
  const { buffer, byteOffset, byteLength, length, BYTES_PER_ELEMENT: size } = numbers;
  if (length === 0 || byteOffset % 4 !== 0 || byteLength % 4 !== 0 || size > 4) return length;
  const words = new Int32Array(buffer, byteOffset, byteLength / 4), last = words[words.length - 1];
  const even = size === 4 || (size === 2 ? last >> 16 === last << 16 >> 16 : last >> 8 === last << 8 >> 8);
  if (!even) return length;
  let end = words.length;
  while (end > 0 && words[end - 1] === last) end--;
  return end * 4 / size;
}

class Writer {
  readonly blobs: Numbers[] = [];
  private numbers = new Map<object, number>();
  private path: string[] = [];

  constructor(private scope: Scope) {}

  part(name: string, value: object): Node {
    this.path = [name];
    return this.composite(value, NOTHING, true);
  }

  private child(key: string, value: unknown, hidden: readonly string[]): Node {
    this.path.push(key);
    const node = this.value(value, hidden);
    this.path.pop();
    return node;
  }

  private value(value: unknown, hidden: readonly string[]): Node {
    const name = this.scope.names.get(value as object);
    if (name !== undefined) return ['part', name];
    switch (typeof value) {
      case 'number': return Number.isFinite(value) && !Object.is(value, -0) ? value : ['number', Object.is(value, -0) ? '-0' : String(value)];
      case 'string': case 'boolean': return value;
      case 'undefined': return ['undefined'];
      case 'object': break;
      default: return this.refuse(`a ${typeof value}`);
    }
    if (value === null) return null;
    const path = this.scope.data.pathOf(value);
    if (path) return ['data', ...path];
    const number = this.numbers.get(value);
    if (number !== undefined) return ['same', number];
    return this.composite(value, hidden, false);
  }

  private composite(value: object, hidden: readonly string[], isPart: boolean): Node {
    this.numbers.set(value, this.numbers.size);
    if (Array.isArray(value)) {
      const each = inside(hidden, '[]');
      const node: Node = ['array'];
      for (let i = 0; i < value.length; i++) node.push(i in value ? this.child(`[${i}]`, value[i], each) : ['hole']);
      return node;
    }
    if (value instanceof Map) {
      const each = inside(hidden, '[]');
      const node: Node = ['map'];
      for (const [key, element] of value) node.push(this.child('(key)', key, NOTHING), this.child(`[${String(key)}]`, element, each));
      return node;
    }
    if (value instanceof Set) {
      const node: Node = ['set'];
      for (const element of value) node.push(this.child('[]', element, NOTHING));
      return node;
    }
    if (ArrayBuffer.isView(value)) {
      const type = value.constructor.name;
      if (!(type in NUMBERS)) return this.refuse(`a ${type}`);
      const numbers = value as Numbers, used = usedLength(numbers);
      return ['numbers', type, this.blobs.push(numbers.subarray(0, used)) - 1, numbers.length, this.value(used < numbers.length ? numbers[used] : 0, NOTHING)];
    }
    if (isPlain(value)) {
      const node: Node = ['object'];
      for (const key of Object.keys(value)) {
        if (!hidden.includes(key)) node.push(key, this.child(key, (value as Record<string, unknown>)[key], inside(hidden, key)));
      }
      return node;
    }
    // Class names do not survive the minifier: a part is recognized by its place, the others by the table
    const name = isPart ? '' : Object.keys(this.scope.classes).find(key => this.scope.classes[key].prototype === Object.getPrototypeOf(value));
    if (name === undefined) return this.refuse(`an object of the class ${value.constructor?.name}`);
    const declared = hiddenOf(value);
    const node: Node = ['class', name];
    for (const key of fieldsOf(value, declared)) node.push(key, this.child(key, (value as Record<string, unknown>)[key], inside(declared, key)));
    return node;
  }

  private refuse(what: string): never {
    throw new Error(`Cannot save ${this.path.join('.').replaceAll('.[', '[')}: ${what}. Make it data, or declare it in the class (see core/save/StateImage.ts).`);
  }
}

/** The state of all parts as it is at this moment. */
export function writeState(scope: Scope, parts: ReadonlyMap<string, object>): StateImage {
  const writer = new Writer(scope);
  const image: StateImage = { parts: {}, blobs: writer.blobs };
  for (const [name, value] of parts) image.parts[name] = writer.part(name, value);
  // Taken last and at once, so that the writing above stays free of copies
  image.blobs = writer.blobs.map(blob => blob.slice());
  return image;
}

// --- Reading ---------------------------------------------------------------

const NOT_WANTED = {};

class Reader {
  private objects: object[] = [];
  private taken = new Set<object>();
  private byName: Map<string, object>;

  constructor(private scope: Scope, private blobs: readonly Numbers[], private lacks: ReadonlySet<string>) {
    this.byName = new Map([...scope.names].map(([value, name]) => [name, value]));
  }

  part(name: string, node: Node, live: object): void {
    if (this.composite(node, live, true, name) !== live) throw new SaveMismatch(`${name} is of another kind`);
  }

  /** Passes over what is not wanted: the objects in it count all the same. */
  skip(node: Node): void {
    if (!Array.isArray(node) || ['number', 'undefined', 'part', 'data', 'same', 'hole'].includes(node[0] as string)) return;
    this.objects.push(NOT_WANTED);
    for (const inner of node.slice(1)) this.skip(inner);
  }

  private value(node: Node, live: unknown, where: string): unknown {
    if (!Array.isArray(node)) return node;
    switch (node[0]) {
      case 'number': return Number(node[1]);
      case 'undefined': return undefined;
      case 'part': {
        const part = this.byName.get(node[1] as string);
        if (!part) throw new SaveMismatch(`${where} refers to the unknown part ${String(node[1])}`);
        return part;
      }
      case 'data': return this.scope.data.resolve(node.slice(1) as PathKey[]);
      case 'same': return this.objects[node[1] as number];
      default: return this.composite(node, live, false, where);
    }
  }

  /**
   * Others hold on to the Maps, Sets, buffers and systems of the running game,
   * so these are filled in place where the game has one at the same place.
   */
  private reusable<T extends object>(live: unknown, prototype: T): T | null {
    if (typeof live !== 'object' || live === null || Object.getPrototypeOf(live) !== prototype) return null;
    return this.taken.has(live) || this.scope.data.has(live) ? null : live as T;
  }

  private take<T extends object>(value: T): T {
    this.taken.add(value);
    this.objects.push(value);
    return value;
  }

  private composite(node: Node, live: unknown, isPart: boolean, where: string): object {
    const [kind, ...content] = node as [string, ...Node[]];
    switch (kind) {
      case 'array': {
        const array = this.take(isPart ? live as unknown[] : []);
        array.length = 0;
        for (const element of content) {
          if (Array.isArray(element) && element[0] === 'hole') array.length++;
          else array.push(this.value(element, undefined, where));
        }
        return array;
      }
      case 'map': {
        const map = this.take(this.reusable(live, Map.prototype) ?? new Map<unknown, unknown>());
        map.clear();
        for (let i = 0; i < content.length; i += 2) map.set(this.value(content[i], undefined, where), this.value(content[i + 1], undefined, where));
        return map;
      }
      case 'set': {
        const set = this.take(this.reusable(live, Set.prototype) ?? new Set<unknown>());
        set.clear();
        for (const element of content) set.add(this.value(element, undefined, where));
        return set;
      }
      case 'numbers': {
        const [name, blob, length, rest] = content as [string, number, number, Node];
        const type = NUMBERS[name];
        const same = this.reusable(live, type.prototype as Numbers);
        const numbers = this.take(same?.length === length ? same : new type(length));
        numbers.set(this.blobs[blob]);
        numbers.fill(this.value(rest, undefined, where) as number, this.blobs[blob].length);
        return numbers;
      }
      case 'object': {
        const object = this.take(isPart ? live as Record<string, unknown> : {});
        for (const key of Object.keys(object)) delete object[key];
        for (let i = 0; i < content.length; i += 2) object[content[i] as string] = this.value(content[i + 1], undefined, `${where}.${String(content[i])}`);
        return object;
      }
      case 'class': return this.classObject(content, live, isPart, where);
      default: throw new SaveMismatch(`${where} has the unknown kind ${kind}`);
    }
  }

  private classObject([name, ...fields]: Node[], live: unknown, isPart: boolean, where: string): object {
    const prototype = isPart ? Object.getPrototypeOf(live) as object : this.scope.classes[name as string]?.prototype;
    if (!prototype) throw new SaveMismatch(`${where} has the unknown class ${String(name)}`);
    const existing = isPart ? live as object : this.reusable(live, prototype);
    const object = this.take(existing ?? Object.create(prototype) as object) as Record<string, unknown>;
    const hidden = hiddenOf(object);
    if (!existing && hidden.length > 0) throw new SaveMismatch(`${where} needs a ${String(name)} that the game has not made`);

    const saved = new Set<string>();
    for (let i = 0; i < fields.length; i += 2) saved.add(fields[i] as string);
    if (existing) {
      for (const key of fieldsOf(object, hidden)) if (!saved.has(key) && !this.lacks.has(`${where}.${key}`)) throw new SaveMismatch(`The save does not know ${where}.${key}`);
    }
    for (let i = 0; i < fields.length; i += 2) {
      const key = fields[i] as string;
      object[key] = this.value(fields[i + 1], object[key], `${where}.${key}`);
    }
    return object;
  }
}

/**
 * Puts the state back into the parts of a freshly started game. `isPartial`: what else is in the image belongs to somebody else. `lacks`: fields
 * that did not exist yet when it was written; they stay as the game was started.
 */
export function readState(scope: Scope, parts: ReadonlyMap<string, object>, image: StateImage, isPartial = false, lacks: ReadonlySet<string> = new Set()): void {
  const reader = new Reader(scope, image.blobs, lacks);
  for (const name of parts.keys()) if (!(name in image.parts)) throw new SaveMismatch(`The save does not know ${name}`);
  for (const [name, node] of Object.entries(image.parts)) {
    const live = parts.get(name);
    if (live) reader.part(name, node, live);
    else if (isPartial) reader.skip(node);
    else throw new SaveMismatch(`The game has no ${name}`);
  }
}

// --- Comparing -------------------------------------------------------------

/** A number for the whole state: equal states have equal numbers. */
export function hashState(image: StateImage): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  const mix = (value: number) => {
    a = Math.imul(a ^ value, 2654435761);
    b = Math.imul(b ^ value, 1597334677);
  };
  const text = JSON.stringify(image.parts);
  for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i));
  for (const blob of image.blobs) for (const byte of new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength)) mix(byte);
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (b >>> 0).toString(16).padStart(8, '0') + (a >>> 0).toString(16).padStart(8, '0');
}

/** The first places where two states differ, as `path: here | there`. */
export function differences(here: StateImage, there: StateImage, limit = 1): string[] {
  const found: string[] = [];
  const show = (node: Node | undefined) => { const text = JSON.stringify(node) ?? 'nothing'; return text.length > 120 ? `${text.slice(0, 120)}...` : text; };
  const compare = (x: Node | undefined, y: Node | undefined, path: string): void => {
    if (found.length >= limit) return;
    if (!Array.isArray(x) || !Array.isArray(y) || x[0] !== y[0]) {
      if (JSON.stringify(x) !== JSON.stringify(y)) found.push(`${path}: ${show(x)} | ${show(y)}`);
      return;
    }
    if (x[0] === 'numbers') {
      const p = here.blobs[x[2] as number], q = there.blobs[y[2] as number];
      const longer = p.length >= q.length ? p : q, at = longer.findIndex((_, i) => !Object.is(p[i], q[i]));
      if (at >= 0) found.push(`${path}[${at}]: ${p[at] ?? show(x[4] as Node)} | ${q[at] ?? show(y[4] as Node)}`);
      else if (x[3] !== y[3]) found.push(`${path}.length: ${x[3]} | ${y[3]}`);
      return;
    }
    const start = x[0] === 'class' ? 2 : 1;
    const keyed = x[0] === 'class' || x[0] === 'object' || x[0] === 'map';
    for (let i = start; i < Math.max(x.length, y.length) && found.length < limit; i += keyed ? 2 : 1) {
      if (!keyed) { compare(x[i] as Node, y[i] as Node, `${path}[${i - start}]`); continue; }
      if (JSON.stringify(x[i]) !== JSON.stringify(y[i])) { found.push(`${path}, entry ${(i - start) / 2}: ${show(x[i] as Node)} | ${show(y[i] as Node)}`); return; }
      compare(x[i + 1] as Node, y[i + 1] as Node, x[0] === 'map' ? `${path}[${show(x[i] as Node)}]` : `${path}.${String(x[i])}`);
    }
  };
  for (const name of new Set([...Object.keys(here.parts), ...Object.keys(there.parts)])) compare(here.parts[name], there.parts[name], name);
  return found;
}
