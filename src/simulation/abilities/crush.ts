import type { GameContext } from '../../core/GameContext';
import { Body, Health, Owner, Position, Rotation, Speed, unitQuery } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';

/** Tanks and walkers run over enemy men. Sardaukar and flame throwers do damage to what crushes them. */
export function updateCrushing(ctx: GameContext): void {
  const { fighters: f, nearby, damage } = ctx.combatSystem;
  for (const eid of unitQuery(ctx.game.getWorld())) {
    if (Speed.current[eid] < 0.8 || f.flies[eid] || !f.lives(eid) || !f.of(eid).unit!.crushes) continue;
    // Under the front of the hull
    const reach = Body.radius[eid] * 0.8, ahead = Body.radius[eid] * 0.4;
    const x = Position.x[eid] + Math.sin(Rotation.y[eid]) * ahead, z = Position.z[eid] + Math.cos(Rotation.y[eid]) * ahead;
    const count = nearby.units(x, z, reach, found);
    for (let i = 0; i < count; i++) {
      const man = found[i];
      if (!f.infantry[man] || !f.isFoe(Owner.playerId[eid], man) || !f.lives(man) || !f.of(man).unit!.crushable) continue;
      if (Math.hypot(Position.x[man] - x, Position.z[man] - z) > reach) continue;
      const bang = f.of(man).unit!.explosionType === 'CrushedInfantry';
      const by = { eid, owner: Owner.playerId[eid] }, victim = { eid: -1, owner: Owner.playerId[man] };
      const mx = Position.x[man], mz = Position.z[man];
      ctx.combatSystem.addXp(eid, f.of(man).unit!.score);
      Health.current[man] = 0;
      EventBus.emit('unit:died', { entityId: man, killerEntity: by.eid, deathType: 'crush' });
      if (bang) damage.explode('CrushedInfantry', mx, mz, victim);
    }
  }
}
const found = new Int32Array(256);
