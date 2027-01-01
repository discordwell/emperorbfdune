/** One battle between computer players from the first step to the last building, with a record of what happened. */
import { createBattle, step, type BattleSetup } from './battle';
import { EventBus } from '../../src/core/EventBus';
import type { GameContext } from '../../src/core/GameContext';
import type { AINote } from '../../src/ai/Notes';
import {
  BuildingType, Harvester, Health, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery,
} from '../../src/core/ECS';

export interface PlayerRecord {
  house: string; subhouse: string; strength: string; opening: string;
  /** Solaris worth of units and buildings: bought, lost, and of others destroyed. */
  bought: number; lost: number; killed: number;
  buildingsLost: number; harvestersLost: number;
  harvested: number;
  /** Mean of the money that lay in the bank. */
  idleMoney: number;
  /** Minute and number of units of each attack, and how many of them were a second front. */
  attacks: { minute: number; units: number; front: string }[];
  retreats: number; raids: number;
  /** By type of unit: how many were bought, worth of what they destroyed, worth of those that fell */
  arms: Record<string, [bought: number, killed: number, lost: number]>;
  /** Milliseconds a step of its thinking takes. */
  thinkMedian: number; think99: number; thinkMax: number;
}

export interface MatchRecord {
  map: string; seed: number;
  /** Index of the player who has the last building; null when time ran out. */
  winner: number | null;
  /** Who was ahead by worth of units and buildings when time ran out, or the winner. */
  ahead: number;
  minutes: number;
  firstContact: number | null; firstBuildingLost: number | null;
  players: PlayerRecord[];
  errors: string[];
}

export interface MatchOptions {
  minutes: number;
  /** Solaris a minute for everybody, besides what they harvest */
  allowance?: number;
  /** Receives the battle in plain sentences. */
  tell?: (line: string) => void;
}

const HOUSE: Record<string, string> = { AT: 'Atreides', HK: 'Harkonnen', OR: 'Ordos' };
const STEPS_PER_MINUTE = 1500;

export async function playMatch(root: string, setup: BattleSetup, options: MatchOptions): Promise<MatchRecord> {
  const errors = new Set<string>();
  console.error = (...args: unknown[]) => { if (errors.size < 20) errors.add(args.map(a => a instanceof Error ? a.stack : String(a)).join(' ').slice(0, 500)); };
  const ctx = await createBattle(root, setup);
  const world = ctx.game.getWorld();
  const { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
  const isBuilding = (eid: number) => hasComponent(world, BuildingType, eid);
  const nameOf = (eid: number) => isBuilding(eid) ? buildingTypeNames[BuildingType.id[eid]] : unitTypeNames[UnitType.id[eid]];
  const worthOf = (eid: number) => (isBuilding(eid) ? ctx.gameRules.buildings : ctx.gameRules.units).get(nameOf(eid))?.cost ?? 0;
  const now = () => ctx.game.getTickCount() / STEPS_PER_MINUTE;
  const who = (player: number) => player === 0 ? 'nobody' : `${player} ${HOUSE[setup.players[player - 1].prefix]}`;
  const clock = () => { const s = Math.floor(now() * 60); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const tell = (line: string) => options.tell?.(`${clock()}  ${line}`);

  const players: PlayerRecord[] = setup.players.map((p, i) => ({
    house: p.prefix, subhouse: ctx.opponents[i].subhouse ?? '', strength: p.difficulty, opening: '',
    bought: 0, lost: 0, killed: 0, buildingsLost: 0, harvestersLost: 0, harvested: 0, idleMoney: 0,
    attacks: [], retreats: 0, raids: 0, arms: {}, thinkMedian: 0, think99: 0, thinkMax: 0,
  }));
  const record: MatchRecord = {
    map: setup.map, seed: setup.seed, winner: null, ahead: 0, minutes: 0,
    firstContact: null, firstBuildingLost: null, players, errors: [],
  };

  ctx.aiPlayers.forEach((ai, i) => {
    ai.onNote = (note: AINote) => {
      const p = players[i];
      if (note.kind === 'opening') p.opening = note.opening!;
      if (note.kind === 'attack') p.attacks.push({ minute: +now().toFixed(1), units: note.units ?? 0, front: note.front ?? '' });
      if (note.kind === 'retreat') p.retreats++;
      if (note.kind === 'raid') p.raids++;
      tell(`${who(i + 1)} ${note.text}`);
    };
  });

  const armsOf = (player: number, name: string) => players[player - 1].arms[name] ??= [0, 0, 0];
  const fallen = new Map<string, Map<string, number>>();
  EventBus.on('unit:died', ({ entityId, killerEntity, silent }) => {
    if (silent) return;
    const owner = Owner.playerId[entityId], worth = worthOf(entityId), building = isBuilding(entityId);
    const killer = killerEntity >= 0 && Owner.playerId[killerEntity] <= players.length ? Owner.playerId[killerEntity] : 0;
    if (owner > 0) {
      players[owner - 1].lost += worth;
      if (!building) armsOf(owner, nameOf(entityId))[2] += worth;
      if (building) players[owner - 1].buildingsLost++;
      if (hasComponent(world, Harvester, entityId)) players[owner - 1].harvestersLost++;
    }
    if (killer !== owner && players[killer - 1]) { // worms belong to nobody
      players[killer - 1].killed += worth;
      armsOf(killer, nameOf(killerEntity))[1] += worth;
    }
    if (building && killer !== owner) record.firstBuildingLost ??= +now().toFixed(1);
    if (!options.tell || owner === 0) return;
    const where = `${Position.x[entityId] >> 1},${Position.z[entityId] >> 1}`;
    if (building || hasComponent(world, Harvester, entityId)) {
      tell(`${who(owner)} loses ${nameOf(entityId)} at ${where}${killer > 0 ? ` to ${who(killer)}'s ${nameOf(killerEntity)}` : ''}`);
      return;
    }
    const key = `${owner}|${killer}`;
    const list = fallen.get(key) ?? new Map<string, number>();
    list.set(nameOf(entityId), (list.get(nameOf(entityId)) ?? 0) + 1);
    fallen.set(key, list);
  });
  const tellTheFallen = () => {
    for (const [key, list] of fallen) {
      const [owner, killer] = key.split('|').map(Number);
      tell(`${who(owner)} lost ${[...list].map(([name, n]) => `${n} ${name}`).join(', ')}${killer > 0 ? ` to ${who(killer)}` : ''}`);
    }
    fallen.clear();
  };
  EventBus.on('combat:hit', ({ targetOwner, attackerOwner }) => {
    if (targetOwner !== attackerOwner && targetOwner > 0 && attackerOwner > 0) record.firstContact ??= +now().toFixed(1);
  });
  EventBus.on('production:complete', ({ unitType, owner, isBuilding: b }) => {
    if (owner < 1) return;
    if (!b) armsOf(owner, unitType)[0]++;
    players[owner - 1].bought += (b ? ctx.gameRules.buildings : ctx.gameRules.units).get(unitType)?.cost ?? 0;
    if (b && !/Turret|Pillbox|Wall/.test(unitType)) tell(`${who(owner)} finishes ${unitType}`);
  });
  EventBus.on('harvest:delivered', ({ amount, owner }) => { if (owner > 0) players[owner - 1].harvested += amount; });
  EventBus.on('spice:cashFallback', ({ amount }) => { for (const p of players) p.harvested += amount; });
  EventBus.on('superweapon:fired', ({ owner, type, x, z }) => tell(`${who(owner)} fires the weapon of its ${type} at ${x >> 1},${z >> 1}`));

  // Processor time, so that other programs on the machine do not count
  const cpu = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
  const thinking = ctx.aiPlayers.map(ai => {
    const times: number[] = [], update = ai.update.bind(ai);
    ai.update = (w, dt) => { const t = cpu(); update(w, dt); times.push(cpu() - t); };
    return times;
  });

  const last = options.minutes * STEPS_PER_MINUTE;
  let samples = 0;
  for (let i = 1; i <= last && record.winner === null; i++) {
    step(ctx);
    if (i % 50 !== 0) continue;
    samples++;
    if (options.allowance) players.forEach((_p, n) => ctx.harvestSystem.addSolaris(n + 1, options.allowance! / (STEPS_PER_MINUTE / 50)));
    players.forEach((p, n) => { p.idleMoney += ctx.harvestSystem.getSolaris(n + 1); });
    if (i % 750 === 0) tellTheFallen();
    if (options.tell && i % (STEPS_PER_MINUTE * 2) === 0) tell(`-- ${standing(ctx, players.length)}`);
    const alive = playersWithBuildings(ctx, players.length);
    if (alive.length <= 1) record.winner = alive.length === 1 ? alive[0] - 1 : null;
  }
  tellTheFallen();

  const worth = players.map((_p, n) => worthStanding(ctx, n + 1));
  record.minutes = +now().toFixed(1);
  record.ahead = record.winner ?? worth.indexOf(Math.max(...worth));
  players.forEach((p, n) => {
    p.idleMoney = Math.round(p.idleMoney / Math.max(1, samples));
    p.harvested = Math.round(p.harvested);
    const sorted = thinking[n].sort((a, b) => a - b), at = (q: number) => +(sorted[Math.floor(q * (sorted.length - 1))] ?? 0).toFixed(3);
    p.thinkMedian = at(0.5); p.think99 = at(0.99); p.thinkMax = at(1);
  });
  record.errors = [...errors];
  tell(record.winner !== null ? `${who(record.winner + 1)} wins` : `Time is up, ${who(record.ahead + 1)} is ahead`);
  return record;
}

function playersWithBuildings(ctx: GameContext, count: number): number[] {
  const has = new Set<number>();
  for (const eid of buildingQuery(ctx.game.getWorld())) {
    if (Health.current[eid] > 0 && !ctx.gameRules.buildings.get(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]])?.wall) has.add(Owner.playerId[eid]);
  }
  return Array.from({ length: count }, (_x, i) => i + 1).filter(p => has.has(p));
}

function worthStanding(ctx: GameContext, player: number): number {
  const world = ctx.game.getWorld();
  let sum = ctx.harvestSystem.getSolaris(player);
  for (const eid of unitQuery(world)) if (Owner.playerId[eid] === player && Health.current[eid] > 0) sum += ctx.gameRules.units.get(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]])?.cost ?? 0;
  for (const eid of buildingQuery(world)) if (Owner.playerId[eid] === player && Health.current[eid] > 0) sum += ctx.gameRules.buildings.get(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]])?.cost ?? 0;
  return sum;
}

function standing(ctx: GameContext, count: number): string {
  const world = ctx.game.getWorld();
  return Array.from({ length: count }, (_x, i) => {
    const player = i + 1, units = new Map<string, number>();
    let buildings = 0;
    for (const eid of unitQuery(world)) {
      if (Owner.playerId[eid] !== player || Health.current[eid] <= 0) continue;
      const name = ctx.typeRegistry.unitTypeNames[UnitType.id[eid]];
      units.set(name, (units.get(name) ?? 0) + 1);
    }
    for (const eid of buildingQuery(world)) if (Owner.playerId[eid] === player && Health.current[eid] > 0) buildings++;
    return `${player}: $${Math.round(ctx.harvestSystem.getSolaris(player))}, ${buildings} buildings, ${[...units].map(([n, c]) => `${c} ${n}`).join(' ') || 'no units'}`;
  }).join(' | ');
}
