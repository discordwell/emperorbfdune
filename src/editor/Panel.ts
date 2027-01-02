import { glyph } from '../ui/glyphs';
import { el, setText } from '../ui/dom';
import { choice, menuButton } from '../ui/menuScreen';
import { paintMap } from '../ui/mapPicture';
import type { MapData } from '../config/MapLoader';
import { BRUSHES, TOOLS, type Tool } from './Drawing';

export interface PanelActions {
  choose(tool: Tool): void;
  brush(reach: number): void;
  rename(name: string): void;
  lookAt(x: number, z: number): void;
  undo(): void;
  redo(): void;
  openMaps(): void;
  back(): void;
  play(): void;
}

/** What the editor shows beside the map. */
export class Panel {
  readonly element: HTMLElement;
  private readonly name = el('input');
  private readonly canvas = el('canvas');
  private readonly places = el('div', 'places');
  private readonly note = el('p', 'editor-note');
  private readonly message = el('p', 'editor-message');
  private readonly kept = el('small', 'label');
  private readonly tools: HTMLElement;
  private readonly sizes: HTMLElement;
  private readonly undo: HTMLButtonElement;
  private readonly redo: HTMLButtonElement;
  private readonly start: HTMLButtonElement;

  constructor(private readonly actions: PanelActions, tool: Tool, reach: number) {
    this.name.type = 'text';
    this.name.maxLength = 40;
    this.name.setAttribute('aria-label', 'Name of the map');
    this.name.oninput = () => actions.rename(this.name.value.trim() || 'My map');
    this.name.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') this.name.blur(); };
    this.message.setAttribute('role', 'status');

    this.tools = choice(TOOLS.map(one => ({
      value: one, title: `${one.name} (${one.key}): ${one.note}`, label: [el('i', `ground ${one.name.toLowerCase().replace(' ', '-')}`), el('span', '', one.name), el('kbd', '', one.key)],
    })), tool, one => actions.choose(one));
    this.sizes = choice(BRUSHES.map((size, i) => {
      const dot = el('i', 'dot');
      dot.style.width = dot.style.height = `${5 + i * 4.5}px`;
      return { value: size, title: `Brush ${i + 1} of ${BRUSHES.length} (- and =)`, label: [dot] };
    }), reach, size => actions.brush(size));
    this.undo = menuButton('btn', 'Undo', () => actions.undo());
    this.redo = menuButton('btn', 'Redo', () => actions.redo());
    this.undo.title = 'Ctrl+Z';
    this.redo.title = 'Ctrl+Y';
    this.start = menuButton('btn go wide', 'Play', () => actions.play());

    this.places.append(this.canvas);
    this.places.onclick = e => {
      // The picture stands on its corner, as the view does
      const box = this.places.getBoundingClientRect(), { offsetWidth, offsetHeight } = this.places;
      const x = e.clientX - (box.left + box.right) / 2, y = e.clientY - (box.top + box.bottom) / 2;
      actions.lookAt(0.5 + (x + y) * Math.SQRT1_2 / offsetWidth, 0.5 + (y - x) * Math.SQRT1_2 / offsetHeight);
    };
    this.element = el('aside', 'glass editor', [
      el('div', 'editor-row', [menuButton('btn', glyph('menu', 18), () => actions.back()), menuButton('btn', 'Maps', () => actions.openMaps()), this.undo, this.redo]),
      this.name,
      el('div', 'editor-map', [this.places, this.kept]),
      this.tools,
      el('div', 'editor-row', [el('span', 'label', 'Brush'), this.sizes]),
      this.note,
      this.message, this.start,
    ]);
    this.element.querySelector('button')!.setAttribute('aria-label', 'Main menu');
  }

  showTool(tool: Tool): void { mark(this.tools, TOOLS.indexOf(tool)); setText(this.note, tool.note); this.sizes.classList.toggle('off', tool.work === 'place'); }
  showBrush(reach: number): void { mark(this.sizes, BRUSHES.indexOf(reach)); }
  showName(name: string): void { if (document.activeElement !== this.name) this.name.value = name; }
  showKept(text: string, isBad = false): void { setText(this.kept, text); this.kept.classList.toggle('bad', isBad); }

  showMap(map: MapData, starts: number[][]): void {
    paintMap(this.canvas, map);
    this.places.style.aspectRatio = `${map.width} / ${map.height}`;
    this.places.replaceChildren(this.canvas, ...starts.map(([x, z], i) => {
      const node = el('b', 'place', String(i + 1));
      node.style.left = `${(x + 0.5) / map.width * 100}%`;
      node.style.top = `${(z + 0.5) / map.height * 100}%`;
      return node;
    }));
  }

  /** `missing` keeps the battle from beginning, `lacks` only says so. */
  showState(missing: string, lacks: string, canUndo: boolean, canRedo: boolean): void {
    setText(this.message, missing || lacks);
    this.message.classList.toggle('bad', missing !== '');
    this.start.disabled = missing !== '';
    this.undo.disabled = !canUndo;
    this.redo.disabled = !canRedo;
  }
}

function mark(row: HTMLElement, chosen: number): void {
  [...row.children].forEach((node, i) => { node.classList.toggle('on', i === chosen); node.setAttribute('aria-pressed', String(i === chosen)); });
}
