import type { GameContext } from '../core/GameContext';
import type { GameRules } from '../config/RulesParser';
import { EventBus } from '../core/EventBus';
import { superweaponOf, type Superweapon } from '../simulation/SuperweaponSystem';
import { button, el, setText } from './dom';
import { explain, keyLine } from './Tooltip';

export const SUPERWEAPONS: Record<Superweapon, { name: string; does: string }> = {
  DeathHand: { name: 'Death Hand Missile', does: 'destroys all in the circle, your own too' },
  HawkStrike: { name: 'Hawk Strike', does: 'enemy units in the circle run away' },
  ChaosLightning: { name: 'Chaos Lightning', does: 'enemy units in the circle shoot at each other' },
};
/** What a palace is for: 'Death Hand Missile: destroys all in the circle, your own too'. Empty for all other buildings. */
export function weaponOfPalace(rules: GameRules, building: string): string {
  const weapon = [...rules.units.values()].filter(unit => unit.primaryBuilding === building).map(superweaponOf).find(one => one !== null);
  return weapon ? `${SUPERWEAPONS[weapon].name}: ${SUPERWEAPONS[weapon].does}` : '';
}
const PLAYER = 0;
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** The next click on the ground or the radar fires. Nothing happens while the weapon still loads. */
export function aimPalaceWeapon({ superweaponSystem, commandManager, orders, selectionPanel }: GameContext): void {
  const palace = superweaponSystem.palaceOf(PLAYER);
  EventBus.emit('ui:sound', { cue: palace?.ready ? 'click' : 'denied' });
  if (!palace) return;
  const { name, does } = SUPERWEAPONS[palace.type];
  if (!palace.ready) { selectionPanel.addMessage(`${name} ready in ${clock(palace.seconds)}`, 'var(--warn)'); return; }
  commandManager.aim({
    label: `${name}: ${does}`, cursor: 'aim', radius: palace.radius,
    act: ({ x, z }) => orders.give({ type: 'palace', x, z }),
  });
}

/** The button for the weapon of the palace, under the side bar whichever tab is open: how far it is loaded, and the way to aim it. */
export function palaceButton(ctx: GameContext): () => void {
  const loaded = el('i'), name = el('b'), state = el('span');
  const node = button('', [loaded, name, state], () => aimPalaceWeapon(ctx));
  node.id = 'palace-weapon';
  node.hidden = true;
  const palaceOf = () => ctx.superweaponSystem.palaceOf(PLAYER);
  explain(node, () => {
    const palace = palaceOf();
    if (!palace) return '';
    const { name: title, does } = SUPERWEAPONS[palace.type], now = palace.ready ? 'Press, then choose the target' : 'Loads while the palace stands, slower without power';
    return `<b>${title}</b><div class="use">${does[0].toUpperCase() + does.slice(1)}</div><div class="row"><span>${now}</span></div>${keyLine('N')}`;
  }, 'column');
  document.getElementById('hud')!.append(node);
  return () => {
    const palace = palaceOf();
    node.hidden = !palace;
    document.body.classList.toggle('palace', palace !== null);
    if (!palace) return;
    const share = Math.min(1, palace.charge / palace.loads);
    node.classList.toggle('ready', palace.ready);
    loaded.style.transform = `scaleX(${share.toFixed(3)})`;
    setText(name, SUPERWEAPONS[palace.type].name);
    setText(state, palace.ready ? 'AIM' : clock(palace.seconds));
  };
}
