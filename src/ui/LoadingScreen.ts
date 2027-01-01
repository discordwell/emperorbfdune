import './menus.css';
import { HOUSES, SIDES, type HouseId, type SideId } from '../config/skirmish';
import { battleTitle } from '../campaign/battleTitle';
import type { BattleSetup } from '../core/Session';
import { el, setHouseTint, setText } from './dom';
import { emblem, wordmark } from './emblem';
import { byFinger } from './hand';

const TIPS = [
  'Refineries are worth more than soldiers in the first minutes.',
  'Worms come to what moves on sand. Rock is safe.',
  'Infantry on infantry rock shoots farther and is hard to hit.',
  'A Windtrap too few slows all production.',
  'Side houses bring units that no great house can build.',
  'Harvesters unload faster with a second Refinery near the spice.',
  'Units earn ranks. Bring the old ones home for repair.',
];
const KEY_TIPS = [
  'Attack-move (A) makes a group fight on its way.',
  'Shift and click queues five units at once.',
  'Ctrl and a number makes a group, the number calls it.',
  'Double click takes all units of a kind in view.',
  'H goes back to your base, Space to the last alarm.',
];
const FINGER_TIPS = [
  'Hold a finger on the ground, then drag: a box selects many units.',
  'Double tap takes all units of a kind in view.',
  'Two fingers zoom and turn the view. The yellow arrow on the radar sets it straight.',
  'The x button lets your units go, and so does an empty box.',
  'Hold a button to read what it is.',
  'Hold a card that is being built to take one back, with the money.',
];

const root = (): HTMLElement | null => document.getElementById('loading-screen');

/** Before the first menu there is only the thin line. */
export function hideLoading(): void {
  const screen = root();
  if (screen) screen.style.display = 'none';
}

/** The loading picture of a battle, on top of the menu's last picture. */
export function showBattleLoading(setup: BattleSetup, picture: string | null): void {
  const screen = root();
  if (!screen) return;
  const { house } = setup;
  setHouseTint(house.prefix);
  const enemies = (house.opponents ?? []).map(one => HOUSES[one.prefix as HouseId]?.name ?? one.prefix);
  const side = house.subhouse ? ` and ${SIDES[house.subhouse.prefix as SideId]?.name ?? house.subhouse.name}` : '';
  const against = enemies.length ? ` against ${listed(enemies)}` : '';
  const title = el('h2', 'title'), sides = el('p', 'loading-sides'), tips = [...TIPS, ...(byFinger() ? FINGER_TIPS : KEY_TIPS)];
  title.textContent = battleTitle(setup);
  sides.textContent = house.gameMode === 'observer' ? enemies.join(' against ') : house.name + side + against;
  const back = el('div', 'loading-back');
  if (picture) back.style.backgroundImage = `url(${picture})`;
  screen.className = 'loading battle';
  screen.style.display = '';
  screen.replaceChildren(
    back, wordmark(), el('div', 'loading-sign', [emblem(house.prefix as HouseId, true)]),
    el('div', 'loading-text', [
      title, sides,
      el('p', 'loading-tip', tips[Math.floor(Math.random() * tips.length)]),
      el('div', 'loading-bar', '<i id="loading-bar"></i>'), el('p', 'label', '<span id="loading-step"></span>'),
    ]),
  );
}

export function updateLoading(percent: number, step: string): void {
  const bar = document.getElementById('loading-bar'), text = document.getElementById('loading-step');
  if (bar) bar.style.transform = `scaleX(${percent / 100})`;
  if (text) setText(text, step);
}

/** The battle stands ready behind the picture: let it through. */
export function endLoading(): void {
  const screen = root();
  if (!screen) return;
  updateLoading(100, '');
  screen.classList.add('gone');
  setTimeout(() => screen.remove(), 700);
}

/** "Atreides, Atreides and Ordos" is "2 Atreides and Ordos". */
function listed(names: string[]): string {
  const counted = [...new Set(names)].map(name => {
    const count = names.filter(one => one === name).length;
    return count > 1 ? `${count} ${name}` : name;
  });
  return counted.length > 1 ? `${counted.slice(0, -1).join(', ')} and ${counted[counted.length - 1]}` : counted[0];
}
