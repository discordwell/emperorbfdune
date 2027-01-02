import { laterCount } from '../utils/Later';
import { isOriginal, lookNow, onLook, wantsForm } from './Look';

/**
 * Keeps the picture smooth: if frames take too long because of the graphics card, first the dear parts of the better look
 * go (`fine`, see Look.ts) and then the form of its ground, which costs as much as on the original's again; then fewer pixels and a coarser shadow are drawn. If that does not help, the time goes elsewhere and the fine picture comes back.
 */
export type Graphics = 'auto' | 'best' | 'fast';

/**
 * Share of the screen's own pixels, points of the shadow map along each side, whether the rim of a shadow is soft (four looks at the map
 * for each point of the ground, or one), and how many clouds may lie over each other (Particles.most): at the finest all of them, else the smoke of a blast seen from near is gone.
 */
export const LEVELS = [
  { fine: 2, hasForm: true, pixels: 1, shadow: 2048, isSoft: true, clouds: Infinity },
  { fine: 1, hasForm: true, pixels: 1, shadow: 2048, isSoft: true, clouds: Infinity },
  { fine: 0, hasForm: true, pixels: 1, shadow: 2048, isSoft: true, clouds: Infinity },
  { fine: 0, hasForm: false, pixels: 1, shadow: 2048, isSoft: true, clouds: Infinity },
  { fine: 0, hasForm: false, pixels: 0.8, shadow: 2048, isSoft: true, clouds: 5 },
  { fine: 0, hasForm: false, pixels: 0.7, shadow: 1024, isSoft: false, clouds: 3.5 },
  { fine: 0, hasForm: false, pixels: 0.55, shadow: 1024, isSoft: false, clouds: 2 },
];
/** All pixels, and nothing that the original look has not */
const PLAIN = 3;
const FAST = 5;
/** So many frames are looked at together; on a very slow machine fewer, after this many seconds. */
const WINDOW = 45;
const FEW = 8;
const LONG_ENOUGH = 2;
/** A screen of 50 Hz is not too slow. */
const TOO_LONG = 1 / 45;
const SMOOTH = 1 / 57;
/** A picture that takes so much longer than it may: nobody has to watch each of the dear parts go. */
const FAR_TOO_LONG = 3 * TOO_LONG;
/** If the script takes more than this share of a frame, fewer pixels do not help. */
const SCRIPT_SHARE = 0.6;
/** Windows of smooth frames before a finer picture is tried again. */
const PATIENCE = 14;
/** Seconds until it is tried again after it did not help. */
const REST = 60;
const KEY = 'ebfd_graphics';
/** What ran smoothly on this screen in this look the last time */
const FOUND_KEY = 'ebfd_graphics_found';

export function readGraphics(): Graphics {
  const kept = localStorage.getItem(KEY);
  return kept === 'best' || kept === 'fast' ? kept : 'auto';
}

export const keepGraphics = (mode: Graphics): void => localStorage.setItem(KEY, mode);

/** Another window or screen has other numbers of pixels, and another look other work for the card: there the search begins anew. */
const screenNow = (): string => [window.innerWidth, window.innerHeight, window.devicePixelRatio, lookNow()].join('x');

/** The original look has none of the dear parts, and the sharp one no form of the ground, so there some levels are the same. */
function isSame(level: number, other: number): boolean {
  const a = LEVELS[level], b = LEVELS[other];
  return a.pixels === b.pixels && a.shadow === b.shadow && (isOriginal() || a.fine === b.fine) && (!wantsForm() || a.hasForm === b.hasForm);
}

function levelFound(): number {
  const [screen, level] = (localStorage.getItem(FOUND_KEY) ?? '').split(' ');
  return screen === screenNow() && Number(level) in LEVELS ? Number(level) : 0;
}

const middleOf = (numbers: number[]): number => numbers.sort((a, b) => a - b)[numbers.length >> 1];

export class Quality {
  private level = 0;
  private times: number[] = [];
  private scripts: number[] = [];
  private elapsed = 0;
  /** On the way down: the level where it began, and how long a frame took at each. */
  private way: { from: number; times: number[] } | null = null;
  private rest = 0;
  private smoothWindows = 0;
  private triesLeft = 2;
  private mode = readGraphics();
  private skipsNext = true;

  constructor(private readonly apply: (pixelRatio: number, shadowSize: number, isSoft: boolean, fine: number, hasForm: boolean) => void, private readonly isLoading: () => boolean = () => laterCount() > 0) {
    this.begin();
    // In a hidden tab no frames are drawn: the first one afterwards seems to have taken minutes.
    document.addEventListener('visibilitychange', () => this.restart());
    onLook(() => this.begin());
  }

  /** As at the beginning of a battle */
  private begin(): void {
    this.way = null;
    this.rest = this.smoothWindows = 0;
    this.triesLeft = 2;
    // Else each battle on a weak card would stutter again until the level is found
    this.use(this.mode === 'fast' ? FAST : this.mode === 'auto' ? levelFound() : 0);
  }

  get now(): number { return this.level; }
  /** How many clouds may lie over each other */
  get clouds(): number { return LEVELS[this.level].clouds; }
  /** There is time for what only makes edges soft. */
  get isFine(): boolean { return this.level < FAST; }

  set(mode: Graphics): void {
    this.mode = mode;
    this.way = null;
    this.rest = 0;
    this.triesLeft = 2;
    this.use(mode === 'fast' ? FAST : 0);
  }

  private use(level: number): void {
    this.level = level;
    this.restart();
    this.apply(Math.min(window.devicePixelRatio, 2) * LEVELS[level].pixels, LEVELS[level].shadow, LEVELS[level].isSoft, LEVELS[level].fine, LEVELS[level].hasForm);
  }

  private restart(): void {
    this.times = [];
    this.scripts = [];
    this.elapsed = 0;
    this.skipsNext = true;
  }

  /** seconds: since the picture before. script: how much of it the game itself was busy. */
  frame(seconds: number, script: number): void {
    // Test browsers draw without a graphics card and want the fine picture.
    if (this.mode !== 'auto' || navigator.webdriver) return;
    // While the rest of the models is loaded, frames say nothing about the battle.
    if (this.isLoading()) { this.restart(); return; }
    if (this.skipsNext) { this.skipsNext = false; return; }
    this.rest -= seconds;
    this.times.push(seconds);
    this.scripts.push(script);
    this.elapsed += seconds;
    if (this.times.length < (this.elapsed > LONG_ENOUGH ? FEW : WINDOW)) return;
    const time = middleOf(this.times), busy = middleOf(this.scripts);
    this.times = [];
    this.scripts = [];
    this.elapsed = 0;
    if (time > TOO_LONG) this.tooSlow(time, busy);
    else this.fastEnough(time);
  }

  private keep(): void {
    const found = `${screenNow()} ${this.level}`;
    if (localStorage.getItem(FOUND_KEY) !== found) localStorage.setItem(FOUND_KEY, found);
  }

  private tooSlow(time: number, busy: number): void {
    this.smoothWindows = 0;
    if (this.way) this.way.times[this.level] = time;
    if (this.way && this.level === LEVELS.length - 1) {
      // The coarsest. A screen shows whole steps of its own time, so one level alone may change nothing and the next a lot.
      const { from, times } = this.way;
      const fastest = times.reduce((best, each, level) => each < times[best] ? level : best, from);
      this.way = null;
      this.rest = REST;
      const level = times[fastest] > times[from] * 0.93 ? from : fastest;
      if (level !== this.level) this.use(level);
      this.keep();
      return;
    }
    if (this.level === LEVELS.length - 1 || this.rest > 0 || busy > time * SCRIPT_SHARE) return;
    if (!this.way) { this.way = { from: this.level, times: [] }; this.way.times[this.level] = time; }
    let next = this.level + 1;
    if (time > FAR_TOO_LONG) next = Math.max(next, PLAIN);
    while (isSame(next, this.level)) this.way.times[next++] = time;
    this.use(next);
  }

  private fastEnough(time: number): void {
    this.way = null;
    this.keep();
    if (this.level === 0 || time >= SMOOTH || ++this.smoothWindows <= PATIENCE || this.triesLeft === 0) return;
    this.smoothWindows = 0;
    this.triesLeft--;
    let next = this.level - 1;
    while (next > 0 && (isSame(next, this.level) || isSame(next, next - 1))) next--;
    this.use(next);
  }
}
