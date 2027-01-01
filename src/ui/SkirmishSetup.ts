import {
  HOUSES, HOUSE_IDS, MONEY, MONEY_WITHOUT_SPICE, SIDES, SIDE_IDS, STRENGTHS, UNIT_LIMITS,
  mostComputers, pricesAgainst, rememberSkirmish, rememberedSkirmish, skirmishMaps, whatIsMissingFor, type Skirmish, type SkirmishMap,
} from '../config/skirmish';
import { loadMap, loadMapManifest } from '../config/MapLoader';
import type { MenuStage } from './MenuStage';
import { el, setHouseTint } from './dom';
import { glyph } from './glyphs';
import { emblem } from './emblem';
import { choice, menuButton, openPage } from './menuScreen';
import { hasSpice, paintMap } from './mapPicture';

/** Everything about a skirmish on one page, as it was the last time. Null when the player goes back. */
export async function setUpSkirmish(stage: MenuStage): Promise<Skirmish | null> {
  const battle = rememberedSkirmish();
  const maps = skirmishMaps(await loadMapManifest());
  let map = maps.find(one => one.id === battle.map) ?? maps[0];
  setHouseTint(battle.house);
  await stage.show('Wol_SetupSkirmish.XBF', 'centre', scene => {
    // Only the sky and the ring: the makers' frames for lists and sliders give way to ours
    for (const node of scene.root.children) node.visible = /ring|^box|horzion|nebula/i.test(node.name) && !node.name.startsWith('~~');
  });

  return new Promise(resolve => {
    const you = el('div', 'party you');
    const enemies = el('div', 'enemies');
    const places = el('div', 'places');
    const canvas = el('canvas');
    const about = el('div', 'map-about');
    const list = el('div', 'map-list');
    const add = menuButton('btn add', '', () => {
      const used = battle.enemies.map(enemy => enemy.house);
      const house = HOUSE_IDS.find(id => (battle.watch || id !== battle.house) && !used.includes(id)) ?? HOUSE_IDS[battle.enemies.length % 3];
      battle.enemies.push({ house, strength: battle.enemies[battle.enemies.length - 1].strength });
      drawEnemies();
    });

    const drawYou = (): void => {
      const houses = choice(
        HOUSE_IDS.map(id => ({ value: id, label: [emblem(id)], title: HOUSES[id].name })), battle.house,
        id => { battle.house = id; setHouseTint(id); tellHouse(); }, 'btn pick',
      );
      const name = el('b', 'party-name'), strengths = el('p', 'side-text');
      const tellHouse = (): void => {
        name.textContent = HOUSES[battle.house].name;
        strengths.textContent = HOUSES[battle.house].strengths.map((one, i) => i ? one.toLowerCase() : one).join(', ');
      };
      tellHouse();
      // A phone held across has no room for the line below, only for the name
      const side = el('p', 'side-text'), ally = el('small');
      const tellSide = (): void => {
        side.textContent = battle.side ? `${SIDES[battle.side].name}: ${SIDES[battle.side].brings}` : 'No side house';
        ally.textContent = battle.side ? SIDES[battle.side].name : '';
      };
      const sides = choice(
        [...SIDE_IDS.map(id => ({ value: id as Skirmish['side'], label: [emblem(id)], title: SIDES[id].name })), { value: '' as const, label: 'None', title: 'No side house' }],
        battle.side, id => { battle.side = id; tellSide(); }, 'btn pick',
      );
      tellSide();
      const watch = menuButton('btn watch', '', () => { battle.watch = !battle.watch; tellWatch(); drawEnemies(); drawPlaces(); });
      const tellWatch = (): void => {
        watch.textContent = battle.watch ? 'Fight' : 'Only watch';
        you.classList.toggle('watching', battle.watch);
      };
      tellWatch();
      you.replaceChildren(
        el('div', 'party-row', [el('span', 'party-who', 'You'), houses, name, watch]), strengths,
        el('div', 'party-row', [el('span', 'party-who', ['Side house', ally]), sides]), side,
      );
    };

    const prices = el('p');
    const tellPrices = (): void => { prices.textContent = battle.watch ? '' : pricesAgainst(battle.enemies.map(enemy => enemy.strength)); };
    const drawEnemies = (): void => {
      battle.enemies.length = Math.min(battle.enemies.length, mostComputers(battle, map.players));
      const who = battle.watch ? 'Player' : 'Enemy', missing = whatIsMissingFor(battle);
      tellPrices();
      const isFull = battle.enemies.length >= mostComputers(battle, map.players);
      add.textContent = isFull ? `Room for ${map.players} players` : `+ ${who}`;
      start.textContent = missing || 'Start';
      start.disabled = missing !== '';
      enemies.replaceChildren(...battle.enemies.map((enemy, i) => {
        const remove = menuButton('btn pick remove', glyph('close', 18), () => { battle.enemies.splice(i, 1); drawEnemies(); });
        remove.setAttribute('aria-label', `Remove ${who.toLowerCase()} ${i + 1}`);
        remove.disabled = battle.enemies.length === 1;
        return el('div', 'party-row', [
          el('span', 'party-who', battle.enemies.length > 1 ? `${who} ${i + 1}` : who),
          choice(HOUSE_IDS.map(id => ({ value: id, label: [emblem(id)], title: HOUSES[id].name })), enemy.house, id => { enemy.house = id; }, 'btn pick'),
          choice(STRENGTHS.map(one => ({ value: one.id, label: one.name })), enemy.strength, id => { enemy.strength = id; tellPrices(); }),
          remove,
        ]);
      }));
      add.disabled = isFull;
    };

    const drawPlaces = (): void => {
      places.style.aspectRatio = `${map.width} / ${map.height}`;
      places.style.setProperty('--shape', String(map.width / map.height));
      places.replaceChildren(canvas, ...map.places.map(([x, z], i) => {
        const node = menuButton('place', String(i + 1), () => { battle.place = battle.place === i + 1 ? 0 : i + 1; drawPlaces(); });
        node.classList.toggle('on', battle.place === i + 1);
        node.setAttribute('aria-label', `Start at ${i + 1}`);
        node.style.left = `${x / map.width * 100}%`;
        node.style.top = `${z / map.height * 100}%`;
        return node;
      }));
      about.replaceChildren(
        el('b', '', map.name), el('span', '', `${map.width} × ${map.height}`),
        el('span', '', map.players > 2 ? `2 to ${map.players} players` : '2 players'),
        el('span', '', battle.watch ? 'You only watch' : battle.place ? `You start at ${battle.place}` : 'Any starting place'), noSpice,
      );
    };

    const noSpice = el('b', 'no-spice', 'No spice on this map: start with more money');
    noSpice.hidden = true;
    const money = el('div');
    /** What the player had chosen before a map without spice asked for more. */
    let usual: number | null = null;
    const drawMoney = (): void => money.replaceChildren(
      choice(MONEY.map(value => ({ value, label: value.toLocaleString('en') })), battle.money, value => { battle.money = value; usual = null; }),
    );
    const suggestMoney = (): void => {
      if (!noSpice.hidden && battle.money < MONEY_WITHOUT_SPICE) { usual = battle.money; battle.money = MONEY_WITHOUT_SPICE; }
      else if (noSpice.hidden && usual !== null) { battle.money = usual; usual = null; }
      drawMoney();
    };

    const drawMap = async (isNew = false): Promise<void> => {
      drawPlaces();
      const wanted = map;
      const data = await loadMap(map.id);
      if (!data || wanted !== map) return;
      paintMap(canvas, data);
      noSpice.hidden = hasSpice(data);
      if (isNew) suggestMoney();
    };

    const chooseMap = (one: SkirmishMap): void => {
      map = one;
      battle.map = one.id;
      battle.place = 0;
      for (const row of list.children) row.classList.toggle('on', (row as HTMLElement).dataset.map === one.id);
      drawEnemies();
      void drawMap(true);
    };
    list.replaceChildren(...maps.map(one => {
      const row = menuButton('map-row', [el('span', '', one.name), el('i', '', one.players > 2 ? `2–${one.players}` : '2')], () => chooseMap(one));
      row.dataset.map = one.id;
      row.classList.toggle('on', one === map);
      return row;
    }));

    const setting = (label: string, control: HTMLElement): HTMLElement => el('div', 'rule', [el('span', '', label), control]);
    const rules = el('div', 'glass rules', [
      setting('Money', money),
      setting('Units', choice(UNIT_LIMITS.map(value => ({ value, label: value === 999 ? 'No limit' : String(value) })), battle.units, value => { battle.units = value; })),
      setting('Win by', choice([{ value: 'annihilate' as const, label: 'Destroying all' }, { value: 'conyard' as const, label: 'Construction Yards' }], battle.win, value => { battle.win = value; })),
    ]);

    const finish = (start: boolean): void => {
      rememberSkirmish(battle);
      page.close();
      const anywhere = 1 + Math.floor(Math.random() * Math.max(1, map.places.length));
      resolve(start ? { ...battle, place: battle.place || anywhere } : null);
    };
    const start = menuButton('btn go start', 'Start', () => finish(true));
    const page = openPage(el('div', 'screen setup', [
      el('h1', 'title', 'Skirmish'),
      el('div', 'glass parties', [you, enemies, el('div', 'adding', [add, prices])]),
      el('div', 'glass map', [list, el('div', 'map-view', [places, about])]),
      rules,
      el('footer', '', [menuButton('fe-btn', 'Back', () => finish(false)), start]),
    ]), () => finish(false), start);
    page.element.dataset.page = 'skirmish';

    battle.map = map.id;
    if (battle.place > map.places.length) battle.place = 0;
    drawYou();
    drawEnemies();
    drawMoney();
    void drawMap();
    const row = list.querySelector<HTMLElement>('.on');
    if (row) list.scrollTop = row.offsetTop - list.offsetTop - list.clientHeight / 2;
  });
}
