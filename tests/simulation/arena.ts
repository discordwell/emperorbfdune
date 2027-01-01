import { createWorld } from 'bitecs';
import { CombatSystem } from '../../src/simulation/CombatSystem';
import type { TerrainRenderer } from '../../src/rendering/TerrainRenderer';
import { getRealRules } from '../parity/rulesOracle';
import {
  addComponent, addEntity, Armour, AttackTarget, Body, BuildingType, Combat, Health, MoveTarget, Owner, Position, Rotation,
  Shield, Speed, TurretRotation, UnitType, Veterancy, ViewRange, type World,
} from '../../src/core/ECS';

/** Combat with the real rules on endless flat ground, without movement: units stay where they are put. */
export function arena(ground: { type?: number } = {}) {
  const rules = getRealRules();
  const world: World = createWorld();
  const combat = new CombatSystem(rules);
  combat.setTerrain({
    getMapWidth: () => 128, getMapHeight: () => 128, getHeightAt: () => 0, getTerrainType: () => ground.type ?? 0,
  } as unknown as TerrainRenderer);
  const spawn = (type: string, owner: number, x: number, z: number) => {
    const eid = addEntity(world);
    const unit = rules.units.get(type), building = rules.buildings.get(type);
    const def = (unit ?? building)!;
    for (const c of [Position, Health, Owner, Armour, Body, ViewRange, Rotation, MoveTarget, AttackTarget, unit ? UnitType : BuildingType]) addComponent(world, c, eid);
    if (unit) { addComponent(world, Veterancy, eid); addComponent(world, Speed, eid); Speed.turnRate[eid] = unit.turnRate; }
    if (unit?.shieldHealth) { addComponent(world, Shield, eid); Shield.current[eid] = unit.shieldHealth; }
    if (def.turretAttach) { addComponent(world, Combat, eid); addComponent(world, TurretRotation, eid); }
    Position.x[eid] = x; Position.z[eid] = z;
    Health.current[eid] = Health.max[eid] = def.health;
    Owner.playerId[eid] = owner;
    Armour.type[eid] = rules.armourTypes.indexOf(def.armour);
    ViewRange.range[eid] = def.viewRange * 2;
    Veterancy.rank[eid] = Veterancy.xp[eid] = 0;
    Rotation.y[eid] = MoveTarget.active[eid] = AttackTarget.active[eid] = 0;
    Combat.fireTimer[eid] = Combat.fireTimer2[eid] = Combat.salvo[eid] = Combat.salvo2[eid] = 0;
    TurretRotation.y[eid] = TurretRotation.y2[eid] = 0;
    const [w, h] = building ? [building.occupy[0]?.length ?? 1, building.occupy.length || 1] : [def.size ?? 1, def.size ?? 1];
    Body.halfX[eid] = w; Body.halfZ[eid] = h; Body.radius[eid] = unit ? unit.size / 2 : Math.min(w, h);
    combat.registerUnit(eid, type);
    return eid;
  };
  return {
    rules, world, combat, spawn,
    step(count = 1) { for (let i = 0; i < count; i++) combat.update(world, 40); },
    attack(eid: number, target: number) { AttackTarget.entityId[eid] = target; AttackTarget.active[eid] = 1; },
  };
}
