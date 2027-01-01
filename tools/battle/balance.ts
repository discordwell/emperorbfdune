/** What every armed unit and turret does to each kind of target: how long it takes to kill, and money destroyed for money spent. */
import { openStage } from './stage';
import { primaryAction } from '../../src/simulation/abilities';

const TARGETS = { man: 'HKLightInf', light: 'HKBuzzsaw', medium: 'ATMongoose', heavy: 'HKAssault', building: 'HKFactory', aircraft: 'HKGunship' } as const;
const MOST = 1500;

export interface Row { type: string; cost: number; range: number; kills: Record<string, number>; pays: Record<string, number> }

/** Every `of`-th type beginning with `part`, so that several processes can share the work. */
export async function measure(root: string, part: number, of: number, only: string[] = []): Promise<Row[]> {
  const s = await openStage(root), { combatSystem: combat, gameRules: rules } = s.ctx;
  const armed = combat.arsenal.loadouts.filter(({ name, guns, unit, building }) => guns.length > 0 && !unit?.worm && (unit?.cost || building?.cost)
    && !/General|Militia|Duke|Slave|Spotlight|CubScout/.test(name) && (only.length === 0 || only.includes(name)));
  const rows: Row[] = [];
  for (const [i, { name, unit, building }] of armed.entries()) {
    if (i % of !== part) continue;
    const row: Row = { type: name, cost: unit?.cost ?? building!.cost, range: 0, kills: {}, pays: {} };
    for (const [kind, type] of Object.entries(TARGETS)) {
      const eid = s.spawn(name, 1, 0, 0);
      if (building) for (let k = 0; k < 3; k++) s.spawn('HKSmWindtrap', 1, -20, k * 8 - 8);
      s.run(3);
      if (!s.alive(eid)) throw new Error(`${name} is gone at once`);
      if (unit?.kobra || unit?.deployInf) { primaryAction(s.ctx, eid); s.run(30); }
      const reach = combat.arsenal.loadouts[combat.fighters.loadout[eid]].reach[combat.isDeployed(eid) ? 1 : 0] / 2;
      row.range = reach;
      const half = type === 'HKFactory' ? 4 : 0;
      const target = s.spawn(type, 2, Math.max(1.6, reach * 0.7) + half, 0);
      s.spawn('ATScout', 1, Math.max(2, reach * 0.4), 4);
      combat.setSuppressed(target, true);
      s.attack(eid, target);
      const full = s.hp(target);
      const steps = s.run(MOST, () => !s.alive(target) || !s.alive(eid));
      const done = full - Math.max(0, s.hp(target));
      const worth = rules.units.get(type)?.cost ?? rules.buildings.get(type)!.cost;
      row.kills[kind] = done > 0 ? steps * full / done / 25 : Infinity;
      row.pays[kind] = done / full * worth / steps * 250 / row.cost;
      s.clear();
    }
    rows.push(row);
  }
  return rows;
}

/** Two armies for the same money march at each other, big guns are set up and wait: what is left of each, as a share of the money. */
export async function clash(root: string, part: number, of: number, types: string[], money = 6300): Promise<[string, string, number][]> {
  const s = await openStage(root), results: [string, string, number][] = [];
  const line = (type: string, owner: number, dx: number) => {
    const cost = s.ctx.gameRules.units.get(type)!.cost, count = Math.max(1, Math.min(126, Math.round(money / cost)));
    const wide = cost < 200 ? 16 : 8, step = cost < 200 ? 1.2 : 3;
    return Array.from({ length: count }, (_, i) => s.spawn(type, owner, dx * (1 + Math.floor(i / wide) * step / 9), (i % wide - (Math.min(count, wide) - 1) / 2) * step));
  };
  const left = (army: number[]) => army.filter(eid => s.alive(eid)).reduce((sum, eid) => sum + 0.4 + 0.6 * s.hp(eid) / s.ctx.gameRules.units.get(s.ctx.combatSystem.fighters.of(eid).name)!.health, 0) / army.length;
  let n = 0;
  for (let a = 0; a < types.length; a++) for (let b = a + 1; b < types.length; b++) {
    if (n++ % of !== part) continue;
    const one = line(types[a], 1, -9), two = line(types[b], 2, 9);
    for (const [army, dx] of [[one, 6], [two, -6]] as const) {
      // Big guns are set up and wait
      const { unit } = s.ctx.combatSystem.fighters.of(army[0]);
      if (unit?.kobra || unit?.deployInf) { army.forEach(eid => primaryAction(s.ctx, eid)); continue; }
      army.forEach((eid, i) => s.move(eid, dx, (i % 6) - 3));
      s.ctx.combatSystem.setAttackMove([...army]);
    }
    s.run(1500, () => !one.some(s.alive) || !two.some(s.alive));
    results.push([types[a], types[b], left(one) - left(two)]);
    s.clear();
  }
  return results;
}
