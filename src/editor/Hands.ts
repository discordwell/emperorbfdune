import type { InputManager } from '../input/InputManager';

export interface Strokes {
  begin(x: number, y: number): void;
  draw(x: number, y: number): void;
  end(): void;
  /** It was no stroke: a second finger came down. */
  never(): void;
  /** The pointer moves and draws nothing. */
  hover(x: number, y: number): void;
}

interface Touch { x: number; y: number }

/** The left button or one finger draws. The other buttons and two fingers move the view, as in a battle. */
export class Hands {
  private readonly fingers = new Map<number, Touch>();
  private pan: Touch | null = null;
  private isDrawing = false;

  constructor(canvas: HTMLCanvasElement, private readonly view: InputManager, private readonly strokes: Strokes) {
    canvas.addEventListener('pointerdown', e => this.onDown(e));
    window.addEventListener('pointermove', e => this.onMove(e));
    for (const name of ['pointerup', 'pointercancel'] as const) window.addEventListener(name, e => this.onUp(e));
    window.addEventListener('blur', () => { this.letGo(); this.fingers.clear(); });
    window.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.view.wheel(e.deltaY, e.clientX, e.clientY); }, { passive: false });
    canvas.style.touchAction = 'none';
  }

  private onDown(e: PointerEvent): void {
    const at = { x: e.clientX, y: e.clientY };
    if (e.pointerType === 'touch') {
      this.fingers.set(e.pointerId, at);
      if (this.fingers.size > 1) { if (this.isDrawing) this.strokes.never(); this.isDrawing = false; return; }
    } else if (e.button !== 0) { this.letGo(); this.pan = at; return; }
    this.isDrawing = true;
    this.strokes.begin(at.x, at.y);
  }

  private onMove(e: PointerEvent): void {
    const at = { x: e.clientX, y: e.clientY }, before = this.fingers.get(e.pointerId);
    if (before && this.fingers.size > 1) {
      const [other] = [...this.fingers].filter(([id]) => id !== e.pointerId).map(([, finger]) => finger);
      const middle = (one: Touch): Touch => ({ x: (one.x + other.x) / 2, y: (one.y + other.y) / 2 }), far = (one: Touch): number => Math.max(20, Math.hypot(one.x - other.x, one.y - other.y));
      const from = middle(before), to = middle(at);
      this.view.drag(from.x, from.y, to.x, to.y);
      this.view.zoomAt(far(before) / far(at), to.x, to.y);
      this.fingers.set(e.pointerId, at);
      return;
    }
    if (before) this.fingers.set(e.pointerId, at);
    if (this.pan) { this.view.drag(this.pan.x, this.pan.y, at.x, at.y); this.pan = at; }
    else if (this.isDrawing) this.strokes.draw(at.x, at.y);
    else if (e.pointerType === 'mouse') this.strokes.hover(at.x, at.y);
  }

  private onUp(e: PointerEvent): void {
    this.fingers.delete(e.pointerId);
    this.letGo();
  }

  private letGo(): void {
    this.pan = null;
    if (this.isDrawing) this.strokes.end();
    this.isDrawing = false;
  }
}
