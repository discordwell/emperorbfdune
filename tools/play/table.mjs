/**
 * The game as a board game: it stands still while the player thinks. For agents and scripts that play like a person, one
 * command after the other, from different shells.
 *   node tools/play/table.mjs NAME open [address] [1280x720] [touch]     e.g. open "/?skirmish=AT,M29,HK:easy" ; "/" is the start page
 *   node tools/play/table.mjs NAME look                what the player can know, as text: clock, money, own things, enemies in sight, buttons
 *   node tools/play/table.mjs NAME go 30               30 seconds of the battle; ends sooner when something is told that needs an answer
 *   node tools/play/table.mjs NAME shot FILE.png       a picture of the page
 *   node tools/play/table.mjs NAME click X Y [right] [double] [shift] [ctrl] [alt]      also: move X Y, drag X1 Y1 X2 Y2, tap X Y [double], wheel N
 *   node tools/play/table.mjs NAME hold X Y [700]      a finger rests there so many ms; finger X1 Y1 X2 Y2 [500]: it moves, after a rest if one is given
 *   node tools/play/table.mjs NAME down X Y            a finger comes down and stays, or slides there when it is down already; `up` lifts it
 *   node tools/play/table.mjs NAME two AX AY BX BY  AX AY BX BY    two fingers, from there to there
 *   node tools/play/table.mjs NAME turn 390x844        the phone is turned, or the window gets another size
 *   node tools/play/table.mjs NAME audit               what a thumb trips over: buttons that are small, covered or outside, texts that are cut or tiny, what scrolls
 *   node tools/play/table.mjs NAME key a               one key, as Playwright calls them: Escape, Control+1, Shift+A
 *   node tools/play/table.mjs NAME press "Windtrap"    the button with this name; with `right` the other mouse button; a tap on a page opened with `touch`
 *   node tools/play/table.mjs NAME where 123 45        where things with these numbers are on the screen; `show 123` moves the view there
 *   node tools/play/table.mjs NAME place X Z           where a place on the map is on the screen; `view X Z` moves the view there
 *   node tools/play/table.mjs NAME js "return ctx.game.getTickCount()"     anything else, in the page
 *   node tools/play/table.mjs NAME close
 * The page is served at PORT (8080). Every answer ends with errors that the page has thrown since the last one.
 */
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [name, command = 'look', ...rest] = process.argv.slice(2);
if (!name) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0]); process.exit(1); }
const note = join(tmpdir(), `table-${name}`);

if (command === 'sit') await sit();
else {
  if (command === 'open') await begin();
  const answer = await fetch(`http://localhost:${readFileSync(note, 'utf8')}`, { method: 'POST', body: JSON.stringify([command, ...rest]) }).then(r => r.text());
  console.log(answer);
}

async function begin() {
  if (existsSync(note)) await fetch(`http://localhost:${readFileSync(note, 'utf8')}`, { method: 'POST', body: '["close"]' }).catch(() => {});
  rmSync(note, { force: true });
  const log = openSync(`${note}.log`, 'w');
  spawn(process.execPath, [fileURLToPath(import.meta.url), name, 'sit'], { detached: true, stdio: ['ignore', log, log] }).unref();
  for (let i = 0; i < 300 && !existsSync(note); i++) await new Promise(done => setTimeout(done, 100));
}

/** Keeps the browser between the commands. */
async function sit() {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  let page = null, errors = [], isTouch = false, fingers = null, isDown = false;
  const inBattle = () => page.evaluate(() => !!window.game && window.game.getTickCount() > 0 && !document.getElementById('loading-screen')?.checkVisibility()).catch(() => false);

  const acts = {
    async open(address = '/', size = '1280x720', touch = '') {
      const [width, height] = size.split('x').map(Number);
      isTouch = touch === 'touch';
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: isTouch, isMobile: isTouch });
      page = await context.newPage();
      fingers = await context.newCDPSession(page);
      page.setDefaultTimeout(60_000);
      page.on('pageerror', error => errors.push(String(error.stack).slice(0, 500)));
      page.on('console', message => { if (message.type() === 'error' && !/404/.test(message.text())) errors.push(message.text().slice(0, 300)); });
      await page.addInitScript(standStill);
      await page.goto(`http://localhost:${process.env.PORT ?? 8080}${address}`);
      return settle();
    },
    look: () => page.evaluate(() => window.table.look()),
    async go(seconds = '10') { return await inBattle() ? page.evaluate(s => window.table.go(s), +seconds) : (await page.waitForTimeout(Math.min(20, +seconds) * 1000), settle()); },
    async shot(file = `${note}.png`) {
      await page.evaluate(() => window.table.draw(true));
      await page.screenshot({ path: file, timeout: 120_000 });
      await page.evaluate(() => window.table.draw(false));
      return file;
    },
    async click(x, y, ...how) { await press(x, y, how); return settle(); },
    async move(x, y) { await page.mouse.move(+x, +y); return settle(); },
    async tap(x, y, twice) { for (let i = twice ? 2 : 1; i > 0; i--) await page.touchscreen.tap(+x, +y); return settle(); },
    async hold(x, y, ms = 700) { await touch('touchStart', [x, y]); await page.waitForTimeout(+ms); await touch('touchEnd'); return settle(); },
    async finger(x1, y1, x2, y2, ms = 0) {
      const at = along([x1, y1], [x2, y2]);
      // Without a rest it moves at once, also on a slow machine
      await Promise.all([touch('touchStart', at(0)), +ms ? page.waitForTimeout(+ms) : touch('touchMove', at(1 / 8))]);
      for (let i = 1; i <= 8; i++) { await touch('touchMove', at(i / 8)); await page.waitForTimeout(20); }
      await page.waitForTimeout(90);
      await touch('touchEnd');
      await page.waitForTimeout(400);
      return settle();
    },
    async down(x, y) { await touch(isDown ? 'touchMove' : 'touchStart', [x, y]); isDown = true; await page.waitForTimeout(700); return settle(); },
    async up() { isDown = false; await touch('touchEnd'); return settle(); },
    async two(...numbers) {
      const at = along(numbers.slice(0, 4), numbers.slice(4));
      await touch('touchStart', at(0).slice(0, 2));
      await touch('touchStart', at(0));
      for (let i = 1; i <= 10; i++) { await touch('touchMove', at(i / 10)); await page.waitForTimeout(20); }
      await touch('touchEnd');
      return settle();
    },
    async turn(size) { const [width, height] = size.split('x').map(Number); await page.setViewportSize({ width, height }); await page.waitForTimeout(600); return settle(); },
    audit: () => page.evaluate(() => window.table.audit()),
    async drag(x1, y1, x2, y2, ...how) {
      const button = how.includes('right') ? 'right' : 'left';
      await page.mouse.move(+x1, +y1);
      await page.mouse.down({ button });
      await page.mouse.move((+x1 + +x2) / 2, (+y1 + +y2) / 2);
      await page.mouse.move(+x2, +y2);
      await page.mouse.up({ button });
      return settle();
    },
    async wheel(by) { await page.mouse.wheel(0, +by); return settle(); },
    async key(keys) { await page.keyboard.press(keys); return settle(); },
    async press(label, ...how) {
      const box = await page.evaluate(text => window.table.button(text), label);
      if (!box) return `no button "${label}" to be seen`;
      if (box.under) return `"${label}" at ${box.x} ${box.y} lies under ${box.under}`;
      if (isTouch) await page.touchscreen.tap(box.x, box.y);
      else await press(box.x, box.y, how);
      return settle();
    },
    where: (...ids) => page.evaluate(list => window.table.where(list), ids.map(Number)),
    async show(id) { await page.evaluate(eid => window.table.show(eid), +id); return page.evaluate(list => window.table.where(list), [+id]); },
    async view(x, z) { await page.evaluate(at => window.table.view(...at), [+x, +z]); return page.evaluate(at => window.table.place(...at), [+x, +z]); },
    place: (x, z) => page.evaluate(at => window.table.place(...at), [+x, +z]),
    async js(code) { return JSON.stringify(await page.evaluate(text => Object.getPrototypeOf(async () => {}).constructor(text)(), code)) ?? 'undefined'; },
  };
  async function press(x, y, how) {
    const keys = ['shift', 'ctrl', 'alt'].filter(key => how.includes(key)).map(key => ({ shift: 'Shift', ctrl: 'Control', alt: 'Alt' })[key]);
    for (const key of keys) await page.keyboard.down(key);
    await page.mouse.move(+x, +y);
    await page.mouse.click(+x, +y, { button: how.includes('right') ? 'right' : 'left', clickCount: how.includes('double') ? 2 : 1, delay: 30 });
    for (const key of keys) await page.keyboard.up(key);
  }
  /** Fingers at x1 y1 x2 y2 ... */
  const touch = (type, places = []) => fingers.send('Input.dispatchTouchEvent', { type, touchPoints: places.flatMap((_, i) => i % 2 ? [] : [{ x: +places[i], y: +places[i + 1], id: i / 2 }]) });
  const along = (from, to) => share => from.map((value, i) => +value + (to[i] - value) * share);
  /** Lets an order take effect, or the next page of a menu come. */
  async function settle() {
    await page.waitForTimeout(250);
    for (let i = 0; i < 240 && await page.evaluate(() => !window.table || !!document.getElementById('loading-screen')?.checkVisibility()).catch(() => true); i++) await page.waitForTimeout(500);
    return page.evaluate(() => window.table.settle());
  }

  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const [act, ...args] = JSON.parse(text);
    if (act === 'close') {
      // First the note: by the time the answer is there, a new table may have put its own in this place
      rmSync(note, { force: true });
      response.end('closed');
      await browser.close();
      process.exit();
    }
    let answer;
    try {
      await page?.evaluate(() => window.table?.wake()).catch(() => {});
      answer = acts[act] ? await acts[act](...args) : `no command "${act}"`;
      await page.evaluate(() => window.table?.sleep()).catch(() => {});
    } catch (error) { answer = `FAILED: ${String(error).slice(0, 600)}`; }
    if (errors.length) answer += `\nERRORS of the page:\n${[...new Set(errors)].join('\n')}`;
    errors = [];
    response.end(answer);
  });
  server.listen(0, () => writeFileSync(note, String(server.address().port)));
}

/** Runs in every page before its own code. */
function standStill() {
  // Here the battle is stepped by hand: its rules run on the page
  try { sessionStorage.setItem('ebfd_engine', 'page'); } catch { /* a page without an address has no storage */ }
  // While the player thinks, a battle draws nothing at all: software drawing would take a core for it
  const draw = window.requestAnimationFrame.bind(window), asleep = [];
  let awake = true;
  window.requestAnimationFrame = callback => awake ? draw(callback) : asleep.push(callback);
  const wake = () => { awake = true; document.documentElement.classList.remove('table-sleeps'); for (const callback of asleep.splice(0)) draw(callback); };
  const sleep = () => { if (inBattle() && !document.querySelector('.screen')) { awake = false; document.documentElement.classList.add('table-sleeps'); } };
  document.addEventListener('DOMContentLoaded', () => document.head.insertAdjacentHTML('beforeend', '<style>.table-sleeps * { animation-play-state: paused !important; transition: none !important } .table-holds #pause-sign, .table-holds #ui-overlay::before { display: none !important }</style>'));
  const said = [];
  const clock = tick => `${Math.floor(tick / 1500)}:${String(Math.floor(tick / 25) % 60).padStart(2, '0')}`;
  const refs = () => window._ecsRefs, world = () => window.game.getWorld();
  const inBattle = () => !!window.game && window.game.getTickCount() > 0;
  const nameOf = eid => { const thing = window.ctx.commands.unitDef(eid) ?? window.ctx.commands.buildingDef(eid); return thing?.name ?? '?'; };
  const alive = eid => refs().Health.current[eid] > 0;
  const round = value => Math.round(value);
  const seen = eid => { const { Position } = refs(), { fogOfWar } = window.ctx; return !fogOfWar.isEnabled() || fogOfWar.isTileVisible(Math.floor(Position.x[eid] / 2), Math.floor(Position.z[eid] / 2)); };
  const line = eid => {
    const { Position, Health, MoveTarget, AttackTarget, hasComponent } = refs();
    const doing = hasComponent(world(), AttackTarget, eid) && AttackTarget.active[eid] ? ` attacks ${AttackTarget.entityId[eid]}` : hasComponent(world(), MoveTarget, eid) && MoveTarget.active[eid] ? ' moves' : '';
    return `${eid} ${nameOf(eid)} at ${round(Position.x[eid])},${round(Position.z[eid])} ${round(100 * Health.current[eid] / Health.max[eid])}%${doing}`;
  };
  const shownText = element => element && element.checkVisibility() ? element.innerText.replace(/\s*\n\s*/g, ' | ').trim() : '';
  const buttons = () => [...document.querySelectorAll('button, [role=button], input, select, a')].filter(button => button.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && button.getBoundingClientRect().width > 0);
  const nameOfNode = node => node?.id || node?.className || node?.tagName || 'nothing';
  const labelOf = button => (button.getAttribute('aria-label') || button.innerText || button.value || button.title || '').replace(/\s*\n\s*/g, ' ').trim();

  window.table = {
    wake, sleep,
    draw(on) {
      const renderer = window.ctx?.scene?.renderer;
      if (!renderer) return;
      window.table.render ??= renderer.render;
      // Only the battlefield is left out: what is painted once, as the form of the ground, would stay empty and the ground black
      renderer.render = on ? window.table.render : (scene, camera) => { if (scene !== window.ctx.scene.scene) { window.table.render.call(renderer, scene, camera); return; } scene.updateMatrixWorld(); camera.updateMatrixWorld(); };
      return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))));
    },
    /** The battle stands still from its first step on. */
    hold() { if (inBattle() && !window.game.held) { window.game.held = true; document.body.classList.add('table-holds'); window.game.paused = true; window.table.draw(false); } },
    async settle() {
      window.table.hold();
      if (inBattle() && !document.querySelector('.screen')) window.game.tick();
      await new Promise(done => setTimeout(done, 120));
      return window.table.look();
    },
    async go(seconds) {
      window.table.hold();
      const from = said.length, until = window.game.getTickCount() + seconds * 25;
      const urgent = /attack|lost|ready|landed|worm|storm|Mentat|enough|power|victory|defeat/i;
      while (window.game.getTickCount() < until && !document.querySelector('.screen')) {
        for (let i = 0; i < 25; i++) window.game.tick();
        await new Promise(done => setTimeout(done));
        if (said.slice(from).some(({ text }) => urgent.test(text))) break;
      }
      return window.table.look(from);
    },
    look(from = Math.max(0, said.length - 6)) {
      const out = [], { ctx } = window;
      const page = [...document.querySelectorAll('.screen')].filter(screen => screen.checkVisibility()).at(-1);
      if (page || !inBattle()) {
        out.push(`PAGE ${page?.dataset.page ?? ''}: ${shownText(page ?? document.body).slice(0, 1500)}`);
        out.push(`buttons: ${buttons().filter(button => !page || page.contains(button)).map(labelOf).filter(Boolean).join(' / ').slice(0, 1500)}`);
      }
      if (!inBattle()) return out.join('\n');
      const { Owner, unitQuery, buildingQuery, Position } = refs(), me = window.debug.seat;
      const units = [...unitQuery(world())].filter(alive), buildings = [...buildingQuery(world())].filter(alive);
      const { produced, consumed } = ctx.productionSystem.getPowerInfo(me);
      const view = ctx.scene.getCameraTarget();
      out.push(`BATTLE ${clock(ctx.game.getTickCount())} (${ctx.activeMapId}, ${ctx.terrain.getMapWidth() * 2} x ${ctx.terrain.getMapHeight() * 2}); money ${round(ctx.harvestSystem.getSolaris(me))}; power ${consumed} of ${produced} used; the view is at ${round(view.x)},${round(view.z)}`);
      out.push(`own buildings: ${buildings.filter(eid => Owner.playerId[eid] === me).map(line).join('; ') || 'none'}`);
      const own = units.filter(eid => Owner.playerId[eid] === me);
      out.push(`own units (${own.length}): ${own.slice(0, 60).map(line).join('; ')}`);
      const others = [...buildings, ...units].filter(eid => Owner.playerId[eid] !== me && seen(eid) && Position.x[eid] >= 0);
      out.push(`others in sight: ${others.slice(0, 50).map(eid => `side ${Owner.playerId[eid]}${ctx.diplomacy.isEnemy(me, Owner.playerId[eid]) ? '' : ' (no enemy)'} ${line(eid)}`).join('; ') || 'none'}`);
      const remembered = ctx.remembered?.outOfSight?.() ?? [];
      if (remembered.length) out.push(`remembered: ${remembered.slice(0, 30).map(({ seen: it }) => `side ${it.owner} ${it.type} at ${round(it.x)},${round(it.z)}`).join('; ')}`);
      const goals = [...document.querySelectorAll('#goals .goal')].filter(goal => goal.checkVisibility()).map(goal => `${goal.classList.contains('done') ? 'done: ' : ''}${shownText(goal)}`);
      if (goals.length) out.push(`to do: ${goals.join('; ')}`);
      const selected = ctx.selectionManager.getSelectedEntities();
      out.push(`selected: ${selected.join(' ') || 'nothing'}; panel: ${shownText(document.getElementById('selection-info')) || '-'}`);
      const mode = shownText(document.getElementById('command-mode'));
      if (mode) out.push(`the next click: ${mode}`);
      const waiting = ctx.buildingPlacement.waiting?.() ?? [];
      if (waiting.length) out.push(`finished, waiting for a place: ${waiting.join(', ')}`);
      out.push(`side bar: ${[...document.querySelectorAll('#sidebar button')].filter(button => button.checkVisibility()).map(button => labelOf(button) + (button.disabled || button.classList.contains('locked') ? ' (locked)' : '')).join(' / ').slice(0, 1400)}`);
      out.push(`told: ${said.slice(from).map(({ tick, text }) => `[${clock(tick)}] ${text}`).join(' ') || '-'}`);
      return out.join('\n');
    },
    button(text) {
      const wanted = text.toLowerCase(), all = buttons();
      const found = all.find(button => labelOf(button).toLowerCase() === wanted) ?? all.find(button => labelOf(button).toLowerCase().startsWith(wanted)) ?? all.find(button => labelOf(button).toLowerCase().includes(wanted));
      if (!found) return null;
      found.scrollIntoView({ block: 'nearest' });
      const box = found.getBoundingClientRect(), x = round(box.x + box.width / 2), y = round(box.y + box.height / 2);
      const on = document.elementFromPoint(x, y);
      return { x, y, under: on && (found.contains(on) || on.contains(found)) ? '' : nameOfNode(on) };
    },
    audit() {
      const small = [], outside = [], covered = [], cut = new Set(), tiny = new Set();
      for (const button of buttons()) {
        const { x, y, width, height, right, bottom } = button.getBoundingClientRect(), what = `${labelOf(button).slice(0, 40)} [${round(x)},${round(y)} ${round(width)}x${round(height)}]`;
        if (width < 36 || height < 36) small.push(what);
        if (x < -1 || y < -1 || right > innerWidth + 1 || bottom > innerHeight + 1) { outside.push(what); continue; }
        const on = document.elementFromPoint(x + width / 2, y + height / 2);
        if (on && !button.contains(on) && !on.contains(button)) covered.push(`${what} under ${nameOfNode(on)}`);
      }
      const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const text = texts.currentNode.textContent.trim(), holder = texts.currentNode.parentElement;
        if (!text || !holder?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || /SCRIPT|STYLE/.test(holder.tagName)) continue;
        const { fontSize, overflowX } = getComputedStyle(holder);
        if (parseFloat(fontSize) < 12) tiny.add(`${text.slice(0, 24)} (${fontSize})`);
        if (overflowX !== 'visible' && holder.clientWidth && holder.scrollWidth > holder.clientWidth + 1) cut.add(text.slice(0, 50));
      }
      const scrolls = [...document.querySelectorAll('*')].filter(node => node.checkVisibility() && /auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight + 2).map(node => `${nameOfNode(node)} ${node.clientHeight} of ${node.scrollHeight}`);
      return Object.entries({ 'smaller than 36': small, 'outside the picture': outside, covered, 'text cut': cut, 'text under 12 px': tiny, scrolls }).map(([what, list]) => `${what}: ${[...list].join('; ') || '-'}`).join('\n');
    },
    place(x, z) {
      const { scene, terrain } = window.ctx, at = scene.cameraTarget.clone().set(x, terrain.getHeightAt(x, z), z).project(scene.camera);
      const px = round((at.x + 1) / 2 * innerWidth), py = round((1 - at.y) / 2 * innerHeight);
      const covered = document.elementFromPoint(px, py);
      return `${x},${z} is at pixel ${px} ${py}${px < 0 || py < 0 || px >= innerWidth || py >= innerHeight ? ' (outside the picture)' : covered?.id === 'game-canvas' ? '' : ` (under ${covered?.id || covered?.className || 'a panel'})`}`;
    },
    where(ids) { const { Position } = refs(); return ids.map(eid => alive(eid) ? `${line(eid)}: ${window.table.place(Position.x[eid], Position.z[eid])}` : `${eid} is gone`).join('\n'); },
    async view(x, z) { window.ctx.scene.snapTo(x, z); window.ctx.scene.updateCameraPosition(); await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); },
    show(eid) { const { Position } = refs(); return window.table.view(Position.x[eid], Position.z[eid]); },
  };
  const hear = id => {
    const list = document.getElementById(id);
    if (!list) return;
    new MutationObserver(changes => {
      for (const { addedNodes } of changes) for (const node of addedNodes) {
        const text = (node.innerText ?? node.textContent ?? '').replace(/\s*\n\s*/g, ' ').trim();
        if (text && said.at(-1)?.text !== text) said.push({ tick: window.game?.getTickCount() ?? 0, text });
      }
    }).observe(list, { childList: true, subtree: true });
  };
  document.addEventListener('DOMContentLoaded', () => { for (const id of ['messages', 'lower']) hear(id); });
  setInterval(() => window.table.hold(), 50);
}
