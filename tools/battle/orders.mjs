/**
 * Are orders carried out? Sends groups through gaps, over ramps and across real maps and prints how they got on.
 *   node tools/battle/orders.mjs [scenario ...] [--map M1,M29] [--out FOLDER for pictures] [--as attackMove] [--count 200 for 'across']
 */
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadBattleCode, root } from './bundle.mjs';
import { Picture } from './picture.mjs';

const REAL_MAPS = ['M1', 'M18', 'M22', 'M25', 'M29', 'M46'];
const MIXED = ['ATMinotaurus', 'ATInfantry', 'HKAssault', 'ATKindjal', 'ATMongoose', 'HKLightInf', 'ORLaserTank', 'ATSniper', 'ATTrike', 'ORMortar', 'HKMissile', 'ATScout'];
const STEPS_PER_SECOND = 25;

const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const how = option('--as') ?? 'move', many = Number(option('--count') ?? 200), out = option('--out'), maps = option('--map')?.split(',') ?? REAL_MAPS;

const { createBattle, step, ecs, TerrainType } = await loadBattleCode(fileURLToPath(new URL('./orders-code.ts', import.meta.url)));
const { Position, MoveTarget, Health, Body, Speed, Rotation } = ecs;
const say = console.log.bind(console);

async function battle(map, start = 'empty') {
  const players = ['AT', 'HK'].map(prefix => ({ prefix, difficulty: 'normal' }));
  const ctx = await createBattle(root, { map, players, seed: 5, start });
  ctx.sandwormSystem.update = () => {};
  return ctx;
}

/** A flat sand field of 100x100 tiles; `wall(x, z)` says where cliffs stand. */
async function field(wall = () => false) {
  const ctx = await battle('M1');
  const w = ctx.terrain.getMapWidth(), h = ctx.terrain.getMapHeight();
  for (let z = 0; z < h; z++) {
    for (let x = 0; x < w; x++) {
      ctx.terrain.setSpice(x, z, 0);
      ctx.terrain.setTerrainType(x, z, x >= 100 || z >= 100 || wall(x, z) ? TerrainType.Cliff : TerrainType.Sand);
    }
  }
  ctx.movement.setTerrain(ctx.terrain);
  return ctx;
}

/** Units in a loose block around a tile, on open ground */
function spawnGroup(ctx, names, count, tx, tz, owner = 1) {
  const eids = [], nav = ctx.movement.nav, world = ctx.game.getWorld();
  nav.refresh();
  const cells = nav.cells[1], w = nav.width, taken = new Set();
  const first = nav.nearestOpen(1, tx * 2 + 1, tz * 2 + 1), land = nav.landOf(1, first);
  for (let r = 0; eids.length < count && r < 60; r++) {
    for (let dz = -r; dz <= r && eids.length < count; dz++) {
      for (let dx = -r; dx <= r && eids.length < count; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r || (dx + 120) % 2 || (dz + 120) % 2) continue;
        const x = first % w + dx, z = Math.floor(first / w) + dz, tile = z * w + x;
        if (x < 1 || z < 1 || x >= w - 1 || z >= nav.height - 1 || cells[tile] < 3 || nav.landOf(1, tile) !== land || taken.has(tile)) continue;
        const name = names[eids.length % names.length], big = !ctx.gameRules.units.get(name).infantry;
        const block = [tile, tile + 1, tile + w, tile + w + 1];
        if (big && block.some(t => taken.has(t))) continue;
        if (big) for (const t of [...block, tile - 1, tile - w, tile - w - 1]) taken.add(t); else taken.add(tile);
        const eid = ctx.spawnUnit(world, name, owner, x * 2 + (big ? 2 : 1), z * 2 + (big ? 2 : 1));
        Rotation.y[eid] = (eid * 2.4) % 6.28;
        eids.push(eid);
      }
    }
  }
  return eids;
}

class Watch {
  constructor(ctx, eids) {
    this.ctx = ctx;
    this.eids = eids;
    this.rows = eids.map(eid => {
      const def = ctx.gameRules.units.get(ctx.typeRegistry.unitTypeNames[ecs.UnitType.id[eid]]);
      return {
        eid, def, mover: ctx.movement.moverOf(eid), x: Position.x[eid], z: Position.z[eid], turn: Rotation.y[eid],
        still: 0, worst: 0, inWall: 0, spun: 0, slid: 0, driven: 0, deep: 0, deepest: 0, done: 0, free: 0, trace: [Position.x[eid], Position.z[eid]],
      };
    });
    this.steps = 0;
    this.times = [];
  }

  /** After the order was given */
  begin() {
    for (const row of this.rows) {
      const way = row.def.canFly ? Math.hypot(MoveTarget.x[row.eid] - row.x, MoveTarget.z[row.eid] - row.z)
        : this.ctx.movement.travelDistance(row.x, row.z, MoveTarget.x[row.eid], MoveTarget.z[row.eid], row.mover);
      row.goalX = MoveTarget.x[row.eid];
      row.goalZ = MoveTarget.z[row.eid];
      row.free = way / Speed.max[row.eid];
    }
  }

  step() {
    const t = performance.now();
    step(this.ctx);
    this.times.push(performance.now() - t);
    this.steps++;
    const nav = this.ctx.movement.nav, cell = 6, grid = new Map();
    for (const row of this.rows) {
      const { eid } = row, x = Position.x[eid], z = Position.z[eid];
      if (Health.current[eid] <= 0) { row.dead = true; continue; }
      const moved = Math.hypot(x - row.x, z - row.z), full = Speed.max[eid] / STEPS_PER_SECOND;
      const turned = Math.abs(Math.atan2(Math.sin(Rotation.y[eid] - row.turn), Math.cos(Rotation.y[eid] - row.turn)));
      if (MoveTarget.active[eid]) {
        row.still = moved < full * 0.2 ? row.still + 1 : 0;
        row.worst = Math.max(row.worst, row.still);
        if (moved < full * 0.1) row.spun += turned;
      } else if (!row.done) row.done = this.steps;
      if (!row.def.canMoveAnyDirection) {
        row.slid += Math.abs((x - row.x) * Math.cos(Rotation.y[eid]) - (z - row.z) * Math.sin(Rotation.y[eid]));
        row.driven += moved;
      }
      if (!row.def.canFly && nav.cellAt(row.mover, x, z) === 0) row.inWall++;
      if (moved > 0 && this.steps % 5 === 0) row.trace.push(x, z);
      row.x = x; row.z = z; row.turn = Rotation.y[eid];
      const key = Math.floor(x / cell) * 1000 + Math.floor(z / cell);
      grid.has(key) ? grid.get(key).push(row) : grid.set(key, [row]);
    }
    for (const [key, here] of grid) {
      for (const k of [key, key + 1, key + 1000, key + 1001, key + 999]) {
        const there = grid.get(k);
        if (!there) continue;
        for (const a of here) for (const b of there) {
          if (k === key && a.eid >= b.eid) continue;
          if (a.def.canFly !== b.def.canFly) continue;
          const ra = Body.radius[a.eid], rb = Body.radius[b.eid], small = Math.min(ra, rb);
          const depth = (ra + rb - Math.hypot(a.x - b.x, a.z - b.z)) / small;
          if (depth > 0.3) { a.deep++; b.deep++; a.deepest = Math.max(a.deepest, depth); b.deepest = Math.max(b.deepest, depth); }
        }
      }
    }
  }

  get busy() { return this.rows.some(row => !row.dead && MoveTarget.active[row.eid]); }

  /** Share of the units that stand at their place, or within the group that stands around it */
  arrived() {
    const alive = this.rows.filter(row => !row.dead);
    let area = 0;
    for (const row of alive) area += (2 * Body.radius[row.eid] + 1) ** 2;
    const near = alive.length > 1 ? Math.sqrt(area) * 0.6 + 2 : 2;
    return alive.filter(row => !MoveTarget.active[row.eid] && Math.min(Math.hypot(row.x - row.goalX, row.z - row.goalZ), Math.hypot(row.x - MoveTarget.x[row.eid], row.z - MoveTarget.z[row.eid])) < near).length / alive.length;
  }

  report(title, extra = '') {
    const alive = this.rows.filter(row => !row.dead), sorted = f => alive.map(f).sort((a, b) => a - b);
    const at = (list, p) => list[Math.min(list.length - 1, Math.floor(p * list.length))];
    const late = sorted(row => (row.done || this.steps) / STEPS_PER_SECOND / Math.max(row.free, 2));
    const still = sorted(row => row.worst / STEPS_PER_SECOND), sum = f => alive.reduce((a, row) => a + f(row), 0);
    const off = sorted(row => Math.hypot(Position.x[row.eid] - MoveTarget.x[row.eid], Position.z[row.eid] - MoveTarget.z[row.eid]));
    const times = [...this.times].sort((a, b) => a - b);
    say(`${title.padEnd(26)} ${String(Math.round(this.arrived() * 100)).padStart(3)}% in ${(this.steps / STEPS_PER_SECOND).toFixed(0).padStart(3)}s`
      + ` | x free ${at(late, 0.5).toFixed(2)} (90%: ${at(late, 0.9).toFixed(2)})`
      + ` | still ${at(still, 0.5).toFixed(1)}s, 90%: ${at(still, 0.9).toFixed(1)}, worst ${at(still, 1).toFixed(1)}`
      + ` | overlap ${(100 * sum(row => Math.min(row.deep, this.steps)) / alive.length / this.steps).toFixed(1)}% deepest ${Math.max(...alive.map(row => row.deepest)).toFixed(2)}`
      + ` | in walls ${sum(row => row.inWall)}`
      + ` | spun ${(sum(row => row.spun) / alive.length / 6.283).toFixed(2)} rounds | sideways ${(100 * sum(row => row.slid) / Math.max(1, sum(row => row.driven))).toFixed(0)}%`
      + ` | off place ${at(off, 0.5).toFixed(1)}, 90%: ${at(off, 0.9).toFixed(1)}`
      + ` | step ${at(times, 0.5).toFixed(2)}/${at(times, 0.95).toFixed(2)}ms ${extra}`);
  }

  draw(name) {
    if (!out) return;
    const { terrain, buildingGrid, movement } = this.ctx, scale = 4, w = movement.nav.width, h = movement.nav.height;
    let x0 = w, z0 = h, x1 = 0, z1 = 0;
    for (const row of this.rows) for (let i = 0; i < row.trace.length; i += 2) {
      x0 = Math.min(x0, row.trace[i] / 2); x1 = Math.max(x1, row.trace[i] / 2);
      z0 = Math.min(z0, row.trace[i + 1] / 2); z1 = Math.max(z1, row.trace[i + 1] / 2);
    }
    x0 = Math.max(0, Math.floor(x0) - 8); z0 = Math.max(0, Math.floor(z0) - 8); x1 = Math.min(w, Math.ceil(x1) + 8); z1 = Math.min(h, Math.ceil(z1) + 8);
    const picture = new Picture((x1 - x0) * scale * 2, (z1 - z0) * scale * 2), px = v => (v - x0 * 2) * scale, pz = v => (v - z0 * 2) * scale;
    const ground = { 0: [214, 180, 120], 1: [150, 110, 80], 2: [230, 150, 80], 3: [225, 135, 60], 4: [235, 215, 160], 5: [60, 45, 40], 7: [110, 90, 90], 8: [165, 125, 95], 9: [190, 160, 130] };
    for (let z = 0; z < picture.height; z++) for (let x = 0; x < picture.width; x++) {
      const tx = x0 + Math.floor(x / scale / 2), tz = z0 + Math.floor(z / scale / 2);
      picture.dot(x, z, buildingGrid.isSolid(tx, tz) ? [90, 90, 120] : ground[terrain.getTerrainType(tx, tz)] ?? [0, 0, 0]);
    }
    const color = row => { const a = row.eid * 2.4; return [128 + 100 * Math.sin(a), 128 + 100 * Math.sin(a + 2), 128 + 100 * Math.sin(a + 4)].map(Math.round); };
    for (const row of this.rows) for (let i = 2; i < row.trace.length; i += 2) picture.line(px(row.trace[i - 2]), pz(row.trace[i - 1]), px(row.trace[i]), pz(row.trace[i + 1]), color(row));
    for (const row of this.rows) {
      if (row.dead) continue;
      picture.disc(px(row.x), pz(row.z), Body.radius[row.eid] * scale, color(row), MoveTarget.active[row.eid] ? [255, 0, 0] : [255, 255, 255]);
      const r = Body.radius[row.eid] * scale;
      picture.line(px(row.x), pz(row.z), px(row.x) + Math.sin(row.turn) * r, pz(row.z) + Math.cos(row.turn) * r, [0, 0, 0]);
    }
    picture.save(`${out}/${name}.png`);
  }
}

function run(watch, seconds) {
  for (let i = 0; i < seconds * STEPS_PER_SECOND && watch.busy; i++) watch.step();
  // Some seconds more, for those who make room and come back
  const at = watch.times.length;
  for (let i = 0; i < 6 * STEPS_PER_SECOND; i++) step(watch.ctx);
  watch.times.length = at;
}

const order = (ctx, eids, tx, tz) => ctx.commands.execute({ type: how, eids, x: tx * 2 + 1, z: tz * 2 + 1 });

/** Two places on a real map that lie far apart by road, one of them the first start place */
function farApart(ctx) {
  const nav = ctx.movement.nav, spots = (ctx.mapMetadata?.spawnPoints ?? []).map(p => [Math.floor(p.x), Math.floor(p.z)]);
  nav.refresh();
  if (spots.length < 2) spots.push([20, 20], [nav.width - 20, nav.height - 20]);
  return spots;
}

const scenarios = {
  async gap() {
    const ctx = await field((x, z) => x === 50 && (z < 49 || z > 51));
    const eids = spawnGroup(ctx, MIXED, 60, 25, 50);
    const watch = new Watch(ctx, eids);
    order(ctx, eids, 78, 50); watch.begin(); run(watch, 90);
    watch.report('gap of 3 tiles'); watch.draw('gap');
  },
  async corridor() {
    const ctx = await field((x, z) => x > 25 && x < 75 && (z < 45 || z > 54));
    const a = spawnGroup(ctx, MIXED, 30, 14, 50), b = spawnGroup(ctx, MIXED, 30, 86, 50);
    const watch = new Watch(ctx, [...a, ...b]);
    order(ctx, a, 86, 50); order(ctx, b, 14, 50); watch.begin(); run(watch, 90);
    watch.report('head-on, 10 tiles wide'); watch.draw('corridor');
  },
  async ramp() {
    for (const map of maps) {
      const ctx = await battle(map), [from] = farApart(ctx), nav = ctx.movement.nav, { terrain } = ctx;
      const eids = spawnGroup(ctx, MIXED, 60, ...from), watch = new Watch(ctx, eids);
      // The ramp nearest by road, and sand or rock some way beyond it
      let best = null, bestWay = Infinity;
      for (let z = 4; z < nav.height - 4; z += 3) for (let x = 4; x < nav.width - 4; x += 3) {
        if (terrain.getTerrainType(x, z) === 9 || nav.cells[1][z * nav.width + x] < 4) continue;
        const way = ctx.movement.travelDistance(from[0] * 2 + 1, from[1] * 2 + 1, x * 2 + 1, z * 2 + 1);
        const up = Math.abs(terrain.getHeightAt(from[0] * 2, from[1] * 2) - terrain.getHeightAt(x * 2, z * 2));
        if (up > 1 && way > 70 && way < bestWay) { best = [x, z]; bestWay = way; }
      }
      if (!best) { say(`${map}: no ramp near the start`); continue; }
      order(ctx, eids, ...best); watch.begin(); run(watch, 90);
      watch.report(`${map} over a ramp`); watch.draw(`ramp-${map}`);
    }
  },
  async across() {
    for (const map of maps) {
      const ctx = await battle(map), spots = farApart(ctx);
      const eids = spawnGroup(ctx, MIXED, many, ...spots[0]), watch = new Watch(ctx, eids);
      order(ctx, eids, ...spots[1]); watch.begin(); run(watch, 150);
      watch.report(`${map} ${many} across`); watch.draw(`across-${map}`);
    }
  },
  async harvesters() {
    const ctx = await field(), world = ctx.game.getWorld();
    ctx.spawnBuilding(world, 'ATRefinery', 1, 100, 100);
    ctx.buildingGrid.update(world);
    const eids = spawnGroup(ctx, ['Harvester'], 8, 50, 75), watch = new Watch(ctx, eids);
    // One after another to the dock: the first there leaves again after two seconds.
    const dock = [100, 88];
    for (const eid of eids) ecs.removeComponent(world, ecs.Harvester, eid);
    const waits = new Map(), docked = new Set();
    for (const eid of eids) { MoveTarget.x[eid] = dock[0]; MoveTarget.z[eid] = dock[1]; MoveTarget.active[eid] = 1; }
    watch.begin();
    let last = 0;
    for (let i = 0; i < 25 * 150 && docked.size < eids.length; i++) {
      watch.step();
      for (const eid of eids) {
        if (docked.has(eid) || MoveTarget.active[eid]) continue;
        const near = Math.hypot(Position.x[eid] - dock[0], Position.z[eid] - dock[1]) < 3.5;
        if (!near) { if (i % 25 === 0) { MoveTarget.x[eid] = dock[0]; MoveTarget.z[eid] = dock[1]; MoveTarget.active[eid] = 1; } continue; }
        waits.set(eid, (waits.get(eid) ?? 0) + 1);
        if (waits.get(eid) < 50) continue;
        docked.add(eid); last = i;
        MoveTarget.x[eid] = 60 + docked.size * 8; MoveTarget.z[eid] = 180; MoveTarget.active[eid] = 1;
      }
    }
    watch.report('8 harvesters, one dock', `| docked ${docked.size} of 8 by ${(last / 25).toFixed(0)}s`); watch.draw('harvesters');
  },
  async targets() {
    const start = async () => {
      const ctx = await field((x, z) => x > 60 && x < 80 && z > 20 && z < 40);
      ctx.spawnBuilding(ctx.game.getWorld(), 'ATConYard', 1, 100, 100);
      ctx.buildingGrid.update(ctx.game.getWorld());
      return ctx;
    };
    for (const [name, x, z] of [['onto a building', 50, 50], ['onto a cliff', 70, 30], ['onto the edge', 0, 99], ['off the map', 140, 140]]) {
      const ctx = await start(), eids = spawnGroup(ctx, MIXED, 20, 25, 25), watch = new Watch(ctx, eids);
      order(ctx, eids, x, z); watch.begin(); run(watch, 60);
      watch.report(name); watch.draw(name.replaceAll(' ', '-'));
    }
    const ctx = await start(), [eid] = spawnGroup(ctx, ['ATInfantry'], 1, 25, 25), watch = new Watch(ctx, [eid]);
    MoveTarget.x[eid] = 100; MoveTarget.z[eid] = 100; MoveTarget.active[eid] = 1; watch.begin(); run(watch, 60);
    say(`one man by hand onto a building: ${MoveTarget.active[eid] ? 'still going' : 'stands'} at ${Position.x[eid].toFixed(1)}, ${Position.z[eid].toFixed(1)}`);
  },
  async around() {
    const ctx = await field(), eids = [];
    for (let i = 0; i < 40; i++) {
      const turn = i / 40 * 6.283;
      eids.push(ctx.spawnUnit(ctx.game.getWorld(), MIXED[i % MIXED.length], 1, 100 + Math.cos(turn) * 50, 100 + Math.sin(turn) * 50));
    }
    let watch = new Watch(ctx, eids);
    order(ctx, eids, 50, 50); watch.begin(); run(watch, 60);
    watch.report('40 around a point'); watch.draw('around');
    const again = await field(), same = [];
    for (let i = 0; i < 40; i++) {
      const turn = i / 40 * 6.283;
      same.push(again.spawnUnit(again.game.getWorld(), MIXED[i % MIXED.length], 1, 100 + Math.cos(turn) * 50, 100 + Math.sin(turn) * 50));
    }
    watch = new Watch(again, same);
    for (const eid of same) { MoveTarget.x[eid] = 100; MoveTarget.z[eid] = 100; MoveTarget.active[eid] = 1; }
    watch.begin(); run(watch, 60);
    watch.report('40 to one point by hand'); watch.draw('around-by-hand');
  },
  async build() {
    const ctx = await field(), eids = spawnGroup(ctx, MIXED, 30, 50, 50), watch = new Watch(ctx, eids);
    ctx.spawnBuilding(ctx.game.getWorld(), 'ATConYard', 1, 100, 100);
    watch.begin();
    let free = -1;
    for (let i = 0; i < 25 * 20; i++) {
      watch.step();
      const inside = eids.filter(eid => ctx.buildingGrid.isSolid(Math.floor(Position.x[eid] / 2), Math.floor(Position.z[eid] / 2))).length;
      if (inside === 0 && free < 0) free = i; else if (inside > 0) free = -1;
    }
    watch.report('building put on 30 units', `| all out after ${free < 0 ? 'never' : (free / 25).toFixed(1) + 's'}`); watch.draw('build');
  },
  async crowd() {
    for (const owner of [1, 2]) {
      const ctx = await field(), men = spawnGroup(ctx, ['ATInfantry', 'HKLightInf'], 60, 50, 50, owner);
      const tanks = spawnGroup(ctx, ['HKAssault', 'ATMinotaurus'], 10, 25, 50), watch = new Watch(ctx, tanks);
      // Nobody shoots: this is about driving.
      for (const eid of [...men, ...tanks]) ctx.combatSystem.setSuppressed(eid, true);
      order(ctx, tanks, 80, 50); watch.begin(); run(watch, 60);
      watch.report(owner === 1 ? 'tanks through own men' : 'tanks over enemy men', `| men left ${men.filter(eid => Health.current[eid] > 0).length} of 60`);
    }
  },
  async air() {
    const ctx = await battle('M29'), [from, to] = farApart(ctx);
    const eids = spawnGroup(ctx, ['ATOrni', 'HKGunship', 'Carryall', 'OREITS'], 16, ...from), watch = new Watch(ctx, eids);
    order(ctx, eids, ...to); watch.begin(); run(watch, 90);
    watch.report('16 aircraft');
    const before = eids.map(eid => [Position.x[eid], Position.z[eid]]);
    let low = Infinity, high = -Infinity;
    for (let i = 0; i < 25 * 8; i++) {
      watch.step();
      for (const eid of eids) { const y = Position.y[eid] - ctx.terrain.getHeightAt(Position.x[eid], Position.z[eid]); low = Math.min(low, y); high = Math.max(high, y); }
    }
    say(`   8 s later: ${eids.filter((eid, i) => Math.hypot(Position.x[eid] - before[i][0], Position.z[eid] - before[i][1]) > 0.5).length} of 16 fly on; height above ground ${low.toFixed(1)} to ${high.toFixed(1)}`);
    watch.draw('air');
  },
  /** What 500 moving units cost on the largest map. The same battle runs four times: the shortest time of a step is its own, the rest is other work on the machine. */
  async cost() {
    const times = [];
    for (let run = 0; run < 4; run++) {
      const ctx = await battle('M29'), spots = farApart(ctx), { width } = ctx.movement.nav, groups = [];
      for (let g = 0; g < 10; g++) {
        const beside = g >= spots.length ? 14 : 0;
        groups.push(spawnGroup(ctx, MIXED, 50, ...spots[g % spots.length].map(v => Math.max(12, Math.min(width - 12, v + beside)))));
      }
      let now = 0;
      const update = ctx.movement.update.bind(ctx.movement);
      ctx.movement.update = (...a) => { const t = performance.now(); update(...a); now += performance.now() - t; };
      for (let i = 0; i < 1500; i++) {
        now = 0;
        groups.forEach((eids, g) => {
          if (i % 500 !== g * 7) return;
          const t = performance.now();
          order(ctx, eids, ...spots[(g + 1 + Math.floor(i / 500)) % spots.length]);
          now += performance.now() - t;
        });
        step(ctx);
        times[i] = Math.min(times[i] ?? Infinity, now);
      }
    }
    const tail = times.slice(100).sort((a, b) => a - b), at = p => tail[Math.floor(p * tail.length)].toFixed(2);
    say(`500 units on M29: movement takes ${at(0.5)} ms per step, 95 of 100 below ${at(0.95)} ms, worst ${at(0.9999)} ms`);
  },
};

const wanted = args.length > 0 ? args : Object.keys(scenarios);
if (process.env.ORDERS_CHILD || wanted.length === 1) {
  for (const name of wanted) await scenarios[name]();
} else {
  const waiting = [...wanted], more = [...(out ? ['--out', out] : []), '--map', maps.join(','), '--as', how, '--count', many];
  const next = () => {
    const name = waiting.shift();
    if (!name) return;
    fork(fileURLToPath(import.meta.url), [name, ...more], { env: { ...process.env, ORDERS_CHILD: '1' } }).on('exit', next);
  };
  for (let i = 0; i < 3; i++) next();
}
