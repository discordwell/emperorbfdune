/**
 * Arrakis as the original shows it: a glowing oval of 33 territories with
 * three pointed capitals. Drawn from outlines, so it is sharp at every size.
 * It can lie anywhere on the page, turn its eye to a few territories, and
 * look through a round lens.
 */
import { HOUSES, JUMP_POINT, LAST_LINE, type House } from '../../campaign/Arrakis';
import type { CampaignView } from '../../campaign/CampaignGame';
import type { ArrakisShapes, Point, TerritoryShape } from './ArrakisShapes';
import { el, HOUSE_TINT } from '../dom';
import { calm, crest, HOUSE_GROUND, HOUSE_LINE, loadImage, svg, texture } from './theme';

export interface Marks {
  /** Something can be done with these: they are lit and pulse */
  open?: readonly number[];
  /** These can be used as well, but do not call for it */
  extra?: readonly number[];
  target?: number | null;
  /** Own territories an attack may come from; the one it does come from */
  launch?: readonly number[];
  from?: number | null;
  /** Colour of the arrows */
  attacker?: House;
  /** The army that is being moved */
  moving?: number | null;
}

export interface Box { x: number; y: number; width: number; height: number }
interface View { x: number; y: number; scaleX: number; scaleY: number }

// What moves without end moves as a whole layer: the graphics card does that alone.

const path = (points: readonly Point[]): string => `M${points.map(p => p.join(' ')).join('L')}Z`;

export class ArrakisMap {
  readonly element = el('div', 'arrakis');
  /** The pointer is over a territory, or left them all */
  onPoint: (territory: number | null) => void = () => {};
  onPick: (territory: number) => void = () => {};

  private ground = svg('g');
  /** What can be done something with; pulses */
  private calls = svg('g', { fill: 'none' });
  private arrows = svg('svg');
  private runningArrow = svg('svg', { class: 'pulse' });
  private signs = svg('svg');
  private weather = el('div', 'storms');
  private tiles = new Map<number, { group: SVGGElement; fill: SVGPathElement; lit: SVGPathElement; line: SVGPathElement; rim: SVGPathElement }>();
  private names = new Map<number, string>();
  private storms = new Set<number>();
  private armies = new Map<number, 'joins' | 'held'>();
  private usable = new Set<number>();
  private marks: Marks = {};
  private now: View = { x: 0, y: 0, scaleX: 1, scaleY: 1 };
  private lensNow = { x: 0, y: 0, radius: 0 };
  private moving = 0;

  constructor(private shapes: ArrakisShapes) {
    const { x, y, width, height } = shapes.bounds;
    const oval = { cx: 105.5, cy: -43, rx: 217, ry: 160 };
    const defs = svg('defs');
    for (const house of HOUSES) for (const light of ['dark', 'lit'] as const) {
      const image = svg('image', { x: 0, y: 0, width, height, preserveAspectRatio: 'none' });
      defs.append(svg('pattern', { id: `cg-${house}-${light}`, patternUnits: 'userSpaceOnUse', x, y, width, height },
        svg('rect', { width, height, fill: HOUSE_GROUND[house][light] }), image));
      void ground(HOUSE_GROUND[house][light]).then(url => { if (url) image.setAttribute('href', url); });
    }

    const glow = svg('g', { fill: 'none', stroke: '#ff9d2b' });
    const everything = [...shapes.territories.values()].map(t => path(t.outline)).join('');
    for (const [wide, strength] of [[22, 0.07], [13, 0.13], [7, 0.3], [3.4, 1]]) glow.append(svg('path', { d: everything, 'stroke-width': wide, opacity: strength }));

    const tiles = svg('g'), rims = svg('g');
    for (const shape of [...shapes.territories.values()].sort((a, b) => a.id - b.id)) {
      const d = path(shape.outline);
      const fill = svg('path', { d });
      const lit = svg('path', { d, class: 'lit' });
      const line = svg('path', { d, fill: 'none', 'stroke-width': 1.1, opacity: 0.8 });
      const group = svg('g', { class: 'land', 'data-id': shape.id }, fill, lit, svg('path', { d, class: 'shade', fill: '#000' }), line);
      const rim = svg('path', { d, class: 'rim', 'stroke-width': 3.2 });
      tiles.append(group);
      rims.append(rim);
      this.tiles.set(shape.id, { group, fill, lit, line, rim });
    }
    const glass = svg('g', { fill: 'none', stroke: '#fff', 'pointer-events': 'none' },
      svg('path', { d: ellipse(oval, 0.86), opacity: 0.2, 'stroke-width': 1.2 }),
      svg('path', { d: ellipse(oval, 0.945), opacity: 0.13, 'stroke-width': 11, 'stroke-dasharray': '2 15' }),
      svg('path', { d: ellipse(oval, 0.945), opacity: 0.13, 'stroke-width': 7, 'stroke-dasharray': '34 122' }));
    const angles = svg('g', { fill: '#ffb02e', 'pointer-events': 'none' }, ...shapes.capitals.map(c => svg('path', { d: path(c) })));
    this.ground.append(glow, tiles, glass, angles, rims);
    this.element.append(svg('svg', {}, defs, this.ground), svg('svg', { class: 'pulse' }, this.calls), this.weather, this.arrows, this.runningArrow, this.signs);
    this.listen();
  }

  private listen(): void {
    const at = (event: PointerEvent | MouseEvent) => Number((event.target as Element).closest('.land')?.getAttribute('data-id')) || null;
    // A browser tells of a move too when the page changes under a mouse that rests: the page of an attack then spoke of another territory
    this.element.addEventListener('pointermove', event => { if (event.pointerType === 'mouse' && (event.movementX !== 0 || event.movementY !== 0)) this.onPoint(at(event)); });
    this.element.addEventListener('pointerleave', () => this.onPoint(null));
    this.element.addEventListener('focusin', event => this.onPoint(at(event as unknown as MouseEvent)));
    this.element.addEventListener('click', event => {
      const territory = at(event);
      if (territory) this.onPick(this.meant(territory, event));
    });
    this.element.addEventListener('keydown', event => {
      const territory = at(event as unknown as MouseEvent);
      if (territory && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
        event.stopPropagation();
        this.onPick(territory);
      }
    });
  }

  /** A finger is thick: a touch close to a territory that can be used means that one. */
  private meant(territory: number, event: MouseEvent): number {
    if (this.usable.has(territory) || (event as PointerEvent).pointerType !== 'touch') return territory;
    let best = { id: territory, distance: 20 };
    for (const id of this.usable) {
      const [x, y] = this.onPage(this.shapes.territories.get(id)!.centre);
      const distance = Math.hypot(event.clientX - x, event.clientY - y) - this.room(id);
      if (distance < best.distance) best = { id, distance };
    }
    return best.id;
  }

  // ── What it shows ────────────────────────────────────────────────

  show(view: CampaignView): void {
    this.storms.clear();
    this.armies.clear();
    for (const territory of view.territories) {
      this.names.set(territory.id, territory.name);
      if (territory.storm) this.storms.add(territory.id);
      if (territory.army) this.armies.set(territory.id, 'joins');
      this.paint(territory.id, territory.owner);
    }
    this.drawSigns();
  }

  setArmies(armies: Map<number, 'joins' | 'held'>): void {
    this.armies = armies;
    this.drawSigns();
  }

  private paint(id: number, owner: House): void {
    const tile = this.tiles.get(id);
    if (!tile) return;
    tile.fill.setAttribute('fill', `url(#cg-${owner}-dark)`);
    tile.lit.setAttribute('fill', `url(#cg-${owner}-lit)`);
    tile.line.setAttribute('stroke', HOUSE_LINE[owner]);
  }

  /** Before `battle`: the owner until now. */
  battleBegins(id: number, owner: House): void {
    this.paint(id, owner);
  }

  /** The territory changes hands, or a battle there leaves it as it was. */
  battle(id: number, owner: House): void {
    this.paint(id, owner);
    if (calm()) return;
    const [x, y] = this.onPage(this.shapes.territories.get(id)!.centre);
    const size = this.room(id) * 2.6;
    const blast = svg('g', { transform: `translate(${x} ${y})` });
    for (const [part, colour, delay] of [[1, HOUSE_TINT[owner], 0], [0.7, '#ffd36b', 0.08], [0.4, '#fff', 0.14]] as const) {
      const wave = svg('circle', { r: size * part, fill: 'none', stroke: colour, 'stroke-width': 7 * part + 2, class: 'blast' });
      wave.style.animationDelay = `${delay}s`;
      blast.append(wave);
    }
    this.signs.append(blast);
    setTimeout(() => blast.remove(), 1500);
  }

  mark(marks: Marks): void {
    this.marks = marks;
    const { open = [], extra = [], launch = [], target = null, from = null } = marks;
    const chosen = target !== null;
    this.usable = new Set([...open, ...launch, ...extra]);
    for (const [id, tile] of this.tiles) {
      const use = this.usable.has(id);
      const involved = id === target || id === from;
      tile.group.classList.toggle('use', use);
      tile.group.classList.toggle('open', open.includes(id));
      tile.group.classList.toggle('on', involved || launch.includes(id));
      tile.group.classList.toggle('off', chosen && !involved && !launch.includes(id));
      tile.rim.setAttribute('class', `rim ${id === target ? 'on' : id === from || launch.includes(id) ? 'launch' : ''}`);
      if (use) {
        tile.group.setAttribute('tabindex', '0');
        tile.group.setAttribute('role', 'button');
        tile.group.setAttribute('aria-label', this.names.get(id) ?? '');
      } else {
        for (const name of ['tabindex', 'role', 'aria-label']) tile.group.removeAttribute(name);
      }
    }
    this.calls.replaceChildren(...open.flatMap(id => {
      const d = path(this.shapes.territories.get(id)!.outline);
      return [svg('path', { d, fill: this.tiles.get(id)!.lit.getAttribute('fill')! }), svg('path', { d, stroke: '#ffb02e', 'stroke-width': 3.2 })];
    }));
    this.drawArrows();
    this.drawSigns();
  }

  // ── Where it lies ────────────────────────────────────────────────

  /**
   * Lies down in a part of the page. With `focus` it turns its eye to these
   * territories; with `lens` everything outside a circle in the box is dark.
   * In a tall box the oval grows towards a circle: bigger territories to touch.
   */
  place(box: Box, options: { focus?: readonly number[]; lens?: boolean; at?: 'once' } = {}): Promise<void> {
    const all = this.shapes.bounds;
    const seen = options.focus?.length ? boundsOf(options.focus.map(id => this.shapes.territories.get(id)!)) : all;
    const whole = !options.focus?.length;
    const round = Math.max(1, Math.min(1.32, (box.height / all.height) / (box.width / all.width)));
    let scaleX = Math.min(box.width / seen.width, box.height / (seen.height * round));
    // The three corners of the whole map would stick out of the lens
    if (whole && options.lens) scaleX *= 0.82;
    if (!whole) scaleX = Math.min(scaleX * 0.94, (options.lens ? 1.75 : box.width < 560 ? 2 : 1.5) * Math.max(box.width / all.width, box.height / (all.height * round)), 3.4);
    const scaleY = scaleX * round;
    const next: View = {
      scaleX, scaleY,
      x: box.x + box.width / 2 - (seen.x + seen.width / 2) * scaleX,
      y: box.y + box.height / 2 - (seen.y + seen.height / 2) * scaleY,
    };
    const eye = { x: box.x + box.width / 2, y: box.y + box.height / 2, radius: options.lens ? Math.min(box.width, box.height) / 2 : Math.hypot(innerWidth, innerHeight) * 1.2 };
    return this.glide(next, eye, options.at === 'once' || calm() || this.now.scaleX === 1 ? 0 : 650);
  }

  private glide(next: View, eye: { x: number; y: number; radius: number }, time: number): Promise<void> {
    const run = ++this.moving;
    const [start, startEye, began] = [this.now, this.lensNow, performance.now()];
    return new Promise(resolve => {
      const step = () => {
        if (run !== this.moving) return resolve();
        const t = time ? Math.min(1, (performance.now() - began) / time) : 1;
        const k = t * t * (3 - 2 * t);
        const mix = (a: number, b: number) => a + (b - a) * k;
        this.now = { x: mix(start.x, next.x), y: mix(start.y, next.y), scaleX: mix(start.scaleX, next.scaleX), scaleY: mix(start.scaleY, next.scaleY) };
        this.lensNow = { x: mix(startEye.x, eye.x), y: mix(startEye.y, eye.y), radius: mix(startEye.radius, eye.radius) };
        for (const layer of [this.ground, this.calls]) layer.setAttribute('transform', `translate(${this.now.x} ${this.now.y}) scale(${this.now.scaleX} ${this.now.scaleY})`);
        const { x, y, radius } = this.lensNow;
        const clip = t === 1 && radius > innerWidth ? '' : `circle(${radius}px at ${x}px ${y}px)`;
        for (const layer of this.element.children) (layer as SVGElement).style.clipPath = clip;
        this.drawArrows();
        this.drawSigns();
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      step();
    });
  }

  private onPage([x, y]: Point): [number, number] {
    return [this.now.x + x * this.now.scaleX, this.now.y + y * this.now.scaleY];
  }

  private room(id: number): number {
    return this.shapes.territories.get(id)!.room * Math.min(this.now.scaleX, this.now.scaleY);
  }

  // ── Signs on the territories ─────────────────────────────────────

  private drawSigns(): void {
    const blasts = [...this.signs.querySelectorAll('.blast')].map(b => b.parentNode!);
    this.signs.replaceChildren(...[...this.shapes.territories.values()].filter(shape => this.inSight(shape)).map(shape => this.sign(shape)), ...blasts.filter((b, i) => blasts.indexOf(b) === i));
    this.drawStorms();
  }

  private inSight({ centre }: TerritoryShape): boolean {
    const [x, y] = this.onPage(centre);
    return Math.hypot(x - this.lensNow.x, y - this.lensNow.y) < this.lensNow.radius;
  }

  private drawStorms(): void {
    while (this.weather.childElementCount > this.storms.size) this.weather.lastChild!.remove();
    while (this.weather.childElementCount < this.storms.size) this.weather.append(el('div', 'weather', [stormPicture()]));
    [...this.storms].forEach((id, i) => {
      const [x, y] = this.onPage(this.shapes.territories.get(id)!.centre), room = this.room(id);
      (this.weather.children[i] as HTMLElement).style.transform = `translate(${x}px, ${y - (this.labelled() ? room * 0.28 : 0)}px) scale(${room * 0.0175})`;
    });
  }

  private sign(shape: TerritoryShape): SVGGElement {
    const { id } = shape;
    const [x, y] = this.onPage(shape.centre);
    const room = this.room(id);
    const group = svg('g', { class: 'sign', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` });
    const capital = HOUSES.find(house => JUMP_POINT[house] === id);
    const army = this.armies.get(id);
    if (capital) {
      const size = room * 1.75;
      group.append(svg('image', { href: crest(capital), x: -size / 2, y: -size / 2 - (army ? room * 0.35 : 0), width: size, height: size }));
    }
    if (HOUSES.some(house => LAST_LINE[house].includes(id))) {
      group.append(chevrons(`translate(0 ${-room * 0.72})`));
    }
    if (army) {
      const size = Math.max(13, Math.min(24, room * 0.62));
      const token = armyToken(size);
      token.setAttribute('class', `army ${army === 'held' ? 'held' : ''} ${this.marks.moving === id ? 'moving' : ''}`);
      token.setAttribute('transform', `translate(0 ${capital ? room * 0.55 : this.labelled() ? -room * 0.18 : 0})`);
      group.append(token);
    }
    if (this.labelled() && !capital) {
      const lines = split(this.names.get(id) ?? ''), height = Math.max(11, Math.min(15, this.now.scaleX * 7));
      const top = army ? Math.min(24, room * 0.62) + height * 0.75 : this.storms.has(id) ? room * 0.78 : height * 0.36 - (lines.length - 1) * height * 0.55;
      lines.forEach((line, i) => {
        const text = svg('text', { y: top + i * height * 1.13, style: `font-size:${height.toFixed(1)}px` });
        text.textContent = line;
        group.append(text);
      });
    }
    return group;
  }

  /** Names only where all of them can be read */
  private labelled(): boolean {
    return Math.min(this.now.scaleX, this.now.scaleY) >= 1.2;
  }

  private drawArrows(): void {
    const { target = null, from = null, launch = [], attacker } = this.marks;
    this.arrows.replaceChildren();
    this.runningArrow.replaceChildren();
    if (target === null) return;
    const end = this.onPage(this.shapes.territories.get(target)!.centre);
    for (const id of new Set([...launch, ...(from === null ? [] : [from])])) {
      const start = this.onPage(this.shapes.territories.get(id)!.centre);
      const shape = arrowShape(start, end), colour = attacker ? HOUSE_TINT[attacker] : '#ffa632';
      if (id !== from) {
        this.arrows.append(svg('path', { d: shape, fill: 'rgba(0,0,0,.35)', stroke: colour, 'stroke-width': 1.3, opacity: 0.45 }));
        continue;
      }
      this.arrows.append(svg('path', { d: shape, fill: 'none', stroke: '#000', 'stroke-width': 8, opacity: 0.35 }), svg('path', { d: shape, fill: colour, stroke: '#fff0c0', 'stroke-width': 1.4 }));
      this.runningArrow.append(svg('path', { d: shape, fill: '#fff3cf', stroke: colour, 'stroke-width': 7, 'stroke-opacity': 0.4, 'fill-opacity': 0.75 }));
    }
  }

}

/** The signs of the map by themselves, to say what they mean. */
export type MapSign = 'storm' | 'army' | 'last-line';

export function mapSign(sign: MapSign): SVGSVGElement {
  const picture = sign === 'storm' ? stormPicture()
    : svg('svg', { viewBox: '-50 -50 100 100' }, sign === 'army' ? armyToken(44) : chevrons('translate(0 -25) scale(4.4)'));
  picture.setAttribute('class', 'map-sign');
  return picture;
}

/** The last line before a capital: a double chevron, as on a sergeant's sleeve. */
function chevrons(transform: string): SVGPathElement {
  return svg('path', { d: 'M-9 5l9 -5l9 5M-9 10l9 -5l9 5', transform, fill: 'none', stroke: '#ffd36b', 'stroke-width': 1.6 });
}

function boundsOf(shapes: TerritoryShape[]): Box {
  const points = shapes.flatMap(shape => shape.outline);
  const x = Math.min(...points.map(p => p[0])), y = Math.min(...points.map(p => p[1]));
  return { x, y, width: Math.max(...points.map(p => p[0])) - x, height: Math.max(...points.map(p => p[1])) - y };
}

function ellipse({ cx, cy, rx, ry }: { cx: number; cy: number; rx: number; ry: number }, part: number): string {
  const [a, b] = [rx * part, ry * part];
  return `M${cx - a} ${cy}A${a} ${b} 0 1 1 ${cx + a} ${cy}A${a} ${b} 0 1 1 ${cx - a} ${cy}Z`;
}

/** The sand of Arrakis in one colour, brighter in the middle of the map. */
async function ground(colour: string): Promise<string | null> {
  const image = await loadImage(texture('Arrakistexture'));
  if (!image) return null;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [908, 784];
  // In memory: a browser that draws in software would stand still for seconds to fetch it back
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.filter = 'grayscale(1) contrast(1.9) brightness(.92)';
  for (let x = 0; x < canvas.width; x += 392) for (let y = 0; y < canvas.height; y += 392) ctx.drawImage(image, x, y, 392, 392);
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'multiply';
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 0.55;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalAlpha = 1;
  const shade = ctx.createRadialGradient(462, 465, 120, 462, 465, 470);
  shade.addColorStop(0, 'rgba(255,255,255,.13)');
  shade.addColorStop(0.6, 'rgba(0,0,0,.05)');
  shade.addColorStop(1, 'rgba(0,0,0,.5)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return new Promise(resolve => canvas.toBlob(blob => resolve(blob && URL.createObjectURL(blob))));
}

function split(name: string): string[] {
  const words = name.split(/(?<=-)|\s+/);
  if (words.length < 3) return words;
  const middle = Math.ceil(words.length / 2);
  const join = (part: string[]) => part.join(' ').replace(/- /g, '-');
  return [join(words.slice(0, middle)), join(words.slice(middle))];
}

/** A whirl of sand, 100 pixels wide. */
function stormPicture(): SVGSVGElement {
  const picture = svg('svg', { viewBox: '-50 -50 100 100', fill: 'none', stroke: '#ffd98a', 'stroke-linecap': 'round' });
  for (let arm = 0; arm < 3; arm++) {
    const points = Array.from({ length: 26 }, (_, i) => {
      const t = i / 25, angle = arm * 2.094 + t * 4.4, away = 44 * (0.1 + t * 0.9);
      return `${(Math.cos(angle) * away).toFixed(1)} ${(Math.sin(angle) * away).toFixed(1)}`;
    });
    picture.append(svg('path', { d: `M${points.join('L')}`, 'stroke-width': 4.5, opacity: 0.9 }), svg('path', { d: `M${points.slice(4, 20).join('L')}`, 'stroke-width': 13, opacity: 0.25 }));
  }
  return picture;
}

/** Two soldiers on the march in a ring. */
function armyToken(size: number): SVGGElement {
  const soldier = 'M0-9.6a2.3 2.3 0 1 0 .01 0ZM-2.6-4.4h5.2l1.6 5-1.7.6-.9-2.6.3 4.4 1.9 6.6h-2.4L-.3 4.2-2.7 9.6h-2.4l2.5-7ZM-5.5-3.6l9.8 4.6-.5 1.1-9.8-4.6Z';
  const scale = size / 14;
  return svg('g', {},
    svg('circle', { r: size, fill: 'rgba(28,6,44,.82)', stroke: '#ffc9e4', 'stroke-width': 1.6 }),
    svg('circle', { r: size * 0.86, fill: 'none', stroke: '#ffc9e4', 'stroke-width': 0.6, opacity: 0.6 }),
    svg('path', { d: soldier, fill: '#c98bb4', transform: `translate(${3.6 * scale} ${-1.2 * scale}) scale(${scale * 0.92})` }),
    svg('path', { d: soldier, fill: '#ffe6f3', transform: `translate(${-3 * scale} ${0.9 * scale}) scale(${scale * 0.98})` }));
}

/** The outline of a curved arrow that grows wider towards its head. */
function arrowShape([ax, ay]: Point, [bx, by]: Point): string {
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const [dx, dy] = [(bx - ax) / length, (by - ay) / length];
  const bend = Math.min(46, length * 0.22) * (dx >= 0 ? -1 : 1);
  const [mx, my] = [(ax + bx) / 2 - dy * bend, (ay + by) / 2 + dx * bend];
  const thick = Math.max(4, Math.min(11, length * 0.05));
  const at = (t: number) => [(1 - t) ** 2 * ax + 2 * t * (1 - t) * mx + t * t * bx, (1 - t) ** 2 * ay + 2 * t * (1 - t) * my + t * t * by];
  const slope = (t: number) => {
    const x = 2 * (1 - t) * (mx - ax) + 2 * t * (bx - mx), y = 2 * (1 - t) * (my - ay) + 2 * t * (by - my), n = Math.hypot(x, y) || 1;
    return [x / n, y / n];
  };
  const [tail, neck, tip] = [0.12, Math.max(0.5, 0.9 - (thick * 3) / length), 0.92];
  const left: string[] = [], right: string[] = [];
  for (let i = 0; i <= 14; i++) {
    const t = tail + ((neck - tail) * i) / 14, [x, y] = at(t), [sx, sy] = slope(t), half = thick * (0.25 + 0.75 * (i / 14));
    left.push(`${x - sy * half} ${y + sx * half}`);
    right.unshift(`${x + sy * half} ${y - sx * half}`);
  }
  const [nx, ny] = at(neck), [sx, sy] = slope(neck), [tx, ty] = at(tip), wing = thick * 2.3;
  return `M${left.join('L')}L${nx - sy * wing} ${ny + sx * wing}L${tx} ${ty}L${nx + sy * wing} ${ny - sx * wing}L${right.join('L')}Z`;
}
