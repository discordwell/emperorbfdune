/** Loads, aims and fires the weapon of each house's palace with mouse, minimap and finger: PORT=8080 node tools/play/palace.mjs */
import { chromium } from '@playwright/test';
import { enter, check, shot, finish } from './play.mjs';

const b = process.env.BROWSER ? await chromium.connectOverCDP(process.env.BROWSER)
  : await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
for (const [house, foe, touch] of [['HK', 'AT'], ['AT', 'OR'], ['OR', 'HK', true]]) {
  const { p, errs } = await enter(b, { house, foes: foe, touch, viewport: touch ? { width: 390, height: 844 } : undefined });
  const T = (f, a) => p.evaluate(f, a);
  const wait = async ms => { await p.waitForTimeout(ms); await T(() => T.step()); };
  const button = p.locator('#palace-weapon');
  check(`${house}: no palace, no button`, !await button.isVisible());
  const foes = await T(([house, foe]) => {
    window.said = [];
    const add = ctx.selectionPanel.addMessage.bind(ctx.selectionPanel), dialogs = ctx.audioManager.getDialogManager(), play = dialogs.trigger.bind(dialogs);
    ctx.selectionPanel.addMessage = (text, color) => { said.push(text); add(text, color); };
    dialogs.trigger = event => { said.push(`voice ${event}`); return play(event); };
    ctx.fogOfWar.setEnabled(false);
    const c = ctx.scene.getCameraTarget();
    window.HOME = { x: c.x, z: c.z };
    spawnBuilding(`${house}Palace`, 0, c.x + 24, c.z + 10);
    for (let i = 0; i < 4; i++) spawnBuilding(`${house}SmWindtrap`, 0, c.x - 40, c.z + 10 * i);
    window.FOES = [0, 1, 2, 3].map(i => spawnUnit(`${foe}${{ AT: 'Mongoose', OR: 'Kobra', HK: 'Assault' }[foe]}`, 1, c.x - 8 + i * 4, c.z + 34));
    FOES.forEach(e => ctx.commands.execute({ type: 'stance', eids: [e], stance: 2 }));
    T.run(30);
    return FOES.map(e => T.name(e));
  }, [house, foe]);
  await wait(50);
  const loading = await button.innerText();
  check(`${house}: the button shows when it will be ready`, /\d+:\d\d/.test(loading), loading);
  await button.click({ force: true }); await wait(50);
  check(`${house}: it cannot be aimed before, and says how long it takes`, await T(() => ctx.commandManager.getMode() === null && said.some(t => / ready in /.test(t))), await T(() => said));
  await T(() => {
    ctx.superweaponSystem.charges.get(0).charge = ctx.superweaponSystem.palaceOf(0).loads - 30;
    T.run(75);
  });
  await wait(1200);
  check(`${house}: ready`, await button.isVisible() && /AIM/.test(await button.innerText()), await button.innerText());
  check(`${house}: a message and a voice say so`, await T(() => said.some(t => / ready$/.test(t)) && said.includes('voice superweaponReady')), await T(() => said));
  await shot(p, `palace-${house}-ready`);

  await button.click(); await wait(50);
  check(`${house}: a click takes aim`, await T(() => ctx.commandManager.getMode()?.kind === 'aim'));
  const goal = await T(() => { ctx.scene.snapTo(HOME.x, HOME.z + 30); const P = _ecsRefs.Position; return { x: P.x[FOES[1]] + 2, z: P.z[FOES[1]] }; });
  await wait(150);
  const at = await T(g => T.ground(g.x, g.z), goal);
  const circle = () => T(() => ctx.commandManager.getTarget());
  if (touch) {
    await p.touchscreen.tap(at.x, at.y); await wait(100);
    check(`${house}: a tap only moves the circle there`, Math.hypot((await circle()).x - goal.x, (await circle()).z - goal.z) < 2 && await T(() => ctx.superweaponSystem.isReady(0)), await circle());
    await shot(p, `palace-${house}-aim`);
    await p.locator('#place-bar button', { hasText: /^Back$/ }).tap(); await wait(50);
    check(`${house}: Cancel keeps it loaded`, await T(() => ctx.superweaponSystem.isReady(0) && !ctx.commandManager.getMode()));
    await button.tap(); await wait(50); await p.touchscreen.tap(at.x, at.y); await wait(50);
    await p.locator('#place-bar button', { hasText: 'Fire' }).tap();
  } else {
    await p.mouse.move(at.x, at.y); await wait(80);
    check(`${house}: the circle follows the pointer`, Math.hypot((await circle()).x - goal.x, (await circle()).z - goal.z) < 2, await circle());
    await shot(p, `palace-${house}-aim`);
    await p.mouse.click(at.x, at.y, { button: 'right' }); await wait(50);
    check(`${house}: a right click lays it aside, loaded`, await T(() => ctx.superweaponSystem.isReady(0) && !ctx.commandManager.getMode()));
    await p.keyboard.press('n'); await wait(50);
    if (house === 'AT') { // on the minimap
      await T(() => { ctx.radarGiven = true; T.run(50); });
      const q = await T(g => { const r = document.getElementById('minimap-canvas').getBoundingClientRect(); 
        // The radar is round and turns: look for the point that means this place
        let best = null, near = Infinity;
        for (let x = r.left; x < r.right; x += 2) for (let y = r.top; y < r.bottom; y += 2) {
          const w = ctx.minimapRenderer.worldAt(x, y), far = Math.hypot(w.x - g.x, w.z - g.z);
          if (far < near) { near = far; best = { x, y }; }
        }
        return best;
      }, goal);
      await p.mouse.move(q.x, q.y); await wait(200); await shot(p, 'palace-AT-minimap');
      await p.mouse.click(q.x, q.y);
    } else await p.mouse.click(at.x, at.y);
  }
  await wait(60);
  check(`${house}: it is fired`, await T(() => !ctx.superweaponSystem.isReady(0) && said.some(t => / launched$/.test(t))), await T(() => said.slice(-3)));
  const before = await T(() => FOES.map(e => _ecsRefs.Health.current[e]));
  await T(() => T.run(300));
  await shot(p, `palace-${house}-strike`);
  const after = await T(() => FOES.map(e => ({ health: _ecsRefs.Health.current[e], flees: ctx.specials.fleeing.has(e), mad: ctx.combatSystem.fighters.berserkFor[e] > 0 })));
  check(`${house}: it works on the enemies there (${foes[0]})`, after.some((e, i) => e.health < before[i] || e.flees || e.mad), after);
  check(`${house}: whom it hit is told`, await T(() => said.some(t => /: .*(destroyed|on the run|out of control)$/.test(t))), await T(() => said.slice(-3)));
  check(`${house}: no errors on the page`, errs.length === 0, errs.slice(0, 5));
  await p.context().close();
}
await finish(b);
