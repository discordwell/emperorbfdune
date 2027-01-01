import type { ScreenRect } from './Picker';

/** The frame that is drawn while units are boxed in. */
export class SelectionBox {
  private readonly frame = document.createElement('div');

  constructor() {
    this.frame.className = 'drag-box';
    document.body.appendChild(this.frame);
  }

  rect(ax: number, ay: number, bx: number, by: number): ScreenRect {
    return { x1: Math.min(ax, bx), y1: Math.min(ay, by), x2: Math.max(ax, bx), y2: Math.max(ay, by) };
  }

  show(ax: number, ay: number, bx: number, by: number): void {
    const { x1, y1, x2, y2 } = this.rect(ax, ay, bx, by);
    Object.assign(this.frame.style, {
      display: 'block', left: `${x1}px`, top: `${y1}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px`,
    });
  }

  hide(): void { this.frame.style.display = 'none'; }
}
