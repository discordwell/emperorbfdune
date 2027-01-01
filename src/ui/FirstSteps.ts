import type { GameContext } from '../core/GameContext';
import { Harvester, Health, MoveTarget, Owner, Position, Speed, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { purposeOfBuilding } from '../config/Purpose';
import type { UnitDef } from '../config/UnitDefs';
import { ARMY, inQueue, isGathered, middleOf, readiness, toPlace } from './Advice';
import { button, el, setText } from './dom';
import { glyph } from './glyphs';
import { byFinger } from './hand';
import { isSpiceKnown } from './Standing';

const PLAYER = 0;
const KEY = 'ebfd_hints';
/** Whether the line for beginners is shown; the options have a switch for it. */
export const hasHints = (): boolean => localStorage.getItem(KEY) !== 'off';
export function setHints(on: boolean): void { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, 'off'); }

/** Units that one press on the line orders at most */
const MOST_AT_ONCE = 5;
/** World units round an army in which a building counts as reached. */
const AT_ENEMY = 36;

interface Hint { text: string; /** The button of the side bar that leads on */ type?: string; /** Does what the text says. */ go?: () => void }
/** null: done, or not possible in this battle. */
type Step = () => Hint | null;
interface Fighter { eid: number; x: number; z: number }

const aOrAn = (name: string): string => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`;
const isNear = (a: { x: number; z: number }, b: { x: number; z: number }): boolean => Math.hypot(a.x - b.x, a.z - b.z) < AT_ENEMY;

/**
 * One quiet line for somebody who plays for the first time: what to do next. It looks at the battle and not at what was
 * pressed, so whoever does things in another order is never told to do them again. A press on it does what it says.
 * It ends with one press on its cross, or with a victory over an enemy who is not easy. Missions have lines of their own.
 */
export function guideFirstBattle(ctx: GameContext): () => void {
  if (ctx.house.gameMode !== 'skirmish') return () => {};
  const { game, productionSystem, buildingPlacement, sidebar, gameRules, selectionManager, commandManager, commands, scene, house } = ctx;
  const own = (suffix: string): string => house.prefix + suffix;

  let go: (() => void) | undefined;
  const label = el('span');
  const line = el('div', 'msg live step', [
    button('', [label], () => go?.()),
    button('end', glyph('close', 16), () => { setHints(false); show(null); }),
  ]);
  line.lastElementChild!.setAttribute('aria-label', 'No more hints');
  document.getElementById('alerts')?.after(line);
  const show = (hint: Hint | null): void => {
    line.hidden = hint === null;
    sidebar.suggest(hint?.type ?? null);
    go = hint?.go;
    if (hint) setText(label, hint.text);
  };
  show(null);

  const nameOf = (eid: number): string => (commands.unitDef(eid) ?? commands.buildingDef(eid))?.name ?? '';
  const buildings = (owner = PLAYER): number[] => buildingQuery(game.getWorld()).filter(eid => Owner.playerId[eid] === owner && Health.current[eid] > 0);
  const units = (owner = PLAYER): number[] => unitQuery(game.getWorld()).filter(eid => Owner.playerId[eid] === owner && Health.current[eid] > 0 && Position.x[eid] >= 0);
  /** Those who march and shoot on the ground: no scouts, engineers, harvesters or aircraft. */
  const fighters = (): Fighter[] => units().filter(eid => commands.isArmed(eid) && !commands.unitDef(eid)?.canFly).map(eid => ({ eid, x: Position.x[eid], z: Position.z[eid] }));
  const isSelected = (army: Fighter[]): boolean => {
    const selected = new Set(selectionManager.getSelectedEntities());
    return army.filter(({ eid }) => selected.has(eid)).length >= army.length * 0.8;
  };
  const take = (army: Fighter[]): void => {
    const middle = middleOf(army);
    if (!middle) return;
    selectionManager.select(army.map(({ eid }) => eid));
    scene.panTo(middle.x, middle.z);
  };
  const press = (): string => byFinger() ? 'Tap' : commandManager.leftOrders ? 'Click' : 'Right click';

  /** What is being made, or the offer to order it. */
  const order = (type: string, text: string, count = 1): Hint | null => {
    const isBuilding = gameRules.buildings.has(type), { harvestSystem } = ctx;
    const made = inQueue(type, productionSystem.getQueue(PLAYER, isBuilding, isBuilding ? undefined : gameRules.units.get(type)?.infantry ? 'infantry' : 'vehicle'));
    if (made?.kind === 'building') return { text: `${getShortName(made.type)} is being built: ${Math.floor(made.progress * 100)}%${made.then ? `. Then ${getShortName(made.then)}` : ''}`, go: () => sidebar.point(type) };
    if (productionSystem.getBuildBlockReason(PLAYER, type, isBuilding)) return null;
    if (productionSystem.getAdjustedCost(PLAYER, type, isBuilding) > harvestSystem.getSolaris(PLAYER)) return { text: `Next: ${getShortName(type)}, as soon as there is money`, type, go: () => sidebar.point(type) };
    return { text: `Next: ${text}`, type, go: () => sidebar.start(type, count) };
  };
  const placing: Step = () => {
    const now = toPlace(buildingPlacement.describe()?.typeName, buildingPlacement.waiting());
    if (!now) return null;
    if (now.kind === 'inHand') return { text: byFinger() ? 'Tap the green ground, then Place' : 'Click where it shall stand, on the green ground' };
    return { text: `${getShortName(now.type)} is ready: press PLACE`, type: now.type, go: () => sidebar.start(now.type) };
  };
  const stands = (suffix: string) => (): boolean => buildings().some(eid => nameOf(eid) === own(suffix));
  const buildingStep = (suffix: string, isDone = stands(suffix)): Step => () => {
    const type = own(suffix), def = gameRules.buildings.get(type);
    return !def || isDone() ? null : order(type, `build ${aOrAn(getShortName(type))}. ${purposeOfBuilding(gameRules, def)}`);
  };

  const armedKinds = (isInfantry: boolean): UnitDef[] => [...gameRules.units.values()]
    .filter(def => def.name.startsWith(house.prefix) && def.infantry === isInfantry && !def.canFly && def.offered && def.turretAttach && def.cost > 0);
  const infantry = armedKinds(true).sort((a, b) => a.techLevel - b.techLevel || a.cost - b.cost)[0]?.name;
  /** The best vehicle that can be paid now. One that costs less than half of the best is no help against tanks. */
  const vehicle = (): string | undefined => {
    const open = armedKinds(false).filter(({ name }) => !productionSystem.getBuildBlockReason(PLAYER, name, false)).sort((a, b) => b.cost - a.cost);
    const good = open.filter(({ cost }) => cost * 2 >= open[0].cost), money = ctx.harvestSystem.getSolaris(PLAYER);
    return (good.find(({ name }) => productionSystem.getAdjustedCost(PLAYER, name, false) <= money) ?? good[good.length - 1])?.name;
  };

  const economy: Step[] = [
    // Enough power for the Outpost, and not one Windtrap after the other
    buildingStep('SmWindtrap', () => {
      const { produced, consumed } = productionSystem.getPowerInfo(PLAYER);
      return produced > 0 && produced - consumed >= (stands('Outpost')() ? 0 : gameRules.buildings.get(own('Outpost'))?.powerUsed ?? 0);
    }),
    buildingStep('Barracks'),
    buildingStep('Outpost'),
    () => {
      const count = fighters().length;
      if (!infantry || count >= ARMY || productionSystem.getBuildBlockReason(PLAYER, infantry, false)) return null;
      const isTraining = productionSystem.getQueue(PLAYER, false, 'infantry').length > 0;
      return { text: `${isTraining ? 'Men are being trained' : 'Next: train men'}. ${count} of ${ARMY} fighters`, type: infantry, go: () => isTraining ? sidebar.point(infantry) : sidebar.start(infantry, ARMY - count) };
    },
    // Without spice it would only cost money
    () => units().filter(eid => hasComponent(game.getWorld(), Harvester, eid)).length < 2 && isSpiceKnown(ctx.terrain, ctx.fogOfWar) ? order('Harvester', 'buy a second Harvester. More spice, more money') : null,
  ];

  /** In money, as far as it is alive. */
  const worthOf = (eids: number[]): number => eids.reduce((sum, eid) => sum + ((commands.unitDef(eid) ?? commands.buildingDef(eid))?.cost ?? 0) * Health.current[eid] / Math.max(1, Health.max[eid]), 0);
  /** It knows more than the player may see: the advice shall be right, and it gives away no more than how ready he is. */
  const armyReadiness = (army: Fighter[]): number => readiness(army.length, worthOf(army.map(({ eid }) => eid)),
    ctx.opponents.map((_, i) => worthOf([...units(i + 1), ...buildings(i + 1)].filter(eid => commands.isArmed(eid)))));

  const isHome = (at: Fighter): boolean => buildings().some(eid => isNear(at, { x: Position.x[eid], z: Position.z[eid] }));
  const isMarching = (army: Fighter[], share: number): boolean => army.filter(({ eid }) => MoveTarget.active[eid] === 1).length >= army.length / share;
  const onItsWay = (army: Fighter[]): Hint => ({ text: 'Your army is on its way', go: () => take(army) });
  /** Once the army has left it is not told to go home, whatever it loses. */
  const march: Step = () => {
    const army = fighters(), middle = middleOf(army);
    if (!middle || army.length < 3 || isHome(middle)) return null;
    if (ctx.remembered.all().some(seen => isNear(seen, middle))) return { text: `Your army is there. ${press()} what shoots, then each building`, go: () => take(army) };
    return isMarching(army, 3) ? onItsWay(army) : null;
  };
  const war: Step[] = [
    () => {
      if (ctx.remembered.count > 0) return null;
      const [scout] = units().filter(eid => commands.isArmed(eid) || commands.unitDef(eid)?.stealth).sort((a, b) => Speed.max[b] - Speed.max[a]);
      // While he is on his way there is more to do at home
      if (scout === undefined || MoveTarget.active[scout] === 1) return null;
      if (selectionManager.getSelectedEntities().includes(scout)) return { text: byFinger() ? 'Tap the ground at the edge of the dark' : `${press()} a dark part of the radar` };
      return {
        text: `Next: find the enemy. Press here for ${aOrAn(getShortName(nameOf(scout)))}`,
        go: () => { selectionManager.select([scout]); scene.panTo(Position.x[scout], Position.z[scout]); },
      };
    },
    buildingStep('Factory'),
    () => {
      const ready = armyReadiness(fighters()), type = vehicle() ?? infantry;
      if (ready >= 1 || !type) return null;
      // Who is rich need not press once for each
      const count = Math.max(1, Math.min(MOST_AT_ONCE, Math.floor(ctx.harvestSystem.getSolaris(PLAYER) / productionSystem.getAdjustedCost(PLAYER, type, false) / 2)));
      const hint = order(type, `build ${count > 1 ? `${count} × ${getShortName(type)}` : aOrAn(getShortName(type))}`, count);
      return hint && { ...hint, text: `${hint.text}. Army ${Math.floor(ready * 100)}% ready to attack` };
    },
    () => {
      const army = fighters(), middle = middleOf(army);
      if (!middle || ctx.remembered.count === 0) return null;
      if (isHome(middle) && !isGathered(army)) {
        return { text: isMarching(army, 5) ? 'Your army gathers' : 'Next: gather your army. Press here', go: () => { take(army); ctx.orders.give({ type: 'move', eids: army.map(({ eid }) => eid), x: middle.x, z: middle.z }); } };
      }
      if (isMarching(army, 2)) return onItsWay(army);
      if (isSelected(army)) return { text: `${byFinger() ? 'Tap the crossed swords' : 'Press A'}, then the enemy on the radar` };
      return { text: 'Next: attack. Press here for all your fighters', go: () => take(army) };
    },
  ];
  const steps = [march, ...economy, ...war];
  /** Only units are left of the enemy: another line says so. */
  const isBeaten = (): boolean => !ctx.opponents.some((_, i) => buildings(i + 1).some(eid => !commands.buildingDef(eid)?.excludeFromSkirmishLose));

  let looks = 0, isOver = false;
  EventBus.on('game:decided', ({ won }) => {
    isOver = true;
    if (won && ctx.opponents.some(({ difficulty }) => difficulty !== 'easy')) setHints(false);
  });
  return () => {
    if (game.getTickCount() < 30 || ++looks % 3 !== 0) return;
    if (isOver || !hasHints()) { if (!line.hidden) show(null); return; }
    let hint = placing();
    if (!hint && !isBeaten()) for (const step of steps) if ((hint = step())) break;
    show(hint);
  };
}
