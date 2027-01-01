import { byFinger } from './hand';
import { el, shake } from './dom';

type Side = 'left' | 'right' | 'above';

/** The one tooltip of the interface: name first, then price, then why not. */
export class Tooltip {
  private node = document.getElementById('tooltip');
  private words = el('div');
  private foot: HTMLElement | null = null;
  /** Under a finger that rests on something, or left there by it; only then a phone shows it. */
  isHeld = false;
  /** The button that it explains */
  of: HTMLElement | null = null;

  constructor() { this.node?.replaceChildren(this.words); }

  /** Beside a point, or `above` it. `foot`: a button under the words, for a tip that stays. */
  show(html: string, x: number, y: number, side: Side = 'right', foot: HTMLElement | null = null): void {
    if (!this.node) return;
    if (this.words.innerHTML !== html) this.words.innerHTML = html;
    if (this.foot !== foot) {
      this.node.replaceChildren(this.words, ...(foot ? [foot] : []));
      this.foot = foot;
    }
    this.node.classList.toggle('held', this.isHeld);
    this.node.style.display = 'block';
    const { offsetWidth: w, offsetHeight: h } = this.node;
    const left = side === 'left' ? x - w - 14 : side === 'right' ? x + 16 : x;
    const top = side === 'above' ? y - h - 8 : y + 14;
    this.node.style.left = `${Math.max(6, Math.min(left, window.innerWidth - w - 6))}px`;
    this.node.style.top = `${Math.max(6, Math.min(top, window.innerHeight - h - 6))}px`;
  }

  /** `within`: only if the button that it explains is in there. */
  hide(within?: HTMLElement): void {
    if (within && !within.contains(this.of)) return;
    this.isHeld = false;
    this.of = null;
    if (this.node) this.node.style.display = 'none';
  }

  shake(): void { if (this.node) shake(this.node); }

  isOver(node: EventTarget | null): boolean { return this.node?.contains(node as Node | null) ?? false; }
}

/** The line that names the key. A phone has none. */
export const keyLine = (key: string | undefined): string => key && !byFinger() ? `<div class="row"><span>Key ${key}</span></div>` : '';

export const tooltip = { current: null as Tooltip | null, get(): Tooltip { return (this.current ??= new Tooltip()); } };

const HOLD = 420;

/** What a finger gets that stays on a button. Such a press does nothing else. */
export function whenHeld(node: HTMLElement, run: (at: PointerEvent) => void): void {
  let timer: ReturnType<typeof setTimeout> | undefined, down: PointerEvent | null = null, wasHeld = false;
  const ring = (): void => {
    clearTimeout(timer);
    if (!down) return;
    wasHeld = true;
    run(down);
    down = null;
  };
  node.addEventListener('pointerdown', (e) => {
    wasHeld = false;
    if (e.pointerType === 'mouse') return;
    down = e;
    timer = setTimeout(ring, HOLD);
  });
  node.addEventListener('pointerup', (e) => {
    // A busy page rings late: what counts is how long the finger was there
    if (down && e.timeStamp - down.timeStamp > HOLD) ring();
  });
  for (const over of ['pointerup', 'pointerleave', 'pointercancel']) node.addEventListener(over, () => { clearTimeout(timer); down = null; });
  node.addEventListener('contextmenu', (e) => e.preventDefault());
  node.addEventListener('click', (e) => { if (wasHeld) { wasHeld = false; e.stopImmediatePropagation(); } }, true);
}

/**
 * What a button is: shown under the mouse, and under a finger for as long as it stays. `column`: beside the whole column of
 * controls, so that it lies on none of them; a phone held upright has no column.
 */
export function explain(node: HTMLElement, html: () => string, side: 'left' | 'above' | 'column'): void {
  const show = ({ clientX, clientY }: PointerEvent): void => {
    const tip = tooltip.get(), column = document.getElementById('hud')!.getBoundingClientRect();
    tip.of = node;
    if (side === 'left') tip.show(html(), clientX, clientY, side);
    else if (side === 'column' && column.width > 0) tip.show(html(), column.left + 8, clientY - 24, 'left');
    else {
      // Over a button it covers none beside it, and over the panel not what the mission says there
      const { left } = node.getBoundingClientRect(), { top } = (node.closest('#lower') ?? node).getBoundingClientRect();
      tip.show(html(), left, top, 'above');
    }
  };
  node.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') show(e); });
  whenHeld(node, (at) => { tooltip.get().isHeld = true; show(at); });
  for (const over of ['pointerup', 'pointerleave', 'pointercancel']) node.addEventListener(over, () => tooltip.get().hide());
}
