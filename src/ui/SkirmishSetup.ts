import {
  HOUSES, HOUSE_IDS, MONEY_WITHOUT_SPICE, SIDES, SIDE_IDS, STRENGTHS,
  mostComputers, pricesAgainst, rememberSkirmish, rememberedSkirmish, skirmishMaps, whatIsMissingFor, type Skirmish, type SkirmishMap,
} from '../config/skirmish';
import { loadMapManifest } from '../config/MapLoader';
import type { MenuStage } from './MenuStage';
import { el, setHouseTint } from './dom';
import { glyph } from './glyphs';
import { emblem } from './emblem';
import { choice, menuButton, openPage } from './menuScreen';
import { mapPanel, rulesPanel, showSetupScene } from './setupParts';

/** Everything about a skirmish on one page, as it was the last time. Null when the player goes back. */
export async function setUpSkirmish(stage: MenuStage): Promise<Skirmish | null> {
  const battle = rememberedSkirmish();
  const maps = skirmishMaps(await loadMapManifest());
  let map = maps.find(one => one.id === battle.map) ?? maps[0];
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

    /** What the player had chosen before a map without spice asked for more. */
    let usual: number | null = null;
    const rules = rulesPanel(to => { Object.assign(battle, to); if (to.money) usual = null; });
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
    const ground = mapPanel(maps, chooseMap, place => { battle.place = battle.place === place ? 0 : place; drawPlaces(); });
    const drawPlaces = (whenRead?: (hasSpice: boolean) => void): void => ground.draw({
      map, marks: battle.place ? [{ place: battle.place, isMine: true }] : [],
      words: battle.watch ? 'You only watch' : battle.place ? `You start at ${battle.place}` : 'Any starting place', whenRead,
    });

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
      ground.element,
      rules.element,
      el('footer', '', [menuButton('fe-btn', 'Back', () => finish(false)), start]),
    ]), () => finish(false), start);
    page.element.dataset.page = 'skirmish';

    battle.map = map.id;
    if (battle.place > map.places.length) battle.place = 0;
    drawYou();
    drawEnemies();
    rules.draw(battle);
    drawPlaces();
    ground.findChosen();
  });
}
