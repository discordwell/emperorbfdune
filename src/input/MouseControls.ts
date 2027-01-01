import type { BuildingPlacement } from './BuildingPlacement';
import type { CommandManager, Held } from './CommandManager';
import { CURSORS, type Cursor } from './Cursors';
import type { InputManager } from './InputManager';
import type { Picker } from './Picker';
import type { SelectionManager } from './SelectionManager';
import type { Hover } from '../ui/Hover';
import { SelectionBox } from './SelectionBox';

/** Pixels that a hand moves while it only clicks */
const STEADY = 6;
/** A right click may be hasty and slip; only after this many ms it becomes a drag. */
const SLIP_TIME = 180;
/** ms between the two halves of a double click */
const TWICE = 400;
const CURSOR_EVERY = 60;
/** What a click on one's own can mean besides choosing it */
const FOR_OWN: Cursor[] = ['enter', 'repair', 'deploy', 'guard', 'forceFire'];

const heldIn = (e: MouseEvent): Held => ({ shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, alt: e.altKey });

/** Left selects, right orders. Listens on the picture of the map only, so that a click on a panel stays there. */
export class MouseControls {
  private left: { x: number; y: number; boxing: boolean; onNews?: boolean } | null = null;
  private right: { x: number; y: number; time: number; dragging: boolean } | null = null;
  private at: { x: number; y: number; held: Held } | null = null;
  private dragging = false;
  private cursorTime = 0;
  private chosenAt = -TWICE;
  private readonly box = new SelectionBox();

  constructor(
    private canvas: HTMLCanvasElement,
    private selection: SelectionManager,
    private command: CommandManager,
    private picker: Picker,
    private camera: InputManager,
    private placement: BuildingPlacement,
    private tip: Hover,
  ) {
    canvas.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointerdown', this.onNews, true);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('dblclick', this.onDouble);
    window.addEventListener('blur', () => this.letGo());
    // Over the panel of the chosen, too, which has nothing to roll but what was said before
    for (const node of [canvas, document.getElementById('lower')!, document.getElementById('feed')!]) node.addEventListener('wheel', e => {
      if ((e.target as HTMLElement).closest('.report-history')) return;
      e.preventDefault();
      this.camera.wheel(e.deltaY, e.clientX, e.clientY);
    }, { passive: false });
    window.addEventListener('contextmenu', e => e.preventDefault());
    canvas.addEventListener('pointerleave', e => {
      this.at = null;
      this.placement.point(null);
      this.tip.hide();
      if (e.pointerType !== 'touch') this.command.pointAt(null);
    });
  }

  /** Once a frame: what lies under a pointer that rests may have changed. */
  render(): void {
    const now = performance.now();
    if (now - this.cursorTime < CURSOR_EVERY) return;
    this.cursorTime = now;
    const cursor = this.cursor();
    if (this.canvas.style.cursor !== CURSORS[cursor]) this.canvas.style.cursor = CURSORS[cursor];
  }

  private cursor(): Cursor {
    const edge = this.camera.edgeCursor();
    if (edge || !this.at || this.dragging || this.left?.boxing) {
      this.tip.hide();
      return edge ?? 'normal';
    }
    const { x, y, held } = this.at;
    if (this.placement.isActive()) {
      const isOver = this.isForUnit(x, y);
      this.placement.yieldToUnit(isOver);
      const hand = this.placement.describe()!;
      this.tip.ofHand(hand, x, y);
      return isOver ? 'select' : hand.problem ? 'cantMove' : 'place';
    }
    this.command.pointOver(x, y);
    const under = this.picker.at(x, y);
    const intent = this.command.intentAt(x, y, held, under);
    this.tip.over(under, x, y, intent);
    if (!this.command.isEnabled()) return 'normal';
    // Left selects what is under the pointer, unless an order waits for its click
    if (!this.command.getMode() && this.selection.canSelect(under) && !FOR_OWN.includes(intent.cursor)) return 'select';
    return intent.cursor;
  }

  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') {
      this.at = null;
      this.placement.point(null);
      return;
    }
    this.canvas.setPointerCapture(e.pointerId);
    this.tip.hide();
    if (e.button === 1) e.preventDefault();
    // Further buttons come as moves while one is held
    if (e.button === 0) this.leftDown(e);
    if (e.button === 2) this.right = { x: e.clientX, y: e.clientY, time: e.timeStamp, dragging: false };
  };

  /** The news stand where people begin to draw a box. Only a press without a way belongs to a line of them. */
  private onNews = (e: PointerEvent): void => {
    if (e.pointerType === 'touch' || e.button !== 0 || !(e.target as Element).closest?.('#feed')) return;
    if (!this.placement.isActive() && !this.command.getMode() && this.selection.isEnabled()) this.left = { x: e.clientX, y: e.clientY, boxing: false, onNews: true };
  };

  private leftDown(e: PointerEvent): void {
    if (this.placement.isActive()) {
      if (this.placement.describe()!.line !== null || !this.isForUnit(e.clientX, e.clientY)) {
        this.placement.press(e.clientX, e.clientY);
        return;
      }
      this.placement.layAside();
    }
    if (this.command.getMode()) this.command.carryOut(this.command.intentAt(e.clientX, e.clientY, heldIn(e)), heldIn(e));
    else if (this.selection.isEnabled()) this.left = { x: e.clientX, y: e.clientY, boxing: false };
  }

  /** With a building in hand a click is for the unit under it only where the building cannot stand: units on a good site make room. */
  private isForUnit(x: number, y: number): boolean { return this.isOwnUnit(x, y) && !this.placement.fitsUnder(x, y); }

  private isOwnUnit(x: number, y: number): boolean {
    const under = this.picker.at(x, y, 0);
    return this.selection.canSelect(under) && this.command.commands.unitDef(under) !== null;
  }

  private onMove = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    const from = this.at ?? { x: e.clientX, y: e.clientY };
    this.at = e.target === this.canvas ? { x: e.clientX, y: e.clientY, held: heldIn(e) } : null;
    this.placement.point(this.at);
    if (this.at) this.command.pointOver(e.clientX, e.clientY);
    const both = (e.buttons & 3) === 3;
    if (both) {
      this.left = null;
      this.box.hide();
      this.right = null;
    }
    this.dragging = both || (e.buttons & 4) !== 0;
    if (both || ((e.buttons & 4) && e.shiftKey)) this.camera.turn((e.clientX - from.x) * 0.006, (e.clientY - from.y) * 0.004);
    else if (e.buttons & 4) this.camera.drag(from.x, from.y, e.clientX, e.clientY);
    if (this.left && (this.left.boxing || Math.hypot(e.clientX - this.left.x, e.clientY - this.left.y) > STEADY)) {
      this.left.boxing = true;
      this.box.show(this.left.x, this.left.y, e.clientX, e.clientY);
    }
    if (this.right) {
      const far = Math.hypot(e.clientX - this.right.x, e.clientY - this.right.y);
      if (!this.right.dragging && far > STEADY && e.timeStamp - this.right.time > SLIP_TIME) this.right.dragging = true;
      if (this.right.dragging) {
        this.dragging = true;
        this.camera.drag(from.x, from.y, e.clientX, e.clientY);
      }
    }
  };

  private onUp = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    const { left, right } = this;
    this.letGo();
    if (this.placement.isActive() && !right) this.placement.release(e.clientX, e.clientY);
    if (left) this.selectWith(left, e);
    if (right && !right.dragging) this.rightClick(e);
  };

  private selectWith(left: { x: number; y: number; boxing: boolean; onNews?: boolean }, e: PointerEvent): void {
    if (left.onNews && !left.boxing) return;
    const { shift, ctrl } = heldIn(e);
    if (left.boxing) {
      const found = this.picker.inside(this.box.rect(left.x, left.y, e.clientX, e.clientY), this.command.player);
      if (shift) this.selection.toggle(found);
      else this.selection.select(found);
      return;
    }
    const under = this.picker.at(e.clientX, e.clientY);
    if (this.command.leftOrders && this.orderWithLeft(under, e)) return;
    if (!this.selection.canSelect(under)) {
      if (!shift) this.selection.clear();
      return;
    }
    this.chosenAt = e.timeStamp;
    if (ctrl) this.selection.selectKind([under], false);
    else if (shift) this.selection.toggle([under]);
    else this.selection.select([under]);
  }

  private onDouble = (e: MouseEvent): void => {
    const under = this.picker.at(e.clientX, e.clientY);
    if (!this.command.getMode() && this.selection.canSelect(under)) this.selection.selectKind([under], heldIn(e).ctrl === true, e.shiftKey);
  };

  /** A click on one's own units chooses them, unless they can be boarded or are to be used. */
  private orderWithLeft(under: number | null, e: PointerEvent): boolean {
    const intent = this.command.intentAt(e.clientX, e.clientY, heldIn(e), under);
    // A double click wants all of its kind, and not that the first one deploys
    if (intent.cursor === 'deploy' && e.timeStamp - this.chosenAt < TWICE) return true;
    if (intent.orders.length === 0 || (this.selection.canSelect(under) && !FOR_OWN.includes(intent.cursor))) return false;
    return this.command.carryOut(intent, heldIn(e));
  }

  private rightClick(e: PointerEvent): void {
    if (this.placement.isActive()) this.placement.back();
    else if (this.command.getMode()) this.command.setMode(null);
    else if (this.command.leftOrders) this.selection.clear();
    else if (e.target === this.canvas) this.command.carryOut(this.command.intentAt(e.clientX, e.clientY, heldIn(e)), heldIn(e));
  }

  private letGo(): void {
    this.left = null;
    this.right = null;
    this.dragging = false;
    this.box.hide();
  }
}
