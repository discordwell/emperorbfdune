import { CLIFF, mapDataOf, readDrawnMap, unpackMap, whatMapNeeds, type DrawnMap, type Sheet } from '../config/DrawnMap';
import { loadMap, loadMapManifest } from '../config/MapLoader';
import { skirmishMaps, type SkirmishMap } from '../config/skirmish';
import { isOnArrakis } from '../config/Worlds';
import { MAP_SPICE_BIT, MAP_TERRAIN, TerrainType } from '../rendering/TerrainRenderer';
import { dropMap, keepMap, newMapId, ownMaps } from '../config/ownMaps';
import { el } from '../ui/dom';
import { paintMap } from '../ui/mapPicture';
import { menuButton, openPage } from '../ui/menuScreen';
import { blankSheet } from './Drawing';

const SIZES = [{ name: 'Small', side: 84 }, { name: 'Medium', side: 112 }, { name: 'Large', side: 144 }];

/** "My map", "My map 2": no two that the player has not named himself are alike. */
export function freeName(name = 'My map'): string {
  const taken = new Set(ownMaps().map(map => map.name));
  if (!taken.has(name)) return name;
  let number = 2;
  while (taken.has(`${name} ${number}`)) number++;
  return `${name} ${number}`;
}

/** What begins without being asked */
export const firstSheet = (): Sheet => blankSheet(newMapId(), freeName(), SIZES[1].side);

/** A map of the game to go on with. It keeps its kinds of ground and its starts, and the shape comes from them. */
async function copyOf({ id, name, places }: SkirmishMap): Promise<Sheet | null> {
  const data = await loadMap(id);
  if (!data) return null;
  const { width, height, terrain } = data, tiles = terrain.map(tile => MAP_TERRAIN[tile & ~MAP_SPICE_BIT] === TerrainType.Cliff ? CLIFF : tile);
  return { id: newMapId(), name: freeName(name), width, height, tiles, relief: new Uint8Array(tiles.length), places: places.map(([x, z]) => [Math.floor(x), Math.floor(z)]) };
}

/** The player's maps, and the ways to a new one. `own` is the one on the table: it can be handed on as a file. */
export function showMaps(own: DrawnMap, open: (sheet: Sheet) => void): void {
  const grid = el('div', 'saves'), message = el('p', 'label');
  message.setAttribute('role', 'status');
  const close = (): void => page.close();
  const turnTo = (sheet: Sheet): void => { close(); open(sheet); };

  const card = (map: DrawnMap): HTMLElement => {
    const picture = el('canvas');
    paintMap(picture, mapDataOf(unpackMap(map)));
    const copy = (): void => {
      try { keepMap({ ...map, id: newMapId(), name: freeName(map.name) }); draw(); } catch { message.textContent = 'No room in this browser'; }
    };
    let sure = false;
    const remove = menuButton('btn', 'Delete', () => {
      if (!sure) { sure = true; remove.textContent = 'Really?'; remove.classList.add('danger'); return; }
      dropMap(map.id);
      draw();
    });
    // The one on the table would be back at the next stroke
    remove.disabled = map.id === own.id;
    return el('div', 'save-card map-card', [
      picture,
      el('div', 'save-text', [el('b', '', [map.name]), el('span', '', `${map.width} × ${map.height}, ${whatMapNeeds(unpackMap(map)) || `${map.places.length} players`}`)]),
      menuButton('btn', 'Open', () => turnTo(unpackMap(map))), menuButton('btn', 'Copy', copy), remove,
    ]);
  };
  const draw = (): void => { grid.replaceChildren(...ownMaps().reverse().map(card)); };

  const file = el('input');
  file.type = 'file';
  file.accept = '.json';
  file.hidden = true;
  file.onchange = async () => {
    const text = await file.files?.[0]?.text().catch(() => null);
    file.value = '';
    let map: DrawnMap | null = null;
    try { map = text ? readDrawnMap(JSON.parse(text), newMapId()) : null; } catch { /* said below */ }
    if (map) turnTo({ ...unpackMap(map), name: freeName(map.name) });
    else message.textContent = 'This file is no map';
  };
  const copies = el('select', 'btn');
  copies.append(new Option('From a map of the game', ''));
  void loadMapManifest().then(manifest => {
    // The ground of the other worlds looks another way
    const games = skirmishMaps(manifest).filter(map => isOnArrakis(map.id));
    copies.append(...games.map((map, i) => new Option(map.name, String(i))));
    copies.onchange = async () => { const sheet = await copyOf(games[Number(copies.value)]); if (sheet) turnTo(sheet); };
  });
  const page = openPage(el('div', 'screen over', [el('div', 'glass sheet', [
    el('h2', 'title', 'Maps'),
    el('div', 'row', [el('span', 'label', 'New'), ...SIZES.map(({ name, side }) => menuButton('btn', [name, el('small', '', `${side} × ${side}`)], () => turnTo(blankSheet(newMapId(), freeName(), side)))), copies]),
    grid, message,
    el('div', 'row', [menuButton('btn go', 'Back', close), menuButton('btn', 'Save as a file', () => saveFile(own)), menuButton('btn', 'Open a file', () => file.click()), file]),
  ])]), close);
  page.element.dataset.page = 'maps';
  draw();
}

function saveFile(map: DrawnMap): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(map)], { type: 'application/json' })), link = el('a');
  link.href = url;
  link.download = `${map.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'map'}.ebfd-map.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
