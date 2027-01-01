import '../utils/SimMath';
import {
  createWorld,
  addEntity as takeEntity,
  removeEntity as giveEntityBack,
  addComponent,
  removeComponent,
  hasComponent,
  commitRemovals,
  entityExists,
  resetGlobals,
  resetWorld,
  defineComponent,
  Types,
  defineQuery,
  enterQuery,
  exitQuery,
  type ComponentType,
  type ISchema,
  type Query,
} from 'bitecs';

declare module 'bitecs' {
  // Exported by bitecs 0.3.40, but missing in its types
  export function resetGlobals(): void;
}

// bitECS world type
export type World = ReturnType<typeof createWorld>;

/** Every component and every query of the game by name. A save writes down all of them (core/save/WorldState). */
export const COMPONENTS: Record<string, ComponentType<ISchema>> = {};
export const QUERIES: Record<string, Query> = {};

function component<T extends ISchema>(name: string, schema: T): ComponentType<T> {
  const store = defineComponent(schema);
  COMPONENTS[name] = store as ComponentType<ISchema>;
  return store;
}

function query(name: string, components: Parameters<typeof defineQuery>[0]): Query {
  return QUERIES[name] = defineQuery(components);
}

// --- Component Definitions ---

export const Position = component('Position', {
  x: Types.f32,
  y: Types.f32,
  z: Types.f32,
});

export const Velocity = component('Velocity', {
  x: Types.f32,
  y: Types.f32,
  z: Types.f32,
});

export const Rotation = component('Rotation', {
  y: Types.f32, // Yaw rotation (radians) - RTS units only rotate on Y axis
});

/** Where a unit's guns point: radians on the map, like Rotation, and not counted from its hull. */
export const TurretRotation = component('TurretRotation', {
  y: Types.f32, // Independent turret yaw for turreted vehicles
  y2: Types.f32, // Second turret (Devastator's rockets, deployed Kobra)
});

export const Health = component('Health', {
  current: Types.f32,
  max: Types.f32,
});

export const Owner = component('Owner', {
  playerId: Types.ui8, // 0-7 player slots
});

export const UnitType = component('UnitType', {
  id: Types.ui16, // Index into unit definitions array
});

export const BuildingType = component('BuildingType', {
  id: Types.ui16, // Index into building definitions array
});

export const MoveTarget = component('MoveTarget', {
  x: Types.f32,
  z: Types.f32,
  active: Types.ui8,
});

export const AttackTarget = component('AttackTarget', {
  entityId: Types.ui32,
  active: Types.ui8,
});

export const Harvester = component('Harvester', {
  spiceCarried: Types.f32,
  maxCapacity: Types.f32,
  state: Types.ui8, // HarvesterState in HarvestSystem.ts
  unloadRate: Types.f32, // Spice units transferred per tick during unloading (from rules.txt)
});

/** Room an entity takes on the ground, in world units. Buildings are boxes (halfX, halfZ), units circles. */
export const Body = component('Body', {
  radius: Types.f32,
  halfX: Types.f32,
  halfZ: Types.f32,
});

export const Selectable = component('Selectable', {
  selected: Types.ui8,
});

export const Combat = component('Combat', {
  weaponId: Types.ui16,
  attackRange: Types.f32,
  fireTimer: Types.f32, // Ticks until next shot
  rof: Types.f32, // Rate of fire (ticks between shots)
  salvo: Types.ui8, // Shots of the running salvo that are still to come
  fireTimer2: Types.f32, // The same for a second gun
  salvo2: Types.ui8,
});

export const Armour = component('Armour', {
  type: Types.ui8, // Armour class index for warhead damage tables
});

export const Production = component('Production', {
  queueSlot0: Types.ui16,
  progress: Types.f32,
  active: Types.ui8,
});

export const PowerSource = component('PowerSource', {
  amount: Types.i16,
});

export const Veterancy = component('Veterancy', {
  xp: Types.ui32,
  rank: Types.ui8, // 0-3
});

/** World units a second, not the numbers of rules.txt (`SPEED_SCALE`) */
export const Speed = component('Speed', {
  max: Types.f32,
  turnRate: Types.f32,
  acceleration: Types.f32, // What a step adds to `current` (0 = instant)
  current: Types.f32, // Current speed magnitude (ramps toward max or 0)
});

export const ViewRange = component('ViewRange', {
  range: Types.f32,
});

export const Shield = component('Shield', {
  current: Types.f32,
  max: Types.f32,
});

export const Renderable = component('Renderable', {
  modelId: Types.ui16,
  sceneIndex: Types.i32, // Index into Three.js objects array, -1 if not yet created
});

// --- Queries ---

export const movableQuery = query('movable', [Position, Velocity, Speed, MoveTarget]);
export const combatQuery = query('combat', [Position, Combat, Owner]);
export const harvestQuery = query('harvest', [Position, Harvester, Owner]);
export const renderQuery = query('render', [Position, Rotation, Renderable]);
export const selectableQuery = query('selectable', [Position, Selectable]);
export const healthQuery = query('health', [Position, Health]);
export const buildingQuery = query('building', [Position, BuildingType, Owner]);
export const unitQuery = query('unit', [Position, UnitType, Owner]);

export const renderEnter = enterQuery(renderQuery);
export const renderExit = exitQuery(renderQuery);

// --- World ---

let world: World;

/** A new game starts from nothing: entity numbers from 0 and every value 0, whatever was played on this page before. */
export function createGameWorld(): World {
  return beginWorld(createWorld());
}

/** Everybody is gone at once: another state comes in the place of this one. The world stays the same object, for many hold on to it. */
export function emptyWorld(w: World): void {
  resetWorld(w);
  beginWorld(w);
}

function beginWorld(w: World): World {
  resetGlobals();
  freedIds.length = 0;
  idCount = 0;
  for (const store of Object.values(COMPONENTS)) {
    for (const column of Object.values(store)) (column as Float32Array).fill(0);
  }
  world = w;
  // A query orders its entities from the first time it is asked: ask all of them now
  for (const ask of Object.values(QUERIES)) ask(world);
  return world;
}

export function getWorld(): World {
  return world;
}

// --- Entity helpers ---

// bitecs hands the ids of removed entities out again, oldest first, but keeps that list to itself.
const freedIds: number[] = [];
let idCount = 0;

export function addEntity(w: World): number {
  const eid = takeEntity(w);
  if (freedIds[0] === eid) freedIds.shift();
  idCount = Math.max(idCount, eid + 1);
  return eid;
}

export function removeEntity(w: World, eid: number): void {
  if (!entityExists(w, eid)) return;
  giveEntityBack(w, eid);
  freedIds.push(eid);
}

/** How many ids were ever given out, and which of them are free, in the order of their next use. */
export function entityIds(): { count: number; freed: readonly number[] } {
  return { count: idCount, freed: freedIds };
}

export function spawnEntity(w: World): number {
  return addEntity(w);
}

export function destroyEntity(w: World, eid: number): void {
  removeEntity(w, eid);
}

export {
  addComponent,
  removeComponent,
  hasComponent,
  commitRemovals,
};
