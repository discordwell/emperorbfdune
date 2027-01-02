import type { GameContext } from '../core/GameContext';
import { Health, Owner, buildingQuery, unitQuery } from '../core/ECS';
import { load, restart, toEditor, toMainMenu } from '../core/KeepBattle';
import { HOUSES, type HouseId } from '../config/skirmish';
import { isShared, teamsOf } from '../config/sides';
import { sideColor } from '../rendering/SideColors';
import { PLAYER, WATCHES } from '../core/Me';
import type { GameStats } from '../simulation/Victory';
import { el } from './dom';
import { emblem } from './emblem';
import { menuButton, openPage } from './menuScreen';
import { playedTime } from './playedTime';
import { showSaves } from './SavePage';
import { isForYards, ownSide, sideName } from './Sides';

/** ms */
const FIRST_LOOK = 1200;

interface Side { name: string; colour: string; /** From 1; 0 for who fights for himself */ team: number }

/** Won or lost, with the numbers of every side, over the battlefield. Battles of the campaign have a page of their own. */
export function showResult(ctx: GameContext, won: boolean): void {
  document.body.classList.add('menu-open');
  const { gameStats: stats, game } = ctx, together = isShared(ctx.sides), teams = teamsOf(ctx.sides);
  const own = ownSide(ctx).prefix as HouseId, shared = [...new Set(teams.filter((team, i) => teams.indexOf(team) !== i))].sort((a, b) => teams.indexOf(a) - teams.indexOf(b));
  // As in the battle: of two of one house each had his own colour and number there
  const sides: Side[] = ctx.sides.map((_, i) => ({
    name: sideName(ctx, i), colour: sideColor(i),
    // Who has won or lost together stands together
    team: together ? shared.indexOf(teams[i]) + 1 : 0,
  }));
  const buttons = el('div', 'row', ctx.together ? [menuButton('btn go', 'Back to the room', () => window.location.reload()), menuButton('btn', 'Main menu', toMainMenu)] : [
    menuButton('btn go', 'Play again', () => restart(ctx)),
    // Who has lost wants to go back to where it was not lost yet
    won ? null : menuButton('btn', 'Load game', () => void showSaves({ onLoad: load })),
    ctx.setup.drawn ? menuButton('btn', 'Map editor', () => void toEditor(ctx)) : null,
    menuButton('btn', 'Main menu', toMainMenu),
  ]);
  // The battle ends in the middle of a click or of a word: neither shall press anything here
  buttons.inert = true;
  setTimeout(() => {
    buttons.inert = false;
    if (!document.body.classList.contains('writing')) buttons.querySelector<HTMLElement>('.go')?.focus({ preventScroll: true });
  }, FIRST_LOOK);
  const page = openPage(el('div', 'screen over result', [el('div', `glass sheet ${won ? 'won' : 'lost'}`, [
    el('header', '', [
      emblem(own),
      el('div', '', [el('h2', '', WATCHES ? 'The battle is over' : won ? 'Victory' : 'Defeat'), el('p', 'label', `${WATCHES ? '' : `House ${HOUSES[own]?.name ?? own}, `}${playedTime(ctx.together?.decidedAt ?? game.getTickCount())}`), won ? null : whyLost(ctx)]),
    ]),
    table(sides, stats, standing(ctx)),
    stats.timestamps.length > 2 ? armies(sides, stats) : null,
    buttons,
  ])]));
  page.element.dataset.page = 'result';
}

/** Four windtraps of his own stood there, and a player did not know why it was over. */
function whyLost(ctx: GameContext): HTMLElement | null {
  const { game, victorySystem, orders } = ctx;
  if (orders.record.some(({ player, order }) => player === PLAYER && order.type === 'giveUp')) return null;
  const world = game.getWorld(), { units, buildings } = victorySystem.remainsOf(world, PLAYER);
  if (buildings.length > 0) return null; // given up, or another rule
  // He came out of the last ruin when all was decided
  if (units.length > 0 && !isForYards(ctx)) return el('p', 'label', 'The last building that counts has fallen');
  const hasOthers = buildingQuery(world).some(eid => Owner.playerId[eid] === PLAYER && Health.current[eid] > 0);
  return el('p', 'label', isForYards(ctx) ? 'No Construction Yard is left' : hasOthers ? 'Only Windtraps and walls are left' : 'Nothing is left');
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
    const row = el('tr', '', [el('th', '', side.name + (side.team ? ` <small>Team ${side.team}</small>` : '')), ...COLUMNS.map(column => number(column, i))]);
    row.style.setProperty('--house', side.colour);
    return { row, team: side.team };
  }).sort((a, b) => (a.team || Infinity) - (b.team || Infinity) || 0).map(({ row }) => row);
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
    return `<polyline points="${points}" style="--house:${side.colour}" ${i === PLAYER ? 'class="own"' : ''}/>`;
  });
  return el('figure', 'armies', `<figcaption><span>Units</span><span>most: ${most}</span></figcaption><svg viewBox="0 0 ${WIDE} ${HIGH}" preserveAspectRatio="none" aria-hidden="true">${lines.join('')}</svg>`);
}
