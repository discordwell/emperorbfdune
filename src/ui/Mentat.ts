import type { BuildingDef } from '../config/BuildingDefs';
import { getDisplayName, getFactionName, getShortName } from '../config/DisplayNames';
import { opens, purposeOfBuilding, purposeOfUnit } from '../config/Purpose';
import { armourInWords } from '../config/Words';
import type { GameRules } from '../config/RulesParser';
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import type { UnitDef } from '../config/UnitDefs';
import { mainWeapon } from '../simulation/combat/Arsenal';
import { SIDE_IDS, HOUSE_IDS, type HouseId, type SideId } from '../config/skirmish';
import { el } from './dom';
import { emblem } from './emblem';
import { choice, menuButton, openPage } from './menuScreen';
import { weaponOfPalace } from './PalaceWeapon';
import { ownSide } from './Sides';

type Kind = 'units' | 'buildings';
/** Units of all three houses, without a house in their names */
const COMMON = ['Harvester', 'MCV', 'Carryall'];
type Fact = [name: string, value: string | number];

/** The mentat knows every unit and building, from the rules that the battle itself uses, at the prices that the player pays. */
export function showMentat(ctx: GameContext): void {
  const { gameRules: rules, pictures, productionSystem } = ctx;
  let side = ownSide(ctx).prefix as HouseId | SideId, kind: Kind = 'units';
  const list = el('div', 'mentat-list'), sheet = el('div', 'mentat-sheet');

  const draw = (): void => {
    const all: [string, UnitDef | BuildingDef][] = kind === 'units' ? [...rules.units] : [...rules.buildings];
    const isMain = ['AT', 'HK', 'OR'].includes(side);
    const known = all.filter(([name, def]) => (name.startsWith(side) || isMain && COMMON.includes(name)) && def.offered && def.cost > 0)
      .sort(([, a], [, b]) => a.techLevel - b.techLevel || a.cost - b.cost);
    const rows = known.map(([name]) => {
      const picture = el('i', 'mentat-picture');
      pictures.apply(name, picture);
      const label = el('span');
      label.textContent = getShortName(name);
      const row = menuButton('mentat-row', [picture, label], () => tell(name, row));
      return row;
    });
    list.replaceChildren(...rows);
    if (known.length) tell(known[0][0], rows[0]);
    else sheet.replaceChildren();
  };

  const tell = (name: string, row: HTMLElement): void => {
    for (const other of list.children) other.classList.toggle('on', other === row);
    const unit = kind === 'units' ? rules.units.get(name) : undefined, building = kind === 'units' ? undefined : rules.buildings.get(name);
    const def = unit ?? building;
    if (!def) return;
    const picture = el('i', 'mentat-picture large');
    pictures.apply(name, picture);
    const title = el('h3');
    title.textContent = getDisplayName(name);
    const facts: Fact[] = [
      ['Cost', productionSystem.getAdjustedCost(PLAYER, name, building !== undefined)], ['Health', def.health], ['Armour', armourInWords(def.armour)], ['Build time', `${Math.round(productionSystem.getBuildTime(PLAYER, def) / 25)} s`],
      ...(unit ? [['Speed', unit.speed.toFixed(1)] as Fact] : []), ['Sight', `${def.viewRange} tiles`],
      ...(building && building.powerGenerated > 0 ? [['Power', `+${building.powerGenerated}`] as Fact] : []),
      ...(building && building.powerUsed > 0 ? [['Power', `−${building.powerUsed}`] as Fact] : []),
    ];
    const does = unit ? [purposeOfUnit(rules, unit), skills(unit)] : building ? [weaponOfPalace(rules, name) || purposeOfBuilding(rules, building), ...linesOf(building)] : [];
    sheet.replaceChildren(
      el('header', '', [picture, el('div', '', [title, ...does.filter(Boolean).map((line, i) => el('p', i ? 'label' : '', line))])]),
      table(facts), ...weapon(rules, def),
    );
  };

  /** What comes with a building, what it opens, and its upgrade. */
  const linesOf = ({ name, getUnitWhenBuilt }: BuildingDef): string[] => {
    const isOfSameHouse = (other: string): boolean => other.startsWith(name.slice(0, 2)), names = (byUpgrade: boolean) => opens(rules, name, byUpgrade, isOfSameHouse).map(getShortName).join(', ');
    return [getUnitWhenBuilt && `Comes with a ${getShortName(getUnitWhenBuilt)}`, names(false) && `Opens ${names(false)}`, names(true) && `Upgrade opens ${names(true)}`];
  };

  const sides = choice([...HOUSE_IDS, ...SIDE_IDS].map(id => ({ value: id, label: [emblem(id)], title: getFactionName(id) })), side, id => { side = id; draw(); }, 'btn pick');
  const kinds = choice([{ value: 'units' as Kind, label: 'Units' }, { value: 'buildings' as Kind, label: 'Buildings' }], kind, value => { kind = value; draw(); });
  const back = menuButton('btn go', 'Back', () => page.close());
  const page = openPage(el('div', 'screen over', [el('div', 'glass sheet mentat', [
    el('div', 'row', [sides, kinds]), el('div', 'mentat-pages', [list, sheet]), el('div', 'row', [back]),
  ])]), () => page.close(), back);
  page.element.dataset.page = 'mentat';
  draw();
}

function table(facts: Fact[]): HTMLElement {
  return el('dl', '', facts.flatMap(([name, value]) => {
    const what = el('dd');
    what.textContent = typeof value === 'number' ? value.toLocaleString('en') : value;
    return [el('dt', '', name), what];
  }));
}

/** What it shoots with, and how well that goes through each armour. */
function weapon(rules: GameRules, def: UnitDef | BuildingDef): HTMLElement[] {
  const gun = mainWeapon(rules, def);
  if (!gun) return [];
  const { turret, bullet } = gun;
  const facts: Fact[] = [
    ['Damage', bullet.damage], ['Range', `${bullet.maxRange} tiles`],
    ...(turret.reloadCount > 0 ? [['Shots', `${(25 / turret.reloadCount).toFixed(1)} a second`] as Fact] : []),
    ...(bullet.antiAircraft ? [['Against aircraft', 'yes'] as Fact] : []),
  ];
  const against = Object.entries(rules.warheads.get(bullet.warhead)?.vs ?? {}).sort((a, b) => b[1] - a[1]).map(([armour, percent]) => {
    const bar = el('i');
    bar.style.width = `${Math.min(100, percent / 2)}%`;
    bar.classList.toggle('weak', percent < 60);
    return el('li', '', [el('span', '', armourInWords(armour)), el('span', 'bar', [bar]), el('b', '', `${percent}%`)]);
  });
  return [el('h4', '', 'Weapon'), table(facts), ...(against.length ? [el('ul', 'against', against)] : [])];
}

/** What the line above does not say yet. */
function skills(unit: UnitDef): string {
  const words: [unknown, string][] = [[unit.canFly, 'Flies'], [unit.stealth && unit.turretAttach, 'Hides when it stands still'], [unit.crushes, 'Crushes men']];
  return words.flatMap(([has, word]) => has ? [word] : []).join(', ');
}
