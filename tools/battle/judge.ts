/** What the judge (judge.mjs) looks at in a battle: every number that movement and combat leave behind, by its name. */
import { COMPONENTS, QUERIES, entityIds } from '../../src/core/ECS';
import { EventBus, type EventName } from '../../src/core/EventBus';
import { simRng } from '../../src/utils/DeterministicRNG';
import type { GameContext } from '../../src/core/GameContext';
import type { Field, Navigation, Road } from '../../src/simulation/Navigation';
export { createBattle, step } from './battle';
export { march, melee } from './melee';
export { zoo } from './zoo';
export { openBattle, restlessPerson } from './person';
export { hashGame } from '../../src/core/SimulationHash';

type Numbers = ArrayLike<number>;
/** `by`: what its places mean: an entity, or the place in a list */
export interface Look { name: string; by: 'entity' | 'place'; numbers: Numbers }

const MOVEMENT = ['kind', 'altitude', 'goalX', 'goalZ', 'anchorX', 'anchorZ', 'placeX', 'placeZ', 'returns', 'rank', 'group', 'lane', 'underway', 'lookIn', 'wayX', 'wayZ', 'wayIsGoal', 'remaining', 'toGo',
  'best', 'stall', 'turn', 'dirX', 'dirZ', 'pace', 'aside', 'squeeze', 'asideX', 'asideZ', 'face', 'facing', 'lingers'];
const COMBAT = ['engaged', 'claim', 'stance', 'hasPost', 'postX', 'postZ', 'pursues', 'wayX', 'wayZ', 'repathAt', 'second', 'sentAt', 'sentX', 'sentZ', 'aidsUntil', 'calledAt', 'waits', 'firedAt', 'errandAt', 'aside', 'aidX', 'aidZ', 'aidReach', 'stood', 'letGo'];
const FIGHTERS = ['loadout', 'serial', 'building', 'infantry', 'flies', 'deployed', 'hidden', 'foundBy', 'idle', 'replica', 'aboard', 'onRock', 'rangeIntoRock', 'slowedFor', 'crawlsFor', 'berserkFor', 'attacker',
  'attackedAt', 'incoming', 'claimed'];
const SHOTS = ['serial', 'x', 'y', 'z', 'vx', 'vz', 'fromX', 'fromY', 'fromZ', 'toX', 'toY', 'toZ', 'age', 'life', 'owner', 'shooter', 'shooterSerial', 'target', 'targetSerial', 'strength', 'expected', 'sparesOwn'];

export function looks(ctx: GameContext): Look[] {
  const { count } = entityIds(), { movement, combatSystem: combat } = ctx;
  const of = (object: object, prefix: string, names: string[], by: Look['by'], length: number): Look[] => names.map(name => {
    const all = (object as Record<string, Float32Array>)[name];
    return { name: `${prefix}.${name}`, by, numbers: all.slice(0, Math.min(length, all.length)) };
  });
  const map = (name: string): Look => {
    const entries = (combat as unknown as Record<string, Map<number, { x: number; z: number } | number | null>>)[name];
    return { name: `combat.${name}`, by: 'place', numbers: [...entries].flatMap(([eid, to]) => typeof to === 'number' ? [eid, to] : to ? [eid, to.x, to.z] : [eid]) };
  };
  return [
    { name: 'random', by: 'place', numbers: simRng.getState() },
    ...Object.entries(QUERIES).map(([name, query]): Look => ({ name: `query.${name}`, by: 'place', numbers: [...query(ctx.game.getWorld())] })),
    ...Object.entries(COMPONENTS).flatMap(([name, store]) => of(store, name, Object.keys(store), 'entity', count)),
    ...of(movement, 'movement', MOVEMENT, 'entity', count),
    ...of(combat, 'combat', COMBAT, 'entity', count),
    ...of(combat.fighters, 'fighters', FIGHTERS, 'entity', count),
    ...of(combat.shots, 'shots', SHOTS, 'place', combat.shots.count),
    ...of(combat.sight, 'sight', ['seen', 'seenOnRock', 'explored'], 'place', Infinity),
    ...of(combat.sight, 'sight', ['remembered'], 'entity', count),
    ...['attackMoves', 'strayed', 'strayedAt', 'forced', 'escorts'].map(map),
    { name: 'movement.groups', by: 'place', numbers: groupsOf(movement) },
    ...inside(ctx, count),
    { name: `told of ${EVENTS.join(', ')}, and what`, by: 'place', numbers: told.slice() },
  ];
}

/** Of each group how many it has, where its fight is, and the speeds in it, each with how far those go for whom it waits, and if they come */
function groupsOf(movement: GameContext['movement']): number[] {
  const { groupCount, groupFight, groupSpeeds, groupFirst, groupKinds, kindSpeed, kindToGo, kindCome, stormHolds } = movement as unknown as { groupSpeeds: { speed: number; toGo: number; come: boolean }[][]; stormHolds: Set<number> } & Record<'groupCount' | 'groupFight' | 'groupFirst' | 'groupKinds' | 'kindSpeed' | 'kindToGo' | 'kindCome', number[]>;
  return [...[...stormHolds].sort((a, b) => a - b), ...Array.from(groupCount).flatMap((many, group) => many === 0 ? [] : [group, many, groupFight[group], ...groupFirst
    ? Array.from({ length: groupKinds[group] }, (_, i) => [kindSpeed[groupFirst[group] + i], kindToGo[groupFirst[group] + i], kindCome[groupFirst[group] + i]]).flat()
    : groupSpeeds[group].flatMap(({ speed, toGo, come }) => [speed, toGo, Number(come)])])];
}

/** What the ways look like: in this form the engine in Rust writes them down for saving (`write_image` in rust/src/ways.rs). */
export function looksOfWays({ movement }: GameContext): Look[] {
  const { nav } = movement, tiles = nav.width * nav.height;
  return [
    ...([0, 1, 2] as const).flatMap(mover => [way(`cells[${mover}]`, nav.cells[mover].slice()), way(`land[${mover}]`, Int32Array.from({ length: tiles }, (_, tile) => nav.landOf(mover, tile)))]),
    ...('image' in nav ? looksOfImage(nav.image as Uint8Array) : looksOfObject(nav, movement['groupRoad'])),
  ];
}

/** A copy: the other engine is looked at when this one has finished its step. */
const way = (name: string, numbers: Numbers): Look => ({ name: `ways.${name}`, by: 'place', numbers: (numbers as Uint8Array).slice() });

interface Inside {
  version: number; seenBuildings: number; hasDunes: boolean; serial: number; solid: Uint8Array; ground: Uint8Array;
  beside: Map<number, { body: Set<number>; goal: number; around: number[] }>[];
  fields: Field[]; roads: Road[]; queue: Field[]; job: Field | null; jobCost: Uint16Array; bucketAt: number; offered: { tile: number; cost: number }[];
  bucketHead: Int32Array; entryNext: Int32Array; entryTile: Int32Array; entryCost: Int32Array;
}

function looksOfObject(nav: Navigation, groupRoad: readonly (Road | null | undefined)[]): Look[] {
  const { fields, queue, job, ...own } = nav as unknown as Inside, place = (field: Field) => fields.indexOf(field), isAnew = job !== null && own.jobCost !== job.cost;
  const buckets = [...own.bucketHead].map(head => {
    const entries: number[] = [];
    for (let at = head; at >= 0; at = own.entryNext[at]) entries.push(own.entryTile[at], own.entryCost[at]);
    return entries;
  });
  return list([nav.width, nav.height, own.version, own.seenBuildings, +own.hasDunes, own.serial], own.ground, own.solid,
    own.beside.map(known => [...known].map(([id, { body, goal, around }]) => ({ id, body: [...body], goal, around }))),
    rowsOfRoads(own.roads, Array.from(groupRoad, road => road ?? null), fields.map(({ road }) => road)),
    fields.map(f => ({ about: [f.mover, f.goal, f.land, +f.outdated, +f.queued, f.lastUse, f.serial], sources: f.sources, asked: f.asked, band: f.band, cost: f.cost })),
    queue.map(place), job ? [place(job), +isAnew, own.bucketAt] : [-1], isAnew ? own.jobCost : [],
    job ? own.offered.toSorted((a, b) => b.cost - a.cost || b.tile - a.tile).flatMap(({ tile, cost }) => [cost, tile]) : [], job ? buckets : []);
}

function looksOfImage(image: Uint8Array): Look[] {
  let at = 0;
  const view = new DataView(image.buffer), number = () => { at += 4; return view.getInt32(at - 4, true); };
  const some = <T>(count: number, one: () => T): T[] => Array.from({ length: count }, one), numbers = () => some(number(), number);
  const bytes = () => { const length = number(), start = at; at += length + 3 & ~3; return image.slice(start, start + length); };
  const head = some(6, number), [w, h] = head, chunksX = Math.ceil(w / 8), ground = bytes().map(bits => bits >> 1 & 7), solid = bytes();
  /** Costs are written down by chunks of 8 x 8 tiles, and only where there are some. */
  const costs = () => {
    const all = new Uint16Array(w * h).fill(65535);
    for (let n = number(); n > 0; n--) {
      const chunk = number(), x0 = chunk % chunksX * 8, z0 = Math.floor(chunk / chunksX) * 8;
      for (let z = z0; z < z0 + 8; z++) for (let x = x0; x < x0 + 8; x++, at += 2) if (x < w && z < h) all[z * w + x] = view.getUint16(at, true);
    }
    return all;
  };
  const beside = some(3, () => some(number(), () => ({ id: number(), body: numbers(), goal: number(), around: numbers() })));
  number();
  const all = new Map(some(number(), () => [number(), { mover: number() as Road['mover'], goal: number(), tiles: numbers() }])), known = numbers().map(at => all.get(at)!), groups = numbers().map(at => all.get(at) ?? null);
  number();
  const taken: (Road | null)[] = [], slots = numbers(), fields = slots.map(() => {
    const about = some(7, number), road = number();
    taken.push(all.get(road) ?? null);
    const sources = numbers(), asked = numbers();
    return { about, sources, asked: Uint8Array.from({ length: chunksX * Math.ceil(h / 8) * 16 }, (_, node) => asked[node >> 5] >> (node & 31) & 1), band: bytes(), cost: costs() };
  });
  const place = (slot: number) => slots.indexOf(slot), queue = numbers().map(place), job = number(), roads = rowsOfRoads(known, groups, taken);
  if (job < 0) return list(head, ground, solid, beside, roads, fields, queue, [-1], [], [], []);
  const isAnew = number(), strays = numbers(), cost = costs();
  for (const goal of strays) cost[goal] = 0;
  const bucketAt = number(), offered = numbers();
  return list(head, ground, solid, beside, roads, fields, queue, [place(job), isAnew, bucketAt], isAnew ? cost : [], offered, some(64, numbers));
}

/** Each road once, in the order in which they are met, and which one everybody takes */
function rowsOfRoads(known: readonly Road[], groups: readonly (Road | null)[], ofFields: readonly (Road | null)[]): number[][] {
  const all = [...new Set([...known, ...groups, ...ofFields])].filter(road => road !== null), number = (road: Road | null) => road ? all.indexOf(road) : -1;
  const last = groups.findLastIndex(road => road !== null);
  return [all.flatMap(({ mover, goal, tiles }) => [mover, goal, tiles.length, ...tiles]), known.map(number), groups.slice(0, last + 1).map(number), ofFields.map(number)];
}

function list(
  head: number[], ground: Numbers, solid: Numbers, beside: { id: number; body: number[]; goal: number; around: number[] }[][], roads: number[][],
  fields: { about: number[]; sources: number[]; asked: Numbers; band: Numbers; cost: Numbers }[], queue: number[], job: number[], jobCost: Numbers, offered: number[], buckets: number[][],
): Look[] {
  return [
    way('head', head), way('ground', ground), way('solid', solid),
    ...beside.map((known, mover) => way(`beside[${mover}]`, known.flatMap(({ id, body, goal, around }) => [id, body.length, ...body, goal, around.length, ...around]))),
    ...['roads', 'roads known', 'roads of groups', 'roads of fields'].map((name, i) => way(name, roads[i])),
    way('fields (7 each)', fields.flatMap(f => f.about)), way('sources', fields.flatMap(f => [f.sources.length, ...f.sources])),
    ...Array.from({ length: 200 }, (_, i) => fields[i]).flatMap((f, i) => (['asked', 'band', 'cost'] as const).map(name => way(`fields[${i}].${name}`, f?.[name] ?? []))),
    way('queue', queue), way('job', job), way('job cost', jobCost), way('offered', offered), way('buckets', buckets.flatMap(entries => [entries.length, ...entries])),
  ];
}

const EVENTS = ['combat:fire', 'unit:attacked', 'combat:impact', 'combat:hit', 'unit:damaged', 'unit:died', 'combat:blast', 'shield:hit', 'unit:promoted', 'unit:gaveUp', 'storm:holds', 'special'] as const satisfies readonly EventName[];

/** How many of each event there were, and a number for all that they said, in their order. Call it before the first step. */
const told = new Float64Array(EVENTS.length + 1);
export function listen(): void {
  const value = new Float64Array(1), words = new Int32Array(value.buffer);
  const mix = (word: number): void => { told[EVENTS.length] = Math.imul(told[EVENTS.length] ^ word, 2654435761) ^ word >>> 15; };
  EVENTS.forEach((event, i) => EventBus.on(event, data => {
    told[i]++;
    mix(i);
    for (const [field, said] of Object.entries(data).sort(([a], [b]) => a < b ? -1 : 1)) {
      for (const c of typeof said === 'string' ? field + said : field) mix(c.charCodeAt(0));
      // -0 is 0
      if (typeof said !== 'string') { value[0] = Number(said) + 0; mix(words[0]); mix(words[1]); }
    }
  }));
}

/** What the two engines keep each in its own way */
function inside({ combatSystem: combat }: GameContext, count: number): Look[] {
  const { step, runs, sight, shellers, hunts, atTheDoor } = combat as unknown as { hunts: Map<number, Hunt> | Record<'has' | 'target' | 'homeX' | 'homeZ' | 'x' | 'z' | 'gap' | 'step', number[]>; atTheDoor: Map<number, number> | Record<'key' | 'until', number[]>; shellers: Map<number, { x: number; z: number; step: number }> | Record<'key' | 'x' | 'z' | 'step', number[]>; step: number; runs: { runs?: Map<number, Record<string, number>> } & Record<string, Numbers>; sight: Inside };
  // Before its first step combat knows of nobody
  const all = Int32Array.from({ length: count }, (_, eid) => eid), near = new Int32Array(count), found = step > 0 ? combat.nearby.units(0, 0, Infinity, near) : 0;
  const RUN = ['target', 'isLeaving', 'exitX', 'exitZ', 'since', 'count', 'saved'], places = Array.from({ length: sight.revealedCount ?? 0 }, (_, i) => i);
  const flights = runs.runs ? [...runs.runs].sort(([a], [b]) => a - b).flatMap(([eid, run]) => [eid, ...RUN.map(field => Number(run[field]))])
    : [...all].filter(eid => runs.has[eid]).flatMap(eid => [eid, ...RUN.map(field => runs[field][eid])]);
  return [
    { name: 'nearby.units', by: 'place', numbers: near.subarray(0, found) },
    { name: 'nearby.buildings', by: 'place', numbers: [...combat.nearby.buildings] },
    { name: 'shots.gun', by: 'place', numbers: combat.shots.gun.map(({ id }) => id) },
    { name: 'combat.shellers', by: 'place', numbers: shellers instanceof Map ? [...shellers].flatMap(([key, { x, z, step }]) => [key, x, z, step])
      : [...shellers.key].flatMap((key, i) => [Math.floor(key / 16) * 256 + key % 16, shellers.x[i], shellers.z[i], shellers.step[i]]) },
    { name: 'combat.hunts', by: 'place', numbers: hunts instanceof Map ? [...hunts].sort(([a], [b]) => a - b).flatMap(([eid, { target, home, x, z, gap, step }]) => [eid, target, home.x, home.z, x, z, gap, step])
      : [...all].filter(eid => hunts.has[eid]).flatMap(eid => [eid, hunts.target[eid], hunts.homeX[eid], hunts.homeZ[eid], hunts.x[eid], hunts.z[eid], hunts.gap[eid], hunts.step[eid]]) },
    { name: 'combat.atTheDoor', by: 'place', numbers: atTheDoor instanceof Map ? [...atTheDoor].flat() : [...atTheDoor.key].flatMap((key, i) => [Math.floor(key / 16) * 256 + key % 16, atTheDoor.until[i]]) },
    { name: 'combat.rapid', by: 'entity', numbers: Array.from(all, eid => Number(combat.hasFiredThisTick(eid))) },
    { name: 'combat.runs', by: 'place', numbers: flights },
    { name: 'sight.betrayed', by: 'place', numbers: sight.betrayers ? Array.from({ length: sight.betrayedCount * 2 }, (_, i) => (i % 2 ? sight.betrayedUntil : sight.betrayers!)[i >> 1]) : [...sight.betrayed].flat() },
    { name: 'sight.revealed', by: 'place', numbers: sight.betrayers ? places.flatMap(i => [sight.revealedTo[i], sight.revealedX[i], sight.revealedZ[i], sight.revealedRange[i], sight.revealedUntil[i]])
      : sight.revealed.flatMap(({ player, x, z, range, until }) => [player, x, z, range, until]) },
  ];
}
interface Hunt { target: number; home: { x: number; z: number }; x: number; z: number; gap: number; step: number }
interface Inside {
  betrayed: Map<number, number>; revealed: { player: number; x: number; z: number; range: number; until: number }[];
  betrayers?: Numbers; betrayedUntil: Numbers; betrayedCount: number; revealedCount?: number;
  revealedTo: Numbers; revealedX: Numbers; revealedZ: Numbers; revealedRange: Numbers; revealedUntil: Numbers;
}

export function nameOf(ctx: GameContext, eid: number): string {
  const f = ctx.combatSystem.fighters;
  return f.loadout[eid] >= 0 ? f.of(eid).name : 'gone';
}
