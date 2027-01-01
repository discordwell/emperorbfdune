/**
 * Plays the original's films, one at a time, over everything else.
 *
 *   await playFilms(['A01_F00', 'A01_F02'])
 *
 * returns when the last film has ended or was skipped, and at once when there are no films:
 * the opening films are on the first disc, the others on the discs of the houses, and not everybody has all four.
 */
import './films.css';
import type { AudioManager } from '../audio/AudioManager';
import type { House } from '../campaign/Arrakis';
import { INTRO_FILMS } from '../campaign/Films';
import '../import/BinkFilmElement';
import { openText } from '../import/files';
import { filmId, readFilmTexts, type FilmText } from '../import/formats/filmtexts';
import { hasOwnCopy, onArrived } from '../import/ownCopy';
import { isReadable } from '../import/recognise';
import { look } from '../import/storage';
import { button, el } from './dom';
import { glyph } from './glyphs';
import { byFinger } from './hand';

export interface Film extends FilmText {
  /** Where the original file lies. */
  address: string;
}

const TEXTS = '/extracted/STRINGS0001/';
const SEEN_KEY = 'ebfd_films_seen';
const ROWS = 16;

let audio: AudioManager | null = null;
let library: Promise<Record<string, Film>> | null = null;
onArrived(() => { library = null; });

export function initFilms(audioManager: AudioManager): void {
  audio = audioManager;
}

/** The films that are there, by their names without the language. */
export function loadFilms(): Promise<Record<string, Film>> {
  library ??= readLibrary().catch(() => ({}));
  return library;
}

async function readLibrary(): Promise<Record<string, Film>> {
  const addresses = JSON.parse(await openText('/assets/models/films.json') ?? '[]') as string[];
  if (addresses.length === 0) return {};
  const [titles, subtitles] = await Promise.all(['E_Output_Extra_Text_Pickups.txt', 'Subtitles/SubTitle.ini'].map(async name => await openText(TEXTS + name, 'utf-16le') ?? ''));
  const texts = readFilmTexts(titles, subtitles);
  return Object.fromEntries(addresses.map((address) => {
    const id = filmId(address.slice(address.lastIndexOf('/') + 1));
    return [id, { ...(texts.get(id) ?? { title: id, subtitles: [] }), address }];
  }));
}

/** What is shown by itself, and only the first time. */
type Occasion = 'intro' | `houseChosen:${House}`;

/** Only the first time on this computer. The film menu shows them again. */
export async function playFilmsOnce(occasion: Occasion, ids: readonly string[]): Promise<void> {
  if (!await isNew(occasion, ids)) return;
  await playFilms(ids);
  markSeen(occasion);
}

/** These films can be shown and have not been. While the player's disc is being copied, some of them may be there before the others. */
export async function isNew(occasion: Occasion, ids: readonly string[]): Promise<boolean> {
  if (seen().includes(occasion) || (hasOwnCopy() && !isReadable('opening', await look()))) return false;
  const films = await loadFilms();
  return ids.some(id => films[id]);
}

/** One that the player has chosen himself. */
export async function playFilm(id: string): Promise<void> {
  await playFilms([id]);
  if (INTRO_FILMS.includes(id)) markSeen('intro');
}

function seen(): string[] {
  try { return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]'); } catch { return []; }
}

function markSeen(occasion: Occasion): void {
  localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set([...seen(), occasion])]));
}

/** `signal`: something else begins, and the film ends at once. */
export async function playFilms(ids: readonly string[], signal?: AbortSignal): Promise<void> {
  const films = await loadFilms();
  const present = ids.filter((id) => films[id]);
  if (present.length === 0 || signal?.aborted) return;

  const resumeSound = audio?.holdForFilm();
  const stage = new Stage();
  signal?.addEventListener('abort', () => stage.end());
  try {
    for (let i = 0; i < present.length; i++) {
      const result = await stage.play(present[i], films[present[i]], i < present.length - 1);
      if (result === 'skipAll') break;
    }
  } finally {
    stage.remove();
    resumeSound?.();
  }
}

type Result = 'ended' | 'skip' | 'skipAll';

class Stage {
  private finish: (result: Result) => void = () => {};
  /** Set while the browser waits for a click before it lets a film be heard. */
  private start: (() => void) | null = null;
  private idleTimer = 0;
  private readonly video = el('bink-film');
  private readonly captions = el('div', 'film-captions');
  private readonly startSign = el('div', 'film-start', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>');
  private readonly place = el('i');
  private readonly skipOne = button('btn', 'Skip', (e) => { e.stopPropagation(); this.finish('skip'); });
  private readonly skipAll = button('btn', 'Skip all', (e) => { e.stopPropagation(); this.finish('skipAll'); });
  private readonly root = el('div', 'film', [
    el('div', 'film-frame', [this.video, this.captions]),
    this.startSign,
    el('div', 'film-paused', `${glyph('pause', 72)}<span>Paused</span>`),
    el('div', 'film-place', [this.place]),
    el('div', 'film-buttons', [this.skipOne, this.skipAll]),
  ]);

  constructor() {
    this.startSign.append(el('span', '', byFinger() ? 'Tap to start' : 'Click to start'));
    this.root.addEventListener('click', () => this.press());
    this.root.addEventListener('pointermove', this.wake);
    window.addEventListener('keydown', this.onKey, true);
    document.body.appendChild(this.root);
  }

  /** From outside */
  end(): void { this.finish('skipAll'); }

  remove(): void {
    window.removeEventListener('keydown', this.onKey, true);
    clearTimeout(this.idleTimer);
    this.root.remove();
  }

  play(id: string, film: Film, moreFollow: boolean): Promise<Result> {
    return new Promise((resolve) => {
      this.finish = (result) => {
        this.finish = () => {};
        this.start = null;
        this.video.pause();
        resolve(result);
      };
      this.skipAll.hidden = !moreFollow;
      this.captions.replaceChildren();
      this.startSign.hidden = true;
      this.root.classList.remove('paused');
      this.place.style.transform = 'scaleX(0)';
      this.wake();

      const follow = () => {
        this.video.volume = audio?.filmVolume() ?? 1;
        this.showCaptions(film);
        if (this.video.duration > 0) this.place.style.transform = `scaleX(${Math.min(1, this.video.currentTime / this.video.duration)})`;
      };
      this.video.onended = () => this.finish('ended');
      this.video.onerror = () => { console.warn(`Film ${id} cannot be played`); this.finish('ended'); };
      this.video.ontimeupdate = follow;
      this.video.src = film.address;
      follow();
      this.video.play().catch((error: DOMException) => {
        // Anything else either shows up as an error event or is a skip that came before the start
        if (error.name !== 'NotAllowedError') return;
        this.startSign.hidden = false;
        this.start = () => {
          this.start = null;
          this.startSign.hidden = true;
          this.wake();
          void this.video.play();
        };
      });
    });
  }

  private press(): void {
    if (this.start) { this.start(); return; }
    if (this.video.paused) void this.video.play();
    else this.video.pause();
    this.root.classList.toggle('paused', this.video.paused);
    this.wake();
  }

  private onKey = (e: KeyboardEvent): void => {
    // M is the game's mute; the others are not meant for the film
    if (e.key.toLowerCase() === 'm' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (/^(F\d+|Shift|Control|Alt|Meta|Tab|CapsLock|Audio.*|Media.*)$/.test(e.key)) return;
    // Enter and space on a focused button press that button
    if (e.target instanceof HTMLButtonElement && this.root.contains(e.target) && (e.key === 'Enter' || e.key === ' ')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (e.key === 'Escape') this.finish('skipAll');
    else if (e.key === ' ' || this.start) this.press();
  };

  /** Buttons, the bar and the pointer disappear while nobody moves. */
  private wake = (): void => {
    this.root.classList.remove('idle');
    clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => this.root.classList.toggle('idle', !this.start && !this.video.paused), 3000);
  };

  private showCaptions(film: Film): void {
    const now = this.video.currentTime;
    const due = film.subtitles.filter((s) => now >= s.start && now < s.end);
    if (due.length === this.captions.childElementCount && due.every((s, i) => this.captions.children[i].textContent === s.text)) return;
    this.captions.replaceChildren(...due.map((s) => {
      const line = el('div');
      line.textContent = s.text;
      line.style.top = `${(s.row / ROWS) * 100}%`;
      return line;
    }));
  }
}
