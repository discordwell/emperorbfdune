/**
 * The half of the rules that is written in Rust (rust/, docs/ENGINE.md): one block of memory with a column for each field,
 * which both sides read and write, and a few functions.
 */
import { COMPONENTS, moveColumns } from '../core/ECS';
import { simRng } from '../utils/DeterministicRNG';

export type Numbers = Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array | Float32Array | Float64Array;
type Maker = new (buffer: ArrayBufferLike, offset: number, length: number) => Numbers;
const KINDS: Record<string, Maker> = {
  u8: Uint8Array, i8: Int8Array, u16: Uint16Array, i16: Int16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array, f64: Float64Array,
};

/** What the rules in Rust ask of those in TypeScript while they run. Who answers is said by `RustMovement` and `RustCombat`. */
export type Answers = Record<string, (...args: number[]) => number | void>;

export class Engine {
  /** By the names in rust/src/world.rs */
  readonly columns: Record<string, Numbers> = {};
  readonly call: Record<string, (...args: number[]) => number>;
  readonly world: number;
  private readonly memory: WebAssembly.Memory;

  constructor({ exports }: WebAssembly.Instance, readonly answers: Answers) {
    const { memory, ...call } = exports as unknown as { memory: WebAssembly.Memory } & Record<string, (...args: number[]) => number>;
    this.call = call;
    this.memory = memory;
    this.world = call.world();
    const at = call.columns(), list = new Uint8Array(memory.buffer, at);
    for (const line of new TextDecoder().decode(list.subarray(0, list.indexOf(0))).split('\n')) {
      const [name, kind, offset, length] = line.split(' ');
      if (name) this.columns[name] = new KINDS[kind](memory.buffer, this.world + Number(offset), Number(length));
    }
    const names = Object.keys(COMPONENTS).join();
    if (names !== COMPONENT_ORDER) throw new Error(`The components of core/ECS.ts are not those of rust/src/world.rs: ${names}`);
    moveColumns(this.columns as Parameters<typeof moveColumns>[0], this.columns.components as Uint32Array);
    shareRandomNumbers(this.columns.random as Int32Array);
  }

  /** What lies at an address that a function gave back. The memory never grows, so this view lasts as long as what it shows. */
  bytes(at: number, length: number): Uint8Array { return new Uint8Array(this.memory.buffer, at, length); }
}

/** As the bits in rust/src/world.rs (`has`) stand */
const COMPONENT_ORDER = 'Position,Velocity,Rotation,TurretRotation,Health,Owner,UnitType,BuildingType,MoveTarget,AttackTarget,Harvester,Body,Selectable,Combat,Armour,'
  + 'Production,PowerSource,Veterancy,Speed,ViewRange,Shield,Renderable';

/** Both sides draw from one stream: its four numbers lie in the common memory. */
function shareRandomNumbers(state: Int32Array): void {
  const now = simRng.getState();
  (['s0', 's1', 's2', 's3'] as const).forEach((name, i) => {
    Object.defineProperty(simRng, name, { get: () => state[i], set: (value: number) => { state[i] = value; }, configurable: true, enumerable: true });
  });
  simRng.setState(now);
}

export type EngineChoice = 'rust' | 'old';
let here: EngineChoice = 'rust';
/** The one of this page: neither can go on with what the other has saved. */
export const engineHere = (): EngineChoice => here;
export function setEngineHere(engine: EngineChoice): void { here = engine; }

let program: Promise<WebAssembly.Module> | null = null;
/** Also before anybody needs it: then a battle does not wait for it. */
export const readEngine = (): Promise<WebAssembly.Module> => program ??= import('./bytes').then(({ default: bytes }) => WebAssembly.compile(bytes));

/** Each battle has a memory of its own. */
export async function openEngine(): Promise<Engine> {
  const answers: Answers = {};
  const instance = await WebAssembly.instantiate(await readEngine(), {
    // Each question goes to whoever has taken it over by then
    env: new Proxy({}, { get: (_, name: string) => (...args: number[]) => answers[name](...args) }) as WebAssembly.ModuleImports,
  });
  return new Engine(instance, answers);
}

/** Puts the columns of the engine into the place of an object's own, by their names and with what these hold so far. */
export function adopt(target: object, prefix: string, { columns }: Engine): void {
  const own = target as Record<string, Numbers | undefined>;
  for (const [name, column] of Object.entries(columns)) {
    if (!name.startsWith(prefix)) continue;
    const field = name.slice(prefix.length), before = own[field];
    if (!ArrayBuffer.isView(before)) continue;
    column.set(before.subarray(0, column.length));
    own[field] = column;
  }
}

/** A single number of an object that both sides know */
export function share(target: object, field: string, column: Numbers): void {
  column[0] = (target as unknown as Record<string, number>)[field] ?? 0;
  Object.defineProperty(target, field, { get: () => column[0], set: (value: number) => { column[0] = value; }, configurable: true, enumerable: true });
}

/** A list whose length changes: whatever is put into the field goes into the common memory, and the field shows what is there. */
export function lie(target: object, field: string, column: Numbers, count: Numbers = new Uint32Array(1)): void {
  let list = column.subarray(0, 0);
  const put = (from: ArrayLike<number>): void => { column.set(from); count[0] = from.length; };
  put((target as Record<string, ArrayLike<number>>)[field]);
  Object.defineProperty(target, field, {
    get: () => list.length === count[0] ? list : list = column.subarray(0, count[0]), set: put, configurable: true, enumerable: true,
  });
}
