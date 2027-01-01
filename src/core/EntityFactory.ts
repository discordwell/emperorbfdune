import type { GameRules } from '../config/RulesParser';
import type { TypeRegistry } from './TypeRegistry';
import type { TerrainRenderer } from '../rendering/TerrainRenderer';
import type { CombatSystem } from '../simulation/CombatSystem';
import type { MovementSystem } from '../simulation/MovementSystem';
import type { ProductionSystem } from '../simulation/ProductionSystem';
import { GameConstants } from '../utils/Constants';
import { TILE_SIZE } from '../utils/MathUtils';
import { footprintOf } from '../simulation/BuildingGrid';
import type { UnitDef } from '../config/UnitDefs';
import {
  addEntity, addComponent,
  Position, Velocity, Rotation, Health, Owner, UnitType, Selectable,
  MoveTarget, AttackTarget, Combat, Armour, Speed, ViewRange, Renderable,
  Harvester, BuildingType, PowerSource, Veterancy, TurretRotation, Shield, Body,
  buildingQuery,
  type World,
} from './ECS';

export interface EntityFactoryDeps {
  gameRules: GameRules;
  typeRegistry: TypeRegistry;
  terrain: TerrainRenderer;
  combatSystem: CombatSystem;
  movement: MovementSystem;
  productionSystem: ProductionSystem;
  aircraftAmmo: Map<number, number>;
}

/** A man takes half a tile, a tank two tiles, a harvester three. */
export function unitRadius(def: UnitDef): number {
  return Math.max(1, def.size) * TILE_SIZE * (def.infantry ? 0.35 : 0.5);
}

export function createEntityFactory(deps: EntityFactoryDeps) {
  const {
    gameRules, typeRegistry, terrain, combatSystem,
    movement, productionSystem, aircraftAmmo,
  } = deps;
  const { unitTypeIdMap, buildingTypeIdMap, buildingTypeNames, armourIdMap } = typeRegistry;

  function spawnUnit(world: World, typeName: string, owner: number, x: number, z: number): number {
    const def = gameRules.units.get(typeName);
    if (!def) return -1;

    const eid = addEntity(world);
    addComponent(world, Position, eid);
    addComponent(world, Velocity, eid);
    addComponent(world, Rotation, eid);
    addComponent(world, Health, eid);
    addComponent(world, Owner, eid);
    addComponent(world, UnitType, eid);
    if (def.selectable) addComponent(world, Selectable, eid);
    addComponent(world, MoveTarget, eid);
    addComponent(world, AttackTarget, eid);
    addComponent(world, Speed, eid);
    addComponent(world, Renderable, eid);
    addComponent(world, ViewRange, eid);
    addComponent(world, Body, eid);
    // `Size` in rules.txt is the width in tiles
    const radius = unitRadius(def);
    Body.radius[eid] = Body.halfX[eid] = Body.halfZ[eid] = radius;

    Position.x[eid] = x;
    Position.y[eid] = terrain.getHeightAt(x, z) + 0.1;
    Position.z[eid] = z;
    Rotation.y[eid] = 0;
    Health.current[eid] = def.health;
    Health.max[eid] = def.health;
    Owner.playerId[eid] = owner;
    UnitType.id[eid] = unitTypeIdMap.get(typeName) ?? 0;
    Selectable.selected[eid] = 0;
    MoveTarget.active[eid] = 0;
    AttackTarget.active[eid] = 0;
    AttackTarget.entityId[eid] = 0;
    Velocity.x[eid] = 0; Velocity.y[eid] = 0; Velocity.z[eid] = 0;
    Speed.max[eid] = def.speed;
    Speed.turnRate[eid] = def.turnRate;
    Speed.acceleration[eid] = def.acceleration;
    Speed.current[eid] = 0;
    Renderable.modelId[eid] = unitTypeIdMap.get(typeName) ?? 0;
    Renderable.sceneIndex[eid] = -1;
    ViewRange.range[eid] = (def.viewRange || 5) * 2;

    if (def.turretAttach) {
      addComponent(world, Combat, eid);
      addComponent(world, TurretRotation, eid);
      TurretRotation.y[eid] = TurretRotation.y2[eid] = 0;
      Combat.fireTimer[eid] = Combat.fireTimer2[eid] = Combat.salvo[eid] = Combat.salvo2[eid] = 0;
    }

    addComponent(world, Armour, eid);
    Armour.type[eid] = armourIdMap.get(def.armour) ?? 0;

    addComponent(world, Veterancy, eid);
    Veterancy.xp[eid] = 0;
    Veterancy.rank[eid] = 0;

    if (def.shieldHealth > 0) {
      addComponent(world, Shield, eid);
      Shield.current[eid] = def.shieldHealth;
      Shield.max[eid] = def.shieldHealth;
    }

    combatSystem.registerUnit(eid, typeName);

    movement.registerUnit(eid, def);
    if (def.canFly) Position.y[eid] += movement.altitudeOf(eid);

    if (def.ornithopter) {
      aircraftAmmo.set(eid, combatSystem.arsenal.magazine(typeName));
    }

    if (def.harvester) {
      addComponent(world, Harvester, eid);
      // Spice is counted in units of SpiceValue credits
      Harvester.maxCapacity[eid] = def.spiceCapacity / GameConstants.SPICE_VALUE;
      Harvester.unloadRate[eid] = def.unloadRate / GameConstants.SPICE_VALUE;
      Harvester.spiceCarried[eid] = 0;
      Harvester.state[eid] = 0;
    }

    return eid;
  }

  function spawnBuilding(world: World, typeName: string, owner: number, x: number, z: number, turns = 0): number {
    const def = gameRules.buildings.get(typeName);
    if (!def) return -1;

    const eid = addEntity(world);
    addComponent(world, Position, eid);
    addComponent(world, Rotation, eid);
    addComponent(world, Health, eid);
    addComponent(world, Owner, eid);
    addComponent(world, BuildingType, eid);
    // A refinery pad is part of its refinery's model
    if (!def.dockable) {
      addComponent(world, Renderable, eid);
      addComponent(world, Selectable, eid);
    }
    addComponent(world, ViewRange, eid);
    addComponent(world, Body, eid);
    const fp = footprintOf(def), halfWidth = fp.w * TILE_SIZE / 2, halfDepth = (fp.h - fp.apron) * TILE_SIZE / 2;
    Body.halfX[eid] = turns & 1 ? halfDepth : halfWidth;
    Body.halfZ[eid] = turns & 1 ? halfWidth : halfDepth;
    Body.radius[eid] = Math.min(Body.halfX[eid], Body.halfZ[eid]);

    Position.x[eid] = x;
    Position.y[eid] = terrain.getHeightAt(x, z);
    Position.z[eid] = z;
    Rotation.y[eid] = (turns & 3) * Math.PI / 2;

    Health.current[eid] = Health.max[eid] = def.health;
    Owner.playerId[eid] = owner;
    BuildingType.id[eid] = buildingTypeIdMap.get(typeName) ?? 0;
    Renderable.modelId[eid] = 0;
    Renderable.sceneIndex[eid] = -1;
    Selectable.selected[eid] = 0;
    // From its walls, not from its middle
    ViewRange.range[eid] = (def.viewRange || 10) * TILE_SIZE + Math.max(Body.halfX[eid], Body.halfZ[eid]);

    if (def.powerGenerated > 0 || def.powerUsed > 0) {
      addComponent(world, PowerSource, eid);
      PowerSource.amount[eid] = def.powerGenerated - def.powerUsed;
    }

    if (def.turretAttach) {
      addComponent(world, Combat, eid);
      addComponent(world, TurretRotation, eid);
      TurretRotation.y[eid] = TurretRotation.y2[eid] = 0;
      addComponent(world, MoveTarget, eid);
      addComponent(world, AttackTarget, eid);
      addComponent(world, Velocity, eid);
      addComponent(world, Speed, eid);
      Speed.max[eid] = 0;
      Speed.turnRate[eid] = 0;
      Speed.acceleration[eid] = 0;
      Speed.current[eid] = 0;
      MoveTarget.active[eid] = 0;
      AttackTarget.active[eid] = 0;
      AttackTarget.entityId[eid] = 0;
      Velocity.x[eid] = 0; Velocity.y[eid] = 0; Velocity.z[eid] = 0;
      Combat.fireTimer[eid] = Combat.fireTimer2[eid] = Combat.salvo[eid] = Combat.salvo2[eid] = 0;
    }

    addComponent(world, Armour, eid);
    Armour.type[eid] = armourIdMap.get(def.armour) ?? armourIdMap.get('Building') ?? 0;

    combatSystem.registerUnit(eid, typeName);
    productionSystem.addPlayerBuilding(owner, typeName);

    return eid;
  }

  return {
    spawnUnit,
    spawnBuilding,
  };
}
