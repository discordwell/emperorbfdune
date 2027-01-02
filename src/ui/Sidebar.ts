import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { isForSale, type UnitDef } from '../config/UnitDefs';
import type { BuildingDef } from '../config/BuildingDefs';
import { getShortName } from '../config/DisplayNames';
import { opens, purposeOfBuilding, purposeOfUnit } from '../config/Purpose';
import { hurtsOwn } from '../config/WeaponDefs';
import { EventBus } from '../core/EventBus';
import { hasBase, orderBuild, orderFromGuild, orderUpgrade, whatIsMissing } from '../input/BaseControls';
import { sideHousePrefixes } from '../core/CampaignSpawn';
import { mainWeapon } from '../simulation/combat/Arsenal';
import type { Order } from '../simulation/Commands';
import type { Line } from '../simulation/ProductionSystem';
import { TILE_SIZE } from '../utils/MathUtils';
import { button, el, setText, shake } from './dom';
import { glyph, type GlyphName } from './glyphs';
import { byFinger } from './hand';
import { isCompact } from './layout';
import { weaponOfPalace } from './PalaceWeapon';
import { explain, keyLine, tooltip, whenHeld } from './Tooltip';
import { ownSide } from './Sides';

/** The five of the original, in its order; they are always there and never change their places. */
const TABS = ['Infantry', 'Units', 'Buildings', 'Upgrades', 'Starport'] as const;
export type Tab = typeof TABS[number];
const TAB_LABEL: Record<Tab, string> = { Infantry: 'Infantry', Units: 'Vehicles and aircraft', Buildings: 'Buildings', Upgrades: 'Upgrades', Starport: 'Starport' };
/** Why a tab cannot be opened while it has nothing to show */
const TAB_EMPTY: Partial<Record<Tab, string>> = { Upgrades: 'Nothing to upgrade now', Starport: 'Needs a Starport' }, NO_BASE = 'Needs a base';
/** The first buttons of a tab. Other letters are orders, see input/Keys.ts. */
const LETTERS = ['q', 'w', 'e', 'r', 'y', 'u'];
/** ms that the card of a button covers the field while the mouse rests there */
const CARD_STAYS = 7000;
/** Pixels between two buttons */
const GAP = 5;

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
  /** The sign at the top left: again and again, or an upgrade */
  marked: boolean;
}
interface Tile { entry: Entry; root: HTMLButtonElement; note: HTMLElement; price: HTMLElement; clock: HTMLElement; count: HTMLElement; again: HTMLElement; signature: string; view: TileView | null }
interface TabView { root: HTMLButtonElement; count: HTMLElement; clock: HTMLElement }

const isLine = (kind: Kind): kind is Line => kind === 'building' || kind === 'infantry' || kind === 'vehicle';
const click = (): void => EventBus.emit('ui:sound', { cue: 'click' });
/** While something waits for its place a phone shows the ground and no list, see hud.css. */
const isPutAway = (): boolean => isCompact() && document.body.classList.contains('placing');

/** What can be built, in tabs. It looks at the rules and changes nothing: what is pressed becomes an order. */
export class Sidebar {
  private tab: Tab = 'Buildings';
  /** On a phone the list goes away with a tap on its own tab. */
  private isOpen = true;
  private tabs = new Map<Tab, TabView>();
  private grid = el('div');
  private more: HTMLElement;
  private tiles: Tile[] = [];
  private hadBase = false;
  private entriesKey = '';
  /** Marked because it leads on: for the line for beginners, or for a moment because a message led here */
  private suggested: string | null = null;
  private pointed = { key: '', until: 0 };
  /** Under the mouse, or held by a finger: then its tip stays until the next touch */
  private hovered: Tile | null = null;
  private pointer = { x: 0, y: 0 };
  /** Since when the mouse rests on it; whoever has pressed knows what it is */
  private hoveredAt = 0;
  private isRead = false;
  private houses: string[];
  /** For a finger, which has no right button */
  private backButton = button('btn wide', '', () => { if (this.hovered) this.takeBack(this.hovered); });

  constructor(private ctx: GameContext) {
    const { prefix, subhouse } = ownSide(ctx), { battle } = ctx.setup;
    this.houses = [prefix, ...(battle ? sideHousePrefixes(battle) : subhouse ? [subhouse] : [])];
    const container = document.getElementById('sidebar')!;
    const row = el('div');
    row.id = 'tabs';
    for (const tab of TABS) {
      const count = el('span', 'count'), clock = el('i', 'clock');
      const root = button('tab', [clock, el('span', '', glyph(tab.toLowerCase() as GlyphName, 28)), count], () => this.pressTab(tab));
      root.dataset.tab = tab;
      root.setAttribute('aria-label', TAB_LABEL[tab]);
      const tip = (): string => `<b>${TAB_LABEL[tab]}</b>${this.isEmpty(tab) ? `<div class="no">${this.whyEmpty(tab)}</div>` : keyLine('Z')}`;
      explain(root, tip, 'column');
      this.tabs.set(tab, { root, count, clock });
      row.appendChild(root);
    }
    this.grid.id = 'grid';
    this.more = button('more', '', () => this.grid.scrollBy({ top: this.grid.clientHeight, behavior: 'smooth' }));
    this.grid.addEventListener('scroll', () => this.fit(), { passive: true });
    window.addEventListener('resize', () => this.fit());
    container.replaceChildren(row, el('div', 'stack', [this.grid, this.more]));
    window.addEventListener('pointerdown', this.onPress, true);
    // "Press PLACE" stood there, and the bar of the palace had pushed the tile below the edge
    EventBus.on('production:complete', ({ owner, isBuilding, unitType }) => {
      if (owner === PLAYER && isBuilding && this.tab === 'Buildings') this.tiles.find(({ entry }) => entry.type === unitType)?.root.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    });
  }

  /** A touch beside the tip that a finger has left there closes it, and on the map it does nothing more. */
  private onPress = (e: PointerEvent): void => {
    if (!this.hovered || !tooltip.get().isHeld || tooltip.get().isOver(e.target)) return;
    this.setHover(null);
    if ((e.target as HTMLElement).id === 'game-canvas') e.stopPropagation();
  };

  private pressTab(tab: Tab): void {
    if (this.isEmpty(tab)) {
      EventBus.emit('ui:sound', { cue: 'denied' });
      this.ctx.selectionPanel.addMessage(this.whyEmpty(tab));
      return;
    }
    click();
    const { buildingPlacement, commandManager } = this.ctx, isAway = isPutAway();
    // On a phone the list makes room for what is being placed: who presses a tab wants that list, and the building waits on its picture again
    if (isAway) { buildingPlacement.layAside(); commandManager.setMode(null); }
    this.isOpen = !isCompact() || isAway || this.tab !== tab || !this.isOpen;
    this.openTab(tab);
    this.refresh();
  }

  openTab(tab: Tab): void {
    if (this.tab === tab) return;
    this.tab = tab;
    this.grid.scrollTop = this.grid.scrollLeft = 0;
    this.refresh();
    // What waits for its place is what one opens it for
    this.tiles.find(({ root }) => root.classList.contains('ready'))?.root.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /** Opens the tab with this button and marks it for a while. Its key is the name of what it makes, or that of a building behind `up:`. */
  point(key: string): void {
    this.pointed = { key, until: performance.now() + 4000 };
    this.isOpen = true;
    this.openTab(this.tabOf(key));
    this.refresh();
    this.tiles.find(({ entry }) => entry.key === key)?.root.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  /** Does what pressing its button does, for just so many, and shows which one that is. */
  start(type: string, count = 1): void {
    this.point(type);
    const tile = this.tiles.find(({ entry }) => entry.key === type);
    if (tile) this.press(tile, count);
  }

  /** The same for the upgrade of a building. */
  upgrade(type: string): void {
    this.point(`up:${type}`);
    const tile = this.tiles.find(({ entry }) => entry.key === `up:${type}`);
    if (tile) this.press(tile, 1);
  }

  /** Marks the button that leads on, or the way to it, without opening anything. */
  suggest(key: string | null): void { this.suggested = key; }

  private tabOf(key: string): Tab { return key.startsWith('up:') ? 'Upgrades' : this.ctx.gameRules.buildings.has(key) ? 'Buildings' : this.ctx.pictures.tabOf(key) as Tab; }

  private isMarked({ key }: Entry): boolean {
    return key === this.suggested || (key === this.pointed.key && performance.now() < this.pointed.until);
  }

  nextTab(): void {
    const open = TABS.filter((tab) => !this.isEmpty(tab));
    if (open.length > 0) this.openTab(open[(open.indexOf(this.tab) + 1) % open.length]);
  }

  private whyEmpty(tab: Tab): string { return hasBase(this.ctx) && TAB_EMPTY[tab] || NO_BASE; }

  /** Without a base there is nothing, the guild has a list only for who has a starport, and upgrades come to an end. */
  private isEmpty(tab: Tab): boolean {
    return !hasBase(this.ctx) || (tab === 'Starport' ? this.offers().length === 0 : tab === 'Upgrades' && this.upgradable().length === 0);
  }

  /** What the guild sells of ours, and what every house drives: harvester, MCV and Carryall. In the order of the other lists. */
  private offers(): Offer[] {
    const { productionSystem, gameRules } = this.ctx;
    const offers = new Map(productionSystem.getStarportOffers(PLAYER).map((offer) => [offer.name, offer]));
    return this.sorted([...gameRules.units].filter(([name, def]) => offers.has(name) && isForSale(def) && (this.ours(name) || def.primaryBuildingAlts.length > 0)))
      .map(([name]) => offers.get(name)!);
  }

  /** Bring tabs and buttons in line with the game. Cheap: nothing is rebuilt unless the list changed. */
  refresh(): void {
    const offers = this.offers();
    if (this.isEmpty(this.tab)) this.tab = 'Buildings';
    document.body.classList.toggle('list-open', this.isOpen);
    const isBase = hasBase(this.ctx);
    this.hadBase ||= isBase;
    document.body.classList.toggle('no-base', !isBase);
    document.body.classList.toggle('no-purse', !this.hadBase && !!this.ctx.mission);
    for (const [tab, view] of this.tabs) this.paintTab(tab, view);

    const entries = this.entries(this.tab);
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

  /** Lit when there is something to have, with the clock of what is in work, and calling while a finished building waits. */
  private paintTab(tab: Tab, { root, count, clock }: TabView): void {
    const { productionSystem, buildingPlacement } = this.ctx;
    const line = tab === 'Buildings' ? 'building' : tab === 'Infantry' ? 'infantry' : tab === 'Units' ? 'vehicle' : null;
    const queue = line ? productionSystem.getQueue(PLAYER, line === 'building', line === 'building' ? undefined : line) : [];
    const waiting = tab === 'Buildings' ? buildingPlacement.waiting().length : 0, inHand = tab === 'Buildings' && buildingPlacement.describe() ? 1 : 0;
    const ships = tab === 'Starport' ? productionSystem.getShips(PLAYER).reduce((sum, ship) => sum + ship.goods.length, 0) : 0;
    const upgrades = tab === 'Upgrades' ? this.upgradable().map((name) => productionSystem.getUpgradeProgress(PLAYER, name)?.progress ?? 0).filter((progress) => progress > 0) : [];
    const isShown = tab === this.tab && !isPutAway() && (this.isOpen || !isCompact()), number = queue.length + waiting + inHand + ships;
    root.classList.toggle('on', isShown);
    root.classList.toggle('off', line ? !this.entries(tab).some(({ type }) => !whatIsMissing(this.ctx, type, line === 'building')) : this.isEmpty(tab));
    root.classList.toggle('call', !isShown && waiting > 0);
    root.classList.toggle('here', !isShown && this.suggested !== null && this.tabOf(this.suggested) === tab);
    clock.style.setProperty('--done', `${Math.round((queue[0]?.progress ?? Math.max(0, ...upgrades)) * 100)}%`);
    count.style.display = number > 0 ? '' : 'none';
    setText(count, String(number));
  }

  /** Whole rows only, and a button that says how many are further down. On a phone the next row looks out from below instead. */
  private fit(): void {
    const { grid, more } = this, first = this.tiles[0]?.root;
    const row = (first?.offsetHeight ?? 0) + GAP;
    grid.classList.toggle('goes-on', grid.scrollTop + grid.clientHeight < grid.scrollHeight - 8 || grid.scrollLeft + grid.clientWidth < grid.scrollWidth - 8);
    if (isCompact() || row <= GAP) { grid.style.maxHeight = ''; more.style.display = 'none'; return; }
    const rows = Math.ceil(this.tiles.length / 3);
    const room = grid.parentElement!.clientHeight;
    const fits = rows * row + GAP <= room ? rows : Math.max(1, Math.floor((room - 26 - GAP) / row));
    grid.style.maxHeight = `${fits * row + GAP}px`;
    const below = this.tiles.length - 3 * (fits + Math.round(grid.scrollTop / row));
    more.style.display = rows > fits ? '' : 'none';
    more.style.visibility = below > 0 ? '' : 'hidden';
    setText(more, `${below} more below`);
  }

  // --- What is on offer --------------------------------------------------------

  private entries(tab: Tab): Entry[] {
    const { gameRules, pictures } = this.ctx;
    if (!hasBase(this.ctx)) return [];
    if (tab === 'Starport') return this.offers().map(({ name }) => ({ key: `offer:${name}`, kind: 'offer', type: name, label: getShortName(name) }));
    if (tab === 'Upgrades') return this.upgradable().map((name) => ({ key: `up:${name}`, kind: 'upgrade', type: name, label: getShortName(name) }));
    if (tab === 'Buildings') {
      return this.sorted([...gameRules.buildings].filter(([name, def]) => (this.ours(name) || this.ofTakenYard(def)) && def.offered && def.cost > 0 && !this.outOfReach(def)),
        (name, def) => !this.ours(name) ? 3 : name.endsWith('ConYard') ? 2 : def.wall || def.aiDefence || def.turretAttach ? 1 : 0)
        .map(([name]) => ({ key: name, kind: 'building', type: name, label: getShortName(name) }));
    }
    const kind = tab === 'Infantry' ? 'infantry' : 'vehicle';
    return this.sorted([...gameRules.units].filter(([name, def]) =>
      this.madeByUs(def) && !this.isDouble(name) && def.offered && isForSale(def) && pictures.tabOf(name) === tab && !this.outOfReach(def)))
      .map(([name]) => ({ key: name, kind, type: name, label: getShortName(name) }));
  }

  /** The player's buildings that can become better. */
  private upgradable(): string[] {
    const { gameRules, productionSystem } = this.ctx;
    return [...productionSystem.getPlayerBuildings(PLAYER) ?? []].filter(([name, count]) => {
      const def = gameRules.buildings.get(name);
      return count > 0 && def?.upgradable && !def.dockable && def.upgradeTechLevel <= productionSystem.getPlayerTechLevel(PLAYER) && !productionSystem.isUpgraded(PLAYER, name);
    }).map(([name]) => name);
  }

  private sorted<T extends UnitDef | BuildingDef>(list: [string, T][], group: (name: string, def: T) => number = () => 0): [string, T][] {
    return list.sort(([an, a], [bn, b]) => group(an, a) - group(bn, b) || Math.max(a.techLevel, 1) - Math.max(b.techLevel, 1) || a.cost - b.cost);
  }

  private ours(name: string): boolean {
    return this.houses.some((prefix) => name.startsWith(prefix));
  }

  /** Harvester, MCV and Carryall carry no house in their names: a unit is ours when one of our buildings makes it, also a captured one or a camp that a mission gave. */
  private madeByUs(def: UnitDef): boolean {
    return [def.primaryBuilding, ...def.primaryBuildingAlts].some((maker) => this.ours(maker) || this.ctx.productionSystem.ownsBuilding(PLAYER, maker));
  }

  /** What another house builds, for whoever has taken its Construction Yard */
  private ofTakenYard(def: BuildingDef): boolean {
    return [def.primaryBuilding, ...def.primaryBuildingAlts].some((yard) => !this.ours(yard) && yard.slice(0, 2) === def.name.slice(0, 2) && this.ctx.productionSystem.ownsBuilding(PLAYER, yard));
  }

  /** The same scout in the colours of a captured barracks, while the own one makes him too */
  private isDouble(name: string): boolean {
    const { gameRules, productionSystem } = this.ctx, own = gameRules.units.get(this.houses[0] + name.slice(2));
    return !this.ours(name) && /^(HK|AT|OR)/.test(name) && own !== undefined && productionSystem.ownsBuilding(PLAYER, own.primaryBuilding);
  }

  /** Beyond the technology of this mission: it will not come, so it is not shown. */
  private outOfReach(def: UnitDef | BuildingDef): boolean {
    return def.techLevel > this.ctx.productionSystem.getPlayerTechLevel(PLAYER);
  }

  // --- State of one button --------------------------------------------------------

  private view(entry: Entry, offers: Offer[]): TileView {
    const view: TileView = { state: 'ok', note: '', price: '', progress: 0, queued: 0, marked: false };
    const { productionSystem, buildingPlacement, harvestSystem, orders } = this.ctx, { type, kind } = entry;
    /** Pressed, and still on its way to who leads the battle */
    const sent = (what: Order['type']): number => orders.underway.filter(order => order.type === what && 'name' in order && order.name === type).length;
    const money = Math.floor(harvestSystem.getSolaris(PLAYER));
    if (kind === 'upgrade') {
      const running = productionSystem.getUpgradeProgress(PLAYER, type), cost = productionSystem.getUpgradeCost(type);
      view.price = String(cost);
      view.marked = true;
      if (running || sent('upgrade')) { view.state = 'busy'; view.progress = running?.progress ?? 0; view.note = running?.behind ? `After the ${getShortName(running.behind)}` : ''; } else if (cost > money) view.state = 'poor';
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
      // The first one taken back only ends what is built again and again
      const isAgain = kind !== 'building' && productionSystem.isOnRepeat(PLAYER, type) !== (sent('repeat') % 2 === 1), back = sent('takeBack');
      view.queued = Math.max(0, line.filter((item) => item.typeName === type).length + sent('build') - (isAgain ? Math.max(0, back - 1) : back));
      view.marked = isAgain && back === 0;
      if (this.isInHand(entry)) { view.state = 'held'; view.price = 'PLACING'; }
      else if (waiting > 0) { view.state = 'ready'; view.price = waiting > 1 ? `PLACE ${waiting}` : 'PLACE'; }
      else if (line[0]?.typeName === type && line[0].waitsForMoney) { view.state = 'waits'; view.progress = line[0].progress; view.note = line[0].keptFor ? 'Waits its turn' : cost > money ? `${(cost - money).toLocaleString('en')} short` : 'Waits for money'; }
      else if (line[0]?.typeName === type) { view.state = 'busy'; view.progress = line[0].progress; }
      else if (line.length === 0 && view.queued > 0) view.state = 'busy';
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
    // The same picture in colour: while it is in work it comes back like the hand of a clock goes round
    const clock = el('div', 'pic done');
    const note = el('small');
    const name = el('div', 'name', [el('span', '', entry.label), note]);
    const price = el('div', 'price');
    const count = el('span', 'count');
    const again = el('span', 'again', glyph(entry.kind === 'upgrade' ? 'upgrade' : 'repeat', 18));
    const root = button('tile', [pic, clock, price, again, name, count], (e) => this.press(tile, (e.shiftKey ? 5 : 1) * this.perClick(tile.entry), e.ctrlKey || e.metaKey, e.detail > 1));
    const tile: Tile = { entry, root, note, price, clock, count, again, signature: '', view: null };
    this.ctx.pictures.apply(entry.type, pic);
    this.ctx.pictures.apply(entry.type, clock);
    root.dataset.type = entry.key;
    // Some phones send this for a finger that rests: that one gets the tip
    root.addEventListener('contextmenu', () => { if (!byFinger()) this.takeBack(tile); });
    whenHeld(root, () => { tooltip.get().isHeld = true; this.setHover(tile); });
    const hover = (e: PointerEvent): void => {
      // A button that appears under a resting pointer was not pointed at
      if (e.pointerType !== 'mouse' || e.movementX === 0 && e.movementY === 0) return;
      this.pointer = { x: e.clientX, y: e.clientY };
      this.setHover(tile);
    };
    root.addEventListener('pointermove', hover);
    root.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.setHover(null); });
    return tile;
  }

  private paint(tile: Tile, view: TileView): void {
    tile.view = view;
    const here = this.isMarked(tile.entry) ? ' here' : '', signature = `${view.state}|${view.note}|${view.price}|${view.queued}|${view.marked}${here}`;
    if (signature !== tile.signature) {
      tile.signature = signature;
      tile.root.className = `tile ${view.state} ${tile.entry.kind}${here}`;
      setText(tile.note, view.note);
      setText(tile.price, view.price);
      setText(tile.count, tile.entry.kind === 'offer' ? `x${view.queued}` : String(view.queued));
      tile.count.style.display = view.queued > 0 ? '' : 'none';
      tile.again.style.display = view.marked ? '' : 'none';
      tile.root.setAttribute('aria-label', [tile.entry.label, view.price, view.note, view.state].filter(Boolean).join(', '));
    }
    if (view.state === 'busy' || view.state === 'waits') tile.clock.style.setProperty('--done', `${(view.progress * 100).toFixed(1)}%`);
  }

  // --- Pressing ------------------------------------------------------------------------

  private press(tile: Tile, count: number, isAgain = false, isTwice = false): void {
    const { kind, type } = tile.entry, { buildingPlacement, productionSystem, orders } = this.ctx;
    let isDone = true;
    this.isRead = true;
    if (kind === 'upgrade') isDone = orderUpgrade(this.ctx, type);
    // A second press ends the placing, but a double click only means to begin it
    else if (this.isInHand(tile.entry)) { if (!isTwice) buildingPlacement.layAside(); }
    else if (kind === 'building' && buildingPlacement.waiting().includes(type)) buildingPlacement.take(type);
    else if (isAgain && isLine(kind) && kind !== 'building') {
      const begins = !productionSystem.isOnRepeat(PLAYER, type);
      // The order of something that cannot be built yet says why; its sign stayed lit, and the next press put it out
      if (begins) isDone = orderBuild(this.ctx, type, false);
      if (isDone) orders.give({ type: 'repeat', name: type });
    } else for (let i = 0; i < count && isDone; i++) isDone = kind === 'offer' ? orderFromGuild(this.ctx, type) : orderBuild(this.ctx, type, kind === 'building');
    if (isDone) click();
    else this.deny(tile);
    this.refresh();
  }

  /** In a large battle one click orders several men or tanks, but not five MCVs. */
  private perClick({ kind, type }: Entry): number {
    const unit = this.ctx.gameRules.units.get(type);
    return (kind === 'infantry' || kind === 'vehicle') && !unit?.mcv && !unit?.harvester ? this.ctx.productionSystem.unitsPerClick : 1;
  }

  /** The letter of a button. False when there is none with it. */
  pressLetter(letter: string, count: number, isAgain: boolean): boolean {
    const tile = this.lettered()[LETTERS.indexOf(letter)];
    if (!LETTERS.includes(letter) || !tile) return false;
    this.press(tile, count * this.perClick(tile.entry), isAgain);
    return true;
  }

  private lettered(): Tile[] { return this.tiles.filter((tile) => isLine(tile.entry.kind)); }

  private deny(tile: Tile): void {
    shake(tile.root);
  }

  /** What is built again and again ends; otherwise the last one that was ordered, as many as a click orders, or a finished building. What was paid for it comes back in full. */
  private takeBack(tile: Tile): void {
    const { kind, type } = tile.entry, { productionSystem, buildingPlacement, orders } = this.ctx;
    if (!isLine(kind)) return;
    if (kind === 'building' && !productionSystem.getQueue(PLAYER, true).some((item) => item.typeName === type)) buildingPlacement.giveBack(type);
    else for (let i = tile.view?.marked ? 1 : this.perClick(tile.entry); i > 0; i--) orders.give({ type: 'takeBack', name: type });
    click();
    this.refresh();
  }

  // --- Tooltip ---------------------------------------------------------------------------

  private setHover(tile: Tile | null): void {
    if (!tile && !this.hovered) return;
    if (tile !== this.hovered) {
      this.hoveredAt = performance.now();
      this.isRead = false;
    }
    this.hovered = tile;
    if (tile) this.showTooltip(tile);
    else tooltip.get().hide();
  }

  private showTooltip(tile: Tile): void {
    if (!tooltip.get().isHeld && (this.isRead || performance.now() - this.hoveredAt > CARD_STAYS)) { tooltip.get().hide(); return; }
    // Beside the panel, so that it never lies on the buttons
    const { left } = document.getElementById(isCompact() ? 'grid' : 'hud')!.getBoundingClientRect(), box = tile.root.getBoundingClientRect(), isHeld = tooltip.get().isHeld;
    if (left > 200) tooltip.get().show(this.describe(tile), left + 8, isHeld ? box.top - 14 : this.pointer.y - 30, 'left', isHeld ? this.footOf(tile) : null);
    // Along the lower edge of a phone there is room only above
    else tooltip.get().show(this.describe(tile), box.left, box.top, 'above', isHeld ? this.footOf(tile) : null);
  }

  private footOf(tile: Tile): HTMLElement | null {
    const back = this.whatComesBack(tile);
    setText(this.backButton, back);
    return back ? this.backButton : null;
  }

  /** What `takeBack` would do with it now, in words; empty when there is nothing to take back */
  private whatComesBack({ entry: { kind }, view }: Tile): string {
    if (!isLine(kind) || !view) return '';
    if (view.marked) return 'No longer again and again';
    if (view.queued > 0) return 'Take one back';
    return view.state === 'ready' || view.state === 'held' && this.ctx.buildingPlacement.describe()?.isPaid ? 'Money back' : '';
  }

  private describe(tile: Tile): string {
    const { kind, type, label } = tile.entry, { productionSystem, gameRules } = this.ctx;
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
    const offer = kind === 'offer' ? this.offers().find((o) => o.name === type) : null;
    const ship = productionSystem.getShips(PLAYER)[0];
    const time = offer ? Math.ceil(productionSystem.getDeliveryTime(PLAYER) / 25) : Math.round(productionSystem.getBuildTime(PLAYER, def) / 25);
    pair(`$${offer?.price ?? productionSystem.getAdjustedCost(PLAYER, type, kind === 'building')}`, `${time} s`, `${def.health} hp`);
    const each = this.perClick(tile.entry);
    if (each > 1) pair(`${byFinger() ? 'A tap' : 'A click'} orders ${each}${byFinger() ? '' : `, with Shift ${5 * each}`}`);
    const building = gameRules.buildings.get(type), unit = gameRules.units.get(type);
    const use = building ? weaponOfPalace(gameRules, type) || purposeOfBuilding(gameRules, building) : unit ? purposeOfUnit(gameRules, unit) : '';
    if (use) rows.push(`<div class="use">${use}</div>`);
    if (building) pair(this.openedBy(type, false));
    const bullet = mainWeapon(gameRules, def)?.bullet;
    if (bullet && bullet.damage > 0) pair(`Range ${Math.round(bullet.maxRange * 2 / TILE_SIZE)}`, hurtsOwn(bullet) ? 'Hurts your own, too' : '');
    if ('powerGenerated' in def) {
      if (def.powerGenerated > 0) rows.push(`<div class="yes">Power +${def.powerGenerated}</div>`);
      if (def.powerUsed > 0) pair(`Power -${def.powerUsed}`);
      if (def.getUnitWhenBuilt) pair(`Comes with a ${getShortName(def.getUnitWhenBuilt)}`);
    }
    const abroad = isLine(kind) && unit ? this.offers().find((o) => o.name === type) : undefined;
    if (abroad) pair(`Your Starport sells it for $${abroad.price}`);
    if (offer && ship) pair(`Next ship in ${Math.max(0, Math.ceil(ship.ticksLeft / 25))} s, ${ship.goods.length} aboard`);
    if (offer) no(productionSystem.getStarportRefusal(PLAYER, type)?.replace('Insufficient funds', 'Not enough money') ?? '');
    else if (isLine(kind)) {
      const missing = whatIsMissing(this.ctx, type, kind === 'building');
      no(missing);
      const front = tile.view?.state === 'waits' ? productionSystem.getQueueProgress(PLAYER, kind === 'building', kind === 'building' ? undefined : kind) : null;
      if (front?.keptFor) no(`The money is kept for the ${getShortName(front.keptFor)}`);
      else if (!missing && (tile.view?.state === 'poor' || tile.view?.state === 'waits')) no('Waits until there is money');
      const back = this.whatComesBack(tile);
      if (back && !byFinger()) rows.push(`<div class="use">Right click: ${back.toLowerCase()}</div>`);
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
