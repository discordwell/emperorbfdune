import type { HouseId, SideId } from '../config/skirmish';
import { menuTextureUrl } from './FrontEndScene';

/** Our own simple signs, for a copy without the original's pictures. */
const SIGNS: Record<HouseId | SideId, string> = {
  AT: '<path d="M3 7c6 0 8 2 9 5 1-3 3-5 9-5-1 6-4 9-9 11-5-2-8-5-9-11z"/>',
  HK: '<path d="M12 3l7 6-2 9-5 3-5-3-2-9zM9 11l2 1m4-1-2 1M10 16h4"/>',
  OR: '<path d="M6 19c10 1 14-4 9-7S8 9 12 5c2-2 5-1 6 1M4 12l3-3 3 3-3 3z"/>',
  FR: '<path d="M4 20c1-9 4-14 8-16 4 2 7 7 8 16M8 20c1-5 2-8 4-9 2 1 3 4 4 9"/>',
  IM: '<path d="M12 3v18M7 8l5-5 5 5M6 13h12M8 21h8"/>',
  GU: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c5 5 5 11 0 16M12 4c-5 5-5 11 0 16"/>',
  IX: '<path d="M5 5l14 14M19 5 5 19M12 3v18"/>',
  TL: '<path d="M8 4c8 5 0 11 8 16M16 4c-8 5 0 11-8 16M9 8h6M9 16h6"/>',
};

/** The sign of a house, from the player's own files where they are. */
export function emblem(id: HouseId | SideId, large = false): HTMLElement {
  const holder = document.createElement('span');
  holder.className = 'emblem';
  const picture = new Image();
  picture.alt = '';
  picture.src = menuTextureUrl(large ? `${id}logo_256` : `${id}logo`);
  picture.onerror = () => { holder.innerHTML = `<svg viewBox="0 0 24 24" class="glyph" aria-hidden="true">${SIGNS[id]}</svg>`; };
  holder.append(picture);
  return holder;
}

/** The game's name, as the original writes it where its picture is there. */
export function wordmark(): HTMLElement {
  const title = document.createElement('h1');
  title.className = 'wordmark';
  title.innerHTML = '<b>Emperor</b><span>Battle for Dune</span>';
  const picture = new Image();
  picture.src = menuTextureUrl('@Emperor512');
  picture.onload = () => {
    // The two lines of the name lie apart in the picture, among other names
    const canvas = document.createElement('canvas');
    canvas.width = 500;
    canvas.height = 142;
    const pen = canvas.getContext('2d')!;
    pen.drawImage(picture, 6, 8, 500, 94, 0, 0, 500, 94);
    pen.drawImage(picture, 26, 150, 466, 64, 98, 98, 304, 42);
    title.classList.add('drawn');
    title.append(canvas);
  };
  return title;
}
