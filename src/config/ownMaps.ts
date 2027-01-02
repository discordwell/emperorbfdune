import { readDrawnMap, type DrawnMap } from './DrawnMap';

/** The maps that the player has drawn, as this browser keeps them. The one that was kept last comes last. */
const LIST = 'ebfd_editor_maps', KEY = 'ebfd_editor_';
/** No map of the game is called so. In an address all ids are in capital letters. */
const OWN = 'OWN-';

export const isOwnMap = (id: string): boolean => id.startsWith(OWN);
export const editorAddress = (id: string): string => `/?mode=editor&map=${encodeURIComponent(id)}`;
export const newMapId = (): string => OWN + Date.now().toString(36).toUpperCase();

const keys = (): string[] => JSON.parse(localStorage.getItem(LIST) ?? '[]');
/** Maps from before had the name for a key. */
const idOf = (key: string): string => { const name = key.slice(KEY.length).toUpperCase(); return isOwnMap(name) ? name : OWN + name; };
const keyOf = (id: string): string => keys().find(key => idOf(key) === id) ?? KEY + id;

export function ownMap(id: string): DrawnMap | null {
  const text = localStorage.getItem(keyOf(id));
  try { return text ? readDrawnMap(JSON.parse(text), id) : null; } catch { return null; }
}

export const ownMaps = (): DrawnMap[] => keys().map(idOf).map(ownMap).filter(map => map !== null);

/** Throws when the browser has no room for it. */
export function keepMap(map: DrawnMap): void {
  const key = keyOf(map.id);
  localStorage.setItem(key, JSON.stringify(map));
  localStorage.setItem(LIST, JSON.stringify([...keys().filter(one => one !== key), key]));
}

export function dropMap(id: string): void {
  const key = keyOf(id);
  localStorage.setItem(LIST, JSON.stringify(keys().filter(one => one !== key)));
  localStorage.removeItem(key);
}
