/** A battle that never calms down, and a clock for each system in it. */
import { Health, MoveTarget, Owner, UnitType, unitQuery } from '../../src/core/ECS';
import { EventBus } from '../../src/core/EventBus';
import { freeSpot } from '../../src/simulation/Doors';
import { TILE_SIZE } from '../../src/utils/MathUtils';
import type { GameContext } from '../../src/core/GameContext';
export { createBattle, step } from './battle';

const ARMY = ['Infantry', 'LightInf', 'Sniper', 'Kindjal', 'Mongoose', 'Minotaurus', 'APC', 'Trooper', 'Flamer', 'Assault', 'Buzzsaw', 'InkVine', 'Missile', 'AATrooper', 'Chemical', 'Mortar', 'DustScout', 'Laser', 'Kobra'];

/** Fills the map up to `living` units; call the result before each step. It returns how many live now. */
export function crowd(ctx: GameContext, living: number): () => number {
  const world = ctx.game.getWorld();
  const names = ctx.typeRegistry.unitTypeNames;
  const armies = ctx.aiPlayers.map((ai, i) => {
    const prefix = ctx.opponents[i].prefix;
    return { owner: i + 1, base: ai.getBasePosition(), types: ARMY.map(name => prefix + name).filter(name => ctx.gameRules.units.has(name)), next: 0 };
  });
  return () => {
    const tick = ctx.game.getTickCount();
    const count = new Array(ctx.totalPlayers).fill(0);
    let total = 0;
    for (const eid of unitQuery(world)) if (Health.current[eid] > 0) { count[Owner.playerId[eid]]++; total++; }
    for (const army of armies) {
      const enemy = armies[(armies.indexOf(army) + 1 + Math.floor(tick / 1500)) % armies.length];
      for (let n = count[army.owner]; n < living / armies.length; n++) {
        const type = army.types[army.next % army.types.length], def = ctx.gameRules.units.get(type)!;
        // Spread between the own base and the enemy's, so that they meet at once
        const part = 0.1 + 0.35 * ((army.next * 0.618) % 1);
        army.next++;
        const x = army.base.x + (enemy.base.x - army.base.x) * part, z = army.base.z + (enemy.base.z - army.base.z) * part;
        const at = freeSpot(ctx, x, z, def.infantry, def.size * TILE_SIZE * 0.5);
        ctx.spawnUnit(world, type, army.owner, at.x, at.z);
        total++;
      }
      if (tick % 100 !== army.owner * 25 % 100) continue;
      const idle: number[] = [];
      for (const eid of unitQuery(world)) {
        if (Owner.playerId[eid] !== army.owner || Health.current[eid] <= 0 || MoveTarget.active[eid]) continue;
        if (!army.types.includes(names[UnitType.id[eid]])) continue;
        MoveTarget.x[eid] = enemy.base.x + (eid % 11 - 5) * 3;
        MoveTarget.z[eid] = enemy.base.z + (eid % 7 - 3) * 3;
        MoveTarget.active[eid] = 1;
        idle.push(eid);
      }
      ctx.combatSystem.setAttackMove(idle);
    }
    return total;
  };
}

/** Time per system without the time of the systems it calls. */
export function watchSystems(ctx: GameContext) {
  const spent = new Map<string, number>(), worst = new Map<string, number>();
  const now = new Map<string, number>();
  let inside = 0, on = false;
  const watch = (name: string, object: any, method: string) => {
    const original = object[method];
    if (typeof original !== 'function') return;
    object[method] = function (...args: unknown[]) {
      if (!on) return original.apply(this, args);
      const outer = inside, t = performance.now();
      inside = 0;
      try { return original.apply(this, args); } finally {
        const all = performance.now() - t;
        now.set(name, (now.get(name) ?? 0) + all - inside);
        inside = outer + all;
      }
    };
  };
  for (const [key, value] of Object.entries(ctx)) {
    if (value && typeof value === 'object' && typeof (value as any).update === 'function' && Object.getPrototypeOf(value) !== Object.prototype) watch(key, value, 'update');
  }
  for (const ai of ctx.aiPlayers) watch('ai', ai, 'update');
  watch('navigation', ctx.movement.nav, 'work');
  const emit = EventBus.emit;
  EventBus.emit = function (event: any, data: any) {
    if (!on) return emit.call(this, event, data);
    const outer = inside, t = performance.now();
    inside = 0;
    try { emit.call(this, event, data); } finally {
      const all = performance.now() - t, name = `event ${event}`;
      now.set(name, (now.get(name) ?? 0) + all - inside);
      inside = outer + all;
    }
  } as typeof EventBus.emit;
  return {
    start() { on = true; now.clear(); },
    stop() {
      on = false;
      for (const [name, ms] of now) { spent.set(name, (spent.get(name) ?? 0) + ms); worst.set(name, Math.max(worst.get(name) ?? 0, ms)); }
    },
    clear() { spent.clear(); worst.clear(); },
    report: () => [...spent].sort((a, b) => b[1] - a[1]).map(([name, ms]) => [name, ms, worst.get(name)!] as const),
  };
}
