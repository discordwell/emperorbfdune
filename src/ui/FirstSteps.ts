import type { GameContext } from '../core/GameContext';
import { PLAYER, WATCHES } from '../core/Me';
import { Harvester, Health, MoveTarget, Owner, Position, Speed, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { bookOf, type Combatant } from '../ai/Book';
import { getShortName } from '../config/DisplayNames';
import { otherRock } from '../input/OtherRock';
import { opens, purposeOfBuilding } from '../config/Purpose';
import { count as countOf } from '../config/Words';
import type { UnitDef } from '../config/UnitDefs';
import { isLesson } from '../campaign/Lesson';
import { hasBase } from '../input/BaseControls';
import { sellPrice } from '../simulation/Deaths';
import { NEUTRAL } from '../simulation/Diplomacy';
import { ARMY, inQueue, isGathered, middleOf, readiness, toPlace } from './Advice';
import { button, el, setText } from './dom';
import { glyph } from './glyphs';
import { byFinger } from './hand';
import { isSpiceKnown } from './Standing';
import { placeOf } from '../campaign/goals/Look';
import { enemiesOf, ownSide, sideName } from './Sides';
import { TILE_SIZE, worldToTile } from '../utils/MathUtils';

const KEY = 'ebfd_hints';
/** They ended by themselves, and the next battle says so */
const WON = 'won';
/** Whether the line for beginners is shown; the options have a switch for it. */
/** Somebody has asked for them: then they stay after a victory too. */
const WANTED = 'on';
export const hasHints = (): boolean => [null, WANTED].includes(localStorage.getItem(KEY));
export function setHints(on: boolean): void { localStorage.setItem(KEY, on ? WANTED : 'off'); }

/** Units that one press on the line orders at most, and so many times as many in a large battle */
const MOST_AT_ONCE = 5;
/** So much money beside what is being built lies idle: a further Factory turns it into tanks faster. */
const RICH = 3000;
/** So much money spent on one kind, but no more than so many of it, show what it is worth to an army that has a limit. */
const SAMPLE = 3000, AT_MOST = 4;
/** More of them make nothing faster. */
const FACTORIES = 3;
/** With fewer there is not enough money for three Factories. */
const HARVESTERS = 4;
/** Hard has fourteen after ten minutes. Against him the line asks for so many, above the first ones one more for every two tanks. */
const AGAINST_HARD = 10;
/** How much less one more of a kind counts of which there are many: each kind has somebody against whom it is weak. */
const MIXED = 2.5;
/** Fewer than that are no attack. */
const TROOP = 3;
/** So many of an army find room round one enemy. */
const MANY = 12;
/** Steps for which a line in the middle of a fight stays as it is */
const STANDS = 6 * 25;
/** So many new fighters at home are worth sending after the others. */
const RESERVE = 5;
/** World units round an army in which a building counts as reached. */
const AT_ENEMY = 36;
/** What a whole base has besides its makers, the next one first */
const LATER = ['Hanger', 'Starport', 'Palace'];
/** World units from the place for its yard at which an MCV has come to it */
const ARRIVED = 10;
/** So near to a gun stand those who cover it */
const BESIDE = 28;
/** World units from a building in which an enemy stands in the base, and what such a visit costs at least to be worth a word. */
const AT_HOME = 26, RAID = 300;
/** So many fighters, so many times stronger than the enemy, have won: they need no more tanks, and need not wait for each other. */
const PLENTY = 25, MORE_THAN_ENOUGH = 4;
/** In a mission nobody knows how strong the enemy of its script will be. With so many one goes for its goal and makes no more: the line asked for a twenty-fifth Sand Bike. */
const ENOUGH = 40;
/** Men who are so much worse for their money than vehicles are not advised (Book.matchUp): Buzzsaws and Minotaurus had them for breakfast. */
const LAME = 0.7;
/** After so many lost scouts the army looks for the enemy itself. */
const SCOUTS = 2;

export interface Hint {
  text: string;
  /** The button of the side bar that leads on */
  button?: string;
  /** Does what the text says. */
  go?: () => void;
  /** It only tells how things go: whatever there is to do comes before it. */
  isNews?: boolean;
  /** About the fight itself: a phone shows it also while there is one in the picture */
  isUrgent?: boolean;
}
/** null: done, or not possible in this battle. */
type Step = () => Hint | null;
interface Fighter { eid: number; x: number; z: number }

const aOrAn = (name: string): string => `${/^[AEIOU]/.test(name) ? 'an' : 'a'} ${name}`;
const isNear = (a: { x: number; z: number }, b: { x: number; z: number }): boolean => Math.hypot(a.x - b.x, a.z - b.z) < AT_ENEMY;

let hinted: string | null = null;
/** The button of the side bar that the line for beginners points at now */
export const hintedButton = (): string | null => hinted;

/**
 * One quiet line for somebody who plays for the first time: what to do next. A press on it does what it says.
 * Its cross closes what it says now, and then a line offers to end them all. They end by themselves with a victory over an
 * enemy who is not easy. In a mission it speaks of the base only: whom to attack says the list of its goals.
 */
export function guideFirstBattle(ctx: GameContext): () => void {
  const isMission = ctx.mission !== null;
  if (ctx.house.gameMode === 'observer' || WATCHES || (ctx.mission && isLesson(ctx.mission.battle))) return () => {};
  const { game, sidebar, selectionPanel: { feed } } = ctx;
  /** What was closed is not said again in this battle, whatever its numbers are by then. */
  const closed = new Set<string>(), kindOf = ({ text, button }: Hint): string => text.startsWith('Next') && button || text.replace(/\d+/g, '');
  const advise = firstSteps(ctx, hint => closed.has(kindOf(hint)), isMission);

  let go: (() => void) | undefined;
  // Once for each line: the second press of a double click would order everything twice
  const press = (): void => { const run = go; go = undefined; run?.(); };
  const label = el('span');
  const line = el('div', 'msg live step', [
    button('end', glyph('close', 16), () => close()),
    button('', [label], press),
  ]);
  line.firstElementChild!.setAttribute('aria-label', 'Close this hint');
  document.getElementById('alerts')?.after(line);
  let shown: Hint | null = null;
  const show = (hint: Hint | null): void => {
    shown = hint;
    hinted = hint?.button ?? null;
    line.hidden = hint === null;
    line.classList.toggle('urgent', hint?.isUrgent === true);
    sidebar.suggest(hint?.button ?? null);
    go = hint?.go;
    if (hint) setText(label, hint.text);
  };
  show(null);
  const say = (text: string, run?: () => void): void => feed.tell({ text, weight: 'news', color: 'var(--sand)', key: 'hints', isSame: true, go: run });
  const close = (): void => {
    if (shown) closed.add(kindOf(shown));
    show(advise());
    say('Hint closed. Press here to end all hints', () => { setHints(false); show(null); say('No more hints. Options bring them back'); });
  };

  let looks = 0, isOver = false;
  EventBus.on('game:decided', ({ winners }) => {
    isOver = true;
    if (winners.includes(PLAYER) && !isMission && localStorage.getItem(KEY) === null && ctx.opponents.some(({ difficulty }) => difficulty !== 'easy')) localStorage.setItem(KEY, WON);
  });
  return () => {
    if (game.getTickCount() < 30 || ++looks % 3 !== 0) return;
    if (localStorage.getItem(KEY) === WON) {
      setHints(false);
      say('You have won: the hints are off now. Press here to have them back', () => setHints(true));
    }
    if (!hasHints()) closed.clear(); // Whoever calls them back wants them all
    // Who takes his troops away needs no base any more
    if (isOver || ctx.mission?.end.decided || ctx.mission?.retreat.isRetreating(PLAYER) || ctx.victorySystem.isBeaten(PLAYER) || !hasHints() || (isMission && !hasBase(ctx))) { if (!line.hidden) show(null); return; }
    show(advise());
  };
}

/**
 * What a beginner should do now, or null when there is nothing to say. It looks at the battle and not at what was
 * pressed, so whoever does things in another order is never told to do them again.
 */
export function firstSteps(ctx: GameContext, isClosed: (hint: Hint) => boolean = () => false, isMission = false): () => Hint | null {
  const { game, productionSystem, buildingPlacement, sidebar, gameRules, selectionManager, commandManager, commands, scene } = ctx, house = ownSide(ctx);
  const own = (suffix: string): string => house.prefix + suffix, book = bookOf(ctx);

  const money = (): number => ctx.harvestSystem.getSolaris(PLAYER);
  const nameOf = (eid: number): string => (commands.unitDef(eid) ?? commands.buildingDef(eid))?.name ?? '';
  const buildings = (owner = PLAYER): number[] => buildingQuery(game.getWorld()).filter(eid => Owner.playerId[eid] === owner && Health.current[eid] > 0);
  const units = (owner = PLAYER): number[] => unitQuery(game.getWorld()).filter(eid => Owner.playerId[eid] === owner && Health.current[eid] > 0 && Position.x[eid] >= 0);
  /** In a mission they have many sides */
  const hostile = (query: typeof unitQuery): number[] => query(game.getWorld()).filter(eid => Health.current[eid] > 0 && Position.x[eid] >= 0 && commands.relationOf(PLAYER, eid) === 'enemy');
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

  let looked = { version: -1, rooms: new Map<string, boolean>() };
  /** Is there ground where it can stand? Looked at once for each new building: the line asked for a Factory that the button refused. */
  const hasRoom = (type: string): boolean => {
    const { version } = ctx.buildingGrid;
    if (version !== looked.version) looked = { version, rooms: new Map() };
    let is = looked.rooms.get(type);
    if (is === undefined) looked.rooms.set(type, is = buildingPlacement.hasRoomFor(gameRules.buildings.get(type)!));
    return is;
  };
  /** What is being made, or the offer to order it. */
  const order = (type: string, text: string, count = 1): Hint | null => {
    const isBuilding = gameRules.buildings.has(type);
    const line = isBuilding ? undefined : gameRules.units.get(type)?.infantry ? 'infantry' : 'vehicle';
    const made = inQueue(type, productionSystem.getQueue(PLAYER, isBuilding, line));
    if (made?.kind === 'building' && productionSystem.getQueueProgress(PLAYER, isBuilding, line)?.waitsForMoney) return { text: `${getShortName(made.type)} waits for money`, go: () => sidebar.point(type) };
    if (made?.kind === 'building') return { text: `${getShortName(made.type)} is being built: ${Math.floor(made.progress * 100)}%${made.then ? `. Then ${getShortName(made.then)}` : ''}`, go: () => sidebar.point(type) };
    if (productionSystem.getBuildBlockReason(PLAYER, type, isBuilding) || isBuilding && !hasRoom(type)) return null;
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
    const type = own(suffix), def = gameRules.buildings.get(type), isRising = (): boolean => buildings().some(eid => ctx.rising.has(eid) && nameOf(eid) === type);
    return !def || isDone() || isRising() ? null : order(type, `build ${count(suffix) > 0 ? `another ${getShortName(type)}` : aOrAn(getShortName(type))}. ${purposeOfBuilding(gameRules, def)}`);
  };

  const armedKinds = (isInfantry: boolean): UnitDef[] => [...gameRules.units.values()]
    .filter(def => def.name.startsWith(house.prefix) && def.infantry === isInfantry && !def.canFly && def.offered && def.turretAttach && def.cost > 0);
  const infantry = armedKinds(true).sort((a, b) => a.techLevel - b.techLevel || a.cost - b.cost)[0]?.name;
  const combatants = (eids: number[]): Combatant[] => eids.filter(eid => commands.isArmed(eid)).map(eid => ({ kind: book.of(eid), health: Health.current[eid] }));
  /** Who still stands of them. Who can shoot is more than the player may see: the advice shall be right, and it gives away no more than how ready he is. */
  const foes = (): { side: number; men: Combatant[] }[] => isMission ? [{ side: NEUTRAL, men: combatants([...hostile(unitQuery), ...hostile(buildingQuery)]) }]
    : enemiesOf(ctx).map(side => ({ side, eids: [...units(side), ...buildings(side)] })).filter(({ eids }) => eids.length > 0).map(({ side, eids }) => ({ side, men: combatants(eids) }));
  /** The one to begin with: the weakest of those whose base is known, seen from this army. */
  const rival = (army: Combatant[]): { side: number; men: Combatant[] } | undefined => {
    const all = foes(), found = all.filter(({ side }) => ctx.remembered.all().some(({ owner }) => owner === side));
    return (found.length > 0 ? found : all).sort((a, b) => book.odds(army, b.men) - book.odds(army, a.men))[0];
  };
  /** How a fight against him would go: 1 is even. */
  const odds = (army: Combatant[], against = rival(army)?.men ?? []): number => book.odds(army, against);
  /** His name, where there are several */
  const rivalName = (): string | null => {
    const one = foes().length > 1 ? rival(combatants(fighters().map(({ eid }) => eid))) : undefined;
    return one ? sideName(ctx, one.side) : null;
  };
  /** The kind that helps the army most against the enemy for the same money, of those that can be paid now. */
  const best = (kinds: UnitDef[], against = rival(combatants(fighters().map(({ eid }) => eid)))?.men ?? []): string | undefined => {
    const open = kinds.filter(({ name }) => !productionSystem.getBuildBlockReason(PLAYER, name, false));
    const payable = open.filter(({ name }) => productionSystem.getAdjustedCost(PLAYER, name, false) <= money());
    const army = combatants(fighters().map(({ eid }) => eid));
    const worth = army.reduce((sum, { kind }) => sum + kind.cost, 1);
    const gain = ({ name, cost }: UnitDef): number => {
      const kind = book.named(name), share = army.filter(one => one.kind === kind).length * cost / worth;
      const sample = Array.from({ length: Math.ceil(Math.min(SAMPLE / cost, AT_MOST)) }, () => ({ kind, health: kind.health }));
      return odds([...army, ...sample], against) / (1 + MIXED * share);
    };
    return (payable.length ? payable : open).sort((a, b) => gain(b) - gain(a))[0]?.name;
  };

  /** Without a Construction Yard nothing else can be built. */
  const yard: Step = () => {
    if (buildings().some(eid => commands.isYard(eid))) return null;
    const mcv = units().find(eid => commands.unitDef(eid)?.mcv);
    if (mcv === undefined) return order('MCV', 'buy an MCV. It sets up a new Construction Yard');
    if (MoveTarget.active[mcv] === 1) return { text: 'The MCV is on its way' };
    return { text: 'Next: set up the MCV. Press here', go: () => { take([{ eid: mcv, x: Position.x[mcv], z: Position.z[mcv] }]); ctx.orders.give({ type: 'action', eids: [mcv] }); } };
  };

  /** Armed enemies in the base whom the player can see */
  const intruders = (): Fighter[] => {
    const base = buildings(), { sight } = ctx.combatSystem;
    const isInside = (x: number, z: number): boolean => sight.sees(PLAYER, x, z) && base.some(eid => Math.hypot(Position.x[eid] - x, Position.z[eid] - z) < AT_HOME);
    const inside = hostile(unitQuery).filter(eid => commands.isArmed(eid) && isInside(Position.x[eid], Position.z[eid])).map(eid => ({ eid, x: Position.x[eid], z: Position.z[eid] }));
    return inside.reduce((sum, { eid }) => sum + (commands.unitDef(eid)?.cost ?? 0), 0) < RAID ? [] : inside;
  };
  /** While the yard burned the line went on as in peace. */
  const defend: Step = () => {
    const foes = intruders(), at = foes.length > 0 ? middleOf(foes)! : null;
    if (!at) return null;
    // Who is nearer to the enemy's base goes on there. Called home he shot at every house on his way and never came, and for thirteen minutes nobody was told to spend the money on new men
    const houses = buildings().map(eid => ({ x: Position.x[eid], z: Position.z[eid] })), nearest = (one: Fighter, places: { x: number; z: number }[]): number => Math.min(...places.map(({ x, z }) => Math.hypot(x - one.x, z - one.z)));
    const army = fighters().filter(one => nearest(one, houses) <= nearest(one, known())), against = combatants(foes.map(({ eid }) => eid)), strength = (some: Fighter[]): number => odds(combatants(some.map(({ eid }) => eid)), against);
    const atHome = army.filter(isHome), sent = strength(atHome) >= 1 ? atHome : army;
    const isOnIt = ({ eid }: Fighter): boolean => foes.some(foe => ctx.combatSystem.targetOf(eid) === foe.eid || MoveTarget.active[eid] === 1 && Math.hypot(MoveTarget.x[eid] - foe.x, MoveTarget.z[eid] - foe.z) < AT_HOME);
    if (sent.filter(isOnIt).length < sent.length / 2) {
      const who = sent.length < army.length ? countOf(sent.length, 'fighter') : 'everybody';
      return { text: `Enemies in your base! Press here: ${who} against them`, go: () => { scene.panTo(at.x, at.z); ctx.orders.give({ type: 'attackMove', eids: sent.map(({ eid }) => eid), x: at.x, z: at.z }); }, isUrgent: true };
    }
    const type = strength(army) < 1 ? best([true, false].flatMap(armedKinds), against) : undefined, more = type ? order(type, `build ${getShortName(type)} against the enemies in your base`, TROOP) : null;
    return more || strength(army) < 1 ? more : { text: 'Your fighters defend the base. Press here to look', go: () => scene.panTo(at.x, at.z), isNews: true };
  };

  /** Without one there is no income. Somebody was told to train men, for the money that it waited for. */
  const refinery: Step = () => {
    const type = own('Refinery'), def = gameRules.buildings.get(type);
    if (!def || buildings().some(eid => commands.buildingDef(eid)?.refinery) || !isSpiceKnown(ctx.terrain, ctx.fogOfWar)) return null;
    const isOrdered = productionSystem.getQueue(PLAYER, true).some(({ typeName }) => typeName === type), isPoor = isOrdered ? productionSystem.getQueueProgress(PLAYER, true)?.waitsForMoney : money() < productionSystem.getAdjustedCost(PLAYER, type, true);
    if (!isPoor || !isOrdered && productionSystem.getBuildBlockReason(PLAYER, type, true)) return order(type, `build a Refinery. ${purposeOfBuilding(gameRules, def)}`);
    // What brings the most, but not what the Refinery itself needs, and the last place where men or tanks are made only when there is nothing else
    const isLast = (eid: number): number => Number(/Barracks|Factory/.test(nameOf(eid)) && buildings().filter(other => nameOf(other) === nameOf(eid)).length < 2);
    const spare = buildings().filter(eid => !commands.isYard(eid) && !commands.buildingDef(eid)!.wall && !def.secondaryBuildings.includes(nameOf(eid)))
      .sort((a, b) => isLast(a) - isLast(b) || sellPrice(ctx, b) - sellPrice(ctx, a));
    const isHopeless = !isOrdered && money() + spare.reduce((sum, eid) => sum + sellPrice(ctx, eid), 0) < productionSystem.getAdjustedCost(PLAYER, type, true);
    if (isHopeless || spare.length === 0) {
      const army = fighters(), middle = middleOf(army), [to] = middle ? [...ctx.remembered.all()].sort((a, b) => Math.hypot(a.x - middle.x, a.z - middle.z) - Math.hypot(b.x - middle.x, b.z - middle.z)) : [];
      if (!to) return order(type, '');
      return areBusy(army, 2) ? { ...onItsWay(army), isNews: false } : { text: 'No Refinery, and too little money for one. Press here: all attack', go: () => { take(army); ctx.orders.give({ type: 'attackMove', eids: army.map(({ eid }) => eid), x: to.x, z: to.z }); } };
    }
    return {
      text: `No Refinery, no income. Press here: sell the ${getShortName(nameOf(spare[0]))} for one`,
      go: () => { scene.panTo(Position.x[spare[0]], Position.z[spare[0]]); ctx.orders.give({ type: 'sell', eids: [spare[0]] }); },
    };
  };

  /** The next of the large buildings finds no room. */
  const isFull = (): boolean => { const next = LATER.find(suffix => count(suffix) === 0); return next !== undefined && gameRules.buildings.has(own(next)) && !hasRoom(own(next)); };
  let goal: { version: number; site: { x: number; z: number } | null } | null = null;
  /** Most rock is too small for a whole base: a second one stands on other rock, as the computers do it. */
  const moreRoom: Step = () => {
    const yards = buildings().filter(eid => commands.isYard(eid)), mcv = units().find(eid => commands.unitDef(eid)?.mcv);
    if (yards.length !== 1) return null;
    if (mcv === undefined) {
      if (!isFull()) return null;
      const hint = order('MCV', 'build an MCV. There is no room left here, and it makes a second base');
      return hint && { ...hint, isNews: money() < productionSystem.getAdjustedCost(PLAYER, 'MCV', false) };
    }
    if (MoveTarget.active[mcv] === 1) return { text: 'The MCV is on its way', isNews: true };
    const at = { x: Position.x[mcv], z: Position.z[mcv] }, { version } = ctx.buildingGrid;
    if (goal?.version !== version) goal = { version, site: otherRock(ctx, at, PLAYER) };
    const { site } = goal;
    if (!site) return null;
    if (Math.hypot(site.x - at.x, site.z - at.z) < ARRIVED) return { text: 'Next: set up the MCV. Press here', go: () => { take([{ eid: mcv, ...at }]); ctx.orders.give({ type: 'action', eids: [mcv] }); } };
    return { text: 'Next: send the MCV to other rock. Press here', go: () => { take([{ eid: mcv, ...at }]); ctx.orders.give({ type: 'move', eids: [mcv], x: site.x, z: site.z }); } };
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
    () => {
      const have = units().filter(eid => hasComponent(game.getWorld(), Harvester, eid)).length;
      const most = !isMission && enemiesOf(ctx).some(side => ctx.sides[side].difficulty === 'hard') ? AGAINST_HARD : HARVESTERS;
      const now = Math.min(most, HARVESTERS + Math.floor(fighters().filter(({ eid }) => !commands.unitDef(eid)?.infantry).length / 2));
      return have < now && isSpiceKnown(ctx.terrain, ctx.fogOfWar) ? order('Harvester', `buy Harvester ${have + 1} of ${most}. More spice, more money`) : null;
    },
  ];

  const hasWon = (army: Fighter[]): boolean => army.length >= PLENTY && odds(combatants(army.map(({ eid }) => eid))) > MORE_THAN_ENOUGH;
  const needsNoMore = (army: Fighter[]): boolean => hasWon(army) || (isMission && army.length >= ENOUGH);
  const armyReadiness = (army: Fighter[]): number => productionSystem.roomForUnits(PLAYER) <= 0 ? 1 : readiness(army.length, odds(combatants(army.map(({ eid }) => eid))));

  const upgradeStep = (suffix: string): Step => () => {
    const type = own(suffix), running = productionSystem.getUpgradeProgress(PLAYER, type);
    if (running) return { text: `${getShortName(type)} is being upgraded: ${Math.floor(running.progress * 100)}%`, isNews: true };
    const opened = opens(gameRules, type, true, name => name.startsWith(house.prefix)).map(getShortName);
    if (opened.length === 0 || !productionSystem.canUpgrade(PLAYER, type) || money() < productionSystem.getUpgradeCost(type)) return null;
    return { text: `Next: upgrade the ${getShortName(type)}. Opens ${opened.slice(0, 2).join(', ')}`, button: `up:${type}`, go: () => sidebar.upgrade(type) };
  };
  /** Men against an enemy whom vehicles fight far better, when he can have vehicles */
  const areLame = (men: string): boolean => {
    const against = rival(combatants(fighters().map(({ eid }) => eid)))?.men ?? [], machines = armedKinds(false).filter(({ name }) => !productionSystem.getBuildBlockReason(PLAYER, name, false));
    return machines.length > 0 && Math.max(...machines.map(({ name }) => book.matchUp(book.named(name), against))) - book.matchUp(book.named(men), against) > LAME;
  };
  /** The lines are never empty while there is money, also during an attack. */
  const arm = (isInfantry: boolean): Step => () => {
    const line = productionSystem.getQueue(PLAYER, false, isInfantry ? 'infantry' : 'vehicle'), ready = Math.floor(armyReadiness(fighters()) * 100);
    if (needsNoMore(fighters())) return null;
    const type = line[0]?.typeName ?? best(armedKinds(isInfantry));
    // In a mission nobody is measured against a whole side of the script: "48% ready" stood there while the worm was dying
    const name = rivalName(), state = ready < 100 && isMission ? '' : ready < 100 ? `. Army ${ready}% ready to attack${name ? ` the ${name}` : ''}` : line.length > 0 ? '' : `. The ${getShortName(own(isInfantry ? 'Barracks' : 'Factory'))} stands idle`;
    if (!type || productionSystem.roomForUnits(PLAYER) <= 0 || (isInfantry && line.length === 0 && areLame(type))) return null;
    // Who is rich need not press once for each
    const many = Math.max(1, Math.min(MOST_AT_ONCE * productionSystem.unitsPerClick, Math.floor(money() / productionSystem.getAdjustedCost(PLAYER, type, false) / 2)));
    const hint = order(type, `build ${many > 1 ? `${many} × ${getShortName(type)}` : aOrAn(getShortName(type))}`, many);
    return hint && { ...hint, text: hint.text + state, isNews: line.length > 0 || money() < productionSystem.getAdjustedCost(PLAYER, type, false) };
  };
  const spend: Step[] = [
    buildingStep('Factory'),
    upgradeStep('Factory'),
    () => {
      // Who cannot keep two of them busy needs no third
      const type = own('Factory'), now = count('Factory'), isIdle = now > 1 && productionSystem.getQueue(PLAYER, false, 'vehicle').length === 0;
      // In the first missions it makes no tanks
      if (now > 0 && armedKinds(false).every(({ name }) => productionSystem.getBuildBlockReason(PLAYER, name, false))) return null;
      return now >= FACTORIES || isIdle || money() < RICH || needsNoMore(fighters()) || productionSystem.roomForUnits(PLAYER) <= 0 ? null : order(type, `build another Factory. Vehicles come ${now === 1 ? 'twice' : 'three times'} as fast`);
    },
    arm(false),
    arm(true),
  ];

  const isHome = (at: Fighter): boolean => buildings().some(eid => isNear(at, { x: Position.x[eid], z: Position.z[eid] }));
  const isBusy = ({ eid }: Fighter): boolean => MoveTarget.active[eid] === 1 || ctx.combatSystem.targetOf(eid) >= 0;
  const areBusy = (army: Fighter[], share: number): boolean => army.filter(isBusy).length >= army.length / share;
  const areFighting = (army: Fighter[]): boolean => army.filter(({ eid }) => ctx.combatSystem.targetOf(eid) >= 0).length * 3 > army.length;
  const onItsWay = (army: Fighter[]): Hint => ({ text: areFighting(army) ? 'Your army fights' : 'Your army is on its way', go: () => take(army), isNews: true });
  const attack = (where: string): string => `${byFinger() ? 'Tap Attack' : 'Press A'}, then ${where}`;
  /** The last ones of an enemy, whom the radar shows wherever they are; see EnemyLosses.ts */
  const last = (): Fighter[] => [...ctx.minimapRenderer.alwaysShown].filter(eid => Health.current[eid] > 0).map(eid => ({ eid, x: Position.x[eid], z: Position.z[eid] }));
  const known = (): { x: number; z: number }[] => [...ctx.remembered.all(), ...last()];
  const isThere = (army: Fighter[]): boolean => { const middle = middleOf(army); return middle !== undefined && known().some(seen => isNear(seen, middle)); };
  /** Those who are at the enemy, or on their way. A few who stand about somewhere are no attack. */
  const attackers = (): Fighter[] => {
    const army = fighters().filter(one => !isHome(one));
    return army.length >= TROOP && (isThere(army) || areBusy(army, 2)) ? army : [];
  };
  /** The enemy building that lies nearest to where most of them are, or that place. */
  const nextGoal = (army: Fighter[]): { x: number; z: number } | undefined => {
    const middle = middleOf(army), far = (at: { x: number; z: number }): number => Math.hypot(at.x - middle!.x, at.z - middle!.z);
    return middle && (known().filter(at => isNear(at, middle)).sort((a, b) => far(a) - far(b))[0] ?? middle);
  };
  /** The square of how far the nearest of them is. */
  const gapTo = (foe: number, army: Fighter[]): number => {
    const fx = Position.x[foe], fz = Position.z[foe];
    let gap = Infinity;
    for (const { x, z } of army) { const dx = x - fx, dz = z - fz; gap = Math.min(gap, dx * dx + dz * dz); }
    return gap;
  };
  /** The nearest enemy who shoots at the army while hardly anybody shoots back: on the attack they keep to what is near, be it only a house. */
  const unanswered = (army: Fighter[]): number | undefined => {
    const { combatSystem } = ctx, own = new Set(army.map(({ eid }) => eid)), answers = new Map<number, number>();
    for (const { eid } of army) { const aim = combatSystem.targetOf(eid); answers.set(aim, (answers.get(aim) ?? 0) + 1); }
    let nearest: number | undefined, gap = Infinity;
    for (const side of enemiesOf(ctx)) for (const eid of units(side)) {
      if (!own.has(combatSystem.targetOf(eid)) || !commands.isArmed(eid) || commands.unitDef(eid)?.canFly || !combatSystem.sight.sees(PLAYER, Position.x[eid], Position.z[eid])
        || (answers.get(eid) ?? 0) >= Math.min(army.length, MANY) / 4) continue;
      // Each once: two thousand sorted by their way to a thousand held up a picture three times a second
      const far = gapTo(eid, army);
      if (far < gap) { gap = far; nearest = eid; }
    }
    return nearest;
  };
  /** Others stand by it: who runs past them at this one is shot down on the way. Forty-one men lost twelve in six seconds like that. */
  const isCovered = (foe: number, army: Fighter[]): boolean => {
    const at = { x: Position.x[foe], z: Position.z[foe] }, { sight } = ctx.combatSystem, worth = (eids: number[]): number => eids.reduce((sum, eid) => sum + (commands.unitDef(eid)?.cost ?? 0), 0);
    const others = units(Owner.playerId[foe]).filter(eid => eid !== foe && commands.isArmed(eid) && sight.sees(PLAYER, Position.x[eid], Position.z[eid]) && Math.hypot(Position.x[eid] - at.x, Position.z[eid] - at.z) < BESIDE);
    return worth(others) > worth(army.map(({ eid }) => eid)) / 3;
  };
  /** The nearest rock: who waits for the others on sand is eaten by a worm. */
  const safePlace = (at: Fighter): { x: number; z: number } => {
    const isSafe = (x: number, z: number): boolean => { const { tx, tz } = worldToTile(x, z); return !ctx.terrain.isSand(tx, tz) && commands.canReach([at.eid], { x, z }); };
    for (let far = 0; far <= 60; far += 5) for (let turn = 0; turn < 12; turn++) {
      const x = at.x + Math.cos(turn * Math.PI / 6) * far, z = at.z + Math.sin(turn * Math.PI / 6) * far;
      if (isSafe(x, z)) return { x, z };
    }
    return at;
  };
  /** The end of a battle was a search: nobody has to look for what the radar shows. */
  const finish: Step = () => {
    const left = last(), army = fighters(), middle = middleOf(army);
    if (left.length === 0 || !middle) return null;
    if (areBusy(army, 2)) return { text: areFighting(army) ? 'Your army fights the last enemies' : 'Your army is on its way to the last enemies', go: () => take(army), isNews: true };
    const [next] = left.sort((a, b) => Math.hypot(a.x - middle.x, a.z - middle.z) - Math.hypot(b.x - middle.x, b.z - middle.z));
    return { text: 'Next: attack what is left of the enemy. Press here: all your fighters', go: () => { take(army); ctx.orders.give({ type: 'attackMove', eids: army.map(({ eid }) => eid), x: next.x, z: next.z }); } };
  };
  /** Who was sent to the last gathering. Forty-five never stood as near to each other as `isGathered` wants, and heard of nothing else for ten minutes */
  let called = new Set<number>();
  const haveMet = (army: Fighter[]): boolean => isGathered(army) || (!areBusy(army, 5) && army.filter(({ eid }) => called.has(eid)).length >= army.length * 0.8);
  const gather = (army: Fighter[]): void => { const { x, z } = safePlace(middleOf(army)!); take(army); called = new Set(army.map(({ eid }) => eid)); ctx.orders.give({ type: 'move', eids: army.map(({ eid }) => eid), x, z }); };
  let shooter = { eid: -1, until: -Infinity };
  /** Whom to answer, for so long that one can read it and press: in a fight the line named another one every two seconds. */
  const shooterAt = (army: Fighter[]): number | undefined => {
    const now = game.getTickCount(), { eid } = shooter;
    if (now < shooter.until && Health.current[eid] > 0 && ctx.combatSystem.sight.sees(PLAYER, Position.x[eid], Position.z[eid])) return eid;
    const foe = unanswered(army);
    if (foe === undefined || isCovered(foe, army)) return undefined;
    shooter = { eid: foe, until: now + STANDS };
    return foe;
  };
  /** Once the army has left it is not told to go home, whatever it loses. Who is made meanwhile goes after it. */
  const attacking = (army: Fighter[]): Step[] => [
    () => {
      const foe = shooterAt(army);
      if (foe === undefined) return null;
      return { text: `${getShortName(nameOf(foe))} shoots at your army. Press here: all against it`, go: () => { take(army); ctx.orders.give({ type: 'attack', eids: army.map(({ eid }) => eid), target: foe }); shooter.until = -Infinity; }, isUrgent: true };
    },
    () => {
      const reserve = fighters().filter(one => isHome(one) && !isBusy(one)), to = nextGoal(army);
      if (reserve.length < RESERVE || !to || armyReadiness([...army, ...reserve]) < 1) return null;
      return { text: `Next: ${reserve.length} new fighters. Press here to send them after the army`, go: () => ctx.orders.give({ type: 'attackMove', eids: reserve.map(({ eid }) => eid), x: to.x, z: to.z }) };
    },
    moreRoom,
    ...spend,
    () => {
      if (!isThere(army)) return onItsWay(army);
      if (areBusy(army, 2)) return { text: 'Your army fights', go: () => take(army), isNews: true };
      const isYardKnown = ctx.remembered.all().some(({ type }) => type.endsWith('ConYard'));
      return isSelected(army) ? { text: attack(`an enemy building${isYardKnown ? ', best the Con. Yard: without it he builds no more' : ''}`) } : { text: 'Your army is there. Press here to choose it', go: () => take(army) };
    },
  ];
  /** Where the map lets a battle begin and nobody has looked yet, the nearest first: the enemy is at one of them. */
  const darkStarts = (from: { x: number; z: number }): { x: number; z: number }[] => (ctx.mapMetadata?.spawnPoints ?? [])
    .filter(({ x, z }) => !ctx.fogOfWar.isTileExplored(x, z)).map(({ x, z }) => ({ x: x * TILE_SIZE, z: z * TILE_SIZE }))
    .sort((a, b) => Math.hypot(a.x - from.x, a.z - from.z) - Math.hypot(b.x - from.x, b.z - from.z));
  let scouts = 0;
  const war: Step[] = [
    () => {
      if (known().length > 0) return null;
      const army = fighters(), middle = middleOf(army);
      if (scouts < SCOUTS || !middle || army.length < ARMY) return null;
      const [to] = darkStarts(middle);
      if (!to) return null;
      if (army.some(({ eid }) => ctx.combatSystem.targetOf(eid) >= 0)) return { text: 'Your fighters have met the enemy', go: () => take(army), isNews: true };
      if (areBusy(army, 2)) return { text: 'Your army looks for the enemy', go: () => take(army), isNews: true };
      return { text: `Next: find the enemy's base. Press here: all ${army.length} fighters go`, go: () => { take(army); ctx.orders.give({ type: 'attackMove', eids: army.map(({ eid }) => eid), ...to }); } };
    },
    () => {
      if (known().length > 0) return null;
      const [scout] = units().filter(eid => commands.isArmed(eid) || commands.unitDef(eid)?.stealth).sort((a, b) => Speed.max[b] - Speed.max[a]);
      // While he is on his way there is more to do at home
      if (scout === undefined || MoveTarget.active[scout] === 1) return null;
      const places = darkStarts({ x: Position.x[scout], z: Position.z[scout] }).filter(at => commands.canReach([scout], at));
      if (places.length > 0) return {
        text: `Next: find the enemy's base. Press here: ${aOrAn(getShortName(nameOf(scout)))} looks for it`,
        go: () => { scouts++; places.forEach((at, i) => ctx.orders.give({ type: 'move', eids: [scout], ...at, queue: i > 0 })); },
      };
      // The radar listens to the right button, whichever gives the orders on the ground
      if (selectionManager.getSelectedEntities().includes(scout)) return { text: byFinger() ? 'Tap the ground at the edge of the dark' : 'Right click a dark part of the radar' };
      return {
        text: `Next: find the enemy's base. Press here to choose your ${getShortName(nameOf(scout))}`,
        go: () => { selectionManager.select([scout]); scene.panTo(Position.x[scout], Position.z[scout]); },
      };
    },
    ...spend,
    () => {
      const army = fighters(), middle = middleOf(army);
      if (!middle || known().length === 0 || armyReadiness(army) < 1) return null;
      if (!haveMet(army) && !hasWon(army)) {
        if (areBusy(army, 5)) return { text: 'Your army gathers', isNews: true };
        return { text: 'Next: gather your army. Press here', go: () => gather(army) };
      }
      if (areBusy(army, 2)) return onItsWay(army);
      const name = rivalName();
      if (isSelected(army)) return { text: attack(`the ${name ?? 'enemy'} on the radar`) };
      // To wait here for a better army turned won battles into endless ones: of 54 the newcomer won 11 and not 25
      const ready = Math.floor(readiness(army.length, odds(combatants(army.map(({ eid }) => eid)))) * 100);
      return { text: productionSystem.roomForUnits(PLAYER) <= 0 && ready < 100 ? `No more units are allowed, the army is ${ready}% ready. Press here to attack with all` : `Next: attack${name ? ` the ${name}` : ''}. Press here for all your fighters`, go: () => take(army) };
    },
  ];
  /** In a mission nothing said that the army is large enough: newcomers built men for a quarter of an hour. The nearest thing to destroy or to take is the goal. */
  const attackGoal: Step = () => {
    const army = fighters(), middle = middleOf(army), isFull = productionSystem.roomForUnits(PLAYER) <= 0;
    if (!middle || army.length < (isFull ? MANY : ENOUGH) || attackers().length > 0 || areBusy(army, 5)) return null;
    const goals = ctx.mission!.goals.marks.filter(({ deed, aside }) => !aside && (deed === 'destroy' || deed === 'take')).map(mark => { const [x, z] = placeOf(ctx, mark); return { x, z, label: mark.label }; });
    const [to] = goals.sort((a, b) => Math.hypot(a.x - middle.x, a.z - middle.z) - Math.hypot(b.x - middle.x, b.z - middle.z)).filter(at => commands.canReach([army[0].eid], at));
    return to ? { text: `Next: attack. Press here: all ${army.length} fighters go to the ${to.label.replace('Enemy', 'enemy')}`, go: () => { take(army); ctx.orders.give({ type: 'attackMove', eids: army.map(({ eid }) => eid), x: to.x, z: to.z }); } } : null;
  };
  const steps = (): Step[] => { if (isMission) return [defend, yard, refinery, ...economy, attackGoal, ...spend]; const army = attackers(); return [defend, finish, yard, refinery, ...army.length > 0 ? attacking(army) : [...economy, moreRoom, ...war]]; };

  return () => {
    const first = defend() ? null : placing();
    if (first) return isClosed(first) ? null : first;
    let news: Hint | null = null;
    for (const step of steps()) {
      const hint = step();
      if (hint && isClosed(hint)) continue;
      if (hint && !hint.isNews) return hint;
      news ??= hint;
    }
    return news;
  };
}
