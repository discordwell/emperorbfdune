/** The entities as they are: same ids, same order of free ids, same order inside every query. */
import {
  COMPONENTS, QUERIES, entityIds, addEntity, removeEntity, addComponent, hasComponent, type World,
} from '../ECS';

type Column = Float32Array | Uint32Array | Int32Array | Uint16Array | Int16Array | Uint8Array;

interface WorldState {
  count: number;
  /** Free ids in the order of their next use. */
  freed: Uint32Array;
  living: Uint32Array;
  /** One bit per component, in the order of COMPONENTS, for each living entity. */
  components: Uint32Array;
  /** Component values of all ids, also of the free ones: a system may still look at a dead target. */
  columns: Record<string, Column>;
  queries: Record<string, Uint32Array>;
}

const TABLE = Object.entries(COMPONENTS);
if (TABLE.length > 32) throw new Error('More components than bits in WorldState.components');

/** Asked anew each time: they move when the engine in Rust takes over (ECS.moveColumns). */
const columnsNow = (): (readonly [string, Column])[] => TABLE.flatMap(([name, store]) =>
  Object.entries(store).map(([field, column]) => [`${name}.${field}`, column as unknown as Column] as const));

export function captureWorld(world: World): WorldState {
  const { count, freed } = entityIds();
  const free = new Set(freed);
  const living = Uint32Array.from({ length: count }, (_, eid) => eid).filter(eid => !free.has(eid));
  const columns: Record<string, Column> = {};
  for (const [name, column] of columnsNow()) {
    const used = column.subarray(0, count);
    if (new Uint8Array(used.buffer, used.byteOffset, used.byteLength).some(byte => byte !== 0)) columns[name] = used;
  }
  return {
    count,
    freed: Uint32Array.from(freed),
    living,
    components: living.map(eid => TABLE.reduce((mask, [, store], bit) => hasComponent(world, store, eid) ? mask | (1 << bit) : mask, 0)),
    columns,
    queries: Object.fromEntries(Object.entries(QUERIES).map(([name, query]) => [name, Uint32Array.from(query(world))])),
  };
}

export function restoreWorld(world: World, state: WorldState): void {
  if (entityIds().count > 0) throw new Error('A saved world needs an empty world');
  for (let eid = 0; eid < state.count; eid++) addEntity(world);
  for (const eid of state.freed) removeEntity(world, eid);
  state.living.forEach((eid, i) => {
    TABLE.forEach(([, store], bit) => { if (state.components[i] & (1 << bit)) addComponent(world, store, eid); });
  });
  for (const [name, column] of columnsNow()) if (state.columns[name]) column.set(state.columns[name]);
  for (const [name, query] of Object.entries(QUERIES)) {
    const place = new Map(Array.from(state.queries[name], (eid, i) => [eid, i] as const));
    query(world).sort((a, b) => place.get(a)! - place.get(b)!);
  }
}
