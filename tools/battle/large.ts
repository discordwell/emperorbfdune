/** One long battle between computer players with a row of numbers for every minute: who has how much, where the time goes, what the memory does. */
import { SCALES } from '../../src/config/LargeBattle';
import { askedSkirmish, skirmishSetup } from '../../src/config/skirmish';
import { AttackTarget, BuildingType, Harvester, Health, MoveTarget, Owner, Position, UnitType, buildingQuery, hasComponent, unitQuery } from '../../src/core/ECS';
import type { GameContext } from '../../src/core/GameContext';
import type { AINote } from '../../src/ai/Notes';
import { EventBus } from '../../src/core/EventBus';
import { hashGame } from '../../src/core/SimulationHash';
import { startBattle, step } from './battle';
import { watchSystems } from './crowd';
export { watchSystems };

const MINUTE = 1500, HOME = 60;
/** How long something took. The clock counts other programs on the machine too, and the processor time of this thread only whole milliseconds: the truth is the smaller one. */
const startClock = (): () => number => {
  const cpu = (): number => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
  const c = cpu(), t = performance.now();
  return () => Math.min(performance.now() - t, cpu() - c + 1);
};

/** What is in use after a collection, in MB: objects, and every block of numbers */
const memory = (): number => {
  (globalThis as { gc?: () => void }).gc?.();
  const { heapUsed, external } = process.memoryUsage();
  return (heapUsed + external) / 2 ** 20;
};

interface Side {
  player: number; fighters: number; harvesters: number; helpers: number; money: number;
  /** Fighters that stand without a goal or target near their base, and men with a goal that they do not get nearer to */
  idleHome: number; stuck: number; makers: string; queue: string; out: number;
}

export interface Row { minute: number; sides: Side[]; units: number; middle: number; p95: number; most: number; heap: number; thoughts: Map<string, number>; systems: string; worst: string; fallen: string; check: number }

/** A thought that took more than a millisecond */
export interface Thought { step: number; player: number; name: string; ms: number }

export interface Options { minutes: number; thought?: (thought: Thought) => void; begin?: (heap: number) => void; tell?: (row: Row) => void; note?: (player: number, minute: number, note: AINote) => void }

export async function playLarge(root: string, address: string, { minutes, begin, tell, note, thought }: Options): Promise<GameContext> {
  Object.assign(SCALES.large, JSON.parse(process.env.SCALE ?? '{}'));
  const asked = askedSkirmish(address);
  if (!asked) throw new Error(`No battle in ${address}`);
  const ctx = await startBattle(root, { ...skirmishSetup(asked), savedGame: null }), world = ctx.game.getWorld();
  const thoughts = new Map<string, number>(), before = new Map<number, [number, number]>();
  ctx.aiPlayers.forEach(ai => { ai.onNote = one => note?.(ai.playerId, ctx.game.getTickCount() / MINUTE, one); });
  const fallen = new Map<string, number>();
  EventBus.on('unit:died', ({ entityId, killerEntity, silent }) => {
    if (silent || !hasComponent(world, UnitType, entityId)) return;
    const killer = killerEntity >= 0 ? Owner.playerId[killerEntity] : '-', home = ctx.aiPlayers[Owner.playerId[entityId] - 1]?.getBasePosition();
    const where = !home ? '' : Math.hypot(Position.x[entityId] - home.x, Position.z[entityId] - home.z) < 2 * HOME ? ' at home' : ' abroad', key = `${killer} killed of ${Owner.playerId[entityId]}${where}`;
    fallen.set(key, (fallen.get(key) ?? 0) + 1);
  });
  const watchMinds = clockOfMinds(ctx, thoughts, thought);
  const systems = watchSystems(ctx);
  begin?.(memory());
  for (let minute = 1; minute <= minutes; minute++) {
    const times: number[] = [];
    for (let i = 0; i < MINUTE; i++) {
      watchMinds();
      systems.start();
      const took = startClock();
      step(ctx);
      times.push(took());
      systems.stop();
    }
    const sorted = times.sort((a, b) => a - b), at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))];
    const report = systems.report().filter(([, ms]) => ms / MINUTE > 0.1).map(([name, ms]) => `${name} ${(ms / MINUTE).toFixed(1)}`).join(', ');
    const worst = systems.report().filter(([name]) => !/movement|combatSystem|navigation/.test(name)).sort((a, b) => b[2] - a[2]).slice(0, 6).map(([name, , ms]) => `${name} ${ms.toFixed(1)}`).join(', ');
    tell?.({
      minute, sides: sidesOf(ctx, before), units: unitQuery(world).filter(eid => Health.current[eid] > 0).length, middle: at(0.5), p95: at(0.95), most: at(1),
      heap: memory(), thoughts: new Map(thoughts), systems: report, worst, fallen: [...fallen].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([who, n]) => `${who} ${n}`).join(', '), check: hashGame(ctx),
    });
    thoughts.clear();
    systems.clear();
    fallen.clear();
  }
  return ctx;
}

/** The longest time of each sort of thought. A mind wakes up in its first step, so look again in each. */
export function clockOfMinds(ctx: GameContext, thoughts: Map<string, number>, hear?: (thought: Thought) => void): () => void {
  const watched = new Set<number>();
  return () => {
    if (watched.size === ctx.aiPlayers.length) return;
    for (const ai of ctx.aiPlayers) {
      const mind = (ai as any).mind;
      if (!mind || watched.has(ai.playerId)) continue;
      watched.add(ai.playerId);
      const watch = (object: any, method: string, name: string) => {
        const original = object[method];
        object[method] = function (...args: unknown[]) {
          const took = startClock();
          try { return original.apply(this, args); } finally {
            const ms = took();
            thoughts.set(name, Math.max(thoughts.get(name) ?? 0, ms));
            if (ms > 1) hear?.({ step: ctx.game.getTickCount(), player: ai.playerId, name, ms });
          }
        };
      };
      watch(ai, 'update', 'all');
      watch(mind.army, 'think', 'army');
      for (const part of ['defend', 'attack', 'manGuns', 'assemble', 'lead', 'scout', 'raid']) watch(mind.army, part, part);
      watch(mind.economy, 'think', 'economy');
      watch(mind.specials, 'think', 'specials');
      watch(mind.settlers, 'think', 'settlers');
      watch(mind.sight, 'look', 'sight');
      watch(mind, 'findWays', 'ways');
      watch(mind.roster, 'read', 'roster');
    }
  };
}

function sidesOf(ctx: GameContext, before: Map<number, [number, number]>): Side[] {
  const world = ctx.game.getWorld(), { unitTypeNames, buildingTypeNames } = ctx.typeRegistry;
  return ctx.aiPlayers.map(ai => {
    const player = ai.playerId, home = ai.getBasePosition();
    const side: Side = { player, fighters: 0, harvesters: 0, helpers: 0, money: Math.round(ctx.harvestSystem.getSolaris(player)), idleHome: 0, stuck: 0, out: 0, makers: '', queue: '' };
    for (const eid of unitQuery(world)) {
      if (Owner.playerId[eid] !== player || Health.current[eid] <= 0) continue;
      const def = ctx.gameRules.units.get(unitTypeNames[UnitType.id[eid]])!;
      if (hasComponent(world, Harvester, eid)) { side.harvesters++; continue; }
      if (!def.turretAttach) { side.helpers++; continue; }
      side.fighters++;
      const far = Math.hypot(Position.x[eid] - home.x, Position.z[eid] - home.z), last = before.get(eid);
      if (far > HOME * 2) side.out++;
      else if (MoveTarget.active[eid] !== 1 && AttackTarget.active[eid] !== 1) side.idleHome++;
      if (MoveTarget.active[eid] === 1 && last && Math.hypot(Position.x[eid] - last[0], Position.z[eid] - last[1]) < 4) side.stuck++;
      before.set(eid, [Position.x[eid], Position.z[eid]]);
    }
    const count = (end: string) => buildingQuery(world).filter(eid => Owner.playerId[eid] === player && Health.current[eid] > 0 && buildingTypeNames[BuildingType.id[eid]].endsWith(end)).length;
    side.makers = `${count('ConYard')}Y ${count('Refinery')}R ${count('RefineryDock')}D ${count('Factory')}F ${count('Barracks')}B`;
    side.queue = (['infantry', 'vehicle'] as const).map(line => ctx.productionSystem.getQueue(player, false, line).length).join('+');
    return side;
  });
}
