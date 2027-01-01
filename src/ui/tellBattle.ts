/** What the player reads of the battle: messages, the alarm, the list of events. What he hears is in audio/BattleSounds.ts. */
import type { GameContext } from '../core/GameContext';
import { PLAYER, WATCHES } from '../core/Me';
import { BuildingType, Harvester, Health, MoveTarget, Owner, Position, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { EventBus, type SpecialEvent } from '../core/EventBus';
import { getShortName } from '../config/DisplayNames';
import { count, list } from '../config/Words';
import { hasBase } from '../input/BaseControls';
import { HarvesterState } from '../simulation/HarvestSystem';
import { canTeach } from '../simulation/abilities';
import type { Superweapon } from '../simulation/SuperweaponSystem';
import { DESERT } from '../simulation/Diplomacy';
import { worldToTile } from '../utils/MathUtils';
import { byFinger } from './hand';
import { Alarm } from './Alarm';
import { watchIntruders } from './Intruders';
import { LossReport } from './LossReport';
import type { Message } from './MessageFeed';
import { SUPERWEAPONS } from './PalaceWeapon';
import { reportOfStrike } from './StrikeReport';
import { placesOf, type Place } from './Places';
import { showResult } from './ResultPage';
import { onlyWatches, ownSide, sideName } from './Sides';
import { showStanding } from './Standing';
import { watchTaken } from './TakenWatch';
import { watchWorms } from './WormWatch';

const GOOD = 'var(--good)', BAD = 'var(--bad)', WARN = 'var(--warn)';
const RANKS = ['', 'Veteran', 'Elite', 'Heroic'];
/** ms in which the last building is seen to fall before the result covers the picture */
const LAST_LOOK = 3000;
const SECOND = 25;
const LINES = ['building', 'infantry', 'vehicle'] as const;
const MAKER_GONE = { building: 'No yard', infantry: 'No barracks', vehicle: 'No factory' };

/** For the player when it is his unit, and when it is done to him. `{name}` is what it is done to. */
const SPECIALS: Partial<Record<SpecialEvent, { mine?: string; against?: string }>> = {
  overload: { mine: 'It blows up in a moment' },
  captured: { mine: 'You took the {name}', against: 'The enemy took your {name}' },
  mended: { mine: 'Building repaired' },
  taught: { mine: '{name} trains the others now: new ones start a rank higher' },
  larvaOn: { mine: 'Leech attached', against: 'A Leech on a vehicle: repair it' },
  larvaOff: { mine: 'Leech removed' },
  leechBorn: { mine: 'A new Leech' },
  contaminated: { mine: 'A new Contaminator', against: 'One of your men is a Contaminator now' },
  deviated: { mine: 'Vehicle taken over', against: 'A vehicle fights for the enemy' },
  deviationOver: { mine: 'Your {name} is yours again', against: 'The {name} is an enemy again' },
  projected: { mine: 'Image ready' },
  thumper: { mine: 'Thumper set, a worm will come' },
  noRoom: { mine: 'Needs free, flat rock' },
  settling: { mine: 'No room here: the MCV drives to rock' },
  fled: { mine: 'A unit fled from the battle' },
};

/** For somebody who only watches: the rules end a battle only for who fights in it. */
function tellWinner(ctx: GameContext): void {
  const { game, opponents, victorySystem, selectionPanel } = ctx;
  if (opponents.length < 2) return;
  EventBus.on('game:tick', ({ tick, steps }) => {
    if (tick % 50 >= steps) return;
    const left = opponents.map((_, i) => i + 1).filter(side => { const { buildings, units } = victorySystem.remainsOf(game.getWorld(), side); return buildings.length + units.length > 0; });
    selectionPanel.feed.hold('winner', left.length === 1 ? { text: `${sideName(ctx, left[0])} has won`, weight: 'news' } : null);
  });
}

/** For somebody who came too late to have a side */
function tellWatched(ctx: GameContext): void {
  ctx.selectionPanel.feed.hold('out', { text: 'The battle had begun. You may watch', weight: 'news' });
  EventBus.on('game:decided', () => setTimeout(() => showResult(ctx, true), LAST_LOOK));
}
/** `advice` comes after the place */
export type SayWhere = (what: string, at: Place, message: Omit<Message, 'text'> & { advice?: string }) => void;

export function tellBattle(ctx: GameContext): void {
  if (ctx.house.gameMode === 'observer') return tellWinner(ctx);
  if (WATCHES) return tellWatched(ctx);
  const { gameRules, game, minimapRenderer, selectionPanel, productionSystem, commands, audioManager } = ctx;
  const say = (text: string, color?: string): void => selectionPanel.addMessage(text, color);
  const { where, lookAt } = placesOf(ctx);
  /** Says where it is, too, and a press on the line goes there. Things of one kind share a line with the newest words. */
  const sayWhere: SayWhere = (what, at, { advice, ...message }) => selectionPanel.feed.tell({ text: `${what}, ${where(at)}${advice ? `. ${advice}` : ''}`, isSame: true, go: lookAt(at), ...message });
  const nameOf = (eid: number): string => getShortName((commands.unitDef(eid) ?? commands.buildingDef(eid))?.name ?? '');
  const isMine = (eid: number): boolean => Owner.playerId[eid] === PLAYER;
  const isSeen = (x: number, z: number): boolean => {
    const { tx, tz } = worldToTile(x, z);
    return !ctx.fogOfWar.isEnabled() || ctx.fogOfWar.isTileVisible(tx, tz);
  };

  const nameIn = (eid: number): string => (commands.unitDef(eid) ?? commands.buildingDef(eid))?.name ?? '';
  /** What one can have for having taken this building */
  const madeIn = (building: string): string => {
    const tech = productionSystem.getPlayerTechLevel(PLAYER), names = [...gameRules.units.values(), ...gameRules.buildings.values()]
      .filter(def => def.primaryBuilding === building && def.offered && def.cost > 0 && def.techLevel <= tech && !building.startsWith(ownSide(ctx).prefix)).map(def => getShortName(def.name));
    return names.length > 0 ? `. It makes ${list(names.length > 3 ? [...names.slice(0, 3), 'more'] : names)}` : '';
  };
  /** Who got away last, and when: a group gives up one after the other */
  let escaped = { target: -1, tick: -Infinity };
  EventBus.on('unit:gaveUp', ({ eid, target }) => {
    if (!isMine(eid)) return;
    const tick = game.getTickCount(), isNew = target !== escaped.target || tick - escaped.tick > 10 * SECOND;
    escaped = { target, tick };
    if (isNew) say(`The ${nameOf(target)} is too fast: your units come back`);
  });

  // --- Losses and alarms ---

  const losses = new LossReport(ctx);
  EventBus.on('unit:died', ({ entityId, killerEntity, silent, consumed, deathType }) => {
    if (silent) return;
    const x = Position.x[entityId], z = Position.z[entityId];
    if (!isMine(entityId)) {
      if (isSeen(x, z)) minimapRenderer.flashPing(x, z, '#ff2222');
      return;
    }
    // When a side is out all it had blows up at once: no news any more
    if (consumed || ctx.victorySystem.isBeaten(PLAYER)) return;
    ctx.pushGameEvent(x, z, 'death');
    minimapRenderer.flashPing(x, z, '#ff6600');
    const unit = commands.unitDef(entityId), what = `${nameOf(entityId)} destroyed`;
    if (unit) losses.fell(unit.name, killerEntity, { x, z }, deathType);
    else sayWhere(what, { x, z }, { weight: 'loss', key: what, isSame: false });
  });

  const alarms = { base: new Alarm(), harvesters: new Alarm(), units: new Alarm(), ally: new Alarm() };
  EventBus.on('unit:damaged', ({ entityId, attackerOwner, x, z, isBuilding }) => {
    const side = Owner.playerId[entityId];
    if (isBuilding && side !== PLAYER && ctx.sides[side] && ctx.diplomacy.isFriend(PLAYER, side) && ctx.diplomacy.isEnemy(attackerOwner, side) && alarms.ally.isNews(game.getTickCount())) {
      sayWhere(`${sideName(ctx, side)} is under attack`, { x, z }, { weight: 'warning', key: 'ally attacked' });
      minimapRenderer.flashPing(x, z, '#ff9a3c');
    }
    if (!isMine(entityId) || attackerOwner === PLAYER || attackerOwner === DESERT) return; // the worm is told of by itself
    const what = isBuilding ? 'base' : hasComponent(game.getWorld(), Harvester, entityId) ? 'harvesters' : 'units';
    if (!alarms[what].isNews(game.getTickCount())) return;
    sayWhere(`${nameOf(entityId)} under attack`, { x, z }, { weight: 'warning', color: BAD, key: `${what} attacked` });
    ctx.pushGameEvent(x, z, 'attack');
    minimapRenderer.flashPing(x, z, isBuilding ? '#ff2222' : '#ff9a3c');
    animate('minimap-container', 'under-attack');
    animate('attack-flash', 'active');
  });

  watchIntruders(ctx);
  watchTaken(ctx, sayWhere);
  showStanding(ctx);

  // --- The base ---

  EventBus.on('production:complete', ({ unitType, owner, isBuilding }) => {
    if (owner !== PLAYER) return;
    if (unitType.endsWith(' Upgrade')) { say(`${getShortName(unitType.replace(' Upgrade', ''))} upgraded`, GOOD); return; }
    say(`${getShortName(unitType)} ready`, GOOD);
    EventBus.emit('ui:sound', { cue: isBuilding && gameRules.buildings.has(unitType) ? 'buildingReady' : 'click' });
  });
  /** A yard that folds up is gone for a moment too: whether an MCV stands there is known a step later. */
  let isYardGone = false;
  EventBus.on('production:stopped', ({ owner, line, orders, refund }) => {
    if (owner !== PLAYER) return;
    if (ctx.victorySystem.isBeaten(PLAYER)) return;
    isYardGone ||= line === 'building';
    if (orders.length === 0) return;
    const struck = orders.length === 1 ? getShortName(orders[0]) : `${orders.length} orders`;
    say(`${MAKER_GONE[line]}: ${struck} cancelled${refund > 0 ? `, $${refund} came back` : ''}`, WARN);
  });
  EventBus.on('money:short', ({ owner }) => { if (owner === PLAYER) say('Not enough money', BAD); });
  EventBus.on('building:repair', ({ entityId, owner, what }) => {
    if (owner !== PLAYER) return;
    if (what === 'done') say(`${nameOf(entityId)} repaired`, GOOD);
    if (what === 'poor') say('Repair stopped: not enough money', BAD);
  });
  EventBus.on('building:sold', ({ owner, refund }) => { if (owner === PLAYER) say(`Sold for $${refund}`, GOOD); });
  EventBus.on('building:packed', ({ unit, owner }) => {
    if (owner !== PLAYER) return;
    ctx.selectionManager.select([unit]);
    say(`Packed up: ${byFinger() ? 'Deploy' : 'D'} sets it up again`, GOOD);
  });
  EventBus.on('building:survivors', ({ count, owner }) => { if (owner === PLAYER) say(`${count} ${count > 1 ? 'men' : 'man'} came out of the wreck`, GOOD); });
  EventBus.on('unit:delivered', ({ entityId, owner }) => {
    if (owner === PLAYER) minimapRenderer.flashPing(Position.x[entityId], Position.z[entityId], '#b4e494');
  });
  EventBus.on('harvester:replaced', ({ owner }) => { if (owner === PLAYER) say('A new harvester has come', GOOD); });
  EventBus.on('starport:ordered', ({ owner }) => {
    const [ship, ...others] = productionSystem.getShips(PLAYER);
    if (owner === PLAYER && ship?.goods.length === 1 && others.length === 0) say(`The Guild lands in ${Math.ceil(ship.ticksLeft / 25)} s`);
  });
  EventBus.on('starport:landed', ({ owner, units }) => {
    if (owner !== PLAYER) return;
    const kinds = [...new Set(units)].map(name => `${units.filter(other => other === name).length} ${getShortName(name)}`);
    say(`The Guild has landed: ${kinds.join(', ')}`, GOOD);
  });
  EventBus.on('starport:turnedBack', ({ owner, refund }) => { if (owner === PLAYER) say(`No starport to land at, $${refund} came back`, WARN); });
  EventBus.on('aircraft:returning', ({ owner }) => { if (owner === PLAYER) say('Aircraft out of ammunition'); });

  // --- Units ---

  EventBus.on('unit:promoted', ({ entityId, rank }) => {
    if (!isMine(entityId)) return;
    const teaches = buildingQuery(game.getWorld()).some(eid => canTeach(ctx, entityId, eid));
    selectionPanel.feed.tell({ text: `${nameOf(entityId)} is ${RANKS[rank]} now${teaches ? ': send him into the barracks to train the others' : ''}`, color: GOOD, key: teaches ? 'teacher' : 'rank', isSame: true });
  });
  EventBus.on('special', ({ what, eid, owner, victim, x, z }) => {
    const text = owner === PLAYER ? SPECIALS[what]?.mine : victim === PLAYER ? SPECIALS[what]?.against : undefined;
    const gain = what === 'captured' && owner === PLAYER ? madeIn(nameIn(eid)) : '';
    if (text) say(text.replace('{name}', () => nameOf(eid)) + gain, owner === PLAYER ? GOOD : BAD);
    if (what !== 'captured' || owner === PLAYER || victim !== PLAYER) return;
    ctx.pushGameEvent(x, z, 'taken');
    minimapRenderer.flashPing(x, z, '#ff2222');
  });
  EventBus.on('worm:mounted', ({ owner }) => { if (owner === PLAYER) say('The worm carries your Fedaykin', GOOD); });
  EventBus.on('crate:dropped', at => {
    if (!lookAt(at)) return;
    minimapRenderer.flashPing(at.x, at.z, '#ffe080');
    sayWhere('A crate has come down', at, { weight: 'news', key: 'crate' });
  });
  EventBus.on('crate:collected', ({ type, owner, finder, amount, x, z }) => {
    if (owner !== PLAYER) return;
    const inside = { cash: `$${amount}`, veterancy: 'experience', heal: 'repairs for all near it', map: 'a map', stealth: 'a cloak: hidden for a while', bomb: 'a trap', gift: 'new units' };
    sayWhere(`Your ${nameOf(finder)} found ${inside[type]}`, { x, z }, { weight: type === 'bomb' ? 'loss' : 'news', key: 'crate' });
  });

  // --- The end ---

  EventBus.on('game:decided', ({ winners, isForced }) => {
    const won = winners.includes(PLAYER);
    tellEnd(ctx, won);
    setTimeout(() => {
      // With others the battle ends by itself, for all at the same step
      if (!ctx.together && !game.isPaused()) game.pause();
      showResult(ctx, won);
    }, isForced ? 0 : LAST_LOOK);
  });

  EventBus.on('side:beaten', ({ side, gaveUp }) => {
    if (side === PLAYER) tellOut(ctx);
    else {
      const isAlly = ctx.diplomacy.isFriend(PLAYER, side);
      selectionPanel.feed.tell({ text: `${sideName(ctx, side)} ${gaveUp ? 'has given up' : 'is beaten'}`, weight: isAlly ? 'loss' : 'news' });
      // It may have been the last one who fought for him
      if (onlyWatches(ctx)) ctx.fogOfWar.setEnabled(false);
    }
  });
  // A saved battle may go on without him
  EventBus.on('game:started', () => { if (ctx.victorySystem.isBeaten(PLAYER)) tellOut(ctx); });

  // --- Together ---

  EventBus.on('side:led', ({ side, byPerson }) => {
    if (side !== PLAYER) say(byPerson ? `${sideName(ctx, side)} is back` : `The computer plays for ${sideName(ctx, side)}`, byPerson ? GOOD : WARN);
    else if (byPerson) say('You lead again', GOOD);
  });
  EventBus.on('side:gift', ({ from, to, money }) => {
    if (to === PLAYER) selectionPanel.feed.tell({ text: `${sideName(ctx, from)} sends you $${money}`, weight: 'warning', color: GOOD });
    else if (from === PLAYER) say(`$${money} sent to ${sideName(ctx, to)}`, GOOD);
  });

  EventBus.on('sound:muted', ({ isMuted }) => say(isMuted ? 'Sound off. M turns it on again' : 'Sound on'));

  // --- The palaces ---

  EventBus.on('superweapon:ready', ({ owner, type }) => { if (owner === PLAYER) say(`${SUPERWEAPONS[type as Superweapon].name} ready`, WARN); });
  EventBus.on('superweapon:fired', ({ owner, type, x, z }) => {
    const { name } = SUPERWEAPONS[type as Superweapon];
    if (owner === PLAYER) { say(`${name} launched`, WARN); return; }
    // With several enemies most of them are not meant for the player
    const world = game.getWorld(), far = (eid: number): number => Math.hypot(Position.x[eid] - x, Position.z[eid] - z);
    const [nearest] = [...buildingQuery(world), ...unitQuery(world)].filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] !== owner).sort((a, b) => far(a) - far(b));
    const victim = nearest === undefined ? PLAYER : Owner.playerId[nearest];
    if (victim !== PLAYER) { say(`${sideName(ctx, owner)}: ${name} at ${sideName(ctx, victim)}`, WARN); return; }
    sayWhere(`${sideName(ctx, owner)}: ${name} at you`, { x, z }, { weight: 'loss', key: 'strike' });
    minimapRenderer.flashPing(x, z, '#ff2222');
    ctx.pushGameEvent(x, z, 'strike');
  });
  EventBus.on('superweapon:struck', ({ owner, type, victims }) => {
    const { name } = SUPERWEAPONS[type as Superweapon], mine = victims.filter(isMine).length, others = victims.filter(eid => !isMine(eid));
    const fate = type === 'HawkStrike' ? 'on the run' : 'out of control';
    if (owner === PLAYER) {
      const met = others.map(eid => ({ name: nameOf(eid), isBuilding: hasComponent(game.getWorld(), BuildingType, eid), left: Math.max(0, Health.current[eid] / Health.max[eid]) }));
      say(`${name}: ${reportOfStrike(type as Superweapon, met)}`, WARN);
    }
    if (mine > 0 && type !== 'DeathHand') say(`${name}: ${count(mine, 'unit')} of yours ${fate}`, BAD);
  });

  // --- The desert ---

  watchWorms(ctx, sayWhere);
  EventBus.on('worm:flight', ({ owner, count }) => { if (owner === PLAYER) say(`${count} ${count > 1 ? 'units take' : 'unit takes'} cover from a worm`, WARN); });
  EventBus.on('storm:began', ({ x, z }) => {
    sayWhere('Sandstorm', { x, z }, { weight: 'warning', sign: 'storm', key: 'storm' });
    minimapRenderer.flashPing(x, z, '#ffc65a');
    ctx.pushGameEvent(x, z, 'storm');
  });
  EventBus.on('storm:ended', () => say('The sandstorm is over'));
  EventBus.on('bloom:warning', ({ x, z }) => { if (isSeen(x, z)) sayWhere('The ground swells', { x, z }, { weight: 'news', sign: 'coin', key: 'spice' }); });
  EventBus.on('bloom:eruption', ({ x, z }) => {
    sayWhere('New spice', { x, z }, { weight: 'news', sign: 'coin', key: 'spice' });
    minimapRenderer.flashPing(x, z, '#ffc65a');
  });
  EventBus.on('spice:cashFallback', ({ amount }) => {
    if (hasBase(ctx)) say(`No spice on this map: everybody is sent $${amount}`, WARN);
  });

  // --- What goes on, looked at now and then ---

  let isOver = ctx.mission?.end.decided != null;
  const waited = new Set<string>();
  EventBus.on('game:tick', ({ tick, steps }) => {
    const outcome = ctx.mission?.end.decided;
    if (outcome && !isOver) {
      isOver = true;
      tellEnd(ctx, outcome === 'won');
    }
    if (isYardGone && !ctx.victorySystem.isBeaten(PLAYER)) {
      isYardGone = false;
      if (!unitQuery(game.getWorld()).some(eid => isMine(eid) && Health.current[eid] > 0 && commands.unitDef(eid)?.mcv)) say('Without a yard you build nothing: an MCV sets one up', WARN);
    }
    const every = (ticks: number): boolean => Math.floor(tick / ticks) > Math.floor((tick - steps) / ticks);
    if (every(SECOND / 5)) losses.watchTurrets();
    if (every(SECOND)) {
      for (const line of LINES) {
        const front = productionSystem.getQueueProgress(PLAYER, line === 'building', line === 'building' ? undefined : line);
        if (!front?.waitsForMoney) { waited.delete(line); continue; }
        if (waited.has(line)) continue;
        waited.add(line);
        // The money is there, but something dearer has waited for it longer
        if (front.keptFor) { say(`${getShortName(front.typeName)} waits: saving for the ${getShortName(front.keptFor)}`, WARN); continue; }
        say(`${getShortName(front.typeName)} waits for money`, WARN);
        audioManager.getDialogManager()?.trigger('insufficientFunds');
      }
    }
  });
}


/** He is out, and the battle goes on. With his allies he sees as before; without them there is nothing left to hide from him. */
function tellOut(ctx: GameContext): void {
  const isAlone = onlyWatches(ctx);
  if (isAlone) ctx.fogOfWar.setEnabled(false);
  document.body.classList.add('observing');
  ctx.selectionPanel.feed.hold('out', { text: isAlone ? 'You are out. You may watch' : 'You are out. Your allies fight on', weight: 'news' });
}

/** The result of a campaign battle comes on a page of its own. */
function tellEnd({ audioManager }: GameContext, won: boolean): void {
  if (won) audioManager.playVictoryMusic(); else audioManager.playSfx('defeat');
  audioManager.getDialogManager()?.trigger(won ? 'victory' : 'defeat');
}

/** Runs the animation of a class from its beginning. */
function animate(id: string, name: string): void {
  const node = document.getElementById(id);
  if (!node) return;
  node.classList.remove(name);
  void node.offsetWidth;
  node.classList.add(name);
}
