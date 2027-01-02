import { countsForBattle } from '../campaign/BattleEnd';
import { isLesson } from '../campaign/Lesson';
import type { GameContext } from '../core/GameContext';
import { PLAYER, WATCHES } from '../core/Me';
import { isShared } from '../config/sides';
import { getShortName } from '../config/DisplayNames';
import { count } from '../config/Words';
import { BuildingType, Health, Owner, Position, buildingQuery, hasComponent } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { buildingToFall, enemiesOf, isForYards, sideName } from './Sides';

/** So few buildings of an enemy show on the map wherever they stand, and when he has none his units, so that nobody has to search for the last one. */
const LAST = 3;
/** From here on one wonders why there are never fewer: he puts up what has fallen. */
const SOON = 8;
/** So few units are counted down one by one. */
const LAST_UNITS = 5;

/**
 * Tells what the enemies lose and what each still has to lose before he is beaten, and shows where the battle was decided.
 * In a mission its goals count and show what is left, see GoalList.ts: here one reads only what fell.
 */
export function setupEnemyLosses(ctx: GameContext): void {
  if (WATCHES || ctx.house.gameMode === 'observer') return;
  const { gameRules, typeRegistry, selectionPanel, minimapRenderer, fogOfWar, remembered, gameStats, scene, victorySystem } = ctx;
  const nameOf = (eid: number) => typeRegistry.buildingTypeNames[BuildingType.id[eid]] ?? '';
  const hasGoals = !!ctx.mission && !isLesson(ctx.mission.battle);
  /** What the player sees as a building, a windtrap too */
  const isBuilding = (name: string) => {
    const def = gameRules.buildings.get(name);
    return def !== undefined && !def.wall && def.house !== 'Incidental';
  };
  /** Who wants a territory or a skirmish may leave the windtraps; the script of a mission may ask for any building. */
  const hasScript = ctx.mission?.battle.special ?? false;
  const counts = (name: string) => hasScript ? isBuilding(name) : ctx.mission ? countsForBattle(ctx, name) : victorySystem.counts(name);
  const standing = (side: number, isMeant: (name: string) => boolean) => buildingQuery(ctx.game.getWorld())
    .filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0 && isMeant(nameOf(eid)));
  const standingOfEnemies = () => buildingQuery(ctx.game.getWorld()).filter(eid => Health.current[eid] > 0 && ctx.diplomacy.isEnemy(PLAYER, Owner.playerId[eid]) && isBuilding(nameOf(eid))).length;
  // A skirmish goes on until the units are gone too; the campaign asks for buildings only
  const remainsOf = (side: number) => ({
    buildings: standing(side, counts),
    units: ctx.mission || isForYards(ctx) ? [] : victorySystem.remainsOf(ctx.game.getWorld(), side).units,
  });
  const say = (text: string) => selectionPanel.addMessage(text, 'var(--good)');
  let lastFall: { x: number; z: number } | null = null, hasExplained = false, hasWarned = false;
  /** Of each enemy without buildings: how many units he had when it was told last, 0 when he is beaten */
  const told = new Map<number, number>(), surrendered = new Set<number>();

  /** Silent at first: a saved battle may begin with somebody who is beaten already. */
  const update = (isFirst: boolean) => {
    if (hasGoals) return;
    const shown = new Set<number>();
    for (const side of enemiesOf(ctx)) {
      if (gameStats.buildingsLost[side] === 0 || victorySystem.isBeaten(side)) continue;
      const { buildings, units } = remainsOf(side);
      if (buildings.length > LAST) continue;
      for (const eid of buildings.length > 0 ? buildings : units) shown.add(eid);
      const last = told.get(side) ?? Infinity;
      if (ctx.mission || surrendered.has(side) || buildings.length > 0 || units.length >= last) continue;
      if (units.length > LAST_UNITS && last < Infinity) continue;
      told.set(side, units.length);
      // Where several people play the rules say who is out, see tellBattle.ts
      if (!isFirst && !(units.length === 0 && isShared(ctx.sides))) say(units.length === 0 ? `${sideName(ctx, side)} is beaten` : `${sideName(ctx, side)}: ${count(units.length, 'unit')} left to destroy${last === Infinity ? ', windtraps do not count' : ''}`);
    }
    minimapRenderer.alwaysShown = shown;
  };

  EventBus.on('unit:died', ({ entityId, silent }) => {
    const side = Owner.playerId[entityId], x = Position.x[entityId], z = Position.z[entityId];
    if (silent || side === PLAYER || !ctx.diplomacy.isEnemy(PLAYER, side) || victorySystem.isBeaten(side)) return;
    lastFall = { x, z };
    if (surrendered.has(side) || !hasComponent(ctx.game.getWorld(), BuildingType, entityId) || !counts(nameOf(entityId))) return;
    const left = remainsOf(side).buildings.length, isLast = left <= LAST;
    if (!remembered.isInSight(entityId) && !isLast) return;
    remembered.forget(entityId);
    // In a mission of the story several sides are one enemy for the player
    const others = (hasScript ? standingOfEnemies() : standing(side, isBuilding).length) - left;
    const rest = !isLast || hasGoals ? '' : left > 0 ? `, ${count(left, ctx.mission ? 'building' : buildingToFall(ctx))} left` : others === 0 ? ', the last building' : '';
    // The sides of a mission are made of people and buildings of several houses, now and then the player's own
    say(`${ctx.diplomacy.isUnled(side) ? 'Enemy' : sideName(ctx, side)}: ${getShortName(nameOf(entityId))} destroyed${rest}`);
    // "4 left" stood there for four minutes, and nobody said why
    if (ctx.mission && !hasScript && !hasWarned && left > 0 && left <= SOON && standing(side, name => name.endsWith('ConYard')).length > 0) {
      hasWarned = true;
      say('He builds anew while his Con. Yard stands: destroy it first');
    }
    if (!isLast || left === 0 || others === 0 || ctx.mission || hasExplained) return;
    hasExplained = true;
    say('His Windtraps need not fall');
  });
  EventBus.on('player:surrendered', ({ owner }) => {
    surrendered.add(owner);
    if (ctx.diplomacy.isEnemy(PLAYER, owner)) say(`${sideName(ctx, owner)} gives up`);
  });
  let isFirst = true;
  EventBus.on('game:tick', ({ tick, steps }) => {
    if (tick % 25 >= steps) return;
    update(isFirst);
    isFirst = false;
  });
  EventBus.on('game:decided', ({ winners }) => {
    if (!winners.includes(PLAYER) || !lastFall) return;
    fogOfWar.setEnabled(false); // it may have fallen where nobody of his looked
    scene.panTo(lastFall.x, lastFall.z);
  });
}
