import { button, el, setText } from './dom';
import { glyph, type GlyphName } from './glyphs';
import { isCompact } from './layout';

/** How much it matters: what hurts stays longest, small talk is gone at once. */
export type Weight = 'loss' | 'warning' | 'news' | 'refusal' | 'talk';
const SIGNS: Record<Weight, GlyphName> = { loss: 'skull', warning: 'alert', news: 'eye', refusal: 'eye', talk: 'eye' };
const STAYS: Record<Weight, number> = { loss: 15000, warning: 9000, news: 5000, refusal: 3500, talk: 2500 };
const COLORS: Record<Weight, string> = { loss: 'var(--bad)', warning: 'var(--warn)', news: 'var(--good)', refusal: 'var(--bad)', talk: 'var(--sand)' };
const ORDER: Weight[] = ['talk', 'refusal', 'news', 'warning', 'loss'];
/** Nobody reads faster; the texts of a mission are whole sentences. */
const READING = 55;
const FADES = 1200;
/** So many lines at once; a phone has room for fewer */
const MOST = 5, MOST_COMPACT = 2;
/** ms: nobody who has begun to press sees sooner that a line has moved */
const SETTLES = 500;

export interface Message {
  text: string;
  weight?: Weight;
  color?: string;
  /** Messages with the same key share one line with the newest words. Without a key the text is the key. */
  key?: string;
  /** Said again, and not one more of the kind. */
  isSame?: boolean;
  /** What a press on the line does: show the place, or open what helps. */
  go?: () => void;
  /** Stands before a line that leads somewhere; without it the weight says which. */
  sign?: GlyphName;
}

type Timer = ReturnType<typeof setTimeout> | undefined;

/** One line; a button when there is something to show. */
class Line {
  readonly node: HTMLElement;
  private readonly label = el('span');
  private readonly count = el('span', 'times');
  private readonly sign = el('i');
  private times = 1;
  private go: (() => void) | undefined;
  fade: Timer;
  end: Timer;

  constructor(readonly key: string, message: Message) {
    this.node = button('msg', [this.sign, this.label, this.count], () => this.go?.());
    this.say(message);
  }

  weight: Weight = 'talk';

  say(message: Message): void {
    this.weight = message.weight ?? 'talk';
    this.go = message.go;
    setText(this.label, message.text);
    this.sign.innerHTML = glyph(message.sign ?? SIGNS[this.weight], 18);
    this.node.style.setProperty('--c', message.color ?? COLORS[this.weight]);
    this.node.classList.toggle('live', message.go !== undefined);
    this.node.classList.remove('old');
  }

  again(): void { setText(this.count, `x${++this.times}`); }
  still(): void { clearTimeout(this.fade); clearTimeout(this.end); }
}

/**
 * The lines at the top left. Above: how things stand, each as long as it is so. Below: what has happened,
 * which goes by itself. The same again is counted and does not fill the screen.
 */
export class MessageFeed {
  private readonly feed = document.getElementById('feed');
  private readonly events = document.getElementById('messages');
  private readonly states = document.getElementById('states');
  private lines: Line[] = [];
  private readonly held = new Map<string, Line>();

  tell(message: Message): void {
    if (!this.events) return;
    const key = message.key ?? message.text;
    let line = this.lines.find(other => other.key === key);
    if (line) {
      line.still();
      line.say(message);
      if (!message.isSame) line.again();
    } else {
      line = new Line(key, message);
      this.lines.push(line);
      this.events.appendChild(line.node);
      if (this.lines.length > this.room()) this.drop(this.lightest(line));
    }
    const { node } = line, stays = Math.max(STAYS[line.weight], message.text.length * READING);
    line.fade = setTimeout(() => node.classList.add('old'), stays);
    line.end = setTimeout(() => this.drop(line), stays + FADES);
  }

  private room(): number { return !isCompact() ? MOST : this.held.size > 0 ? MOST_COMPACT - 1 : MOST_COMPACT; }

  /** The line that is missed least: the oldest of the lightest, and not the one that just came. */
  private lightest(fresh: Line): Line {
    return this.lines.filter(line => line !== fresh).reduce((least, line) => ORDER.indexOf(line.weight) < ORDER.indexOf(least.weight) ? line : least);
  }

  private drop(line: Line): void {
    line.still();
    this.takeOut(line);
    this.lines = this.lines.filter(other => other !== line);
  }

  /** Those below it move up. Where a button was takes a press for a moment longer: on the ground it would send the army there. */
  private takeOut({ node }: Line): void {
    const { feed } = this, buttons = feed ? [...feed.querySelectorAll('.msg.live')].map(line => line.getBoundingClientRect()) : [];
    node.remove();
    for (const { left, top, width, height } of buttons) {
      const shield = el('div', 'shield');
      Object.assign(shield.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      feed!.append(shield);
      setTimeout(() => shield.remove(), SETTLES);
    }
  }

  /** A line that stands as long as something is so; null when it is over. */
  hold(key: string, message: Message | null): void {
    const line = this.held.get(key);
    if (message && line) line.say(message);
    else if (message && this.states) {
      const fresh = new Line(key, message);
      this.held.set(key, fresh);
      this.states.appendChild(fresh.node);
    } else if (line) {
      this.takeOut(line);
      this.held.delete(key);
    }
  }
}

/** For those who only give a colour: red warns, grey is small talk, all others are news. */
export function weightOf(color: string): Weight {
  if (['var(--bad)', '#ff4444', '#f44', '#ff6600'].includes(color)) return 'warning';
  return ['var(--sand)', 'var(--line)', '#666', '#888', '#aaa', '#aaaaaa', '#ccc', '#88f'].includes(color) ? 'talk' : 'news';
}
