/** The picture of what the rules did: after each step, and once for each picture. */
import * as THREE from 'three';
import { LARGE_VIEW, isLarge } from '../config/LargeBattle';
import type { GameContext } from '../core/GameContext';
import { PLAYER } from '../core/Me';
import { EventBus, type DeathType, type SpecialEvent } from '../core/EventBus';
import { Body, BuildingType, Health, Owner, Position, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { ruinSize, type RuinSize } from '../simulation/Ruins';
import { setupEnemyLosses } from '../ui/EnemyLosses';
import { TILE_SIZE } from '../utils/MathUtils';
import type { DeathKind } from './UnitRenderer';

/** ms between two looks at a battle that stands still */
const STILL_EVERY = 80;
/** Farther from the middle of the picture than this nobody feels it. */
const FELT_WITHIN = 60;
const FALLS_SHAKE: Record<RuinSize, number> = { small: 0.12, medium: 0.35, large: 0.7 };
/** What blows up with special units: how far, in world units */
const BANGS: Partial<Record<SpecialEvent, number>> = { reactor: 7, saboteur: 5, infiltrator: 6, bombs: 5, mineBurst: 2.5 };

export function showBattle(ctx: GameContext): void {
  const { game, scene, terrain, unitRenderer, effects, effectsManager, minimapRenderer, fogOfWar } = ctx;
  const shake = (x: number, z: number, strength: number): void => {
    const middle = scene.getCameraTarget();
    if (Math.hypot(middle.x - x, middle.z - z) < FELT_WITHIN) scene.shake(strength);
  };
  scene.setMapBounds(terrain.getMapWidth() * TILE_SIZE, terrain.getMapHeight() * TILE_SIZE);
  if (isLarge(ctx.house)) scene.setRoom(LARGE_VIEW);

  showDeaths(ctx, shake);
  showFights(ctx);
  const onceTheyStand = showSpecials(ctx);
  showDesert(ctx, shake);
  setupEnemyLosses(ctx);

  game.setOnlooker((world, seen) => {
    effectsManager.follow();
    unitRenderer.update(world, seen);
    for (const show of onceTheyStand.splice(0)) show();
    effects.tick();
    effectsManager.tick();
    fogOfWar.update();
    if (game.getTickCount() % 25 === 0) terrain.flushSpiceVisuals();
  });
  EventBus.on('game:tick', () => minimapRenderer.update(game.getWorld()));
  // In a pause there are no steps, and the player looks about and gives orders all the same
  let lookedAt = 0;
  game.addRenderSystem({
    render: () => {
      if (!game.isPaused() || performance.now() - lookedAt < STILL_EVERY) return;
      lookedAt = performance.now();
      unitRenderer.updateStill(game.getWorld());
      minimapRenderer.update(game.getWorld());
    },
  });
  game.addRenderSystem(scene);
  EventBus.on('game:started', () => {
    scene.fitFreePicture();
    // A loaded game knows already where to look
    if (game.getTickCount() === 0) showBase(ctx);
  });
}

/**
 * The whole base in the picture with the people before it, or what a mission gives instead of one. Who only watches begins
 * at the first of the others.
 */
export function showBase({ game, scene, house, setup }: GameContext): void {
  const side = house.gameMode === 'observer' ? 1 : PLAYER;
  const world = game.getWorld(), area = new THREE.Box3(), at = new THREE.Vector3(), room = new THREE.Vector3();
  const isMine = (eid: number): boolean => Owner.playerId[eid] === side && Health.current[eid] > 0;
  for (const eid of [...buildingQuery(world), ...unitQuery(world)].filter(isMine)) {
    at.set(Position.x[eid], Position.y[eid] + 2, Position.z[eid]);
    // A group that stands far off is no part of the base
    if (!area.isEmpty() && area.distanceToPoint(at) > FAR_OFF) continue;
    area.union(new THREE.Box3().setFromCenterAndSize(at, room.set(Body.halfX[eid] * 2, 4, Body.halfZ[eid] * 2)));
  }
  if (area.isEmpty()) return;
  scene.showArea(area);
  // A mission has a camera of its own for its opening
  if (!setup.battle) scene.swoopDown();
}
const FAR_OFF = 30;
const EMPEROR_WORM = 'GUWormhead';

/** How a unit goes, if the weapon does not say it. */
function kindOfDeath(size: number, isInfantry: boolean, given: DeathType = 'normal'): DeathType {
  if (given === 'leeched') given = 'normal'; // like any other vehicle
  if (given !== 'normal' || isInfantry) return given;
  return size >= 3 ? 'wreck' : size >= 2 ? 'explode' : 'normal';
}

function showDeaths(ctx: GameContext, shake: (x: number, z: number, strength: number) => void): void {
  const { game, gameRules, unitRenderer, effectsManager, fogOfWar, remembered, scene } = ctx;
  EventBus.on('unit:died', ({ entityId: eid, deathType, silent, consumed }) => {
    if (unitRenderer.isGone(eid)) return;
    const x = Position.x[eid], z = Position.z[eid], isBuilding = hasComponent(game.getWorld(), BuildingType, eid);
    const isSeen = Owner.playerId[eid] === PLAYER || (isBuilding ? remembered.isInSight(eid) : fogOfWar.sees(x, z));
    // It became something else, went in somewhere or used itself up: nothing of it is left. Nor may fire give away a building that falls unseen
    if (silent || consumed || (isBuilding && !isSeen)) unitRenderer.takeAway(eid);
    else if (isBuilding) {
      const name = unitRenderer.nameOf(eid), y = Position.y[eid], width = Body.halfX[eid] * 2, depth = Body.halfZ[eid] * 2, owner = Owner.playerId[eid];
      const falls = unitRenderer.collapse(eid);
      // What the whole campaign has led to: it dies in a scene of its own, and everybody looks there, wherever his army stands
      if (name === EMPEROR_WORM) { scene.glideTo(x, z); shake(x, z, 1); effectsManager.scorch(x, z, width, depth); }
      // As in the original all at once: one blast, and the walls fly apart
      else void falls.finally(() => {
        effectsManager.buildingFalls(name, x, y, z, width, depth, owner);
        shake(x, z, FALLS_SHAKE[ruinSize(name, gameRules.buildings.get(name) ?? null)]);
      });
    }
    else {
      const def = gameRules.units.get(unitRenderer.nameOf(eid)), size = def?.size ?? 1, isInfantry = def?.infantry ?? false;
      const kind = kindOfDeath(size, isInfantry, deathType);
      if (kind === 'swallowed') effectsManager.worms.swallow(eid);
      else if (kind === 'storm') effectsManager.storm.take(eid);
      else {
        if (isSeen) effectsManager.unitDied(eid, kind as DeathKind);
        unitRenderer.die(eid, kind as DeathKind);
        if (isSeen && !isInfantry) shake(x, z, size >= 3 ? 0.3 : 0.12);
      }
    }
  });
  const isLeft = ({ entityId, ticks = 25 }: { entityId: number; ticks?: number }): void => {
    const x = Position.x[entityId], y = Position.y[entityId], z = Position.z[entityId];
    if (!unitRenderer.isShown(entityId)) unitRenderer.takeAway(entityId);
    else unitRenderer.startDeconstruction(entityId, ticks, () => effectsManager.spawnExplosion(x, y, z, 'small'));
  };
  EventBus.on('building:sold', isLeft);
  EventBus.on('building:packed', isLeft);
}

function showFights(ctx: GameContext): void {
  const { gameRules, typeRegistry, unitRenderer, effectsManager, fogOfWar } = ctx;
  EventBus.on('combat:fire', shot => effectsManager.shot(shot));
  EventBus.on('combat:impact', impact => effectsManager.shotLands(impact));
  EventBus.on('shield:hit', ({ eid }) => effectsManager.shieldHit(eid));
  EventBus.on('unit:promoted', ({ entityId }) => effectsManager.promoted(entityId));
  EventBus.on('unit:repaired', ({ entityId, by }) => {
    unitRenderer.mends(by);
    effectsManager.sparkle(entityId);
  });
  EventBus.on('production:complete', ({ unitType, owner }) => {
    if (!unitType.endsWith(' Upgrade')) return;
    const name = unitType.slice(0, -' Upgrade'.length);
    for (const eid of buildingQuery(ctx.game.getWorld())) {
      if (Owner.playerId[eid] === owner && Health.current[eid] > 0 && typeRegistry.buildingTypeNames[BuildingType.id[eid]] === name) effectsManager.sparkle(eid, 8);
    }
  });
  EventBus.on('building:placed', ({ entityId }) => effectsManager.clearGround(entityId));
  EventBus.on('building:completed', ({ entityId, typeName }) => {
    if (!gameRules.buildings.get(typeName ?? '')?.wall && unitRenderer.isShown(entityId)) effectsManager.touchDown(Position.x[entityId], Position.z[entityId], Body.halfX[entityId] * 2);
  });

  // The palaces
  EventBus.on('superweapon:fired', ({ type, x, z, fromX, fromZ, ticks }) =>
    effectsManager.palaceFires(type as never, x, z, fromX || fromZ ? { x: fromX, z: fromZ } : null, ticks));
  EventBus.on('superweapon:struck', ({ type, x, z }) => effectsManager.palaceStrikes(type as never, x, z));

  // What lies on the ground
  const SECOND = 25, LASTS = 1000;
  EventBus.on('ground:poisoned', ({ x, z, type, radius }) => effectsManager.finds.addStain(x, z, type, radius, LASTS / SECOND));
  EventBus.on('ground:burns', ({ x, z }) => effectsManager.finds.ignite(x, z));
  EventBus.on('ground:clean', ({ x, z }) => effectsManager.finds.removeStain(x, z));
  EventBus.on('crate:dropped', ({ id, x, z, type }) => effectsManager.finds.addCrate(id, x, z, type));
  EventBus.on('crate:collected', ({ id, x, z, type, owner }) => {
    effectsManager.finds.removeCrate(id, owner === PLAYER || fogOfWar.sees(x, z));
    if (type === 'map' && (owner === PLAYER || ctx.diplomacy.isAlly(PLAYER, owner))) fogOfWar.revealAll();
  });
}

/** Special units. Returns a list for what has to wait until the units of this step have their models. */
function showSpecials(ctx: GameContext): (() => void)[] {
  const { game, specials, unitRenderer, effectsManager, fogOfWar } = ctx;
  const waiting: (() => void)[] = [];
  EventBus.on('special', ({ what, eid, owner, victim, x, z }) => {
    if (owner !== PLAYER && victim !== PLAYER && !fogOfWar.sees(x, z)) return;
    const bang = BANGS[what];
    if (bang) effectsManager.blast(x, z, bang);
    switch (what) {
      case 'foldFrom': case 'foldTo': effectsManager.foldSpace(x, z); break;
      case 'leechBorn': case 'contaminated': waiting.push(() => unitRenderer.perform(eid, 'Born')); break;
      case 'larvaOn': effectsManager.bleed(eid); break;
      case 'captured': case 'mended': case 'larvaOff': effectsManager.sparkle(eid, 8); break;
      case 'projected': case 'replicaGone': effectsManager.pulse(x, z, 3); break;
      case 'deviated': case 'deviationOver': effectsManager.glow(eid, '#40d020', 7); break;
      case 'boarded': case 'unloaded': effectsManager.touchDown(x, z); break;
      default: break;
    }
  });
  // Reactors and bombs that are about to go off glow faster and faster
  EventBus.on('game:tick', ({ tick }) => {
    for (const [eid, { until }] of specials.fuses) {
      const left = until - tick;
      if (left % (left > 15 ? 6 : 3) === 0 && unitRenderer.isShown(eid)) effectsManager.glow(eid, '#ff5020', 5 + (50 - Math.min(50, left)) / 8);
    }
    if (tick % 15 === 0) for (const eid of specials.larvae.keys()) if (unitRenderer.isShown(eid) && game.getTickCount() % 30 === 0) effectsManager.bleed(eid);
  });
  return waiting;
}

function showDesert(ctx: GameContext, shake: (x: number, z: number, strength: number) => void): void {
  const { terrain, effectsManager: { worms, finds }, fogOfWar } = ctx;
  EventBus.on('worm:sign', ({ x, z, great }) => { if (fogOfWar.sees(x, z)) worms.sign(x, z, great ? 0 : 1); });
  EventBus.on('worm:emerge', ({ x, z }) => shake(x, z, 0.5));
  EventBus.on('worm:submerge', ({ x, z }) => { if (fogOfWar.sees(x, z)) worms.sign(x, z, 1); });
  EventBus.on('thumper:rhythm', ({ x, z }) => worms.thump(x, z));
  EventBus.on('bloom:warning', ({ x, z }) => finds.swell(x, z));
  EventBus.on('bloom:tremor', ({ x, z, intensity }) => finds.tremble(x, z, intensity));
  EventBus.on('bloom:eruption', ({ x, z }) => {
    finds.burst(x, z);
    shake(x, z, 0.3);
    terrain.updateSpiceVisuals();
  });
}
