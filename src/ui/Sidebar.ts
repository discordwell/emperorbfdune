import type { GameContext } from '../core/GameContext';
import { isForSale, type UnitDef } from '../config/UnitDefs';
import type { BuildingDef } from '../config/BuildingDefs';
import { getShortName } from '../config/DisplayNames';
import { opens, purposeOfBuilding, purposeOfUnit } from '../config/Purpose';
import { primaryTurretName } from '../config/RulesParser';
import { hurtsOwn } from '../config/WeaponDefs';
import { EventBus } from '../core/EventBus';
import { hasBase, orderBuild, orderFromGuild, orderUpgrade, whatIsMissing } from '../input/BaseControls';
import { sideHousePrefixes } from '../core/CampaignSpawn';
import type { Line } from '../simulation/ProductionSystem';
import { TILE_SIZE } from '../utils/MathUtils';
import { GameConstants } from '../utils/Constants';
import { button, el, setText } from './dom';
import { glyph, type GlyphName } from './glyphs';
import { weaponOfPalace } from './PalaceWeapon';
import { byFinger } from './hand';
import { keyLine, tooltip, whenHeld } from './Tooltip';

export type Tab = 'Buildings' | 'Infantry' | 'Units' | 'Starport';
const TABS: Tab[] = ['Buildings', 'Infantry', 'Units', 'Starport'];
const TAB_LABEL: Record<Tab, string> = { Buildings: 'Buildings', Infantry: 'Infantry', Units: 'Vehicles and aircraft', Starport: 'Starport' };
/** The first buttons of a tab. Other letters are orders, see input/Keys.ts. */
const LETTERS = ['q', 'w', 'e', 'r', 'y', 'u'];
const PLAYER = 0;

type Kind = Line | 'offer' | 'upgrade';
interface Entry { key: string; kind: Kind; type: string; label: string }
interface Offer { name: string; price: number; stock: number }
interface TileView {
  /** `held`: it is finished and hangs on the pointer. */
  state: 'ok' | 'poor' | 'locked' | 'busy' | 'ready' | 'held' | 'waits';
  /** Second line under the name: why it is blocked, or what the button does. */
  note: string;
  price: string;
  progress: number;
  queued: number;
  repeat: boolean;
}
interface Tile { entry: Entry; root: HTMLButtonElement; note: HTMLElement; price: HTMLElement; bar: HTMLElement; pct: HTMLElement; count: HTMLElement; again: HTMLElement; signature: string; view: TileView | null }

const isLine = (kind: Kind): kind is Line => kind === 'building' || kind === 'infantry' || kind === 'vehicle';
const click = (): void => EventBus.emit('ui:sound', { cue: 'click' });

/** What can be built, in tabs. It looks at the rules and changes nothing: what is pressed becomes an order. */
export class Sidebar {
  private tab: Tab = 'Buildings';
  private tabButtons = new Map<Tab, { root: HTMLButtonElement; count: HTMLElement }>();
  private grid = el('div');
  private more: HTMLElement;
  private tiles: Tile[] = [];
  private entriesKey = '';
  /** Marked because it leads on: for the line for beginners, or for a moment because a message led here */
  private suggested: string | null = null;
  private pointed = { type: '', until: 0 };
  /** Under the mouse, or held by a finger: then its tip stays until the next touch */
  private hovered: Tile | null = null;
  private pointer = { x: 0, y: 0 };
  private houses: string[];
  /** For a finger, which has no right button */
  private backButton = button('btn wide', 'Take one back', () => { if (this.hovered) this.takeBack(this.hovered); });

  constructor(private ctx: GameContext) {
    const { house, setup: { battle } } = ctx;
    this.houses = [house.prefix, ...(battle ? sideHousePrefixes(battle) : house.subhouse ? [house.subhouse.prefix] : [])];
    const container = document.getElementById('sidebar')!;
    const tabs = el('div');
    tabs.id = 'tabs';
    for (const tab of TABS) {
      const count = el('span', 'count');
      const root = button('tab', [el('span', '', glyph(tab.toLowerCase() as GlyphName, 26)), count], () => { click(); this.openTab(tab); });
      root.setAttribute('aria-label', TAB_LABEL[tab]);
      root.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') tooltip.get().show(`<b>${TAB_LABEL[tab]}</b>${keyLine('Z')}`, e.clientX, e.clientY, 'left'); });
      root.addEventListener('pointerleave', () => tooltip.get().hide());
      this.tabButtons.set(tab, { root, count });
      tabs.appendChild(root);
    }
    this.grid.id = 'grid';
    this.more = button('more', '', () => this.grid.scrollBy({ top: this.grid.clientHeight, behavior: 'smooth' }));
    this.grid.addEventListener('scroll', () => this.fit(), { passive: true });
    container.replaceChildren(tabs, el('div', 'stack', [this.grid, this.more]));
    window.addEventListener('pointerdown', this.onPress, true);
  }

  /** A touch beside the tip that a finger has left there closes it, and on the map it does nothing more. */
  private onPress = (e: PointerEvent): void => {
    if (!this.hovered || !tooltip.get().isHeld || tooltip.get().isOver(e.target)) return;
    this.setHover(null);
    if ((e.target as HTMLElement).id === 'game-canvas') e.stopPropagation();
  };

  openTab(tab: Tab): void {
    if (this.tab === tab) return;
    this.tab = tab;
    this.grid.scrollTop = this.grid.scrollLeft = 0;
    this.refresh();
  }

  /** Opens the tab with this button and marks it for a while. */
  point(type: string): void {
    this.pointed = { type, until: performance.now() + 4000 };
    this.openTab(this.tabOf(type));
    this.refresh();
    this.tiles.find(({ entry }) => entry.type === type)?.root.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  /** Does what pressing its button does, and shows which one that is. */
  start(type: string, count = 1): void {
    this.point(type);
    const tile = this.tiles.find(({ entry }) => entry.type === type && entry.kind !== 'upgrade');
    if (tile) this.press(tile, count);
  }

  /** Marks the button that leads on, or the way to it, without opening anything. */
  suggest(type: string | null): void { this.suggested = type; }

  private tabOf(type: string): Tab { return this.ctx.gameRules.buildings.has(type) ? 'Buildings' : this.ctx.pictures.tabOf(type) as Tab; }

  private isMarked({ type, kind }: Entry): boolean {
    return kind !== 'upgrade' && (type === this.suggested || (type === this.pointed.type && performance.now() < this.pointed.until));
  }

  nextTab(): void {
    const open = TABS.filter((tab) => this.tabButtons.get(tab)!.root.style.display !== 'none');
    this.openTab(open[(open.indexOf(this.tab) + 1) % open.length]);
  }

  /** Bring tabs and buttons in line with the game. Cheap: nothing is rebuilt unless the list changed. */
  refresh(): void {
    const { productionSystem, house, buildingPlacement } = this.ctx;
    document.body.classList.toggle('no-base', !!this.ctx.setup.battle && !hasBase(this.ctx));
    const offers = productionSystem.getStarportOffers(house.prefix, PLAYER), waiting = buildingPlacement.waiting().length, hand = buildingPlacement.describe();
    if (this.tab === 'Starport' && offers.length === 0) this.tab = 'Buildings';
    const counts: Record<Tab, number> = {
      Buildings: productionSystem.getQueue(PLAYER, true).length + waiting + (hand ? 1 : 0),
      Infantry: productionSystem.getQueue(PLAYER, false, 'infantry').length,
      Units: productionSystem.getQueue(PLAYER, false, 'vehicle').length,
      Starport: productionSystem.getShips(PLAYER).reduce((sum, ship) => sum + ship.goods.length, 0),
    };
    for (const [tab, view] of this.tabButtons) {
      view.root.classList.toggle('on', tab === this.tab);
      view.root.classList.toggle('here', tab !== this.tab && this.suggested !== null && this.tabOf(this.suggested) === tab);
      view.root.classList.toggle('call', tab === 'Buildings' && tab !== this.tab && waiting > 0);
      view.root.style.display = tab === 'Starport' && offers.length === 0 ? 'none' : '';
      view.count.style.display = counts[tab] > 0 ? '' : 'none';
      setText(view.count, String(counts[tab]));
    }

    const entries = this.entries(offers);
    const key = this.tab + entries.map((e) => e.key).join('|');
    if (key !== this.entriesKey) {
      this.entriesKey = key;
      this.setHover(null);
      // A button that stays is the same one: somebody may be pressing it
      const known = new Map(this.tiles.map((tile) => [tile.entry.key, tile]));
      this.tiles = entries.map((entry) => known.get(entry.key) ?? this.createTile(entry));
      this.grid.replaceChildren(...this.tiles.map((t) => t.root));
    }
    for (const tile of this.tiles) this.paint(tile, this.view(tile.entry, offers));
    this.fit();
    if (this.hovered) this.showTooltip(this.hovered);
  }

  /** Whole rows only, and a line that says how many buttons are further down. */
  private fit(): void {
    const first = this.tiles[0]?.root;
    const row = (first?.offsetHeight ?? 0) + 4;
    if (this.isRow() || row <= 4) { this.grid.style.maxHeight = ''; this.more.style.display = 'none'; return; }
    const rows = Math.ceil(this.tiles.length / 3);
    const room = this.grid.parentElement!.clientHeight;
    const fits = rows * row - 4 <= room ? rows : Math.max(1, Math.floor((room - 20 + 4) / row));
    this.grid.style.maxHeight = `${fits * row - 4}px`;
    const below = this.tiles.length - 3 * (fits + Math.round(this.grid.scrollTop / row));
    this.more.style.display = rows > fits ? '' : 'none';
    this.more.style.visibility = below > 0 ? '' : 'hidden';
    setText(this.more, `${below} more below`);
  }

  /** On an upright phone the buttons stand in one row, which scrolls sideways. */
  private isRow(): boolean { return getComputedStyle(this.grid).display !== 'grid'; }

  // --- What is on offer --------------------------------------------------------

  private entries(offers: Offer[]): Entry[] {
    const { gameRules, pictures, productionSystem } = this.ctx;
    if (this.tab === 'Starport') return offers.map(({ name }) => ({ key: `offer:${name}`, kind: 'offer', type: name, label: getShortName(name) }));
    if (this.tab !== 'Buildings') {
      const kind = this.tab === 'Infantry' ? 'infantry' : 'vehicle';
      return this.sorted([...gameRules.units].filter(([name, def]) =>
        this.madeByUs(def) && def.offered && isForSale(def) && pictures.tabOf(name) === this.tab && !this.outOfReach(def)))
        .map(([name]) => ({ key: name, kind, type: name, label: getShortName(name) }));
    }
    const list: Entry[] = this.sorted([...gameRules.buildings].filter(([name, def]) => this.ours(name) && def.offered && def.cost > 0 && !this.outOfReach(def)),
      (name, def) => name.endsWith('ConYard') ? 2 : def.wall || def.aiDefence || def.turretAttach ? 1 : 0)
      .map(([name]) => ({ key: name, kind: 'building', type: name, label: getShortName(name) }));
    // Upgrades come and go: they stand at the end, so that the others keep their places
    for (const [name, count] of productionSystem.getPlayerBuildings(PLAYER) ?? []) {
      const def = gameRules.buildings.get(name);
      if (count > 0 && def?.upgradable && !def.dockable && def.upgradeTechLevel <= productionSystem.getPlayerTechLevel(PLAYER) && !productionSystem.isUpgraded(PLAYER, name)) {
        list.push({ key: `up:${name}`, kind: 'upgrade', type: name, label: getShortName(name) });
      }
    }
    return list;
  }

  private sorted<T extends UnitDef | BuildingDef>(list: [string, T][], group: (name: string, def: T) => number = () => 0): [string, T][] {
    return list.sort(([an, a], [bn, b]) => group(an, a) - group(bn, b) || Math.max(a.techLevel, 1) - Math.max(b.techLevel, 1) || a.cost - b.cost);
  }

  private ours(name: string): boolean {
    return this.houses.some((prefix) => name.startsWith(prefix));
  }

  /** Harvester, MCV and Carryall carry no house in their names: a unit is ours when one of our buildings makes it. */
  private madeByUs(def: UnitDef): boolean {
    return [def.primaryBuilding, ...def.primaryBuildingAlts].some((maker) => this.ours(maker));
  }

  /** Beyond the technology of this mission: it will not come, so it is not shown. */
  private outOfReach(def: UnitDef | BuildingDef): boolean {
    return def.techLevel > this.ctx.productionSystem.getPlayerTechLevel(PLAYER);
  }

  // --- State of one button --------------------------------------------------------

  private view(entry: Entry, offers: Offer[]): TileView {
    const view: TileView = { state: 'ok', note: '', price: '', progress: 0, queued: 0, repeat: false };
    const { productionSystem, buildingPlacement, harvestSystem } = this.ctx, { type, kind } = entry;
    const money = Math.floor(harvestSystem.getSolaris(PLAYER));
    if (kind === 'upgrade') {
      const running = productionSystem.getUpgradeProgress(PLAYER, type), cost = productionSystem.getUpgradeCost(type);
      view.price = String(cost);
      view.note = 'Upgrade';
      if (running) { view.state = 'busy'; view.progress = running.progress; } else if (cost > money) view.state = 'poor';
    } else if (kind === 'offer') {
      const offer = offers.find((o) => o.name === type);
      const coming = productionSystem.getShips(PLAYER).flatMap((ship) => ship.goods).filter((good) => good.name === type).length;
      view.price = String(offer?.price ?? '');
      view.queued = offer?.stock ?? 0;
      view.note = coming > 0 ? `${coming} on the way` : '';
      if (!offer || offer.stock <= 0) { view.state = 'locked'; view.note ||= 'Sold out'; } else if (offer.price > money) view.state = 'poor';
    } else {
      const line = productionSystem.getQueue(PLAYER, kind === 'building', kind === 'building' ? undefined : kind);
      const waiting = kind === 'building' ? buildingPlacement.waiting().filter((name) => name === type).length : 0;
      const missing = whatIsMissing(this.ctx, type, kind === 'building'), cost = productionSystem.getAdjustedCost(PLAYER, type, kind === 'building');
      view.price = String(cost);
      view.queued = line.filter((item) => item.typeName === type).length;
      view.repeat = kind !== 'building' && productionSystem.isOnRepeat(PLAYER, type);
      if (this.isInHand(entry)) { view.state = 'held'; view.price = 'PLACING'; }
      else if (waiting > 0) { view.state = 'ready'; view.price = waiting > 1 ? `PLACE ${waiting}` : 'PLACE'; }
      else if (line[0]?.typeName === type && line[0].waitsForMoney) { view.state = 'waits'; view.note = line[0].keptFor ? 'Waits its turn' : cost > money ? `${(cost - money).toLocaleString('en')} short` : 'Waits for money'; }
      else if (line[0]?.typeName === type) { view.state = 'busy'; view.progress = line[0].progress; }
      else if (missing) { view.state = 'locked'; view.note = missing; }
      // It can be ordered all the same, and waits for the money
      else if (cost > money && view.queued === 0) view.state = 'poor';
    }
    return view;
  }

  private isInHand({ kind, type }: Entry): boolean {
    return kind === 'building' && this.ctx.buildingPlacement.describe()?.typeName === type;
  }

  // --- Drawing ----------------------------------------------------------------------

  private createTile(entry: Entry): Tile {
    const pic = el('div', 'pic');
    const note = el('small');
    const name = el('div', 'name', [el('span', '', entry.label), note]);
    const price = el('div', 'price');
    const bar = el('div', 'bar');
    const pct = el('div', 'pct lift');
    const count = el('span', 'count');
    const again = el('span', 'again', glyph('repeat', 16));
    const root = button('tile', [pic, price, pct, el('div', 'bolt lift', glyph('lock', 22)), again, name, bar, count], (e) => this.press(tile, e.shiftKey ? 5 : 1, e.ctrlKey || e.metaKey, e.detail > 1));
    const tile: Tile = { entry, root, note, price, bar, pct, count, again, signature: '', view: null };
    this.ctx.pictures.apply(entry.type, pic);
    if (entry.kind === 'upgrade') root.appendChild(el('span', 'up', glyph('upgrade', 34)));
    root.dataset.type = entry.key;
    // Some phones send this for a finger that rests: that one gets the tip
    root.addEventListener('contextmenu', () => { if (!byFinger()) this.takeBack(tile); });
    whenHeld(root, () => { tooltip.get().isHeld = true; this.setHover(tile); });
    const hover = (e: PointerEvent): void => {
      if (e.pointerType !== 'mouse') return;
      this.pointer = { x: e.clientX, y: e.clientY };
      this.setHover(tile);
    };
    root.addEventListener('pointerenter', hover);
    root.addEventListener('pointermove', hover);
    root.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.setHover(null); });
    return tile;
  }

  private paint(tile: Tile, view: TileView): void {
    tile.view = view;
    const here = this.isMarked(tile.entry) ? ' here' : '', signature = `${view.state}|${view.note}|${view.price}|${view.queued}|${view.repeat}${here}`;
    if (signature !== tile.signature) {
      tile.signature = signature;
      tile.root.className = `tile ${view.state} ${tile.entry.kind}${here}`;
      setText(tile.note, view.note);
      setText(tile.price, view.price);
      setText(tile.count, tile.entry.kind === 'offer' ? `x${view.queued}` : String(view.queued));
      // One that is being built shows its percentage; the number is for those that wait behind it
      tile.count.style.display = view.queued > (view.state === 'busy' || view.state === 'waits' ? 1 : 0) ? '' : 'none';
      tile.again.style.display = view.repeat ? '' : 'none';
      tile.root.setAttribute('aria-label', [tile.entry.label, view.price, view.note, view.state].filter(Boolean).join(', '));
    }
    if (view.state === 'busy') {
      tile.bar.style.transform = `scaleX(${view.progress.toFixed(3)})`;
      setText(tile.pct, `${Math.floor(view.progress * 100)}%`);
    }
  }

  // --- Pressing ------------------------------------------------------------------------

  private press(tile: Tile, count: number, isAgain = false, isTwice = false): void {
    const { kind, type } = tile.entry, { buildingPlacement, productionSystem, orders } = this.ctx;
    let isDone = true;
    if (kind === 'upgrade') isDone = orderUpgrade(this.ctx, type);
    // A second press ends the placing, but a double click only means to begin it
    else if (this.isInHand(tile.entry)) { if (!isTwice) buildingPlacement.layAside(); }
    else if (kind === 'building' && buildingPlacement.waiting().includes(type)) buildingPlacement.take(type);
    else if (isAgain && isLine(kind) && kind !== 'building') {
      const begins = !productionSystem.isOnRepeat(PLAYER, type);
      orders.give({ type: 'repeat', name: type });
      if (begins) isDone = orderBuild(this.ctx, type, false);
    } else for (let i = 0; i < count && isDone; i++) isDone = kind === 'offer' ? orderFromGuild(this.ctx, type) : orderBuild(this.ctx, type, kind === 'building');
    if (isDone) click();
    else this.deny(tile);
    this.refresh();
  }

  /** The letter of a button. False when there is none with it. */
  pressLetter(letter: string, count: number, isAgain: boolean): boolean {
    const tile = this.lettered()[LETTERS.indexOf(letter)];
    if (!LETTERS.includes(letter) || !tile) return false;
    this.press(tile, count, isAgain);
    return true;
  }

  private lettered(): Tile[] { return this.tiles.filter((tile) => isLine(tile.entry.kind)); }

  private deny(tile: Tile): void {
    tile.root.classList.remove('denied');
    void tile.root.offsetWidth;
    tile.root.classList.add('denied');
  }

  /** The last one that was ordered, or a finished building. What was paid for it comes back in full. */
  private takeBack(tile: Tile): void {
    const { kind, type } = tile.entry, { productionSystem, buildingPlacement, orders } = this.ctx;
    if (!isLine(kind)) return;
    const index = productionSystem.getQueue(PLAYER, kind === 'building', kind === 'building' ? undefined : kind).map((item) => item.typeName).lastIndexOf(type);
    if (index >= 0) orders.give({ type: 'cancel', line: kind, index, name: type });
    else if (kind === 'building') {
      if (this.isInHand(tile.entry)) buildingPlacement.layAside();
      buildingPlacement.giveBack(type);
    }
    click();
    this.refresh();
  }

  // --- Tooltip ---------------------------------------------------------------------------

  private setHover(tile: Tile | null): void {
    if (!tile && !this.hovered) return;
    this.hovered = tile;
    if (tile) this.showTooltip(tile);
    else tooltip.get().hide();
  }

  private showTooltip(tile: Tile): void {
    // Beside the panel, so that it never lies on the buttons
    const left = document.getElementById('sidebar')!.getBoundingClientRect().right - this.grid.offsetWidth - 46;
    const isHeld = tooltip.get().isHeld, { top, left: from } = tile.root.getBoundingClientRect();
    if (!isHeld) tooltip.get().show(this.describe(tile), left, this.pointer.y - 30, 'left');
    // Along the lower edge of a phone there is room only above all buttons
    else if (this.isRow()) tooltip.get().show(this.describe(tile), from, document.getElementById('commands')!.getBoundingClientRect().top, 'above', this.footOf(tile));
    else tooltip.get().show(this.describe(tile), left, top - 14, 'left', this.footOf(tile));
  }

  private footOf(tile: Tile): HTMLElement | null {
    const { entry, view } = tile;
    return isLine(entry.kind) && view && (view.queued > 0 || view.state === 'ready' || view.state === 'held') ? this.backButton : null;
  }

  private describe(tile: Tile): string {
    const { kind, type, label } = tile.entry, { productionSystem, gameRules, house } = this.ctx;
    const rows: string[] = [`<b>${kind === 'upgrade' ? `Upgrade ${label}` : label}</b>`];
    const pair = (...cells: string[]): void => { if (cells.some(Boolean)) rows.push(`<div class="row">${cells.map((c) => `<span>${c}</span>`).join('')}</div>`); };
    const no = (text: string): void => { if (text) rows.push(`<div class="no">${text}</div>`); };
    if (kind === 'upgrade') {
      pair(`$${productionSystem.getUpgradeCost(type)}`);
      pair(this.openedBy(type, true));
      if (type === 'ATBarracks') pair('New men are veterans');
      if (tile.view?.state === 'poor') no('Not enough money');
      return rows.join('');
    }
    const def = kind === 'building' ? gameRules.buildings.get(type) : gameRules.units.get(type);
    if (!def) return rows.join('');
    const offer = kind === 'offer' ? productionSystem.getStarportOffers(house.prefix, PLAYER).find((o) => o.name === type) : null;
    const ship = productionSystem.getShips(PLAYER)[0];
    const time = offer ? Math.ceil(GameConstants.FRIGATE_COUNTDOWN / 25) : Math.round(productionSystem.getBuildTime(PLAYER, def) / 25);
    pair(`$${offer?.price ?? productionSystem.getAdjustedCost(PLAYER, type, kind === 'building')}`, `${time} s`, `${def.health} hp`);
    const building = gameRules.buildings.get(type), unit = gameRules.units.get(type);
    const use = building ? weaponOfPalace(gameRules, type) || purposeOfBuilding(gameRules, building) : unit ? purposeOfUnit(gameRules, unit) : '';
    if (use) rows.push(`<div class="use">${use}</div>`);
    if (building) pair(this.openedBy(type, false));
    const bullet = gameRules.bullets.get(gameRules.turrets.get(primaryTurretName(def.turretAttach))?.bullet ?? '');
    if (bullet && bullet.damage > 0) pair(`Range ${Math.round(bullet.maxRange * 2 / TILE_SIZE)}`, hurtsOwn(bullet) ? 'Hurts your own, too' : '');
    if ('powerGenerated' in def) {
      if (def.powerGenerated > 0) rows.push(`<div class="yes">Power +${def.powerGenerated}</div>`);
      if (def.powerUsed > 0) pair(`Power -${def.powerUsed}`);
      if (def.getUnitWhenBuilt) pair(`Comes with a ${getShortName(def.getUnitWhenBuilt)}`);
    }
    if (offer && ship) pair(`Next ship in ${Math.max(0, Math.ceil(ship.ticksLeft / 25))} s, ${ship.goods.length} aboard`);
    if (offer) no(productionSystem.getStarportRefusal(PLAYER, type)?.replace('Insufficient funds', 'Not enough money') ?? '');
    else if (isLine(kind)) {
      const missing = whatIsMissing(this.ctx, type, kind === 'building');
      no(missing);
      const front = tile.view?.state === 'waits' ? productionSystem.getQueueProgress(PLAYER, kind === 'building', kind === 'building' ? undefined : kind) : null;
      if (front?.keptFor) no(`The money is kept for the ${getShortName(front.keptFor)}`);
      else if (!missing && (tile.view?.state === 'poor' || tile.view?.state === 'waits')) no('Waits until there is money');
      rows.push(keyLine(LETTERS[this.lettered().indexOf(tile)]?.toUpperCase()));
    }
    return rows.join('');
  }

  /** What the player can buy once this building stands, or is improved, and not before */
  private openedBy(building: string, byUpgrade: boolean): string {
    const { gameRules, productionSystem } = this.ctx, names = opens(gameRules, building, byUpgrade, (name) => this.ours(name));
    const isNew = byUpgrade || !productionSystem.ownsAnyBuildingSuffix(PLAYER, building);
    return names.length && isNew ? `Opens ${names.slice(0, 4).map(getShortName).join(', ')}${names.length > 4 ? ' and more' : ''}` : '';
  }
}
