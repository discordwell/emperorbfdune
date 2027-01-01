import type { GameContext } from '../core/GameContext';
import { getShortName } from '../config/DisplayNames';
import { Owner, Position } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { PLAYER } from '../simulation/Diplomacy';
import type { SayWhere } from './tellBattle';

/** Steps before a vehicle turns back at which its holder is told */
const TURNS_SOON = 125;

/** Warns before a vehicle that the player's gas has taken over turns on him: in the midst of his men one shot eight of them. */
export function watchTaken(ctx: GameContext, sayWhere: SayWhere): void {
  /** By entity, the step at which the gas that was told of ends */
  const told = new Map<number, number>();
  EventBus.on('game:tick', ({ tick }) => {
    const { specials, commands } = ctx;
    for (const [eid, { owner, until }] of specials.deviated) {
      if (Owner.playerId[eid] !== PLAYER || owner === PLAYER || until - tick > TURNS_SOON || told.get(eid) === until) continue;
      told.set(eid, until);
      sayWhere(`Your taken ${getShortName(commands.unitDef(eid)?.name ?? '')} turns on you in ${Math.ceil((until - tick) / 25)} s`, { x: Position.x[eid], z: Position.z[eid] }, { weight: 'warning', key: 'taken' });
      EventBus.emit('ui:sound', { cue: 'denied' });
    }
    for (const eid of told.keys()) if (!specials.deviated.has(eid)) told.delete(eid);
  });
}
