import './editor.css';
import * as THREE from 'three';
import { mapDataOf, packMap, unpackMap, whatMapLacks, whatMapNeeds, type Sheet } from '../config/DrawnMap';
import { editorAddress, keepMap, ownMap, ownMaps } from '../config/ownMaps';
import { skirmishAddress, trialOf } from '../config/skirmish';
import { ARROWS, InputManager } from '../input/InputManager';
import { GroundRing } from '../rendering/GroundRing';
import { SceneManager } from '../rendering/SceneManager';
import { TerrainRenderer } from '../rendering/TerrainRenderer';
import { el, setHouseTint } from '../ui/dom';
import { byFinger } from '../ui/hand';
import { topPage } from '../ui/menuScreen';
import { TILE_SIZE, USUAL_DISTANCE } from '../utils/MathUtils';
import { BRUSHES, Drawing, TOOLS, type Point, type Tool } from './Drawing';
import { Panel } from './Panel';
import { firstSheet, showMaps } from './MapsPage';
import { Hands } from './Hands';

/** The view goes with the arrows, as in a battle, and with these as well: no tool has them. */
const WAYS = { ...ARROWS, w: ARROWS.arrowup, a: ARROWS.arrowleft, s: ARROWS.arrowdown, d: ARROWS.arrowright };
/** ms from the last stroke until the browser keeps the map */
const KEEP_AFTER = 400;
/** While the hand draws, the ground is drawn anew for at most this part of the time. */
const SHARE = 0.4;
/** Who draws looks from higher up than who fights. */
const FARTHER = 1.6;

/** A page of its own: the player draws a map, the browser keeps it, and Play begins a battle on it. */
export async function openEditor(id: string | null): Promise<void> {
  document.getElementById('loading-screen')?.remove();
  document.getElementById('ui-overlay')!.style.display = 'none';
  setHouseTint('');
  const kept = id ? ownMap(id) : ownMaps().at(-1);
  const editor = new Editor(kept ? unpackMap(kept) : firstSheet());
  await editor.drawGround();
  editor.run();
}

class Editor {
  private readonly scene = new SceneManager();
  private readonly terrain = new TerrainRenderer(this.scene);
  private readonly view = new InputManager(this.scene, { placeAt: (x, y) => this.scene.screenToWorld(x, y) }, WAYS);
  private readonly ring = new GroundRing(this.scene.scene, (x, z) => this.terrain.getHeightAt(x, z), 0xffe2b0);
  private readonly starts = el('div', 'editor-starts');
  private readonly panel: Panel;
  private drawing: Drawing;
  private tool: Tool = TOOLS[0];
  private reach = BRUSHES[3];
  /** The end of the stroke so far; null while nothing is drawn */
  private stroke: Point | null = null;
  private isChanged = false;
  private drawnAt = 0;
  private cost = 0;
  private keeping = 0;
  private isUnkept = false;

  constructor(sheet: Sheet) {
    this.drawing = new Drawing(sheet);
    this.panel = new Panel({
      choose: tool => this.choose(tool), brush: reach => { this.reach = reach; },
      rename: name => { this.drawing.sheet.name = name; this.keepSoon(); },
      lookAt: (x, z) => this.scene.panTo(x * this.drawing.sheet.width * TILE_SIZE, z * this.drawing.sheet.height * TILE_SIZE),
      undo: () => this.turn(() => this.drawing.undo()), redo: () => this.turn(() => this.drawing.redo()),
      openMaps: () => { this.keep(); showMaps(packMap(this.drawing.sheet), next => this.open(next)); },
      back: () => this.leave('/'), play: () => this.play(),
    }, this.tool, this.reach);
    document.body.append(this.starts, this.panel.element);
    this.scene.setGround((x, z) => this.terrain.getHeightAt(x, z));
    this.choose(this.tool);
    this.show();
    new Hands(this.scene.canvas, this.view, {
      begin: (x, y) => this.begin(x, y), draw: (x, y) => this.draw(x, y), end: () => this.end(), never: () => { this.end(); this.turn(() => this.drawing.undo()); },
      hover: (x, y) => this.hover(x, y),
    });
    window.addEventListener('keydown', e => this.onKey(e));
    window.addEventListener('pagehide', () => this.keep());
    window.addEventListener('beforeunload', e => { this.keep(); if (this.isUnkept) e.preventDefault(); });
  }

  run(): void {
    let before = performance.now();
    const picture = (now: number): void => {
      requestAnimationFrame(picture);
      const seconds = Math.min(0.5, (now - before) / 1000);
      before = now;
      if (topPage() === undefined) this.view.render(0, seconds);
      if (this.stroke && typeof this.tool.work === 'string' && this.tool.work !== 'place') {
        this.drawing.shape(this.tool.work, this.stroke, this.reach, seconds);
        this.isChanged = true;
      }
      if (this.isChanged && (!this.stroke || now - this.drawnAt > this.cost / SHARE)) void this.drawGround();
      this.scene.render(0);
      this.placeStarts();
    };
    requestAnimationFrame(picture);
  }

  // --- The map ----------------------------------------------------------------------

  private open(sheet: Sheet): void {
    this.keep();
    this.drawing = new Drawing(sheet);
    this.show();
    void this.drawGround();
    // Out of a file, or a copy. A map on which nothing is yet is none
    if (sheet.places.length > 0 && !ownMap(sheet.id)) this.keepSoon();
  }

  /** A map that was not on the table before. */
  private show(): void {
    const { name, width, height, places } = this.drawing.sheet, [x, z] = places[0] ?? [width / 2, height / 2];
    history.replaceState(history.state, '', editorAddress(this.drawing.sheet.id));
    this.scene.setMapBounds(width * TILE_SIZE, height * TILE_SIZE);
    this.scene.straighten();
    this.scene.setZoom(USUAL_DISTANCE * FARTHER);
    this.scene.snapTo(x * TILE_SIZE, z * TILE_SIZE);
    this.panel.showName(name);
    this.panel.showKept('');
  }

  async drawGround(): Promise<void> {
    const { sheet } = this.drawing, map = mapDataOf(sheet);
    const from = performance.now();
    this.isChanged = false;
    this.terrain.loadFromMapData(map);
    await this.terrain.layGround();
    this.panel.showMap(map, sheet.places);
    this.tellState();
    this.drawnAt = performance.now();
    this.cost = this.drawnAt - from;
  }

  private tellState(): void {
    const { sheet, canUndo, canRedo } = this.drawing;
    this.panel.showState(whatMapNeeds(sheet), whatMapLacks(sheet), canUndo, canRedo);
  }

  private changed(): void {
    this.isChanged = true;
    this.keepSoon();
  }

  private turn(step: () => void): void { step(); this.changed(); }

  private keepSoon(): void {
    clearTimeout(this.keeping);
    this.isUnkept = true;
    this.keeping = window.setTimeout(() => this.keep(), KEEP_AFTER);
  }

  /** The browser has it from now on, without being asked. */
  private keep(): void {
    clearTimeout(this.keeping);
    if (!this.isUnkept) return;
    try {
      keepMap(packMap(this.drawing.sheet));
      this.isUnkept = false;
      this.panel.showKept('Saved');
    } catch (error) {
      console.error('The map cannot be kept:', error);
      this.panel.showKept('No room here: save it as a file', true);
    }
  }

  private play(): void {
    if (whatMapNeeds(this.drawing.sheet)) return;
    this.isUnkept = true; // also a map at which nobody has drawn today
    this.keep();
    this.leave(skirmishAddress(trialOf(packMap(this.drawing.sheet))));
  }

  private leave(address: string): void {
    this.keep();
    if (!this.isUnkept) window.location.href = address;
  }

  // --- The hand ---------------------------------------------------------------------

  private choose(tool: Tool): void {
    this.end();
    this.tool = tool;
    this.panel.showTool(tool);
    this.ring.hide();
  }

  private tileAt(x: number, y: number): Point | null {
    const at = this.scene.screenToWorld(x, y);
    return at && { x: at.x / TILE_SIZE, z: at.z / TILE_SIZE };
  }

  private begin(x: number, y: number): void {
    (document.activeElement as HTMLElement | null)?.blur();
    const at = this.tileAt(x, y), { work } = this.tool, { width, height } = this.drawing.sheet;
    if (!at) return;
    if (work === 'place') {
      if (at.x < 0 || at.z < 0 || at.x >= width || at.z >= height) return;
      const why = this.drawing.addPlace(at);
      if (why) this.panel.showState(why, '', this.drawing.canUndo, this.drawing.canRedo); else this.changed();
      return;
    }
    this.drawing.begin();
    this.stroke = at;
    this.draw(x, y);
  }

  private draw(x: number, y: number): void {
    this.hover(x, y);
    const at = this.tileAt(x, y), { work } = this.tool;
    if (!this.stroke || !at) return;
    if (typeof work === 'number') this.drawing.lay(work, this.stroke, at, this.reach);
    this.stroke = at;
    this.changed();
  }

  private end(): void {
    if (!this.stroke) return;
    this.stroke = null;
    if (byFinger()) this.ring.hide();
    this.changed();
  }

  private hover(x: number, y: number): void {
    const at = this.tool.work === 'place' ? null : this.tileAt(x, y);
    if (at) this.ring.show(at.x * TILE_SIZE, at.z * TILE_SIZE, this.reach * TILE_SIZE, 6); else this.ring.hide();
  }

  private onKey(e: KeyboardEvent): void {
    if (topPage() !== undefined || (e.target instanceof HTMLInputElement && e.target.type === 'text') || e.altKey) return;
    const key = e.key.toLowerCase(), isCtrl = e.ctrlKey || e.metaKey;
    const tool = TOOLS.find(one => one.key.toLowerCase() === key), size = BRUSHES.indexOf(this.reach) + (key === '-' ? -1 : key === '=' || key === '+' ? 1 : 0);
    if (isCtrl && (key === 'z' || key === 'y')) this.turn(() => { if (key === 'y' || e.shiftKey) this.drawing.redo(); else this.drawing.undo(); });
    else if (isCtrl) return;
    else if (tool) this.choose(tool);
    else if (BRUSHES[size] !== this.reach && BRUSHES[size]) this.panel.showBrush(this.reach = BRUSHES[size]);
    else return;
    e.preventDefault();
  }

  // --- The starts -------------------------------------------------------------------

  /** Their numbers stand over the ground and are buttons while the tool for them is in the hand. */
  private placeStarts(): void {
    const { places } = this.drawing.sheet;
    while (this.starts.childElementCount > places.length) this.starts.lastElementChild!.remove();
    while (this.starts.childElementCount < places.length) {
      const index = this.starts.childElementCount, node = el('button', 'place', String(index + 1));
      node.setAttribute('aria-label', `Take start ${index + 1} away`);
      node.onclick = () => this.turn(() => this.drawing.removePlace(index));
      this.starts.append(node);
    }
    this.starts.classList.toggle('in-hand', this.tool.work === 'place');
    places.forEach(([tx, tz], i) => {
      const x = (tx + 0.5) * TILE_SIZE, z = (tz + 0.5) * TILE_SIZE, at = new THREE.Vector3(x, this.terrain.getHeightAt(x, z) + 2, z).project(this.scene.camera), node = this.starts.children[i] as HTMLElement;
      node.hidden = at.z > 1;
      node.style.left = `${(at.x + 1) / 2 * innerWidth}px`;
      node.style.top = `${(1 - at.y) / 2 * innerHeight}px`;
    });
  }
}
