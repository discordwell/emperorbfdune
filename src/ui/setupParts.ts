/** What the page of a skirmish and the room of several people have in common: the map with its places, and the rules. */
import { MONEY, UNIT_LIMITS, type Skirmish, type SkirmishMap } from '../config/skirmish';
import { loadMap } from '../config/MapLoader';
import type { MenuStage } from './MenuStage';
import { el, setText } from './dom';
import { liveChoice, menuButton } from './menuScreen';
import { hasSpice, paintMap } from './mapPicture';

export async function showSetupScene(stage: MenuStage): Promise<void> {
  await stage.show('Wol_SetupSkirmish.XBF', 'centre', scene => {
    // Only the sky and the ring: the makers' frames for lists and sliders give way to ours
    for (const node of scene.root.children) node.visible = /ring|^box|horzion|nebula/i.test(node.name) && !node.name.startsWith('~~');
  });
}

/** A starting place that somebody has. */
export interface PlaceMark { place: number; isMine: boolean; colour?: string; name?: string }
export interface MapShown {
  map: SkirmishMap;
  marks: PlaceMark[];
  /** Somebody else chooses the map. */
  isFixed?: boolean;
  /** What one starts with, in words */
  words: string;
  /** Maps for fewer cannot be chosen. */
  least?: number;
  /** When the map has been read */
  whenRead?: (hasSpice: boolean) => void;
}

/** The list of the maps, and the chosen one from above with its starting places. */
export function mapPanel(maps: SkirmishMap[], onMap: (map: SkirmishMap) => void, onPlace: (place: number) => void): { element: HTMLElement; draw(shown: MapShown): void; findChosen(): void } {
  const canvas = el('canvas'), places = el('div', 'places'), about = el('div', 'map-about');
  const noSpice = el('b', 'no-spice', 'No spice on this map: start with more money');
  const words = el('span');
  noSpice.hidden = true;
  let drawn: SkirmishMap | null = null, buttons: HTMLButtonElement[] = [];
  const rows = maps.map(map => menuButton('map-row', [el('span', '', [map.name]), el('i', '', map.players > 2 ? `2–${map.players}` : '2')], () => onMap(map)));
  const list = el('div', 'map-list', rows);

  const read = async (map: SkirmishMap, whenRead?: (hasSpice: boolean) => void): Promise<void> => {
    const data = await loadMap(map.id);
    if (!data || map !== drawn) return;
    paintMap(canvas, data);
    noSpice.hidden = hasSpice(data);
    whenRead?.(noSpice.hidden);
  };
  const change = (map: SkirmishMap): void => {
    drawn = map;
    rows.forEach((row, i) => row.classList.toggle('on', maps[i] === map));
    places.style.aspectRatio = `${map.width} / ${map.height}`;
    places.style.setProperty('--shape', String(map.width / map.height));
    buttons = map.places.map(([x, z], i) => {
      const node = menuButton('place', String(i + 1), () => onPlace(i + 1));
      node.style.left = `${100 - x / map.width * 100}%`;
      node.style.top = `${100 - z / map.height * 100}%`;
      return node;
    });
    places.replaceChildren(canvas, ...buttons);
    about.replaceChildren(
      el('b', '', [map.name]), el('span', '', `${map.width} × ${map.height}`),
      el('span', '', map.players > 2 ? `2 to ${map.players} players` : '2 players'), words, noSpice,
    );
  };
  return {
    element: el('div', 'glass map', [list, el('div', 'map-view', [places, about])]),
    draw: ({ map, marks, words: text, isFixed = false, least = 0, whenRead }) => {
      list.inert = isFixed;
      if (map !== drawn) { change(map); void read(map, whenRead); }
      rows.forEach((row, i) => { row.disabled = maps[i].players < least; });
      buttons.forEach((node, i) => {
        const mark = marks.find(one => one.place === i + 1), isTaken = mark !== undefined && !mark.isMine;
        node.classList.toggle('on', mark?.isMine ?? false);
        node.classList.toggle('taken', isTaken);
        node.disabled = isTaken;
        node.style.setProperty('--owner', mark?.colour ?? '');
        node.dataset.owner = isTaken ? mark.name ?? '' : '';
        node.setAttribute('aria-label', isTaken ? `${i + 1}, ${mark.name}` : `Start at ${i + 1}`);
      });
      setText(words, text);
    },
    findChosen: () => {
      const row = rows[maps.indexOf(drawn!)];
      if (row) list.scrollTop = row.offsetTop - list.offsetTop - list.clientHeight / 2;
    },
  };
}

type Rules = Pick<Skirmish, 'money' | 'units' | 'win'>;

export function rulesPanel(onChoose: (to: Partial<Rules>) => void): { element: HTMLElement; draw(rules: Rules): void } {
  const money = liveChoice(MONEY.map(value => ({ value, label: value.toLocaleString('en') })), value => onChoose({ money: value }));
  const units = liveChoice(UNIT_LIMITS.map(value => ({ value, label: value === 999 ? 'No limit' : String(value) })), value => onChoose({ units: value }));
  const win = liveChoice([{ value: 'annihilate' as const, label: 'Destroying all' }, { value: 'conyard' as const, label: 'Construction Yards' }], value => onChoose({ win: value }));
  const setting = (label: string, { element }: { element: HTMLElement }): HTMLElement => el('div', 'rule', [el('span', '', label), element]);
  return {
    element: el('div', 'glass rules', [setting('Money', money), setting('Units', units), setting('Win by', win)]),
    draw: rules => { money.mark(rules.money); units.mark(rules.units); win.mark(rules.win); },
  };
}
