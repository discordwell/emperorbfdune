/** Camera, groups and events with real mouse and keys: PORT=8080 node tools/play/camera.mjs */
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
const before = await T(() => ctx.scene.screenToWorld(300, 300)); await p.mouse.move(300, 300); await p.mouse.wheel(0, -300); await wait(200);
const after = await T(() => ctx.scene.screenToWorld(300, 300)); now = await view();
check('the wheel zooms to the pointer', now.zoom < home.zoom && Math.hypot(after.x - before.x, after.z - before.z) < 1.5, { zoom: now.zoom, slip: Math.hypot(after.x - before.x, after.z - before.z) });
await back(); await p.mouse.down({ button: 'middle' }); await p.mouse.move(540, 300, { steps: 4 }); await p.mouse.up({ button: 'middle' }); now = await view();
check('the middle button drags the map', now.x > home.x + 3 && now.z > home.z + 1, [now.x - home.x, now.z - home.z]);
await back(); await p.mouse.down({ button: 'right' }); await wait(260); await p.mouse.move(540, 300, { steps: 4 }); await p.mouse.up({ button: 'right' }); now = await view();
check('so does the right one when it is held', now.x > home.x + 3, now.x - home.x);
await back(); await p.mouse.down(); await p.mouse.down({ button: 'right' }); await p.mouse.move(760, 360, { steps: 4 }); await p.mouse.up({ button: 'right' }); await p.mouse.up(); now = await view();
check('both buttons turn it', Math.abs(now.turn) > 0.3, now.turn);
await p.keyboard.press('Home'); await wait(50); now = await view();
check('Home sets it straight', Math.abs(now.turn - Math.PI * 1.25) < 0.01 && now.zoom > 80 && now.zoom < 81);

/** The view is where it was sent, however slow the machine draws. */
const arrived = async () => { await wait(300); await p.waitForFunction(() => !ctx.scene.isPanning()); };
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
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('Esc opens the menu and holds the battle', await T(() => ctx.game.isPaused()));
await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('and closes it', await T(() => !ctx.game.isPaused()));
check('no errors on the page', errs.length === 0, errs.slice(0, 5));
await finish(b);
