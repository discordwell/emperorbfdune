import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import type { GameRules } from '../config/RulesParser';
import { EventBus } from '../core/EventBus';
import { Owner } from '../core/ECS';
import { getShortName } from '../config/DisplayNames';
import { count, list } from '../config/Words';
import { superweaponOf, type Superweapon } from '../simulation/SuperweaponSystem';
import { button, el, setText } from './dom';
import { explain, keyLine } from './Tooltip';

export const SUPERWEAPONS: Record<Superweapon, { name: string; does: string }> = {
  DeathHand: { name: 'Death Hand Missile', does: 'destroys units and most buildings in the circle, your own too' },
  HawkStrike: { name: 'Hawk Strike', does: 'enemy units in the circle run away' },
  ChaosLightning: { name: 'Chaos Lightning', does: 'enemy units in the circle shoot at each other' },
};
/** What a palace is for: 'Hawk Strike: enemy units in the circle run away'. Empty for all other buildings. */
export function weaponOfPalace(rules: GameRules, building: string): string {
  const weapon = [...rules.units.values()].filter(unit => unit.primaryBuilding === building).map(superweaponOf).find(one => one !== null);
  return weapon ? `${SUPERWEAPONS[weapon].name}: ${SUPERWEAPONS[weapon].does}` : '';
}
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** The next click on the ground or the radar fires. Nothing happens while the weapon still loads. */
export function aimPalaceWeapon(ctx: GameContext): void {
  const { superweaponSystem, commandManager, orders, selectionPanel } = ctx;
  const palace = superweaponSystem.palaceOf(PLAYER);
  EventBus.emit('ui:sound', { cue: palace?.ready ? 'click' : 'denied' });
  if (!palace) return;
  const { name, does } = SUPERWEAPONS[palace.type];
  if (!palace.ready) { selectionPanel.addMessage(`${name} ready in ${clock(palace.seconds)}`, 'var(--warn)'); return; }
  commandManager.aim({
    label: `${name}: ${does}`, cursor: 'aim', radius: palace.radius, says: at => `${name}: ${inCircle(ctx, palace.type, at, palace.radius)}`,
    act: ({ x, z }) => orders.give({ type: 'palace', x, z }),
  });
}

/** Whom it would meet there, as far as the player can see */
function inCircle({ superweaponSystem, unitRenderer, commands, remembered, gameRules }: GameContext, weapon: Superweapon, { x, z }: { x: number; z: number }, radius: number): string {
  const met = superweaponSystem.within(weapon, PLAYER, x, z).filter(eid => unitRenderer.isShown(eid)), own = met.filter(eid => Owner.playerId[eid] === PLAYER).length;
  const buildings = met.filter(eid => Owner.playerId[eid] !== PLAYER && commands.buildingDef(eid)).length, units = met.length - own - buildings;
  const names = [...buildings > 0 ? [count(buildings, 'enemy building')] : [], ...units > 0 ? [count(units, 'enemy unit')] : [], ...own > 0 ? [`${own} of your own`] : []];
  // His yard stood in the circle, seen before and out of sight now, and the line said that nobody was there
  const known = weapon === 'DeathHand' ? remembered.within(x, z, radius).filter(({ type }) => !gameRules.buildings.get(type)?.wall) : [], kinds = [...new Set(known.map(({ type }) => getShortName(type)))];
  const seenBefore = kinds.length > 3 ? count(known.length, 'building') : list(kinds);
  const parts = [...names.length > 0 ? [`${list(names)} in the circle`] : [], ...known.length > 0 ? [`${seenBefore} seen there before`] : []];
  return parts.join(', ') || (weapon === 'DeathHand' ? 'nobody in sight there' : 'no enemy units in sight there');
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
    setText(state, palace.ready ? 'AIM' : `${palace.slow ? 'Low power ' : ''}${clock(palace.seconds)}`);
  };
}
