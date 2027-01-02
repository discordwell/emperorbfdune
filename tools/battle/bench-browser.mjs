/**
 * The bench in the real game: what the rules take in each step and what the picture adds, with 500 living units:
 * a person, for whom there is fog, and four computer players.
 *   PORT=8105 node tools/battle/bench-browser.mjs [map] [steps]     (the game must be served at PORT)
 * The drawing itself is left out: without a graphics card it would hide everything else.
 */
import { chromium } from '@playwright/test';

const [map = 'M29', steps = '1000'] = process.argv.slice(2);
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`http://localhost:${process.env.PORT ?? 8080}/?ui=2d&skirmish=AT,${map},HK:hard,OR:hard,AT:hard,HK:hard&seed=1&engine=page`);
  await page.waitForFunction(() => window.game?.getTickCount() > 0, undefined, { timeout: 180_000 });
  const [living, ...parts] = await page.evaluate(fight, +steps);
  console.log(`${map} in the browser: ${living} living units, ${steps} steps`);
  for (const [name, times] of parts) {
    times.sort((a, b) => a - b);
    const at = q => times[Math.floor(q * (times.length - 1))].toFixed(2);
    console.log(`  ${name.padEnd(30)} median ${at(0.5)}, 95% ${at(0.95)}, 99% ${at(0.99)}, longest ${at(1)} ms`);
  }
} finally {
  await browser.close();
}

/** Runs in the page. */
async function fight(steps) {
  const { ctx, game } = window, { unitQuery, Health, Owner, MoveTarget, UnitType } = window._ecsRefs;
  game.paused = true;
  ctx.scene.renderer.render = () => {};
  const world = game.getWorld(), living = eid => Health.current[eid] > 0;
  const buildings = [...window._ecsRefs.buildingQuery(world)], { Position } = window._ecsRefs;
  const armies = [ctx.house, ...ctx.opponents].map(({ prefix }, owner) => {
    const yard = buildings.find(eid => Owner.playerId[eid] === owner);
    return {
      owner, next: 0, base: { x: Position.x[yard], z: Position.z[yard] },
      types: [...ctx.gameRules.units.values()].filter(def => def.name.startsWith(prefix) && def.cost > 0 && def.turretAttach && !def.canFly).map(def => def.name),
    };
  });
  const keepFighting = () => {
    const units = unitQuery(world).filter(living);
    for (const army of armies) {
      const own = units.filter(eid => Owner.playerId[eid] === army.owner), enemy = armies[(army.owner + 1) % armies.length];
      for (let n = own.length; n < 500 / armies.length; n++) {
        const part = 0.1 + 0.35 * ((army.next * 0.618) % 1), side = (army.next % 9 - 4) * 4;
        const x = army.base.x + (enemy.base.x - army.base.x) * part + side, z = army.base.z + (enemy.base.z - army.base.z) * part - side;
        ctx.spawnUnit(world, army.types[army.next++ % army.types.length], army.owner, x, z);
      }
      if (game.getTickCount() % 100 !== army.owner * 25 % 100) continue;
      const idle = own.filter(eid => !MoveTarget.active[eid] && army.types.includes(ctx.typeRegistry.unitTypeNames[UnitType.id[eid]]));
      ctx.movement.orderMove(idle, enemy.base.x, enemy.base.z);
      ctx.combatSystem.setAttackMove(idle);
    }
    return units.length;
  };
  const rules = [], view = [], frame = [];
  let total = 0;
  for (let i = -200; i < steps; i++) {
    total += i < 0 ? 0 : keepFighting();
    if (i < 0) keepFighting();
    const t0 = performance.now();
    game.step();
    const t1 = performance.now();
    window._eventBus.emit('game:tick', { tick: game.getTickCount(), steps: 1 });
    const t2 = performance.now();
    for (const part of game.renderSystems) part.render(0.5, 1 / 60, 1 / 60);
    const t3 = performance.now();
    if (i >= 0) { rules.push(t1 - t0); view.push(t2 - t1); frame.push(t3 - t2); }
    if (i % 20 === 0) await new Promise(done => setTimeout(done));
  }
  return [Math.round(total / steps), ['rules, 25 times a second', rules], ['picture after them', view], ['every picture', frame]];
}
