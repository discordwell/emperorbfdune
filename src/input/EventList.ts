import type { SceneManager } from '../rendering/SceneManager';
import { button } from '../ui/dom';
import { glyph, type GlyphName } from '../ui/glyphs';
import { byFinger } from '../ui/hand';
import { isUpright } from '../ui/layout';
import { explain } from '../ui/Tooltip';

interface GameEvent { x: number; z: number; type: string; time: number; column: number; sign: HTMLElement }

const LOOK: Record<string, [GlyphName, string]> = {
  attack: ['alert', 'Under attack'], death: ['skull', 'Lost here'], worm: ['worm', 'Worm sign'], storm: ['storm', 'Sandstorm'],
  intruder: ['eye', 'Enemy engineer or saboteur'], taken: ['flag', 'Building taken'], strike: ['alert', 'The weapon of a palace'],
  shown: ['point', 'An ally points here'],
};
const KEEP = 5, KEEP_UPRIGHT = 2;
/** ms after which an event is over */
const STALE = 120000;
/** Space again within this time (ms) goes one event further back. */
const AGAIN = 3000;
/** World units within which the same thing is the same event */
const NEAR = 40;

/**
 * The last things that happened to the player; Space goes from one to the next. Each sign stays the same button in the same
 * place until its event is over: a tap at one that has moved away would be an order for the army.
 */
export class EventList {
  /** The newest first */
  private events: GameEvent[] = [];
  private shown = { index: 0, time: -Infinity };
  private readonly row = document.getElementById('alerts')!;

  constructor(private scene: Pick<SceneManager, 'panTo'>) {
    setInterval(() => this.age(), 5000);
  }

  add(x: number, z: number, type: string): void {
    this.age();
    let event = this.events.find(e => e.type === type && Math.hypot(e.x - x, e.z - z) < NEAR);
    if (!event) {
      for (const most = isUpright() ? KEEP_UPRIGHT : KEEP; this.events.length >= most;) this.events.pop()!.sign.remove();
      event = this.begin(x, z, type);
    }
    Object.assign(event, { x, z, time: performance.now() });
    this.events = [event, ...this.events.filter(other => other !== event)];
    this.age();
  }

  private begin(x: number, z: number, type: string): GameEvent {
    const [look, title] = LOOK[type] ?? LOOK.attack, taken = this.events.map(({ column }) => column);
    const sign = button('jump', glyph(look, 20), () => this.scene.panTo(event.x, event.z));
    const event: GameEvent = { x, z, type, time: 0, sign, column: [1, 2, 3, 4, 5].find(column => !taken.includes(column))! };
    sign.style.gridColumn = String(event.column);
    sign.setAttribute('aria-label', `${title}: look there`);
    explain(sign, () => `<b>${title}</b><div class="row"><span>${byFinger() ? 'Tap: look there' : 'Click: look there. Space: the last one'}</span></div>`, 'left');
    this.row.hidden = false; // From now on it keeps its room, also without a sign
    this.row.append(sign);
    return event;
  }

  /** False if nothing happened of late. */
  goToNext(): boolean {
    this.age();
    if (this.events.length === 0) return false;
    const now = performance.now();
    const index = now - this.shown.time < AGAIN ? (this.shown.index + 1) % this.events.length : 0;
    this.shown = { index, time: now };
    this.scene.panTo(this.events[index].x, this.events[index].z);
    return true;
  }

  /** Older ones are paler, and what is over goes. */
  private age(): void {
    const now = performance.now();
    this.events = this.events.filter(({ time, sign }) => {
      if (now - time < STALE) return true;
      sign.remove();
      return false;
    });
    for (const { time, sign } of this.events) sign.style.opacity = String(Math.max(0.5, 1 - (now - time) / STALE));
  }
}
