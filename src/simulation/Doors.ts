import type { GameContext } from '../core/GameContext';
import type { BuildingDef } from '../config/BuildingDefs';
import type { UnitDef } from '../config/UnitDefs';
import { Body, BuildingType, Harvester, Health, MoveTarget, Owner, Position, buildingQuery, hasComponent, unitQuery } from '../core/ECS';
import { TILE_SIZE } from '../utils/MathUtils';
import { cellPosition, footprintOf, turnsOf } from './BuildingGrid';
import { DESERT } from './Diplomacy';

export interface Door { eid: number; x: number; z: number; }

/** Where a new unit steps out: the door of a building that makes it, the one that its player has put first or the least crowded. */
export function doorFor(ctx: GameContext, def: UnitDef, owner: number): Door | null {
  const own = buildingsOf(ctx, owner), makers = [def.primaryBuilding, ...(def.primaryBuildingAlts ?? [])];
  const units = unitQuery(ctx.game.getWorld()).filter(unit => Health.current[unit] > 0);
  let best: Door | null = null, bestCrowd = Infinity;
  for (const { eid, building } of own) {
    if (!makers.includes(building.name)) continue;
    const door = doorOf(building, eid);
    if (ctx.commands.isPrimary(eid)) return door;
    const crowd = units.filter(unit => Math.abs(Position.x[unit] - door.x) + Math.abs(Position.z[unit] - door.z) < 12).length;
    if (crowd < bestCrowd) { best = door; bestCrowd = crowd; }
  }
  return best ?? (own.length > 0 ? doorOf(own[0].building, own[0].eid) : null);
}

/** Where a player's ships of the Guild land: at his oldest starport. */
export function portOf(ctx: Registers, owner: number): Door | null {
  const port = buildingsOf(ctx, owner).find(({ building }) => building.name.endsWith('Starport'));
  return port ? doorOf(port.building, port.eid) : null;
}

/** What one needs to know of a battle to find a building in it */
type Registers = Pick<GameContext, 'game' | 'gameRules' | 'typeRegistry'>;

function buildingsOf(ctx: Registers, owner: number): { eid: number; building: BuildingDef }[] {
  return buildingQuery(ctx.game.getWorld()).flatMap(eid => {
    if (Owner.playerId[eid] !== owner || Health.current[eid] <= 0) return [];
    const building = ctx.gameRules.buildings.get(ctx.typeRegistry.buildingTypeNames[BuildingType.id[eid]]);
    return building && !building.wall ? [{ eid, building }] : [];
  });
}

/** `DeployTile = 2,5 2,1`: a unit starts at the first tile and leaves by the last. Without one, before the front. */
function doorOf(def: BuildingDef, eid: number): Door {
  const exit = def.refinery ? undefined : def.deployTiles[def.deployTiles.length - 1];
  const width = def.occupy[0]?.length ?? 1;
  const at = cellPosition(def, Position.x[eid], Position.z[eid], exit?.x ?? Math.floor(width / 2), exit?.y ?? -1, turnsOf(eid, def));
  return { eid, ...at };
}

/** The free ground nearest to a point: passable, no wall, nobody within `room` of it. */
export function freeSpot(ctx: GameContext, x: number, z: number, infantry: boolean, room: number): { x: number; z: number } {
  return searchSpot(ctx, x, z, infantry, room, eid => ({ x: Position.x[eid], z: Position.z[eid] }), () => true) ?? { x, z };
}

/** The same for somebody who goes there and stays: nobody is on his way to that spot either, and from rock he is sent to rock if there is room near, for a worm came for a whole delivery. */
export function parkingSpot(ctx: GameContext, from: { x: number; z: number }, x: number, z: number, infantry: boolean, room: number): { x: number; z: number } {
  const goal = (eid: number) => MoveTarget.active[eid] === 1 ? { x: MoveTarget.x[eid], z: MoveTarget.z[eid] } : { x: Position.x[eid], z: Position.z[eid] };
  const isSand = (tx: number, tz: number) => ctx.terrain.isSand(tx, tz);
  const onRock = isSand(Math.floor(from.x / TILE_SIZE), Math.floor(from.z / TILE_SIZE)) ? null : searchSpot(ctx, x, z, infantry, room, goal, (tx, tz) => !isSand(tx, tz), ROCK_NEAR);
  return onRock ?? searchSpot(ctx, x, z, infantry, room, goal, () => true) ?? { x, z };
}

/** Tiles */
const ROCK_NEAR = 14;

type Spot = { x: number; z: number };

function searchSpot(ctx: GameContext, x: number, z: number, infantry: boolean, room: number, placeOf: (eid: number) => Spot, isGood: (tx: number, tz: number) => boolean, within = 24): Spot | null {
  const others = unitQuery(ctx.game.getWorld()).filter(eid => Health.current[eid] > 0).map(placeOf).filter(at => Math.abs(at.x - x) < 60 && Math.abs(at.z - z) < 60);
  const cx = Math.floor(x / TILE_SIZE), cz = Math.floor(z / TILE_SIZE);
  for (let r = 0; r < within; r++) {
    let best: { x: number; z: number } | null = null, bestDist = Infinity;
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx += Math.abs(dz) === r ? 1 : 2 * r) {
        const tx = cx + dx, tz = cz + dz, dist = dx * dx + dz * dz;
        if (dist >= bestDist || ctx.buildingGrid.isSolid(tx, tz) || !isGood(tx, tz)) continue;
        if (!(infantry ? ctx.terrain.isPassable(tx, tz) : ctx.terrain.isPassableVehicle(tx, tz))) continue;
        const px = (tx + 0.5) * TILE_SIZE, pz = (tz + 0.5) * TILE_SIZE;
        if (others.some(at => Math.hypot(at.x - px, at.z - pz) < room)) continue;
        best = { x: px, z: pz };
        bestDist = dist;
      }
    }
    if (best) return best;
  }
  return null;
}

/** Do men or vehicles of an enemy stand where the walls of a building would come down? Only those whom its owner sees. */
export function isHeldByEnemy(ctx: GameContext, def: BuildingDef, owner: number, at: { x: number; z: number }): boolean {
  const { fighters, sight } = ctx.combatSystem, { body } = footprintOf(def), halfX = body.w * TILE_SIZE / 2, halfZ = body.h * TILE_SIZE / 2;
  return unitQuery(ctx.game.getWorld()).some(eid => fighters.isFoe(owner, eid) && Owner.playerId[eid] !== DESERT
    && Math.abs(Position.x[eid] - at.x) < halfX + Body.radius[eid] && Math.abs(Position.z[eid] - at.z) < halfZ + Body.radius[eid]
    && fighters.lives(eid) && !fighters.flies[eid] && fighters.shownTo(eid, owner)
    && sight.sees(owner, Position.x[eid], Position.z[eid], fighters.onRock[eid] === 1));
}

/** How far outside a new building they wait who stood on its ground. */
const OUTSIDE = 2 * TILE_SIZE;

/** Own units that stand where a building is put leave over the nearest side, but not through its door. Who has an order goes anyway. */
export function clearGround(ctx: GameContext, def: BuildingDef, owner: number, at: { x: number; z: number }): void {
  const { body, apron: { h: rows } } = footprintOf(def), halfX = body.w * TILE_SIZE / 2, halfZ = body.h * TILE_SIZE / 2, apron = rows * TILE_SIZE;
  for (const eid of unitQuery(ctx.game.getWorld())) {
    if (Owner.playerId[eid] !== owner || Health.current[eid] <= 0 || MoveTarget.active[eid] === 1 || ctx.movement.isFlyer(eid)) continue;
    const r = Body.radius[eid], x = Position.x[eid] - at.x, z = Position.z[eid] - at.z;
    if (Math.abs(x) > halfX + r || z < -halfZ - r || z > halfZ + apron + r) continue;
    const ways = [
      { x: -halfX - r - OUTSIDE, z, far: x + halfX }, { x: halfX + r + OUTSIDE, z, far: halfX - x }, { x, z: -halfZ - r - OUTSIDE, far: z + halfZ },
    ].sort((a, b) => a.far - b.far);
    const open = ways.find(way => !ctx.movement.isBlocked(at.x + way.x, at.z + way.z, ctx.movement.moverOf(eid))) ?? ways[0];
    const infantry = ctx.combatSystem.fighters.infantry[eid] === 1;
    const aside = (): void => ctx.commands.execute({ type: 'move', eids: [eid], ...freeSpot(ctx, at.x + open.x, at.z + open.z, infantry, r) });
    if (hasComponent(ctx.game.getWorld(), Harvester, eid)) ctx.harvestSystem.makesRoom(eid, aside);
    else aside();
  }
}

/** The unit that comes with a building, e.g. a refinery's harvester. */
export function spawnFreeUnit(ctx: GameContext, def: BuildingDef, owner: number, eid: number): number {
  const unit = ctx.gameRules.units.get(def.getUnitWhenBuilt);
  if (!unit) return -1;
  const door = doorOf(def, eid);
  const spot = freeSpot(ctx, door.x, door.z, unit.infantry, unit.size * TILE_SIZE * 0.5);
  ctx.gameStats.recordUnitBuilt(owner);
  if (unit.harvester) {
    spawnCarryall(ctx, owner, door);
    ctx.gameStats.recordUnitBuilt(owner);
  }
  return ctx.spawnUnit(ctx.game.getWorld(), unit.name, owner, spot.x, spot.z);
}

/** "Carryalls are provided free with harvesters" (the original's own text): each refinery and pad brings both. */
export function spawnCarryall(ctx: GameContext, owner: number, at: { x: number; z: number }): number {
  return ctx.spawnUnit(ctx.game.getWorld(), 'Carryall', owner, at.x, at.z);
}
