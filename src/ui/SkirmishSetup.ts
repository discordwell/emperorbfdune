import {
  HOUSES, HOUSE_IDS, MONEY_WITHOUT_SPICE, SIDES, SIDE_IDS, STRENGTHS,
  mostComputers, ownSkirmishMaps, playersOn, pricesAgainst, rememberSkirmish, rememberedSkirmish, skirmishMaps, whatIsMissingFor, type Skirmish, type SkirmishMap,
} from '../config/skirmish';
import type { BattleSize } from '../config/LargeBattle';
import { loadMapManifest } from '../config/MapLoader';
import { expectSoon, likelySkirmish } from '../core/Ahead';
import type { MenuStage } from './MenuStage';
import { el, setHouseTint } from './dom';
import { glyph } from './glyphs';
import { isCompact } from './layout';
import { emblem } from './emblem';
import { choice, menuButton, openPage } from './menuScreen';
import { mapPanel, rulesPanel, showSetupScene } from './setupParts';

/** Everything about a skirmish on one page, as it was the last time. Null when the player goes back. */
export async function setUpSkirmish(stage: MenuStage): Promise<Skirmish | null> {
  const battle = rememberedSkirmish();
  const manifest = await loadMapManifest();
  /** Places of each map, whatever the number of units leaves room for */
  const placesOf = new Map<string, number>();
  /** Those with room for two at least, each with as many places as there is room for; for a large battle the largest first */
  const mapsNow = (): SkirmishMap[] => {
    const all = [...ownSkirmishMaps(), ...skirmishMaps(manifest, battle.size)];
    for (const { id, players } of all) placesOf.set(id, players);
    const maps = all.map(one => ({ ...one, players: playersOn(one, battle), places: one.places.slice(0, playersOn(one, battle)) })).filter(one => one.players > 1);
    return battle.size === 'large' ? maps.sort((a, b) => Number(!!b.drawn) - Number(!!a.drawn) || b.players - a.players || b.width * b.height - a.width * a.height) : maps;
  };
  let maps = mapsNow();
  const mapNow = (): SkirmishMap => maps.find(one => one.id === battle.map) ?? maps.find(one => !one.drawn) ?? maps[0];
  let map = mapNow();
  // What was chosen stays in `battle` also when a larger number of units leaves no room for it, and comes back with the room
  const enemiesNow = (): Skirmish['enemies'] => battle.enemies.slice(0, mostComputers(battle, map.players));
  const placeNow = (): number => map.id === battle.map && battle.place <= map.places.length ? battle.place : 0;
  const roomText = (): string => {
    const most = mostComputers(battle, map.players);
    if (map.players === placesOf.get(map.id)) return `Room for ${map.players} players`;
    return `${battle.units.toLocaleString('en')} units: room for ${most} ${battle.watch ? 'players' : most === 1 ? 'enemy' : 'enemies'}`;
  };
  setHouseTint(battle.house);
  await showSetupScene(stage);

  return new Promise(resolve => {
    const you = el('div', 'party you');
    const enemies = el('div', 'enemies');
    const add = menuButton('btn add', '', () => {
      const used = battle.enemies.map(enemy => enemy.house);
      const house = HOUSE_IDS.find(id => (battle.watch || id !== battle.house) && !used.includes(id)) ?? HOUSE_IDS[battle.enemies.length % 3];
      battle.enemies.push({ house, strength: battle.enemies[battle.enemies.length - 1].strength });
      drawEnemies();
    });

    const drawYou = (): void => {
      const houses = choice(
        HOUSE_IDS.map(id => ({ value: id, label: [emblem(id)], title: HOUSES[id].name })), battle.house,
        id => { battle.house = id; setHouseTint(id); tellHouse(); tellAhead(); }, 'btn pick',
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

    const prices = el('p'), foes = el('p');
    const tellPrices = (): void => { prices.textContent = battle.watch ? '' : pricesAgainst(enemiesNow().map(enemy => enemy.strength)); };
    const drawEnemies = (): void => {
      const now = enemiesNow(), who = battle.watch ? 'Player' : 'Enemy', missing = whatIsMissingFor({ ...battle, enemies: now }, map);
      tellPrices();
      // Somebody took two enemies for a team against him
      foes.textContent = now.length > 1 && !battle.watch ? 'Each fights against all the others' : '';
      const isFull = now.length >= mostComputers(battle, map.players);
      add.textContent = isFull ? roomText() : `+ ${who}`;
      start.textContent = missing || 'Start';
      start.disabled = missing !== '';
      enemies.replaceChildren(...now.map((enemy, i) => {
        const remove = menuButton('btn pick remove', glyph('close', 18), () => { battle.enemies = now.filter(one => one !== enemy); drawEnemies(); });
        remove.setAttribute('aria-label', `Remove ${who.toLowerCase()} ${i + 1}`);
        remove.disabled = now.length === 1;
        return el('div', 'party-row', [
          el('span', 'party-who', now.length > 1 ? `${who} ${i + 1}` : who),
          choice(HOUSE_IDS.map(id => ({ value: id, label: [emblem(id)], title: HOUSES[id].name })), enemy.house, id => { enemy.house = id; }, 'btn pick'),
          choice(STRENGTHS.map(one => ({ value: one.id, label: one.name })), enemy.strength, id => { enemy.strength = id; tellPrices(); }),
          remove,
        ]);
      }));
      add.disabled = isFull;
    };

    /** What the player had chosen before a map without spice asked for more. */
    let usual: number | null = null;
    const rules = rulesPanel(({ size, ...to }) => {
      if (size) { chooseSize(size); return; }
      Object.assign(battle, to);
      if (to.money) usual = null;
      if (to.units && battle.size === 'large') fit();
    }, true);
    const suggestMoney = (hasSpice: boolean): void => {
      if (!hasSpice && battle.money < MONEY_WITHOUT_SPICE) { usual = battle.money; battle.money = MONEY_WITHOUT_SPICE; }
      else if (hasSpice && usual !== null) { battle.money = usual; usual = null; }
      rules.draw(battle);
    };
    const chooseMap = (one: SkirmishMap): void => {
      map = one;
      battle.map = one.id;
      battle.place = 0;
      drawEnemies();
      drawPlaces(suggestMoney);
    };
    /** Another map when this one has no room for so many, and as many enemies as it has room for */
    const fit = (): void => {
      const before = map.id;
      maps = mapsNow();
      map = mapNow();
      drawEnemies();
      drawPlaces(map.id !== before ? suggestMoney : undefined);
      ground.findChosen();
    };
    /** Each size keeps what was chosen for it. */
    const chooseSize = (size: BattleSize): void => {
      if (size === battle.size) return;
      rememberSkirmish(battle);
      const { map: id, money, units, win, place, enemies: who } = rememberedSkirmish(size, isCompact());
      Object.assign(battle, { size, map: id, money, units, win, place, enemies: who });
      usual = null;
      rules.draw(battle);
      fit();
    };
    const tellAhead = (): void => expectSoon(likelySkirmish({ ...battle, map: map.id, enemies: enemiesNow() }));
    const ground = mapPanel(chooseMap, place => { const own = placeNow(); battle.map = map.id; battle.place = own === place ? 0 : place; drawPlaces(); });
    const drawPlaces = (whenRead?: (hasSpice: boolean) => void): void => {
      const own = placeNow();
      tellAhead();
      ground.draw({
        maps, map, marks: own ? [{ place: own, isMine: true }] : [],
        words: battle.watch ? 'You only watch' : own ? `You start at ${own}` : 'Any starting place', whenRead,
      });
    };

    const finish = (start: boolean): void => {
      const place = placeNow();
      rememberSkirmish({ ...battle, map: map.id, place });
      page.close();
      const anywhere = 1 + Math.floor(Math.random() * Math.max(1, map.places.length));
      resolve(start ? { ...battle, map: map.id, enemies: enemiesNow(), place: place || anywhere } : null);
    };
    const start = menuButton('btn go start', 'Start', () => finish(true));
    const page = openPage(el('div', 'screen setup', [
      el('h1', 'title', 'Skirmish'),
      el('div', 'glass parties', [you, enemies, el('div', 'adding', [add, el('div', '', [foes, prices])])]),
      ground.element,
      rules.element,
      el('footer', '', [menuButton('fe-btn', 'Back', () => finish(false)), start]),
    ]), () => finish(false), start);
    page.element.dataset.page = 'skirmish';

    drawYou();
    drawEnemies();
    rules.draw(battle);
    drawPlaces();
    ground.findChosen();
  });
}
