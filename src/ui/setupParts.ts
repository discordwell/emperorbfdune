/** What the page of a skirmish and the room of several people have in common: the map with its places, and the rules. */
import { MONEY, UNIT_LIMITS, type Skirmish, type SkirmishMap } from '../config/skirmish';
import { SCALES, type BattleSize } from '../config/LargeBattle';
import { hasSpice, mapDataOf, unpackMap } from '../config/DrawnMap';
import { loadMap } from '../config/MapLoader';
import type { MenuStage } from './MenuStage';
import { el, setText } from './dom';
import { byFinger } from './hand';
import { liveChoice, menuButton } from './menuScreen';
import { paintMap } from './mapPicture';

export async function showSetupScene(stage: MenuStage): Promise<void> {
  await stage.show('Wol_SetupSkirmish.XBF', 'centre', scene => {
    // Only the sky and the ring: the makers' frames for lists and sliders give way to ours
    for (const node of scene.root.children) node.visible = /ring|^box|horzion|nebula/i.test(node.name) && !node.name.startsWith('~~');
  });
}

/** A starting place that somebody has. */
export interface PlaceMark { place: number; isMine: boolean; colour?: string; name?: string }
export interface MapShown {
  /** All that can be chosen: the same list as long as nothing has changed in it */
  maps: SkirmishMap[];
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

/** The list of the maps, and the chosen one from above with its starting places. `note` stands above the list. */
export function mapPanel(onMap: (map: SkirmishMap) => void, onPlace: (place: number) => void, note = ''): { element: HTMLElement; draw(shown: MapShown): void; findChosen(): void } {
  const canvas = el('canvas'), places = el('div', 'places'), about = el('div', 'map-about');
  const noSpice = el('b', 'no-spice', 'No spice on this map: start with more money');
  const words = el('span');
  noSpice.hidden = true;
  let drawn: SkirmishMap | null = null, buttons: HTMLButtonElement[] = [], maps: SkirmishMap[] = [], rows: HTMLButtonElement[] = [];
  const list = el('div', 'map-list');

  const read = async (map: SkirmishMap, whenRead?: (hasSpice: boolean) => void): Promise<void> => {
    const data = map.drawn ? mapDataOf(unpackMap(map.drawn)) : await loadMap(map.id);
    if (!data || map !== drawn) return;
    paintMap(canvas, data);
    noSpice.hidden = hasSpice(data.terrain);
    whenRead?.(noSpice.hidden);
  };
  const change = (map: SkirmishMap): void => {
    drawn = map;
    const across = Math.hypot(map.width, map.height) * 1.03;
    places.style.width = `calc(var(--side) * ${(map.width / across).toFixed(4)})`;
    places.style.height = `calc(var(--side) * ${(map.height / across).toFixed(4)})`;
    buttons = map.places.map(([x, z], i) => {
      const node = menuButton('place', String(i + 1), () => onPlace(i + 1));
      node.style.left = `${x / map.width * 100}%`;
      node.style.top = `${z / map.height * 100}%`;
      return node;
    });
    places.replaceChildren(canvas, ...buttons);
    about.replaceChildren(
      el('b', '', [map.name]), el('span', '', `${map.width} × ${map.height}`),
      el('span', '', map.players > 2 ? `2 to ${map.players} players` : '2 players'), words, noSpice,
    );
  };
  const findChosen = (): void => {
    const row = rows[maps.indexOf(drawn!)];
    if (row) list.scrollTop = row.offsetTop - list.offsetTop - (list.clientHeight - row.offsetHeight) / 2;
  };
  // Each time the list gets its height, which it has from the picture of the map: the chosen one stood half faded at its lower edge
  new ResizeObserver(findChosen).observe(list);
  return {
    element: el('div', 'glass map', [list, el('div', 'map-view', [el('div', 'dial', [places]), about])]),
    draw: ({ maps: all, map, marks, words: text, isFixed = false, least = 0, whenRead }) => {
      if (all !== maps) {
        maps = all;
        rows = maps.map(one => {
          const row = menuButton('map-row', [el('span', '', [one.name]), el('i', '', `${one.drawn ? 'Yours, ' : ''}${one.players > 2 ? `2–${one.players}` : '2'}`)], () => onMap(one));
          row.dataset.map = one.id;
          return row;
        });
        list.replaceChildren(...note ? [el('p', 'label', note)] : [], ...rows);
      }
      list.inert = isFixed;
      if (map !== drawn) { change(map); void read(map, whenRead); }
      rows.forEach((row, i) => { row.classList.toggle('on', maps[i] === map); row.disabled = maps[i].players < least; });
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
    findChosen,
  };
}

type Rules = Pick<Skirmish, 'money' | 'units' | 'win'> & { size?: BattleSize };

/** `hasSizes`: a large battle can be chosen too. */
export function rulesPanel(onChoose: (to: Partial<Rules>) => void, hasSizes = false): { element: HTMLElement; draw(rules: Rules): void } {
  const setting = (label: string, { element }: { element: HTMLElement }): HTMLElement => el('div', 'rule', [el('span', '', label), element]);
  const choices = (of: BattleSize) => {
    const size = liveChoice([{ value: 'usual' as const, label: 'Usual' }, { value: 'large' as const, label: 'Large battle' }], value => onChoose({ size: value }));
    const money = liveChoice(MONEY[of].map(value => ({ value, label: value.toLocaleString('en') })), value => onChoose({ money: value }));
    const units = liveChoice(UNIT_LIMITS[of].map(value => ({ value, label: value === 999 ? 'No limit' : value.toLocaleString('en') })), value => onChoose({ units: value }));
    const win = liveChoice([{ value: 'annihilate' as const, label: 'Destroying all' }, { value: 'conyard' as const, label: 'Construction Yards' }], value => onChoose({ win: value }));
    size.mark(of);
    return {
      rows: [
        ...hasSizes ? [setting('Size', size)] : [], setting('Money', money), setting('Units', units), setting('Win by', win),
        ...of === 'large' ? [el('p', 'size-text', `Rich spice, fast factories, ${SCALES.large.click} units with each ${byFinger() ? 'tap' : 'click'}`)] : [],
      ],
      mark: (rules: Rules): void => { money.mark(rules.money); units.mark(rules.units); win.mark(rules.win); },
    };
  };
  const element = el('div', 'glass rules');
  let shown: BattleSize | null = null, now = choices('usual');
  return {
    element,
    draw: rules => {
      const size = rules.size ?? 'usual';
      if (size !== shown) { shown = size; now = choices(size); element.replaceChildren(...now.rows); }
      now.mark(rules);
    },
  };
}
