/** Camera, groups and events with real mouse and keys: PORT=8080 node tools/play/camera.mjs. PART=paused, running or rest does a third of it. */
import { open, check, finish } from './play.mjs';

const { b, p, errs } = await open();
const T = (f, a) => p.evaluate(f, a);
const wait = async ms => { await p.waitForTimeout(ms); await T(() => T.step()); };
const view = () => T(() => ({ ...ctx.scene.getCameraTarget(), zoom: ctx.scene.getZoom(), turn: ctx.scene.getCameraRotation() }));
const home = await view();
const back = async () => { await p.mouse.move(640, 360); await T(h => { ctx.scene.setZoom(h.zoom); ctx.scene.setRotation(0); ctx.scene.snapTo(h.x, h.z); }, home); await wait(50); };

await p.mouse.move(3, 300); await wait(600); let now = await view();
check('the edge scrolls', now.x < home.x - 3, [home.x, now.x]);
await back(); await p.keyboard.down('ArrowDown'); await wait(500); await p.keyboard.up('ArrowDown'); now = await view();
check('arrows scroll', now.z > home.z + 5, [home.z, now.z]);
await back();
await p.mouse.down({ button: 'middle' }); await p.mouse.move(540, 300, { steps: 4 }); await p.mouse.up({ button: 'middle' }); now = await view();
check('the middle button drags the map', now.x > home.x + 3 && now.z > home.z + 1, [now.x - home.x, now.z - home.z]);
await back(); await p.mouse.down({ button: 'right' }); await wait(260); await p.mouse.move(540, 300, { steps: 4 }); await p.mouse.up({ button: 'right' }); now = await view();
check('so does the right one when it is held', now.x > home.x + 3, now.x - home.x);
await back(); await p.mouse.down(); await p.mouse.down({ button: 'right' }); await p.mouse.move(760, 360, { steps: 4 }); await p.mouse.up({ button: 'right' }); await p.mouse.up(); now = await view();
check('both buttons turn it', Math.abs(now.turn) > 0.3, now.turn);
await p.keyboard.press('Home'); await wait(50); now = await view();
check('Home goes back to the view of the beginning', Math.abs(now.turn - Math.PI * 0.25) < 0.01 && Math.abs(now.zoom - await T(() => ctx.scene.firstDistance)) < 1, now.zoom);

/** The view is where it was sent, however slow the machine draws. */
const arrived = async () => { await wait(300); await p.waitForFunction(() => !ctx.scene.isPanning()); };

// As a player does it: in the view that a battle begins with, and turned a little. What lay under the pointer must lie there
// after each notch and each move, in all pictures that follow, and when the view has come to rest
const yard = await T(() => [..._ecsRefs.buildingQuery(ctx.game.getWorld())].find(e => _ecsRefs.Owner.playerId[e] === 0 && ctx.commands.isYard(e)));
const look = (x, z, turn) => T(([x, z, turn]) => { ctx.scene.straighten(); ctx.scene.rotateCamera(turn); ctx.scene.snapTo(x, z); }, [home.x + x, home.z + z, turn]);
const watch = (x, y, e) => T(([x, y, e]) => {
  const g = ctx.scene.screenToWorld(x, y), seen = window.seen = { place: () => e === null ? T.ground(g.x, g.z) : T.at(e), to: { x, y }, off: 0 };
  const off = () => { const q = seen.place(); return Math.hypot(q.x - seen.to.x, q.y - seen.to.y); };
  seen.now = () => { seen.off = Math.max(seen.off, off()); return +off().toFixed(1); };
  const frame = () => { if (window.seen !== seen) return; if (seen.resting) seen.now(); requestAnimationFrame(frame); };
  frame();
}, [x, y, e]);
const comesToRest = async () => { await T(() => { seen.resting = true; }); await p.waitForTimeout(1600); return T(() => ({ rest: seen.now(), most: +seen.off.toFixed(1) })); };
const { PART } = process.env;
for (const isPaused of [true, false]) {
  if (PART && PART !== (isPaused ? 'paused' : 'running')) continue;
  await T(on => { ctx.game.paused = on; ctx.game.lastTime = performance.now(); }, isPaused);
  for (const [where, x, z, at] of [['the yard', 12, 3, null], ['flat ground', -40, 0, [820, 460]], ['a plateau, from below', -45, 15, [300, 200]], ['the ground below, from a plateau', 5, 40, [300, 200]]]) {
    for (const [notches, turn] of [[1, 0], [3, 0], [-3, 0], [3, 0.8]]) {
      await look(x, z, turn);
      const [px, py] = at ?? await T(e => { const q = T.at(e); return [Math.round(q.x), Math.round(q.y)]; }, yard), each = [];
      await p.mouse.move(px, py); await watch(px, py, at ? null : yard);
      for (let i = 0; i < Math.abs(notches); i++) { await p.mouse.wheel(0, notches > 0 ? -100 : 100); await p.waitForTimeout(60); each.push(await T(() => seen.now())); }
      const pixels = { each, ...await comesToRest() }, zoom = (await view()).zoom;
      check(`the wheel holds ${where}: ${notches}${turn ? ', turned' : ''}${isPaused ? ', paused' : ''}`, pixels.most < 1.5 && (zoom < 80) === (notches > 0), { pixels, zoom: +zoom.toFixed(1) });
    }
  }
}
await T(() => { ctx.game.paused = false; ctx.game.lastTime = performance.now(); });
if (!PART || PART === 'rest') for (const turn of [0, 0.8]) for (const [way, dx, dy] of [['right', 120, 0], ['left', -120, 0], ['down', 0, 120], ['up', 0, -120]]) {
  await look(-60, 0, turn); await p.mouse.move(640, 360); await watch(640, 360, null);
  await p.mouse.down({ button: 'middle' }); await p.mouse.move(640 + dx, 360 + dy, { steps: 6 }); await p.mouse.up({ button: 'middle' });
  await T(([x, y]) => { seen.to = { x, y }; }, [640 + dx, 360 + dy]);
  const pixels = await comesToRest();
  check(`the ground goes with the mouse to the ${way}${turn ? ', turned' : ''}`, pixels.most < 1.5, pixels);
}
await T(() => { window.seen = null; });
await back();

const men = await T(() => { const c = ctx.scene.cameraTarget; return [0, 1, 2].map(i => spawnUnit('ATInfantry', 0, c.x + 40 + i * 2, c.z)); });
await T(m => ctx.selectionManager.select(m), men);
await p.keyboard.press('Control+5'); await T(() => ctx.selectionManager.clear());
await p.keyboard.press('5'); await wait(50);
check('a number takes the group', (await T(() => T.sel())).length === 3);
await p.waitForTimeout(450); await p.keyboard.press('5'); await p.keyboard.press('5'); await arrived(); now = await view();
check('twice goes there', Math.abs(now.x - home.x - 42) < 8, now.x - home.x);
await p.keyboard.press('h'); await arrived(); now = await view();
check('H goes to the yard', Math.abs(now.x - home.x) < 20, now.x - home.x);
await T(m => { _ecsRefs.Health.current[m[0]] = 0; _eventBus.emit('unit:died', { entityId: m[0], killerEntity: -1 }); }, men);
await p.keyboard.press(' '); await arrived(); now = await view();
check('Space goes to the last event', Math.abs(now.x - home.x - 40) < 8, now.x - home.x);
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('Esc first lets go of the units', (await T(() => T.sel())).length === 0 && !await T(() => ctx.game.isPaused()));
await p.waitForTimeout(1600); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('Esc opens the menu and holds the battle', await T(() => ctx.game.isPaused()));
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('and closes it', await T(() => !ctx.game.isPaused()));
check('no errors on the page', errs.length === 0, errs.slice(0, 5));
await finish(b);
