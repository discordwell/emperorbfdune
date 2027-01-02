/**
 * Everything that has a name in rules.txt in one fight: each unit and building of all houses, and all the time something is done to
 * one of them that rarely happens in a battle (an order against friends or bare ground, chaos lightning, a bomb, a replica).
 * For the judge: a rule that no battle needs is not judged there.
 */
import { Health, MoveTarget, Owner, Position, buildingQuery, unitQuery } from '../../src/core/ECS';
import { Stand } from '../../src/simulation/combat/Arsenal';
import { Rest } from '../../src/simulation/combat/Fighters';
import { DeterministicRNG } from '../../src/utils/DeterministicRNG';
import { TILE_SIZE } from '../../src/utils/MathUtils';
import type { GameContext } from '../../src/core/GameContext';

/** Sides of scripts and of the map besides the players */
const OTHERS = [6, 14, 15];
const HOUSES = 60;

/** Call the result before each step. */
export function zoo(ctx: GameContext, living: number, seed = 1): () => void {
  const dice = new DeterministicRNG(seed), world = ctx.game.getWorld(), { combatSystem: combat, movement, terrain } = ctx;
  const { damage, fighters, sight, arsenal } = combat;
  const cx = terrain.getMapWidth() * TILE_SIZE / 2, cz = terrain.getMapHeight() * TILE_SIZE / 2, reach = Math.min(60 + living / 8, cx - 8, cz - 8);
  const types = arsenal.loadouts.filter(({ unit }) => unit && unit.speed > 0 && !unit.worm).map(({ name }) => name);
  const houses = arsenal.loadouts.filter(({ building }) => building && !building.dockable).map(({ name }) => name);
  const bombs = [...arsenal.bombs.values()].filter(({ blast }) => blast > 0).map(({ bullet }) => bullet.name);
  const place = () => ({ x: cx + dice.float(-reach, reach), z: cz + dice.float(-reach, reach) });
  const side = () => dice.chance(0.9) ? dice.int(0, ctx.totalPlayers - 1) : dice.pick(OTHERS);
  const all = (query: typeof unitQuery) => query(world).filter(eid => Health.current[eid] > 0 && Owner.playerId[eid] < 16);
  const bigGuns = new Set(arsenal.loadouts.flatMap(({ guns }, i) => guns.some(({ stand }) => stand === Stand.Deployed) ? [i] : []));
  arsenal.takeWholeHits(({ name }) => name.endsWith('Scout'));
  let next = 0;

  const fill = (units: readonly number[], buildings: readonly number[]): void => {
    for (let n = units.length; n < living && n < units.length + 20; n++) {
      const { x, z } = place();
      if (!movement.isBlocked(x, z)) ctx.spawnUnit(world, types[next++ % types.length], side(), x, z);
    }
    for (let n = buildings.length; n < HOUSES && n < buildings.length + 3; n++) {
      const { x, z } = place();
      ctx.spawnBuilding(world, dice.pick(houses), side(), x, z);
    }
  };

  const act = (units: number[], buildings: number[]): void => {
    const eid = dice.pick(units), other = dice.pick(dice.chance(0.3) && buildings.length ? buildings : units), house = buildings.length ? dice.pick(buildings) : eid, { x, z } = place();
    const armed = fighters.of(eid).guns.length > 0;
    switch (dice.int(0, 40)) {
      case 0: case 1: case 2: { const own = units.filter(one => Owner.playerId[one] === Owner.playerId[eid] && dice.chance(0.2)); movement.orderMove(own, x, z); combat.setAttackMove(own); break; }
      case 3: movement.orderMove([eid], x, z); break;
      case 4: case 5: for (const one of units.filter(one => fighters.of(one).guns.length > 0 && combat.canTarget(one, other)).slice(0, 12)) combat.attack(one, other); break;
      case 6: case 7: if (armed && eid !== other) combat.attack(eid, other, true); break;
      case 8: case 9: if (armed) combat.attackGround(eid, x, z); break;
      case 10: combat.setStance(eid, dice.int(0, 2)); break;
      case 11: if (eid !== other) combat.setEscortTarget(eid, other); break;
      case 12: if (fighters.of(eid).guns.length > 1) combat.setDeployed(eid, !combat.isDeployed(eid)); break;
      case 13: combat.rest(eid, dice.pick([Rest.Other, Rest.Asleep, Rest.Rising]), dice.chance(0.3)); break;
      case 14: for (let n = 0; n < 5; n++) fighters.berserkFor[dice.pick(units)] = dice.int(20, 200); break;
      case 15: fighters.hidden[eid] = dice.int(0, 1); fighters.foundBy[eid] = dice.int(0, 65535); break;
      case 16: combat.setDisabledBuilding(house, dice.chance(0.4)); break;
      case 17: combat.post(eid); break;
      case 18: if (dice.chance(0.5)) combat.spared.add(other); else combat.spared.clear(); break;
      case 19: combat.setThreatLevel(fighters.of(dice.chance(0.5) ? eid : house).name, dice.int(0, 60)); break;
      case 20: combat.promote(eid, dice.int(1, 2)); break;
      case 21: damage.explode(dice.pick(bombs), x, z, { eid: dice.chance(0.5) ? eid : -1, owner: Owner.playerId[eid] }, dice.chance(0.2), dice.chance(0.3) ? other : -1); break;
      case 22: damage.take(other, dice.int(1, 400), { eid, owner: Owner.playerId[eid] }, dice.pick(['crush', 'leeched', 'normal'])); break;
      case 23: sight.reveal(dice.int(0, 15), x, z, dice.int(4, 40), dice.int(5, 100)); break;
      case 24: if (dice.chance(0.5)) sight.forget(dice.int(0, 15), x, z, dice.int(4, 60)); else sight.explore(dice.int(0, 15), x, z, dice.chance(0.1) ? Infinity : dice.int(4, 60)); break;
      case 25: fighters.replica[eid] = 1; break;
      case 26: combat.approach(eid, other, 2); break;
      case 27: if (dice.chance(0.3)) combat.forgetOrders(eid); else { combat.clearAttackMove([eid]); MoveTarget.active[eid] = 0; } break;
      // Poison under somebody's feet, and a way out of it without any
      case 28: if (ctx.groundSplats.length < 60) ctx.groundSplats.push({ x: Position.x[eid], z: Position.z[eid], type: dice.pick(['inkvine', 'burning', 'fallout']), ticksLeft: dice.int(100, 1000), ownerPlayerId: side() }); break;
      case 29: if (combat.mayStepAside(eid)) combat.stepAside(eid, Position.x[eid] + dice.float(-20, 20), Position.z[eid] + dice.float(-20, 20)); break;
      // What a big gun would fire at if it stood is what it is sent at
      case 30: for (const one of units.filter(one => fighters.of(one).guns.length > 1 && !fighters.building[one])) { const target = combat.targetForBigGun(one); if (target >= 0 && dice.chance(0.3)) combat.attack(one, target, true); } break;
      // Shells at a building beside which those who fire them stand
      case 31: for (const one of units.filter(one => fighters.of(one).guns.some(({ blast }) => blast > 0) && combat.canTarget(one, house)).slice(0, 20)) combat.attack(one, house, true); break;
      // An engineer at the door of an enemy, and the men around with nothing to do
      case 32: case 33: for (const one of units.filter(one => fighters.of(one).unit?.engineer || fighters.of(one).unit?.saboteur)) {
        const near = buildings.find(each => fighters.isFoe(Owner.playerId[each], one) && fighters.gapTo(Position.x[one], Position.z[one], each) < 30);
        if (near === undefined) continue;
        if (dice.chance(0.3)) for (const man of units.filter(man => Owner.playerId[man] === Owner.playerId[near] && Math.hypot(Position.x[man] - Position.x[near], Position.z[man] - Position.z[near]) < 50)) { combat.forgetOrders(man); MoveTarget.active[man] = 0; }
        combat.intercept(one, near);
      } break;
      // Somebody left his way far back
      case 34: for (const one of units.filter(one => combat.isAttackMove(one) && dice.chance(0.3))) combat['strayedAt'].set(one, place()); break;
      // A whirlwind comes up before somebody who goes, or over him
      case 35: {
        const goes = dice.pick(units.filter(one => MoveTarget.active[one] === 1)) ?? eid, turn = Math.atan2(MoveTarget.x[goes] - Position.x[goes], MoveTarget.z[goes] - Position.z[goes]), far = dice.float(0, 25);
        ctx.sandstorm['storm'] = { x: Position.x[goes] + Math.sin(turn) * far, z: Position.z[goes] + Math.cos(turn) * far, heading: dice.float(0, 2 * Math.PI), ticksLeft: dice.int(50, 300), brews: dice.chance(0.5) ? 300 : 0, touched: new Set() };
        break;
      }
      // Big guns that stand, sent at something far behind a turret; and those that are still to find their places round a building
      case 36: case 37: for (const one of units.filter(one => bigGuns.has(fighters.loadout[one]) && combat.canTarget(one, house))) { if (dice.chance(0.6)) combat.setDeployed(one, true); combat.attack(one, house); } break;
      case 38: {
        const guns = units.filter(one => bigGuns.has(fighters.loadout[one]) && Owner.playerId[one] === Owner.playerId[eid]), at = { x: Position.x[house], z: Position.z[house] };
        for (const one of guns) combat.setDeployed(one, dice.chance(0.4));
        movement.orderMove(guns, at.x, at.z);
        combat.setAttackMove(guns);
        break;
      }
      case 39: {
        const own = units.filter(one => Owner.playerId[one] === Owner.playerId[eid] && fighters.of(one).guns.length > 0 && combat.canTarget(one, other) && dice.chance(0.4));
        movement.marchTogether(own, Position.x[other], Position.z[other]);
        for (const one of own) combat.attack(one, other);
        break;
      }
      // Men and big guns of a person, sent at one thing: some of them have a long way round
      case 40: for (const one of units.filter(one => Owner.playerId[one] === 0 && fighters.of(one).guns.length > 0 && combat.canTarget(one, house) && dice.chance(0.6))) {
        if (bigGuns.has(fighters.loadout[one])) combat.setDeployed(one, dice.chance(0.3));
        combat.attack(one, house);
      } break;
    }
  };

  return () => {
    fill(all(unitQuery), all(buildingQuery));
    for (let n = 0; n < 4; n++) {
      // Whatever was done before may have been somebody's end
      const units = all(unitQuery).filter(eid => fighters.lives(eid));
      if (units.length > 0) act(units, all(buildingQuery).filter(eid => fighters.lives(eid)));
    }
  };
}
