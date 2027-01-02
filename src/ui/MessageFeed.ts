import { button, el, setText } from './dom';
import { glyph, type GlyphName } from './glyphs';
import { isCompact } from './layout';

/** How much it matters: what hurts stays longest, small talk is gone at once. */
export type Weight = 'loss' | 'warning' | 'news' | 'refusal' | 'talk';
const SIGNS: Record<Weight, GlyphName> = { loss: 'skull', warning: 'alert', news: 'eye', refusal: 'eye', talk: 'eye' };
const STAYS: Record<Weight, number> = { loss: 9000, warning: 6000, news: 4000, refusal: 3500, talk: 2500 };
const COLORS: Record<Weight, string> = { loss: 'var(--bad)', warning: 'var(--warn)', news: 'var(--good)', refusal: 'var(--bad)', talk: 'var(--sand)' };
const ORDER: Weight[] = ['talk', 'refusal', 'news', 'warning', 'loss'];
/** Nobody reads faster; the texts of a mission are whole sentences. */
const READING = 55;
const FADES = 1200;
/** So many lines at once, with those that stay as long as something is so: a fight is fought behind them. A phone has room for fewer */
const MOST = 3, MOST_COMPACT = 2;
/** So many more wait behind a sign until their time is over. A phone has no room for the sign and lets them go */
const BEHIND = 6;
/** ms: nobody who has begun to press sees sooner that a line has moved */
const SETTLES = 500;
/** ms from one change of the lines to the next: in a large battle a dozen fall in each step, and every line that comes or goes asks the browser where all of them lie */
const PAUSE = 100;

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
  private shows: GlyphName | null = null;
  private go: (() => void) | undefined;
  fade: Timer;
  end: Timer;

  constructor(readonly key: string, message: Message) {
    this.node = button('msg', [this.sign, this.label, this.count], () => this.go?.());
    this.say(message);
  }

  weight: Weight = 'talk';
  /** It waits behind the sign */
  isBehind = false;

  say(message: Message): void {
    this.weight = message.weight ?? 'talk';
    this.go = message.go;
    setText(this.label, message.text);
    const shows = message.sign ?? SIGNS[this.weight];
    if (shows !== this.shows) this.sign.innerHTML = glyph(this.shows = shows, 18);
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
  /** How many more there are; a press shows them all until they are over, or until the next press */
  private readonly behind = button('msg live behind', '', () => { this.isUnfolded = !this.isUnfolded; this.fold(); });
  private isUnfolded = false;
  private readonly held = new Map<string, Line>();
  /** What was told since the lines changed last */
  private news: Message[] = [];
  private changedAt = -Infinity;

  constructor() { this.events?.after(this.behind); this.fold(); }

  tell(message: Message): void {
    if (!this.events) return;
    if (this.news.length === 0) setTimeout(() => this.showNews(), Math.max(0, this.changedAt + PAUSE - performance.now()));
    // Of a line that only changes its words the newest are enough
    if (message.isSame) this.news = this.news.filter(other => keyOf(other) !== keyOf(message));
    this.news.push(message);
  }

  private showNews(): void {
    const { news } = this;
    if (news.length === 0) return;
    this.news = [];
    this.changedAt = performance.now();
    this.fold(news.map(message => this.show(message)).at(-1));
  }

  private show(message: Message): Line {
    const key = keyOf(message);
    let line = this.lines.find(other => other.key === key);
    if (line) {
      line.still();
      line.say(message);
      if (!message.isSame) line.again();
    } else {
      line = new Line(key, message);
      this.lines.push(line);
      this.events!.appendChild(line.node);
      if (this.lines.length > (isCompact() ? this.room() : MOST + BEHIND)) this.drop(this.lightest(this.lines, line));
    }
    line.isBehind = false;
    const { node } = line, stays = Math.max(STAYS[line.weight], message.text.length * READING);
    line.fade = setTimeout(() => node.classList.add('old'), stays);
    line.end = setTimeout(() => this.drop(line), stays + FADES);
    return line;
  }

  private room(): number { return Math.max(1, (isCompact() ? MOST_COMPACT : MOST) - this.held.size); }

  /** For those that are one too many: behind the sign, where nothing comes back by itself. */
  private fold(fresh?: Line): void {
    const inSight = (): Line[] => this.lines.filter(({ isBehind }) => !isBehind);
    while (!isCompact() && inSight().length > this.room()) this.lightest(inSight(), fresh).isBehind = true;
    const more = this.lines.filter(({ isBehind }) => isBehind).length;
    this.isUnfolded &&= more > 0;
    this.behind.hidden = more === 0;
    setText(this.behind, this.isUnfolded ? 'Less' : `${more} more`);
    const turned = this.lines.filter(({ node, isBehind }) => node.hidden !== (isBehind && !this.isUnfolded));
    if (turned.length > 0) this.keepPlaces(() => { for (const { node } of turned) node.hidden = !node.hidden; });
  }

  /** The line that is missed least: the oldest of the lightest, and not the one that just came. */
  private lightest(lines: Line[], fresh?: Line): Line {
    return lines.filter(line => line !== fresh).reduce((least, line) => ORDER.indexOf(line.weight) < ORDER.indexOf(least.weight) ? line : least);
  }

  private drop(line: Line): void {
    line.still();
    this.takeOut(line);
    this.lines = this.lines.filter(other => other !== line);
    this.fold();
  }

  /** Those below it move up. Where a button was takes a press for a moment longer: on the ground it would send the army there. */
  private takeOut({ node }: Line): void { this.keepPlaces(() => node.remove()); }

  /** Changes what stands there, and where a button was it takes a press for a moment longer. */
  keepPlaces(change: () => void): void {
    const { feed } = this, buttons = feed ? [...feed.querySelectorAll('.msg.live, .goal')].map(line => line.getBoundingClientRect()).filter(({ height }) => height > 0) : [];
    change();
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
      if (isCompact() && this.lines.length > this.room()) this.drop(this.lightest(this.lines));
      this.fold();
    } else if (line) {
      this.takeOut(line);
      this.held.delete(key);
    }
  }
}

const keyOf = ({ key, text }: Message): string => key ?? text;

/** For those who only give a colour: red warns, grey is small talk, all others are news. */
export function weightOf(color: string): Weight {
  if (['var(--bad)', '#ff4444', '#f44', '#ff6600'].includes(color)) return 'warning';
  return ['var(--sand)', 'var(--line)', '#666', '#888', '#aaa', '#aaaaaa', '#ccc', '#88f'].includes(color) ? 'talk' : 'news';
}
