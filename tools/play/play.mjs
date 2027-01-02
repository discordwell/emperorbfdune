/** Opens a skirmish in a browser without a window and hands the page over, with a few questions about the battle (T). */
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('@playwright/test');
export async function open(setup = {}) {
  if (process.env.BROWSER) { // one that runs already, e.g. http://localhost:9336
    const b = await chromium.connectOverCDP(process.env.BROWSER);
    for (const c of b.contexts()) for (const p of c.pages()) if (p.url().includes('skirmish=')) await p.close();
    return { b, ...await enter(b, setup) };
  }
  const b = await chromium.launch({ args:['--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist', ...(process.env.WATCHDOG ? [] : ['--disable-gpu-watchdog'])] }); // the processor draws here, and a picture may take longer than a card that hangs
  return { b, ...await enter(b, setup) };
}

/** From the start page into a skirmish, in a new window of a browser that runs */
export async function enter(b, { house='AT', map='M1', foes='HK', viewport={width:1280,height:720}, touch=false, port=process.env.PORT ?? 8080, dpr=1, query='' }={}) {
  const c = await b.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: dpr });
  const p = await c.newPage();
  p.setDefaultTimeout(120000); // other programs may need the machine too
  const errs=[]; p.on('console', m=>{ if(m.type()==='error' && !/404/.test(m.text())) errs.push(m.text().slice(0,300)); }); p.on('pageerror', e=>errs.push('PE '+String(e.stack).slice(0,400)));
  await p.goto(`http://localhost:${port}/?skirmish=${house},${map},${foes}${query}&seed=7&engine=page`); // the scripts step the battle by hand
  await p.waitForFunction(()=>window.game?.getTickCount()>5,null,{timeout:120000});
  await p.waitForTimeout(600);
  await p.waitForFunction(()=>!document.getElementById('loading-screen')?.checkVisibility(),null,{timeout:60000});
  await p.evaluate(()=>{
    const r=window._ecsRefs, w=()=>ctx.game.getWorld();
    window.T = {
      name: e => (ctx.commands.unitDef(e) ?? ctx.commands.buildingDef(e))?.name,
      // Nobody else comes: no worm, no computer player, and none of his men to defend a building there
      alone: () => {
        ctx.sandwormSystem.update = () => {};
        for (const ai of ctx.aiPlayers) ai.update = () => {};
        for (const e of [...r.unitQuery(w())]) if (r.Owner.playerId[e] !== 0) { r.Health.current[e] = 0; _eventBus.emit('unit:died', { entityId: e, killerEntity: -1, silent: true }); }
      },
      mine: () => [...r.unitQuery(w())].filter(e=>r.Owner.playerId[e]===0 && r.Health.current[e]>0),
      sel: () => ctx.selectionManager.getSelectedEntities().map(e=>T.name(e)),
      // Nowhere until its model has come and been drawn once
      at: e => { const q=ctx.unitRenderer.isShown(e) ? ctx.picker.toScreen(e) : null; return q && {x:q.x,y:q.y}; },
      ground: (x,z) => { const c=ctx.scene; const v=c.cameraTarget.clone(); v.set(x, ctx.terrain.getHeightAt(x,z), z); v.project(c.camera); return {x:(v.x+1)/2*innerWidth,y:(1-v.y)/2*innerHeight}; },
      run: n => { ctx.game.paused=true; for(let i=0;i<n;i++) ctx.game.tick(); ctx.game.paused=false; ctx.game.lastTime=performance.now(); },
      // Orders take effect with the next step
      step: () => new Promise(done => {
        const from = ctx.game.getTickCount();
        const look = () => { if (ctx.game.isPaused()) ctx.game.tick(); if (ctx.game.getTickCount() > from) done(); else setTimeout(look, 5); };
        look();
      }),
      finish: name => _eventBus.emit('production:complete', { unitType: name, owner: 0, buildingId: 0, isBuilding: true }),
      go: e => ({ e, n:T.name(e), x:+r.Position.x[e].toFixed(1), z:+r.Position.z[e].toFixed(1), a:r.MoveTarget.active[e], mx:+r.MoveTarget.x[e].toFixed(1), mz:+r.MoveTarget.z[e].toFixed(1), t:r.AttackTarget.active[e] ? r.AttackTarget.entityId[e] : -1 }),
      quick: on => { // software WebGL takes most of the time: draw only for pictures
        const r=ctx.scene.renderer; T.draw ??= r.render;
        // What fills a picture in memory once, as the form of the ground and its colours for the dust, is no scene and is drawn all the same
        r.render = on ? (what,camera)=>{ if (!what.isScene) T.draw.call(r, what, camera); else { what.updateMatrixWorld(); camera.updateMatrixWorld(); } } : T.draw;
      },
      // Finished buildings that wait for their place
      ready: () => ctx.buildingPlacement.waiting(),
    };
    // The scripts count on +z being nearer, on a few hundred pixels being a base, and from a place beside the yard
    ctx.scene.setRotation(0);
    ctx.scene.setZoom(62);
    const yard = [...r.buildingQuery(w())].find(e => r.Owner.playerId[e] === 0 && ctx.commands.isYard(e));
    if (yard !== undefined) ctx.scene.snapTo(r.Position.x[yard] + 5, r.Position.z[yard] - 1);
    T.quick(true);
  });
  return { p, errs };
}
const results = [];
export function check(name, ok, seen) { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${seen === undefined ? '' : '  ' + JSON.stringify(seen)}`); }
export async function shot(p, name) {
  if (!process.env.SHOTS) return;
  await p.evaluate(() => { ctx.game.paused = true; T.quick(false); return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
  await p.screenshot({ path: `${process.env.SHOTS}/${name}.png`, style: '#pause-sign, #ui-overlay::before { display: none !important }' });
  await p.evaluate(() => { T.quick(true); ctx.game.paused = false; ctx.game.lastTime = performance.now(); });
}
export async function finish(browser) { await browser.close(); process.exit(results.every(Boolean) ? 0 : 1); }
