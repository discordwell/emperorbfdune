import type { GameContext } from '../core/GameContext';
import { Health, Owner, buildingQuery, unitQuery } from '../core/ECS';
import { load, restart, toMainMenu } from '../core/KeepBattle';
import { HOUSES, type HouseId } from '../config/skirmish';
import { PLAYER } from '../simulation/Diplomacy';
import type { GameStats } from '../simulation/Victory';
import { el, HOUSE_TINT } from './dom';
import { emblem } from './emblem';
import { menuButton, openPage } from './menuScreen';
import { playedTime } from './playedTime';
import { showSaves } from './SavePage';

interface Side { name: string; house: HouseId }

/** Won or lost, with the numbers of every side, over the battlefield. Battles of the campaign have a page of their own. */
export function showResult(ctx: GameContext, won: boolean): void {
  document.body.classList.add('menu-open');
  const { house, opponents, gameStats: stats, game } = ctx;
  const sides: Side[] = [house, ...opponents].map(({ prefix }, i) => ({ house: prefix as HouseId, name: i === PLAYER ? 'You' : HOUSES[prefix as HouseId]?.name ?? prefix }));
  const page = openPage(el('div', 'screen over result', [el('div', `glass sheet ${won ? 'won' : 'lost'}`, [
    el('header', '', [
      emblem(sides[0].house),
      el('div', '', [el('h2', '', won ? 'Victory' : 'Defeat'), el('p', 'label', `House ${house.name}, ${playedTime(game.getTickCount())}`), won ? null : whyLost(ctx)]),
    ]),
    table(sides, stats, standing(ctx)),
    stats.timestamps.length > 2 ? armies(sides, stats) : null,
    el('div', 'row', [
      menuButton('btn go', 'Play again', () => restart(ctx)),
      // Who has lost wants to go back to where it was not lost yet
      won ? null : menuButton('btn', 'Load game', () => void showSaves({ onLoad: load })),
      menuButton('btn', 'Main menu', toMainMenu),
    ]),
  ])]));
  page.element.dataset.page = 'result';
}

/** Four windtraps of his own stood there, and a player did not know why it was over. */
function whyLost({ game, victorySystem }: GameContext): HTMLElement | null {
  const world = game.getWorld(), { units, buildings } = victorySystem.remainsOf(world, PLAYER);
  if (units.length + buildings.length > 0) return null; // given up, or another rule
  const hasOthers = buildingQuery(world).some(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0);
  return el('p', 'label', hasOthers ? 'Only Windtraps and walls are left' : 'Nothing is left');
}

interface Standing { units: number[]; buildings: number[] }

/** What each side has left. With what it lost that is all it ever had, also men out of wrecks, captured machines and the first troops. */
function standing({ game, commands, totalPlayers }: GameContext): Standing {
  const left: Standing = { units: Array(totalPlayers).fill(0), buildings: Array(totalPlayers).fill(0) };
  const count = (eids: ArrayLike<number>, defOf: (eid: number) => { countsForStats: boolean } | null, numbers: number[]): void => {
    for (const eid of Array.from(eids)) if (Health.current[eid] > 0 && Owner.playerId[eid] < totalPlayers && defOf(eid)?.countsForStats) numbers[Owner.playerId[eid]]++;
  };
  count(unitQuery(game.getWorld()), eid => commands.unitDef(eid), left.units);
  count(buildingQuery(game.getWorld()), eid => commands.buildingDef(eid), left.buildings);
  return left;
}

const COLUMNS: { name: string; of: (stats: GameStats, left: Standing) => number[]; isLoss?: boolean }[] = [
  { name: 'Units', of: (stats, { units }) => stats.unitsLost.map((lost, i) => lost + units[i]) }, { name: 'Units lost', of: stats => stats.unitsLost, isLoss: true },
  { name: 'Buildings', of: (stats, { buildings }) => stats.buildingsLost.map((lost, i) => lost + buildings[i]) }, { name: 'Buildings lost', of: stats => stats.buildingsLost, isLoss: true },
  { name: 'Money earned', of: stats => stats.creditsEarned }, { name: 'Damage done', of: stats => stats.damageDealt },
];

function table(sides: Side[], stats: GameStats, left: Standing): HTMLElement {
  const number = ({ of, isLoss }: (typeof COLUMNS)[number], i: number): HTMLElement => {
    const values = of(stats, left);
    return el('td', !isLoss && values[i] > 0 && values[i] === Math.max(...values) ? 'most' : '', Math.round(values[i] ?? 0).toLocaleString('en'));
  };
  const rows = sides.map((side, i) => {
    const row = el('tr', '', [el('th', '', side.name), ...COLUMNS.map(column => number(column, i))]);
    row.style.setProperty('--house', HOUSE_TINT[side.house]);
    return row;
  });
  return el('div', 'result-table', [el('table', '', [
    el('thead', '', [el('tr', '', [el('td'), ...COLUMNS.map(column => el('th', '', column.name))])]), el('tbody', '', rows),
  ])]);
}

const WIDE = 600, HIGH = 130;

/** The size of every army over time. */
function armies(sides: Side[], stats: GameStats): HTMLElement {
  const most = Math.max(1, ...stats.unitCountHistory.flat());
  const last = stats.timestamps.length - 1;
  const lines = sides.map((side, i) => {
    const counts = stats.unitCountHistory[i] ?? [];
    const points = counts.map((count, t) => `${(t / last * WIDE).toFixed(1)},${(HIGH - count / most * (HIGH - 6)).toFixed(1)}`).join(' ');
    return `<polyline points="${points}" style="stroke:${HOUSE_TINT[side.house]}" ${i ? '' : 'class="own"'}/>`;
  });
  return el('figure', 'armies', `<figcaption><span>Units</span><span>most: ${most}</span></figcaption><svg viewBox="0 0 ${WIDE} ${HIGH}" preserveAspectRatio="none" aria-hidden="true">${lines.join('')}</svg>`);
}
