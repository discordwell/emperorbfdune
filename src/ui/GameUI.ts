import './hud.css';
import type { GameContext } from '../core/GameContext';
import { EventBus } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { Health } from '../core/ECS';
import type { Tool } from '../input/Intent';
import { button, setHouseTint, setText } from './dom';
import { guideFirstBattle } from './FirstSteps';
import { glyph, type GlyphName } from './glyphs';
import { byFinger } from './hand';
import { palaceButton } from './PalaceWeapon';
import { explain, keyLine } from './Tooltip';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const click = (): void => EventBus.emit('ui:sound', { cue: 'click' });

/** Builds the display over the battle and keeps it in line with the game. */
export function setupGameUI(ctx: GameContext, openMenu: () => void): void {
  setHouseTint(ctx.house.prefix);
  document.body.classList.toggle('observing', ctx.house.gameMode === 'observer');

  const updates = [commandRow(ctx, openMenu), purse(ctx), powerRing(ctx), groups(ctx), modeLine(ctx), placeBar(ctx), palaceButton(ctx), guideFirstBattle(ctx)];
  const speed = byId('game-speed');
  updates.push(() => setText(speed, ctx.game.isPaused() ? 'paused' : ctx.game.getSpeed() === 1 ? '' : `x${ctx.game.getSpeed()}`));
  setInterval(() => { for (const update of updates) update(); }, 100);
  setInterval(() => { ctx.sidebar.refresh(); ctx.selectionPanel.refresh(); }, 200);
}

function hasUnits({ selectionManager, commands }: GameContext): boolean {
  return selectionManager.getSelectedEntities().some((eid) => commands.unitDef(eid));
}

function commandRow(ctx: GameContext, openMenu: () => void): () => void {
  const row = byId('commands');
  const { commandManager, selectionManager, orders, commands, repairingBuildings } = ctx;
  const add = (icon: GlyphName, label: string, what: string, key: string, run: () => void, extra = ''): HTMLButtonElement => {
    const node = button(`cmd ${extra}`, glyph(icon, 21), () => { click(); run(); });
    node.setAttribute('aria-label', label);
    explain(node, () => `<b>${label}</b><div class="use">${what}</div>${keyLine(key)}`, 'left');
    row.appendChild(node);
    return node;
  };
  const tool = (kind: Omit<Tool, 'kind'>) => (): void => {
    commandManager.setMode(toolInHand() === kind.cursor ? null : { kind: 'tool', ...kind });
  };
  const toolInHand = (): string | null => { const mode = commandManager.getMode(); return mode?.kind === 'tool' ? mode.cursor : null; };
  add('army', 'The whole army', 'Again: the view goes there', 'F2', () => selectionManager.selectArmy(), 'touch-only');
  const letGo = add('close', 'Let go', 'Nobody is chosen any more', '', () => { commandManager.setMode(null); selectionManager.clear(); }, 'touch-only');
  const sell = add('sell', 'Sell buildings', 'Gives half the price back', '', tool({
    label: 'Sell: choose your buildings', cursor: 'sell', can: (eid) => commands.buildingDef(eid) !== null, act: (eid) => orders.give({ type: 'sell', eids: [eid] }),
  }));
  const repair = add('repair', 'Repair buildings', 'Costs money while it runs', '', tool({
    label: 'Repair: choose your buildings', cursor: 'repair', can: (eid) => commands.buildingDef(eid) !== null && (Health.current[eid] < Health.max[eid] || repairingBuildings.has(eid)),
    act: (eid) => orders.give({ type: 'repair', eids: [eid] }),
  }));
  const attack = add('attackMove', 'Attack on the way', 'They stop and fight what they meet; sent plainly they go on', 'A', () => commandManager.setMode(commandManager.getMode()?.kind === 'attackMove' ? null : { kind: 'attackMove', label: 'Attack on the way: choose where to' }));
  const guard = add('guard', 'Guard this place', 'They stay here and defend it', 'G', () => commandManager.tell('guard'), 'mouse-only');
  const stop = add('stop', 'Stop', 'They drop their orders and stand still', 'S', () => commandManager.tell('stop'));
  add('menu', 'Menu', 'Save, options, give up', 'Esc', openMenu);
  return () => {
    const isIdle = !hasUnits(ctx);
    sell.classList.toggle('on', toolInHand() === 'sell');
    repair.classList.toggle('on', toolInHand() === 'repair');
    attack.classList.toggle('on', commandManager.getMode()?.kind === 'attackMove');
    for (const node of [attack, guard, stop]) node.disabled = isIdle;
    letGo.disabled = selectionManager.getSelectedEntities().length === 0;
  };
}

/** Money runs to its new value instead of jumping. */
function purse(ctx: GameContext): () => void {
  const amount = byId('solaris-count');
  const income = byId('income-rate');
  const power = byId('power-status');
  let shown = -1;
  let before = 0;
  let ticks = 0;
  let clock = 0;
  return () => {
    const now = Math.floor(ctx.harvestSystem.getSolaris(0)), leap = ctx.game.getTickCount() - clock;
    clock += leap;
    // At the start, and when a battle was loaded: nobody has earned or spent that
    if (shown < 0 || leap > 100) { shown = now; before = now; }
    const gap = now - shown;
    shown = Math.abs(gap) < 4 ? now : shown + Math.trunc(gap * 0.34) + Math.sign(gap);
    setText(amount, shown.toLocaleString('en'));
    amount.classList.toggle('flash-green', gap > 0);
    amount.classList.toggle('flash-red', gap < 0);
    if (++ticks % 40 === 0) {
      const change = now - before;
      before = now;
      setText(income, change === 0 ? '' : `${change > 0 ? '+' : ''}${change.toLocaleString('en')}`);
      income.style.color = change > 0 ? 'var(--good)' : 'var(--dim)';
    }
    const { produced, consumed } = ctx.productionSystem.getPowerInfo(0);
    const short = consumed > produced;
    if (power.childElementCount === 0) power.innerHTML = `${glyph('power', 17)}<span></span>`;
    power.classList.toggle('short', short);
    setText(power.lastElementChild as HTMLElement, `${consumed} / ${produced}`);
  };
}

/** Power as an arc along the left of the radar: grey is made, green is used, red is missing. */
function powerRing(ctx: GameContext): () => void {
  const holder = byId('minimap-container');
  const arc = 'M 51.5 184 A 97 97 0 0 1 51.5 16';
  const ticks = Array.from({ length: 24 }, (_, i) => `<path d="M100 4.5v${i % 6 ? 4 : 8}" transform="rotate(${i * 15} 100 100)" stroke="#f7eedb" stroke-opacity=".55"/>`).join('');
  holder.insertAdjacentHTML('beforeend', `<svg id="power-ring" viewBox="0 0 200 200" aria-hidden="true">
    <circle cx="100" cy="100" r="92" fill="none" stroke="#15110e" stroke-width="7"/>
    <circle cx="100" cy="100" r="88.5" fill="none" stroke="var(--house)" stroke-width="1.6"/>${ticks}
    <path class="track" d="${arc}"/><path class="made" pathLength="100" d="${arc}"/><path class="used" pathLength="100" d="${arc}"/>
    <g id="north"><path d="M100 -4l5.5 10h-11z" fill="#f7eedb" stroke="#15110e"/></g></svg>`);
  const made = holder.querySelector<SVGPathElement>('.made')!;
  const used = holder.querySelector<SVGPathElement>('.used')!;
  const north = holder.querySelector<SVGGElement>('#north')!;
  // While north is up the arrow is only a mark and leaves the radar its presses
  const compass = button('live', glyph('north', 20), () => { click(); ctx.scene.turnBack(); });
  compass.id = 'compass';
  compass.setAttribute('aria-label', 'North up again');
  explain(compass, () => '<b>North up again</b>', 'left');
  holder.append(compass);
  return () => {
    const { produced, consumed } = ctx.productionSystem.getPowerInfo(0);
    const full = Math.max(produced, consumed, 100) * 1.1;
    made.setAttribute('stroke-dasharray', `${produced / full * 100} 200`);
    used.setAttribute('stroke-dasharray', `${consumed / full * 100} 200`);
    used.setAttribute('class', consumed > produced ? 'short' : 'used');
    const turn = ctx.scene.offNorth();
    north.style.display = turn === 0 ? '' : 'none';
    compass.style.display = turn === 0 ? 'none' : '';
    compass.style.transform = `rotate(${turn}rad) translateY(calc(var(--dial) * -.5 + 3px))`;
  };
}

/** They stand under the panel, which opens above them: the second of two presses finds the same button. */
function groups(ctx: GameContext): () => void {
  const row = byId('control-groups');
  const { selectionManager } = ctx;
  const numbers = Array.from({ length: 9 }, (_, i) => i + 1);
  let signature = '';
  return () => {
    const list = numbers.map((n) => ({ n, size: selectionManager.membersOf(n).length })).filter((g) => g.size > 0);
    const free = numbers.find((n) => !list.some((g) => g.n === n));
    const canAdd = byFinger() && free !== undefined && selectionManager.getSelectedEntities().length > 0;
    const next = JSON.stringify([list, canAdd]);
    if (next === signature) return;
    signature = next;
    row.replaceChildren(...list.map(({ n, size }) => button('group', `<b>${n}</b>${size}`, () => { click(); selectionManager.recallGroup(n); })));
    if (canAdd) row.appendChild(button('group add', `Group ${free}`, () => { click(); selectionManager.setGroup(free); }));
  };
}

/** What the next click does, at the top of the screen. */
function modeLine(ctx: GameContext): () => void {
  const line = byId('command-mode');
  return () => {
    const hand = ctx.buildingPlacement.describe();
    const text = !hand ? ctx.commandManager.getMode()?.label ?? ''
      : hand.line !== null ? `Wall: ${hand.line} pieces, $${hand.line * hand.cost}. Choose the end`
      : hand.hasNoRoom ? hand.problem
      : hand.problem || hand.note ? `${getShortName(hand.typeName)}: ${(hand.problem || hand.note).toLowerCase()}`
      : hand.isWall ? 'Wall: choose the start' : `Place the ${getShortName(hand.typeName)}`;
    line.style.display = text ? 'block' : 'none';
    line.classList.toggle('no', Boolean(hand?.problem) && hand?.line === null);
    setText(line, text);
  };
}

/** With a finger there is no hovering and no right button, so what waits for its place gets two buttons of its own. */
function placeBar(ctx: GameContext): () => void {
  const { buildingPlacement, commandManager } = ctx;
  const bar = byId('place-bar');
  const go = button('go', `${glyph('check', 22)}<span></span>`, () => {
    const hand = buildingPlacement.describe();
    if (!hand) { commandManager.fire(); return; }
    if (!hand.hasNoRoom) { buildingPlacement.confirm(); return; }
    click();
    buildingPlacement.layAside();
    buildingPlacement.giveBack(hand.typeName);
  });
  const back = button('', `${glyph('close', 22)}<span>Back</span>`, () => { click(); if (buildingPlacement.isActive()) buildingPlacement.back(); else commandManager.setMode(null); });
  const word = go.querySelector('span')!;
  bar.append(go, back);
  // While units aim it takes the place of their buttons, and that of the whole panel while a building is in the hand
  byId('control-groups').before(bar);
  // The second press of a double tap on Back must not reach what then stands there
  let pressed = -1000;
  bar.addEventListener('click', () => { pressed = performance.now(); });
  byId('lower').addEventListener('click', (e) => { if (!bar.contains(e.target as Node) && performance.now() - pressed < 350) e.stopPropagation(); }, true);
  return () => {
    const hand = buildingPlacement.describe(), mode = commandManager.getMode(), hasCircle = mode?.kind === 'aim' && mode.radius !== undefined;
    document.body.classList.toggle('placing', hand !== null || hasCircle);
    document.body.classList.toggle('aiming', hand === null && mode !== null);
    bar.classList.toggle('open', hand !== null || mode !== null);
    // With a mouse, too, there must be a way out for what fits nowhere
    bar.classList.toggle('refund', hand?.hasNoRoom === true);
    go.style.display = hand || hasCircle ? '' : 'none';
    setText(word, hand?.hasNoRoom ? 'Money back' : hand ? hand.isWall ? hand.line === null ? 'Start' : 'End' : 'Place' : 'Fire');
    go.disabled = hand ? hand.problem !== '' && hand.line === null && !hand.hasNoRoom : !commandManager.getTarget();
  };
}
