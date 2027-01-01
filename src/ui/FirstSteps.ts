import type { GameContext } from '../core/GameContext';
import { Harvester, Health, MoveTarget, Owner, Position, Speed, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { bookOf, type Combatant } from '../ai/Book';
import { getShortName } from '../config/DisplayNames';
import { opens, purposeOfBuilding } from '../config/Purpose';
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
/** So much money beside what is being built lies idle: a further Factory turns it into tanks faster. */
const RICH = 3000;
/** So much money spent on one kind, but no more than so many of it, show what it is worth to an army that has a limit. */
const SAMPLE = 3000, AT_MOST = 4;
/** More of them make nothing faster. */
const FACTORIES = 3;
/** With fewer there is not enough money for three Factories. */
const HARVESTERS = 4;
/** How much less one more of a kind counts of which there are many: each kind has somebody against whom it is weak. */
const MIXED = 2.5;
/** Fewer than that are no attack. */
const TROOP = 3;
/** So many of an army find room round one enemy. */
const MANY = 12;
/** So many new fighters at home are worth sending after the others. */
const RESERVE = 5;
/** World units round an army in which a building counts as reached. */
const AT_ENEMY = 36;
/** So near to a gun stand those who cover it */
const BESIDE = 28;

export interface Hint {
  text: string;
  /** The button of the side bar that leads on */
  button?: string;
  /** Does what the text says. */
  go?: () => void;
  /** It only tells how things go: whatever there is to do comes before it. */
  isNews?: boolean;
}
/** null: done, or not possible in this battle. */
type Step = () => Hint | null;
interface Fighter { eid: number; x: number; z: number }

const aOrAn = (name: string): string => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`;
const isNear = (a: { x: number; z: number }, b: { x: number; z: number }): boolean => Math.hypot(a.x - b.x, a.z - b.z) < AT_ENEMY;

/**
 * One quiet line for somebody who plays for the first time: what to do next. A press on it does what it says.
 * It ends with one press on its cross, or with a victory over an enemy who is not easy. Missions have lines of their own.
 */
export function guideFirstBattle(ctx: GameContext): () => void {
  if (ctx.house.gameMode !== 'skirmish') return () => {};
  const { game, sidebar } = ctx, advise = firstSteps(ctx);

  let go: (() => void) | undefined;
  // Once for each line: the second press of a double click would order everything twice
  const press = (): void => { const run = go; go = undefined; run?.(); };
  const label = el('span');
  const line = el('div', 'msg live step', [
    button('', [label], press),
    button('end', glyph('close', 16), () => { setHints(false); show(null); }),
  ]);
  line.lastElementChild!.setAttribute('aria-label', 'No more hints');
  document.getElementById('alerts')?.after(line);
  const show = (hint: Hint | null): void => {
    line.hidden = hint === null;
    sidebar.suggest(hint?.button ?? null);
    go = hint?.go;
    if (hint) setText(label, hint.text);
  };
  show(null);

  let looks = 0, isOver = false;
  EventBus.on('game:decided', ({ won }) => {
    isOver = true;
    if (won && ctx.opponents.some(({ difficulty }) => difficulty !== 'easy')) setHints(false);
  });
  return () => {
    if (game.getTickCount() < 30 || ++looks % 3 !== 0) return;
    if (isOver || !hasHints()) { if (!line.hidden) show(null); return; }
    show(advise());
  };
}

/**
 * What a beginner should do now, or null when there is nothing to say. It looks at the battle and not at what was
 * pressed, so whoever does things in another order is never told to do them again.
 */
export function firstSteps(ctx: GameContext): () => Hint | null {
  const { game, productionSystem, buildingPlacement, sidebar, gameRules, selectionManager, commandManager, commands, scene, house } = ctx;
  const own = (suffix: string): string => house.prefix + suffix, book = bookOf(ctx);

  const money = (): number => ctx.harvestSystem.getSolaris(PLAYER);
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

  /** What is being made, or the offer to order it. */
  const order = (type: string, text: string, count = 1): Hint | null => {
    const isBuilding = gameRules.buildings.has(type);
    const line = isBuilding ? undefined : gameRules.units.get(type)?.infantry ? 'infantry' : 'vehicle';
    const made = inQueue(type, productionSystem.getQueue(PLAYER, isBuilding, line));
    if (made?.kind === 'building' && productionSystem.getQueueProgress(PLAYER, isBuilding, line)?.waitsForMoney) return { text: `${getShortName(made.type)} waits for money`, go: () => sidebar.point(type) };
    if (made?.kind === 'building') return { text: `${getShortName(made.type)} is being built: ${Math.floor(made.progress * 100)}%${made.then ? `. Then ${getShortName(made.then)}` : ''}`, go: () => sidebar.point(type) };
    if (productionSystem.getBuildBlockReason(PLAYER, type, isBuilding)) return null;
    if (productionSystem.getAdjustedCost(PLAYER, type, isBuilding) > money()) return { text: `Next: ${getShortName(type)}, as soon as there is money`, button: type, go: () => sidebar.point(type) };
    return { text: `Next: ${text}`, button: type, go: () => sidebar.start(type, count) };
  };
  const placing: Step = () => {
    const now = toPlace(buildingPlacement.describe()?.typeName, buildingPlacement.waiting());
    if (!now) return null;
    if (now.kind === 'inHand') {
      const isWithDoor = gameRules.buildings.get(buildingPlacement.describe()!.typeName)?.occupy.some(row => row.includes('s'));
      return { text: `${byFinger() ? 'Tap the green ground, then Place' : 'Click where it shall stand, on the green ground'}${isWithDoor ? '. Yellow is its way out' : ''}` };
    }
    return { text: `${getShortName(now.type)} is ready: press PLACE`, button: now.type, go: () => sidebar.start(now.type) };
  };
  const count = (suffix: string): number => buildings().filter(eid => nameOf(eid) === own(suffix)).length;
  const buildingStep = (suffix: string, isDone = (): boolean => count(suffix) > 0): Step => () => {
    const type = own(suffix), def = gameRules.buildings.get(type);
    return !def || isDone() ? null : order(type, `build ${aOrAn(getShortName(type))}. ${purposeOfBuilding(gameRules, def)}`);
  };

  const armedKinds = (isInfantry: boolean): UnitDef[] => [...gameRules.units.values()]
    .filter(def => def.name.startsWith(house.prefix) && def.infantry === isInfantry && !def.canFly && def.offered && def.turretAttach && def.cost > 0);
  const infantry = armedKinds(true).sort((a, b) => a.techLevel - b.techLevel || a.cost - b.cost)[0]?.name;
  const combatants = (eids: number[]): Combatant[] => eids.filter(eid => commands.isArmed(eid)).map(eid => ({ kind: book.of(eid), health: Health.current[eid] }));
  /** Who can shoot for each enemy. It is more than the player may see: the advice shall be right, and it gives away no more than how ready he is. */
  const foes = (): Combatant[][] => ctx.opponents.map((_, i) => combatants([...units(i + 1), ...buildings(i + 1)]));
  /** How a fight against the strongest of them would go: 1 is even. */
  const odds = (army: Combatant[], against = foes()): number => Math.min(...against.map(foe => book.odds(army, foe)));
  /** The kind that helps the army most against this enemy for the same money, of those that can be paid now. */
  const best = (isInfantry: boolean): string | undefined => {
    const open = armedKinds(isInfantry).filter(({ name }) => !productionSystem.getBuildBlockReason(PLAYER, name, false));
    const payable = open.filter(({ name }) => productionSystem.getAdjustedCost(PLAYER, name, false) <= money());
    const army = combatants(fighters().map(({ eid }) => eid)), against = foes();
    const worth = army.reduce((sum, { kind }) => sum + kind.cost, 1);
    const gain = ({ name, cost }: UnitDef): number => {
      const kind = book.named(name), share = army.filter(one => one.kind === kind).length * cost / worth;
      const sample = Array.from({ length: Math.ceil(Math.min(SAMPLE / cost, AT_MOST)) }, () => ({ kind, health: kind.health }));
      return odds([...army, ...sample], against) / (1 + MIXED * share);
    };
    return (payable.length ? payable : open).sort((a, b) => gain(b) - gain(a))[0]?.name;
  };

  const economy: Step[] = [
    // Enough power for the Outpost, and not one Windtrap after the other
    buildingStep('SmWindtrap', () => {
      const { produced, consumed } = productionSystem.getPowerInfo(PLAYER);
      return produced > 0 && produced - consumed >= (count('Outpost') ? 0 : gameRules.buildings.get(own('Outpost'))?.powerUsed ?? 0);
    }),
    buildingStep('Barracks'),
    buildingStep('Outpost'),
    () => {
      const size = fighters().length;
      if (!infantry || size >= ARMY || productionSystem.getBuildBlockReason(PLAYER, infantry, false)) return null;
      const isTraining = productionSystem.getQueue(PLAYER, false, 'infantry').length > 0;
      return {
        text: `${isTraining ? 'Men are being trained' : 'Next: train men'}. ${size} of ${ARMY} fighters`, button: infantry,
        go: () => isTraining ? sidebar.point(infantry) : sidebar.start(infantry, ARMY - size), isNews: isTraining && count('Factory') > 0,
      };
    },
    // Without spice it would only cost money
    () => units().filter(eid => hasComponent(game.getWorld(), Harvester, eid)).length < HARVESTERS && isSpiceKnown(ctx.terrain, ctx.fogOfWar) ? order('Harvester', 'buy another Harvester. More spice, more money') : null,
  ];

  const armyReadiness = (army: Fighter[]): number => productionSystem.roomForUnits(PLAYER) <= 0 ? 1 : readiness(army.length, odds(combatants(army.map(({ eid }) => eid))));

  const upgradeStep = (suffix: string): Step => () => {
    const type = own(suffix), running = productionSystem.getUpgradeProgress(PLAYER, type);
    if (running) return { text: `${getShortName(type)} is being upgraded: ${Math.floor(running.progress * 100)}%`, isNews: true };
    const opened = opens(gameRules, type, true, name => name.startsWith(house.prefix)).map(getShortName);
    if (opened.length === 0 || !productionSystem.canUpgrade(PLAYER, type) || money() < productionSystem.getUpgradeCost(type)) return null;
    return { text: `Next: upgrade the ${getShortName(type)}. Opens ${opened.slice(0, 2).join(', ')}`, button: `up:${type}`, go: () => sidebar.upgrade(type) };
  };
  /** The lines are never empty while there is money, also during an attack. */
  const arm = (isInfantry: boolean): Step => () => {
    const line = productionSystem.getQueue(PLAYER, false, isInfantry ? 'infantry' : 'vehicle'), ready = Math.floor(armyReadiness(fighters()) * 100);
    const state = ready < 100 ? `. Army ${ready}% ready to attack` : '';
    const type = line[0]?.typeName ?? best(isInfantry);
    if (!type || productionSystem.roomForUnits(PLAYER) <= 0) return null;
    // Who is rich need not press once for each
    const many = Math.max(1, Math.min(MOST_AT_ONCE, Math.floor(money() / productionSystem.getAdjustedCost(PLAYER, type, false) / 2)));
    const hint = order(type, `build ${many > 1 ? `${many} × ${getShortName(type)}` : aOrAn(getShortName(type))}`, many);
    return hint && { ...hint, text: hint.text + state, isNews: line.length > 0 || money() < productionSystem.getAdjustedCost(PLAYER, type, false) };
  };
  const spend: Step[] = [
    buildingStep('Factory'),
    upgradeStep('Factory'),
    () => {
      const type = own('Factory'), now = count('Factory');
      return now >= FACTORIES || money() < RICH || productionSystem.roomForUnits(PLAYER) <= 0 ? null : order(type, `build another Factory. Tanks come ${now === 1 ? 'twice' : 'three times'} as fast`);
    },
    arm(false),
    arm(true),
  ];

  const isHome = (at: Fighter): boolean => buildings().some(eid => isNear(at, { x: Position.x[eid], z: Position.z[eid] }));
  const isBusy = ({ eid }: Fighter): boolean => MoveTarget.active[eid] === 1 || ctx.combatSystem.targetOf(eid) >= 0;
  const areBusy = (army: Fighter[], share: number): boolean => army.filter(isBusy).length >= army.length / share;
  const onItsWay = (army: Fighter[]): Hint => ({ text: 'Your army is on its way', go: () => take(army), isNews: true });
  const attack = (where: string): string => `${byFinger() ? 'Tap Attack' : 'Press A'}, then ${where}`;
  const isThere = (army: Fighter[]): boolean => { const middle = middleOf(army); return middle !== undefined && ctx.remembered.all().some(seen => isNear(seen, middle)); };
  /** Those who are at the enemy, or on their way. A few who stand about somewhere are no attack. */
  const attackers = (): Fighter[] => {
    const army = fighters().filter(one => !isHome(one));
    return army.length >= TROOP && (isThere(army) || areBusy(army, 2)) ? army : [];
  };
  /** The enemy building that lies nearest to where most of them are, or that place. */
  const nextGoal = (army: Fighter[]): { x: number; z: number } | undefined => {
    const middle = middleOf(army), far = (at: { x: number; z: number }): number => Math.hypot(at.x - middle!.x, at.z - middle!.z);
    return middle && (ctx.remembered.all().filter(at => isNear(at, middle)).sort((a, b) => far(a) - far(b))[0] ?? middle);
  };
  /** The dearest enemy who shoots at the army while hardly anybody shoots back: on the attack they keep to what is near, be it only a house. */
  const unanswered = (army: Fighter[]): number | undefined => {
    const { combatSystem } = ctx, own = new Set(army.map(({ eid }) => eid)), aims = army.map(({ eid }) => combatSystem.targetOf(eid));
    return ctx.opponents.flatMap((_, i) => units(i + 1))
      .filter(eid => commands.isArmed(eid) && !commands.unitDef(eid)?.canFly && own.has(combatSystem.targetOf(eid)) && combatSystem.sight.sees(PLAYER, Position.x[eid], Position.z[eid])
        && aims.filter(aim => aim === eid).length < Math.min(army.length, MANY) / 4)
      .sort((a, b) => (commands.unitDef(b)?.cost ?? 0) - (commands.unitDef(a)?.cost ?? 0))[0];
  };
  /** One among many: who runs at the gun behind them is shot down on the way. */
  const isCovered = (foe: number, army: Fighter[]): boolean => {
    const at = { x: Position.x[foe], z: Position.z[foe] }, { sight } = ctx.combatSystem;
    return units(Owner.playerId[foe]).filter(eid => eid !== foe && commands.isArmed(eid) && sight.sees(PLAYER, Position.x[eid], Position.z[eid])
      && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < BESIDE).length > army.length / 4;
  };
  const gather = (army: Fighter[]): void => { const { x, z } = middleOf(army)!; take(army); ctx.orders.give({ type: 'move', eids: army.map(({ eid }) => eid), x, z }); };
  /** Once the army has left it is not told to go home, whatever it loses. Who is made meanwhile goes after it. */
  const attacking = (army: Fighter[]): Step[] => [
    () => {
      const foe = unanswered(army);
      if (foe === undefined || isCovered(foe, army)) return null;
      return { text: `${getShortName(nameOf(foe))} shoots at your army. Press here: all against it`, go: () => { take(army); ctx.orders.give({ type: 'attack', eids: army.map(({ eid }) => eid), target: foe }); } };
    },
    () => {
      const reserve = fighters().filter(one => isHome(one) && !isBusy(one)), to = nextGoal(army);
      if (reserve.length < RESERVE || !to || armyReadiness([...army, ...reserve]) < 1) return null;
      return { text: `Next: ${reserve.length} new fighters. Press here to send them after the army`, go: () => ctx.orders.give({ type: 'attackMove', eids: reserve.map(({ eid }) => eid), x: to.x, z: to.z }) };
    },
    ...spend,
    () => {
      if (!isThere(army)) return onItsWay(army);
      if (areBusy(army, 2)) return { text: 'Your army fights', go: () => take(army), isNews: true };
      return isSelected(army) ? { text: attack('an enemy building') } : { text: 'Your army is there. Press here to choose it', go: () => take(army) };
    },
  ];
  const war: Step[] = [
    () => {
      if (ctx.remembered.count > 0) return null;
      const [scout] = units().filter(eid => commands.isArmed(eid) || commands.unitDef(eid)?.stealth).sort((a, b) => Speed.max[b] - Speed.max[a]);
      // While he is on his way there is more to do at home
      if (scout === undefined || MoveTarget.active[scout] === 1) return null;
      // The radar listens to the right button, whichever gives the orders on the ground
      if (selectionManager.getSelectedEntities().includes(scout)) return { text: byFinger() ? 'Tap the ground at the edge of the dark' : 'Right click a dark part of the radar' };
      return {
        text: `Next: find the enemy. Press here for ${aOrAn(getShortName(nameOf(scout)))}`,
        go: () => { selectionManager.select([scout]); scene.panTo(Position.x[scout], Position.z[scout]); },
      };
    },
    ...spend,
    () => {
      const army = fighters(), middle = middleOf(army);
      if (!middle || ctx.remembered.count === 0 || armyReadiness(army) < 1) return null;
      if (!isGathered(army)) {
        if (areBusy(army, 5)) return { text: 'Your army gathers', isNews: true };
        return { text: 'Next: gather your army. Press here', go: () => gather(army) };
      }
      if (areBusy(army, 2)) return onItsWay(army);
      if (isSelected(army)) return { text: attack('the enemy on the radar') };
      return { text: 'Next: attack. Press here for all your fighters', go: () => take(army) };
    },
  ];
  const steps = (): Step[] => { const army = attackers(); return army.length > 0 ? attacking(army) : [...economy, ...war]; };
  /** Only units are left of the enemy: another line says so. */
  const isBeaten = (): boolean => !ctx.opponents.some((_, i) => buildings(i + 1).some(eid => !commands.buildingDef(eid)?.excludeFromSkirmishLose));

  return () => {
    const first = placing();
    if (first || isBeaten()) return first;
    let news: Hint | null = null;
    for (const step of steps()) {
      const hint = step();
      if (hint && !hint.isNews) return hint;
      news ??= hint;
    }
    return news;
  };
}
