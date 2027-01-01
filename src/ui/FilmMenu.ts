/** The film menu: every film that is there, on one shelf for each house. */
import { FILM_BARON, FILM_SHELVES } from '../campaign/Films';
import { button, el, HOUSE_TINT } from './dom';
import { hasOwnCopy, onArrived } from '../import/ownCopy';
import { PARTS, stateOf } from '../import/recognise';
import { Stills } from '../import/stills';
import { look } from '../import/storage';
import { loadFilms, playFilm, type Film } from './FilmPlayer';

const minutes = (s: number): string => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

export function showFilmMenu(): Promise<void> {
  return new Promise((resolve) => {
    let playing = false;
    const closed = new AbortController();
    const close = () => {
      closed.abort();
      stills.close();
      page.remove();
      resolve();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !playing) close(); };

    const cards = new Map<string, HTMLButtonElement>();
    const cardOf = (id: string, film: Film): HTMLButtonElement => {
      let card = cards.get(id);
      if (!card) cards.set(id, card = makeCard(id, film));
      return card;
    };
    const makeCard = (id: string, film: Film): HTMLButtonElement => {
      const picture = el('img');
      picture.alt = '';
      const time = el('span', 'film-time');
      const name = el('span', 'film-name');
      name.textContent = FILM_BARON[id] ? `${film.title} (${FILM_BARON[id]})` : film.title;
      const made = button('film-card', [picture, time, name], async () => {
        playing = true;
        stills.pause(true);
        await playFilm(id);
        stills.pause(false);
        playing = false;
      });
      stills.watch(made, film.address, (still) => {
        picture.src = URL.createObjectURL(still.picture);
        picture.onload = () => URL.revokeObjectURL(picture.src);
        time.textContent = minutes(still.seconds);
      });
      return made;
    };

    const shelves = el('div', 'film-shelves');
    const draw = async () => {
      const films = await loadFilms();
      const ids = Object.keys(films);
      const kept = await look();
      /** The films of a house are on its own disc. */
      const more = (house?: string): string => {
        const part = PARTS.find(({ id }) => id === house);
        return hasOwnCopy() && part && stateOf(part.id, kept) !== 'there' ? `More on disc ${part.disc}` : '';
      };
      shelves.replaceChildren(...FILM_SHELVES.map((shelf) => {
        // The house's own introduction comes first: I00_... stands before it in the story, not in the alphabet
        const own = ids.filter(shelf.holds).sort((a, b) => Number(b.startsWith('I')) - Number(a.startsWith('I')) || a.localeCompare(b));
        if (own.length === 0) return null;
        const section = el('section', 'film-shelf', [el('h2', '', shelf.name), el('div', 'film-row', own.map((id) => cardOf(id, films[id]))), more(shelf.house) ? el('p', 'label', more(shelf.house)) : null]);
        if (shelf.house) section.style.setProperty('--house', HOUSE_TINT[shelf.house]);
        return section;
      }).filter((shelf) => shelf !== null));
    };

    const page = el('div', 'screen film-menu', [el('header', '', [el('h1', 'title', 'Films'), button('btn', 'Back', close)]), shelves]);
    const stills = new Stills(page);
    window.addEventListener('keydown', onKey, { signal: closed.signal });
    // Of a disc that is being copied
    onArrived(() => void draw(), closed.signal);
    document.body.appendChild(page);
    void draw();
  });
}
