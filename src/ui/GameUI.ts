import './hud.css';
import type { GameContext } from '../core/GameContext';
import { PLAYER, WATCHES } from '../core/Me';
import { EventBus } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { count } from '../config/Words';
import { Health, Owner, unitQuery } from '../core/ECS';
import { ATTACK_ON_THE_WAY, ROUTE, type Mode, type Tool } from '../input/Intent';
import { button, el, setHouseTint, setText, shake } from './dom';
import { guideFirstBattle } from './FirstSteps';
import { glyph } from './glyphs';
import { byFinger } from './hand';
import { isCompact } from './layout';
import { palaceButton } from './PalaceWeapon';
import { pauseSign } from './Pause';
import { fillScreen } from './phone';
import { guardPresses } from './PressedPlace';
import { ownSide } from './Sides';
import { explain, keyLine } from './Tooltip';

const byId = (id: string): HTMLElement => document.getElementById(id)!;
const click = (): void => EventBus.emit('ui:sound', { cue: 'click' });

/** Builds the display over the battle and keeps it in line with the game. */
export function setupGameUI(ctx: GameContext, openMenu: () => void): void {
  setHouseTint(ownSide(ctx).prefix);
  document.body.classList.toggle('observing', WATCHES || ctx.house.gameMode === 'observer');
  fillScreen();

  const updates = [commandRow(ctx, openMenu), purse(ctx), powerRing(ctx), groups(ctx), modeLine(ctx), placeBar(ctx), palaceButton(ctx), guideFirstBattle(ctx), pauseSign(ctx), fightInPicture(ctx)];
  // In one go with the groups: the same units have the same number on both
  updates.push(() => ctx.selectionPanel.refresh());
  guardPresses(byId('ui-overlay'));
  setInterval(() => { for (const update of updates) update(); }, 100);
  setInterval(() => ctx.sidebar.refresh(), 200);
}

/** ms after the last shot in which a phone still keeps the picture free */
const CALM = 3000;

/** On a phone one saw the fight through a slit: hints and goals give way while the player's fighters in the picture have somebody to shoot at, see hud.css. */
function fightInPicture({ game, commands, combatSystem, picker, selectionPanel }: GameContext): () => void {
  let looks = 0, last = -Infinity;
  const fights = (eid: number): boolean => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0 && combatSystem.targetOf(eid) >= 0 && commands.relationOf(PLAYER, combatSystem.targetOf(eid)) === 'enemy' && picker.isOnScreen(eid);
  return () => {
    if (++looks % 4 !== 0) return;
    if (isCompact() && [...unitQuery(game.getWorld())].some(fights)) last = performance.now();
    const isOn = performance.now() - last < CALM;
    if (isOn !== document.body.classList.contains('fight')) selectionPanel.feed.keepPlaces(() => document.body.classList.toggle('fight', isOn));
  };
}

function hasUnits({ selectionManager, commands }: GameContext): boolean {
  return selectionManager.getSelectedEntities().some((eid) => commands.unitDef(eid));
}

/** The crystal of the original in the colour of the house, cut like a stone. */
const CRYSTAL = `<svg viewBox="0 0 40 48" width="40" height="48" aria-hidden="true"><path d="M20 2 36 25 20 46 4 25z" fill="var(--house)"/>
  <path d="M20 2 4 25l16 5z" fill="#fff" fill-opacity=".38"/><path d="M20 30l16-5L20 2z" fill="#000" fill-opacity=".1"/><path d="M4 25l16 5v16z" fill="#1c1260" fill-opacity=".38"/><path d="M36 25 20 30v16z" fill="#1c1260" fill-opacity=".66"/></svg>`;

/** Under the radar: what is done with a tool in the hand, the crystal for a route, and what the chosen units are told. */
function commandRow(ctx: GameContext, openMenu: () => void): () => void {
  const row = byId('commands');
  const { commandManager, selectionManager, orders, commands, repairingBuildings } = ctx;
  const add = (content: string, label: string, what: string, key: string, run: () => void, extra = ''): HTMLButtonElement => {
    const node = button(`cmd ${extra}`, content, () => { click(); run(); });
    node.setAttribute('aria-label', label);
    explain(node, () => `<b>${label}</b><div class="use">${what}</div>${keyLine(key)}`, 'column');
    row.appendChild(node);
    return node;
  };
  const inHand = (): Mode | null => commandManager.getMode();
  const isTool = (cursor: Tool['cursor']): boolean => { const mode = inHand(); return mode?.kind === 'tool' && mode.cursor === cursor; };
  const tool = (kind: Omit<Tool, 'kind'>) => (): void => commandManager.setMode(isTool(kind.cursor) ? null : { kind: 'tool', ...kind });
  const way = (kind: 'attackMove' | 'route', label: string) => (): void => commandManager.setMode(inHand()?.kind === kind ? null : { kind, label });
  const repair = add(glyph('repair'), 'Repair buildings', 'Costs money while it runs', '', tool({
    label: 'Repair: choose your buildings', cursor: 'repair', can: (eid) => commands.buildingDef(eid) !== null && (Health.current[eid] < Health.max[eid] || repairingBuildings.has(eid)),
    act: (eid) => orders.give({ type: 'repair', eids: [eid] }),
  }));
  const guard = add(glyph('guard'), 'Guard this place', 'They stay here and defend it', 'G', () => commandManager.tell('guard'));
  const attack = add(glyph('attack'), 'Attack on the way', 'They stop and fight what they meet; sent plainly they go on', 'A', way('attackMove', ATTACK_ON_THE_WAY));
  const route = add(CRYSTAL, 'Route', 'Several places one after the other', 'Shift + click', way('route', ROUTE), 'crystal');
  const stop = add(glyph('stop'), 'Stop', 'They drop their orders and stand still', 'S', () => commandManager.tell('stop'));
  const sell = add(glyph('sell'), 'Sell buildings', 'Gives half the price back', '', tool({
    label: 'Sell: choose your buildings', cursor: 'sell', can: (eid) => commands.buildingDef(eid) !== null, act: (eid) => orders.give({ type: 'sell', eids: [eid] }),
  }));
  add(glyph('menu'), 'Menu', 'Save, options, give up', 'Esc', openMenu, 'menu');
  return () => {
    const isIdle = !hasUnits(ctx), mode = inHand()?.kind;
    sell.classList.toggle('on', isTool('sell'));
    repair.classList.toggle('on', isTool('repair'));
    attack.classList.toggle('on', mode === 'attackMove');
    route.classList.toggle('on', mode === 'route');
    for (const node of [guard, route, stop]) node.disabled = isIdle;
    attack.disabled = !selectionManager.getSelectedEntities().some((eid) => commands.unitDef(eid) && commands.isArmed(eid));
  };
}

/** Money runs to its new value instead of jumping. */
function purse(ctx: GameContext): () => void {
  const amount = byId('solaris-count');
  const income = byId('income-rate');
  let shown = -1;
  let before = 0;
  let ticks = 0;
  let clock = 0;
  return () => {
    const now = Math.floor(ctx.harvestSystem.getSolaris(PLAYER)), leap = ctx.game.getTickCount() - clock;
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
  };
}

const SIGNS_ON_RING = ['M0-4V4M-3-1H3', 'M-3-3 0 0l3-3M0 0V4', 'M-3 4V-3H3V4', 'M0-4a2 2 0 1 0 .1 0M0 0V4', 'M-3-4 3 4M3-4-3 4', 'M-3 3A4 4 0 0 1 3 3M0-4V0', 'M-3-3H3M-3 0H3M0 0V4', 'M-2-4V4M2-4V4M-2 0H2'];
/** Degrees on the ring, clockwise from the top, between which the power arc runs on the left side */
const ARC = { low: 222, high: 306 };

const onRing = (degrees: number, radius: number): string => {
  const angle = degrees * Math.PI / 180;
  return `${(100 + radius * Math.sin(angle)).toFixed(1)} ${(100 - radius * Math.cos(angle)).toFixed(1)}`;
};

/**
 * The ring of the radar, and the power beside it as the original has it: red, yellow, green from below, and a hand that
 * stands in the middle when just as much is made as is used.
 */
function powerRing(ctx: GameContext): () => void {
  const holder = byId('minimap-container'), text = byId('power-status');
  const runes = Array.from({ length: 32 }, (_, i) => `<path d="${SIGNS_ON_RING[(i * 5 + (i >> 2)) % SIGNS_ON_RING.length]}" transform="rotate(${i * 11.25} 100 100) translate(100 12.5) scale(.9)"/>`).join('');
  holder.insertAdjacentHTML('beforeend', `<svg id="power-ring" viewBox="0 0 200 200" aria-hidden="true">
    <defs><linearGradient id="power-colours" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#e01f2b"/><stop offset=".28" stop-color="#ff7d1f"/><stop offset=".55" stop-color="#ffe23d"/><stop offset=".78" stop-color="#9be03a"/><stop offset="1" stop-color="#2fb845"/></linearGradient></defs>
    <g class="wires"><path d="M84-12V7M91-12V5M109-12V5M116-12V7M84 193v14M116 193v14M100 195v12"/></g>
    <circle class="band" cx="100" cy="100" r="90"/><circle class="outer" cx="100" cy="100" r="97"/><circle class="inner" cx="100" cy="100" r="83"/>
    <g class="runes">${runes}</g>
    <path class="arc" d="M${onRing(ARC.low, 103)}A103 103 0 0 1 ${onRing(ARC.high, 103)}"/><path class="touchable" d="M${onRing(ARC.low, 101)}A101 101 0 0 1 ${onRing(ARC.high, 101)}"/><path class="arc thin" d="M${onRing(ARC.low, 94)}A94 94 0 0 1 ${onRing(ARC.high, 94)}"/>
    <path id="power-hand" d="M0-7 13 0 0 7z"/><path class="top" d="M85-7h30l-15 25z"/><path id="north" d="M96.5 5v-9l7 9v-9"/></svg>`);
  const ring = holder.querySelector('svg')!, hand = ring.querySelector<SVGPathElement>('#power-hand')!, north = ring.querySelector<SVGPathElement>('#north')!;
  const number = el('span');
  text.innerHTML = glyph('power', 17);
  text.append(number);
  text.classList.add('live');
  const tellPower = (): string => {
    const { produced, consumed } = ctx.productionSystem.getPowerInfo(PLAYER);
    return `<b>Power</b><div class="row"><span>${consumed} used of ${produced} made</span></div>${consumed > produced ? '<div class="no">Too little: building is slow, turrets are off</div>' : ''}<div class="row"><span>Windtraps make it</span></div>`;
  };
  for (const node of [text, ring.querySelector<HTMLElement>('.touchable')!]) explain(node, tellPower, 'column');
  // While north is up its letter stands in the mark at the top and leaves the radar its presses; else it is a button on the ring
  const compass = button('live', '<b>N</b>', () => { click(); ctx.scene.turnBack(); });
  compass.id = 'compass';
  compass.setAttribute('aria-label', 'North up again');
  explain(compass, () => '<b>North up again</b>', 'column');
  holder.append(compass);
  let shown = 0.5;
  return () => {
    const { produced, consumed } = ctx.productionSystem.getPowerInfo(PLAYER);
    const share = 0.5 + 0.5 * (produced - consumed) / Math.max(produced, consumed, 1);
    shown += (share - shown) * 0.35;
    const degrees = ARC.low + (ARC.high - ARC.low) * shown;
    hand.setAttribute('transform', `translate(${onRing(degrees, 108)}) rotate(${degrees + 90})`);
    ring.classList.toggle('dead', produced === 0);
    text.classList.toggle('short', consumed > produced);
    setText(number, `${consumed} / ${produced}`);
    const turn = ctx.scene.offNorth();
    north.style.display = turn === 0 ? '' : 'none';
    compass.style.display = turn === 0 ? 'none' : '';
    compass.style.transform = `rotate(${turn}rad) translateY(calc(var(--dial) * -.42))`;
  };
}

/**
 * The numbered groups with the picture of who is most in them. A finger has here what the keys do. They stand under the
 * panel, which opens above them: the second of two presses finds the same button. For a finger each has its place for
 * good: when a group died the others moved up, and who meant the second one made a new first one.
 */
function groups(ctx: GameContext): () => void {
  const row = byId('control-groups');
  const { selectionManager, commandManager, commands, pictures, buildingPlacement } = ctx;
  // Units are wanted now: what was to be placed waits on its picture again, and an order that waited for its place is off
  const take = (choose: () => void) => (): void => { click(); buildingPlacement.layAside(); commandManager.setMode(null); choose(); };
  const numbers = Array.from({ length: 9 }, (_, i) => i + 1);
  const mostly = (eids: number[]): string => {
    const names = eids.map((eid) => (commands.unitDef(eid) ?? commands.buildingDef(eid))?.name ?? '');
    return [...new Set(names)].sort((a, b) => names.filter((name) => name === b).length - names.filter((name) => name === a).length)[0];
  };
  let signature = '';
  return () => {
    const chosen = selectionManager.getSelectedEntities(), isTouch = byFinger();
    const list = numbers.map((n) => ({ n, eids: selectionManager.membersOf(n) })).filter(({ eids }) => eids.length > 0)
      .map(({ n, eids }) => ({ n, size: eids.length, type: mostly(eids), on: eids.length === chosen.length && eids.every((eid) => chosen.includes(eid)) }));
    const free = numbers.find((n) => !list.some((g) => g.n === n));
    const canAdd = isTouch && free !== undefined && chosen.length > 0 && !list.some((g) => g.on);
    const hasArmy = isTouch && selectionManager.hasArmy();
    const next = JSON.stringify([list, canAdd, hasArmy]);
    if (next === signature) return;
    signature = next;
    const named = (act: string, node: HTMLButtonElement): HTMLButtonElement => { node.dataset.act = act; return node; };
    const army = named('army', button('group all', glyph('army', 26), take(() => selectionManager.selectArmy())));
    army.setAttribute('aria-label', 'The whole army');
    explain(army, () => '<b>The whole army</b><div class="use">Again: the view goes there</div>', 'above');
    const add = canAdd ? named(`new group ${free}`, button('group add', '<b>+</b><span>Group</span>', () => { click(); selectionManager.setGroup(free); })) : el('div', 'group gone');
    const places = isTouch ? numbers.slice(0, Math.max(0, ...list.map(({ n }) => n))) : list.map(({ n }) => n);
    row.replaceChildren(...hasArmy ? [army] : [], ...canAdd || (isTouch && list.length > 0) ? [add] : [], ...places.map(place => {
      const group = list.find(({ n }) => n === place);
      if (!group) return el('div', 'group gone');
      const { n, size, type, on } = group;
      const picture = el('div', 'pic'), node = named(`group ${n}`, button(`group${on ? ' on' : ''}`, [picture, el('b', '', String(n)), el('span', 'n', String(size))], take(() => selectionManager.recallGroup(n))));
      pictures.apply(type, picture);
      node.setAttribute('aria-label', `Group ${n}: ${size} units`);
      return node;
    }));
  };
}

/** What the next click does, at the top of the screen. */
function modeLine(ctx: GameContext): () => void {
  const line = byId('command-mode'), words = el('span'), more = el('small');
  line.append(words, more);
  let refused = 0;
  return () => {
    const hand = ctx.buildingPlacement.describe();
    const mode = ctx.commandManager.getMode(), target = ctx.commandManager.getTarget();
    const text = !hand ? (mode?.kind === 'aim' && target && mode.says ? mode.says(target) : mode?.label) ?? ''
      : hand.line !== null ? `Wall: ${count(hand.line, 'piece')}, $${hand.line * hand.cost}. ${hand.note || 'Choose the end'}`
      : hand.hasNoRoom ? hand.problem
      // A mouse has it at the pointer
      : byFinger() && (hand.problem || hand.note) ? `${getShortName(hand.typeName)}: ${(hand.problem || hand.note).toLowerCase()}`
      : hand.isWall ? 'Wall: choose the start' : `Place the ${getShortName(hand.typeName)}`;
    line.style.display = text ? 'block' : 'none';
    line.classList.toggle('no', Boolean(hand?.problem) && hand?.line === null && (byFinger() || hand.hasNoRoom));
    setText(words, text);
    // Somebody had ordered a wall by mistake and saw no way to be rid of it
    setText(more, hand?.isPaid && hand.line === null && !hand.hasNoRoom && !byFinger() ? 'Right click on its picture: money back' : '');
    if (hand && hand.refused !== refused) { refused = hand.refused; if (byFinger()) shake(line); }
  };
}

/** With a finger there is no hovering and no right button, so what waits for its place gets buttons of its own, in the row of the orders. */
function placeBar(ctx: GameContext): () => void {
  const { buildingPlacement, commandManager } = ctx;
  const bar = byId('place-bar');
  const go = button('go', `${glyph('check', 22)}<span></span>`, () => {
    const hand = buildingPlacement.describe();
    if (hand) buildingPlacement.confirm();
    else commandManager.fire();
  });
  const back = button('', `${glyph('close', 22)}<span>Back</span>`, () => { click(); if (buildingPlacement.isActive()) buildingPlacement.back(); else commandManager.setMode(null); });
  const refund = button('', 'Money back', () => {
    const hand = buildingPlacement.describe();
    if (!hand) return;
    click();
    buildingPlacement.giveBack(hand.typeName);
  });
  const word = go.querySelector('span')!, backWord = back.querySelector('span')!;
  bar.append(go, back, refund);
  return () => {
    const hand = buildingPlacement.describe(), mode = commandManager.getMode(), hasCircle = mode?.kind === 'aim' && mode.radius !== undefined;
    document.body.classList.toggle('placing', hand !== null || hasCircle);
    document.body.classList.toggle('aiming', hand === null && mode !== null);
    bar.classList.toggle('open', hand !== null || mode !== null);
    // With a mouse, too, there must be a way out for what fits nowhere
    bar.classList.toggle('refund', hand?.hasNoRoom === true);
    go.style.display = hand && !hand.hasNoRoom || hasCircle ? '' : 'none';
    refund.style.display = hand?.isPaid && hand.line === null ? '' : 'none';
    // Each point of a route is ordered at once: this ends it and throws nothing away
    setText(backWord, mode?.kind === 'route' ? 'Done' : 'Back');
    setText(word, hand ? hand.isWall ? hand.line === null ? 'Start' : 'End' : 'Place' : 'Fire');
    go.disabled = hand ? hand.problem !== '' && hand.line === null : !commandManager.getTarget();
  };
}
