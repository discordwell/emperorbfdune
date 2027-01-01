/** Faces of the story, taken from the player's own films. */
import type { House } from '../../campaign/Arrakis';
import type { Face } from '../../import/film.worker';
import { portrait } from '../../import/stills';
import { el } from '../dom';
import { loadFilms } from '../FilmPlayer';
import { crest, picture } from './theme';

type InFilm = Face & { film: string };

const MENTAT: Record<House, InFilm> = {
  AT: { film: 'A05_F00', second: 38, x: 0.34, y: 0.45, zoom: 1.3 },
  OR: { film: 'O06_F00', second: 32, x: 0.51, y: 0.46, zoom: 1.35 },
  HK: { film: 'H04_F00', second: 75, x: 0.58, y: 0.24, zoom: 2.4 },
};
const BROTHER: Record<'gunseng' | 'copec', InFilm> = {
  gunseng: { film: 'H05_F00', second: 162, x: 0.47, y: 0.48, zoom: 1.8 },
  copec: { film: 'H05_F00', second: 142, x: 0.5, y: 0.3, zoom: 2 },
};

export const mentat = (house: House): HTMLElement => frame(MENTAT[house], house);
export const brother = (name: 'gunseng' | 'copec'): HTMLElement => frame(BROTHER[name], 'HK');

/**
 * The sign of the house stands in the frame until the face is there, and stays when the player does not have the film.
 * A face costs megabytes of its film, so it is looked for when somebody sees the frame.
 */
function frame(face: InFilm, house: House): HTMLElement {
  const sign = picture(crest(house));
  const frame = el('span', 'face', [sign]);
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    find(face).then(address => { if (address) sign.replaceWith(picture(address, 'found')); }, error => console.warn(`No face from ${face.film}:`, error));
  });
  observer.observe(frame);
  return frame;
}

/** Each face is asked for on many screens. */
const found = new Map<InFilm, Promise<string | null>>();

function find(face: InFilm): Promise<string | null> {
  let address = found.get(face);
  if (!address) {
    address = loadFilms().then(async films => films[face.film] ? URL.createObjectURL(await portrait(films[face.film].address, face)) : null);
    found.set(face, address);
  }
  return address;
}
