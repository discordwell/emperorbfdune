import type { BuildingPlacement } from './BuildingPlacement';
import type { CommandManager } from './CommandManager';
import type { InputManager } from './InputManager';
import type { Intent } from './Intent';
import type { Picker } from './Picker';
import { SelectionBox } from './SelectionBox';
import type { SelectionManager } from './SelectionManager';

interface Finger { x: number; y: number }

/** Pixels that a finger rolls while it only taps */
const STEADY = 12;
/** ms until a resting finger draws a box */
const HOLD = 330;
const TWICE = 330;
/** ms in which a second tap on what is one's own, to which the army was sent, chooses it after all */
const AGAIN = 1800;
/** So many fighters in hand are an army, and a tap on one of one's own units sends them there. Fewer are one's choice of whom to lead, and the tap chooses. */
const ARMY = 5;
/** Lines of text over the map */
const LINES = '#feed, .report-now';
/** Pixels around a unit that still hit it */
const SLACK = 18;
/** Two fingers must turn so far (radians) before the map turns, and farther while they zoom: fingers that spread always twist a little as well. */
const TURN_FROM = 0.25, TURN_ZOOMING = 0.7;
/** After a push the map goes on for the way that the finger made in so many seconds */
const SWING = 0.085;

/** No mouse events after a touch here, and no fling of the browser's own, which would swallow a tap on a button just after a swipe */
export function keepTouches(element: HTMLElement): void {
  for (const type of ['touchmove', 'touchend'] as const) element.addEventListener(type, e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}

/**
 * One finger: tap chooses or orders, drag moves the map, hold and drag boxes units in.
 * Two fingers: zoom, turn and move the map.
 */
export class TouchControls {
  private fingers = new Map<number, Finger>();
  private doing: 'nothing' | 'press' | 'pan' | 'box' | 'pinch' | 'carry' = 'nothing';
  /** The first finger came down on a line of text: a push moves the map, and a tap is for the line */
  private isOnLine = false;
  private start: Finger & { time: number } = { x: 0, y: 0, time: 0 };
  private hold: ReturnType<typeof setTimeout> | undefined;
  private swing = { x: 0, y: 0, time: 0 };
  /** Since two fingers are down: how far they turned, how far they spread (as a logarithm), and whether the map turns with them */
  private turned = 0;
  private spread = 0;
  private isTurning = false;
  private lastTap = { eid: -1, time: 0, x: 0, y: 0 };
  /** What the player was told of the second tap: for a building, for a unit */
  private readonly told = new Set<'building' | 'unit'>();
  private readonly box = new SelectionBox();

  constructor(
    canvas: HTMLCanvasElement,
    private selection: SelectionManager,
    private command: CommandManager,
    private picker: Picker,
    private camera: InputManager,
    private placement: BuildingPlacement,
  ) {
    canvas.addEventListener('pointerdown', e => this.onDown(e, false));
    // The mentat speaks over a third of a phone's width, and a push that began on his words moved nothing
    const overlay = document.getElementById('ui-overlay')!;
    overlay.addEventListener('pointerdown', e => { if ((e.target as Element).closest(LINES)) this.onDown(e, true); });
    for (const element of [canvas, overlay]) {
      element.addEventListener('pointermove', this.onMove);
      element.addEventListener('pointerup', this.onUp);
      element.addEventListener('pointercancel', this.onUp);
    }
    keepTouches(canvas);
  }

  /** The map swings on a little after a push. */
  render(_alpha: number, seconds: number): void {
    const { x, y } = this.swing;
    if (this.fingers.size > 0 || Math.hypot(x, y) < 20) return;
    const cx = innerWidth / 2, cy = innerHeight / 2;
    this.camera.drag(cx, cy, cx + x * seconds, cy + y * seconds);
    const left = Math.exp(-seconds / SWING);
    this.swing.x *= left;
    this.swing.y *= left;
  }

  private onDown(e: PointerEvent, isOnLine: boolean): void {
    if (e.pointerType !== 'touch') return;
    if (this.fingers.size === 0) this.isOnLine = isOnLine;
    this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    clearTimeout(this.hold);
    this.swing = { x: 0, y: 0, time: e.timeStamp };
    if (this.fingers.size === 2) {
      this.doing = 'pinch';
      this.turned = this.spread = 0;
      this.isTurning = false;
      this.box.hide();
      return;
    }
    if (this.fingers.size > 2) return;
    this.doing = 'press';
    this.start = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    // Moves are handed over once a picture: wait for the next one, or a slow picture turns a swipe into a box
    const { start } = this;
    this.hold = setTimeout(() => requestAnimationFrame(() => { if (this.start === start) this.onHold(); }), HOLD);
  }

  private onHold(): void {
    if (this.doing !== 'press' || this.isOnLine || this.placement.isActive() || this.command.getMode() || !this.selection.isEnabled()) return;
    this.doing = 'box';
    navigator.vibrate?.(12);
    this.box.show(this.start.x - STEADY, this.start.y - STEADY, this.start.x + STEADY, this.start.y + STEADY);
  }

  private onMove = (e: PointerEvent): void => {
    const finger = this.fingers.get(e.pointerId);
    if (!finger) return;
    const before = { ...finger }, others = [...this.fingers].filter(([id]) => id !== e.pointerId);
    finger.x = e.clientX;
    finger.y = e.clientY;
    if (this.doing === 'press' && Math.hypot(finger.x - this.start.x, finger.y - this.start.y) > STEADY) {
      clearTimeout(this.hold);
      // A slow picture may have kept the timer from ringing: what counts is how long the finger had rested when it moved
      if ((e.getCoalescedEvents()[0] ?? e).timeStamp - this.start.time > HOLD) this.onHold();
    }
    if (this.doing === 'press' && Math.hypot(finger.x - this.start.x, finger.y - this.start.y) > STEADY) {
      this.doing = this.placement.grab(this.start.x, this.start.y) ? 'carry' : 'pan';
      this.camera.drag(this.start.x, this.start.y, before.x, before.y);
    }
    if (this.doing === 'pan') this.pan(before, finger, e.timeStamp);
    else if (this.doing === 'carry') this.placement.move(finger.x, finger.y);
    else if (this.doing === 'box') this.box.show(this.start.x, this.start.y, finger.x, finger.y);
    else if (this.doing === 'pinch' && others.length === 1) this.pinch(before, finger, others[0][1]);
  };

  private pan(from: Finger, to: Finger, time: number): void {
    this.camera.drag(from.x, from.y, to.x, to.y);
    const seconds = Math.max(0.004, (time - this.swing.time) / 1000);
    const mix = Math.min(1, seconds / 0.06);
    this.swing = {
      x: this.swing.x * (1 - mix) + (to.x - from.x) / seconds * mix,
      y: this.swing.y * (1 - mix) + (to.y - from.y) / seconds * mix,
      time,
    };
  }

  private pinch(from: Finger, to: Finger, still: Finger): void {
    const middle = { x: (to.x + still.x) / 2, y: (to.y + still.y) / 2 };
    this.camera.drag((from.x + still.x) / 2, (from.y + still.y) / 2, middle.x, middle.y);
    const wide = Math.hypot(from.x - still.x, from.y - still.y), now = Math.hypot(to.x - still.x, to.y - still.y);
    if (now > 10) {
      this.camera.zoomAt(wide / now, middle.x, middle.y);
      this.spread += Math.log(now / Math.max(10, wide));
    }
    let angle = Math.atan2(to.y - still.y, to.x - still.x) - Math.atan2(from.y - still.y, from.x - still.x);
    angle = Math.atan2(Math.sin(angle), Math.cos(angle));
    this.turned += angle;
    this.isTurning ||= Math.abs(this.turned) > Math.min(TURN_ZOOMING, TURN_FROM + Math.abs(this.spread));
    if (this.isTurning) this.camera.turn(angle); // the map goes with the fingers
  }

  private onUp = (e: PointerEvent): void => {
    if (!this.fingers.delete(e.pointerId)) return;
    clearTimeout(this.hold);
    if (this.isTurning) this.camera.settleTurn();
    this.isTurning = false;
    if (this.fingers.size > 0) { // the finger that stays moves the map on
      this.doing = this.fingers.size === 1 ? 'pan' : 'pinch';
      return;
    }
    const { doing } = this;
    this.doing = 'nothing';
    this.box.hide();
    if (e.type === 'pointercancel') return;
    if (doing === 'press' && !this.isOnLine) this.tap(e.clientX, e.clientY, e.timeStamp);
    else if (doing === 'box') this.boxed(e.clientX, e.clientY);
    this.placement.letGo();
    // A finger that rested before it was lifted did not push, and the place for a building should not slip away
    if (e.timeStamp - this.swing.time > 60 || this.placement.isActive()) this.swing = { x: 0, y: 0, time: 0 };
  };

  private boxed(x: number, y: number): void {
    if (Math.hypot(x - this.start.x, y - this.start.y) > STEADY) {
      this.selection.selectBox(this.picker.inside(this.box.rect(this.start.x, this.start.y, x, y), this.command.player));
      return;
    }
    const under = this.picker.at(x, y, SLACK);
    if (this.selection.canSelect(under)) this.selection.toggle([under]);
  }

  /**
   * An enemy whom the chosen ones can shoot at goes before one's own man who stands there: a tap on a windtrap let an army of
   * forty-three go and took the one man before it, and the next order went to him alone.
   */
  private under(x: number, y: number): number | null {
    const under = this.picker.at(x, y, SLACK), { commands, player } = this.command;
    if (!this.selection.canSelect(under)) return under;
    const foe = this.picker.at(x, y, 0, eid => commands.relationOf(player, eid) === 'enemy');
    return foe !== null && this.selection.getSelectedEntities().some(eid => commands.unitDef(eid) && commands.canAttack(eid, foe)) ? foe : under;
  }

  /**
   * Whoever has an army in hand and taps into his base calls it home, also where a building stands under the finger: it was let go
   * without a word, and stayed out on the sand. Nor does it end at a man who walks where it shall go.
   */
  private isSentTo(own: number, { cursor }: Intent): boolean {
    const { commands } = this.command, fighters = this.selection.getSelectedEntities().filter(eid => commands.unitDef(eid) && commands.isArmed(eid)).length;
    return commands.buildingDef(own) ? cursor === 'repair' || fighters > 0 : fighters >= ARMY;
  }

  /** ms since the last tap on this. In a crowd on the march somebody else stands under the finger by then: the place counts. */
  private sinceTapOn(own: number, x: number, y: number, time: number): number {
    const { lastTap: last, command: { commands } } = this, isThere = !commands.buildingDef(own) && Math.hypot(x - last.x, y - last.y) < SLACK;
    return last.eid === own || (last.eid >= 0 && isThere) ? time - last.time : Infinity;
  }

  private tap(x: number, y: number, time: number): void {
    if (this.placement.isActive()) {
      this.placement.tap(x, y);
      return;
    }
    if (this.command.pointOver(x, y)) return;
    const under = this.under(x, y);
    const intent = this.command.intentAt(x, y, {}, under);
    if (this.command.getMode()) {
      this.command.carryOut(intent);
      return;
    }
    if (this.selection.canSelect(under) && intent.cursor !== 'enter') {
      const since = this.sinceTapOn(under, x, y, time), kind = this.command.commands.buildingDef(under) ? 'building' : 'unit', twice = since < TWICE && kind === 'unit' && this.lastTap.eid === under;
      this.lastTap = { eid: twice ? -1 : under, time, x, y };
      if (since > AGAIN && this.isSentTo(under, intent)) {
        this.command.carryOut(intent);
        if (!this.told.has(kind)) this.command.tellOfSecondTap(under);
        this.told.add(kind);
        return;
      }
      if (twice) this.selection.selectKind([under], false);
      else this.selection.select([under]);
      return;
    }
    // A finger that only wants to let go of a factory must not move its gathering point: that has a button
    if (intent.cursor === 'rally' || intent.cursor === 'normal') this.selection.clear();
    else this.command.carryOut(intent);
  }
}
