/** For who watches computers: whose each colour is, and how many units and buildings each of them has. */
import type { GameContext } from '../core/GameContext';
import { Health, Owner, buildingQuery, unitQuery } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { sideColor } from '../rendering/SideColors';
import { el, setText } from './dom';
import { glyph } from './glyphs';
import { enemiesOf, sideName } from './Sides';

const SECOND = 25;

export function showSides(ctx: GameContext): void {
  const { game, commands } = ctx, list = el('div');
  list.id = 'side-list';
  const rows = enemiesOf(ctx).map(side => {
    const units = el('b'), buildings = el('b'), row = el('div', 'side', [el('span', '', [sideName(ctx, side)]), el('i', '', glyph('units', 15)), units, el('i', '', glyph('buildings', 15)), buildings]);
    row.style.setProperty('--c', sideColor(side));
    return { side, row, units, buildings };
  });
  list.append(...rows.map(({ row }) => row));
  document.getElementById('states')!.before(list);

  const count = (query: typeof unitQuery, side: number, isMeant: (eid: number) => boolean): number => query(game.getWorld()).filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0 && isMeant(eid)).length;
  const draw = (): void => {
    for (const { side, row, units, buildings } of rows) {
      const men = count(unitQuery, side, eid => commands.unitDef(eid)?.countsForStats === true), houses = count(buildingQuery, side, eid => commands.buildingDef(eid)?.countsForStats === true && !commands.buildingDef(eid)?.wall);
      setText(units, String(men));
      setText(buildings, String(houses));
      row.classList.toggle('gone', men + houses === 0);
    }
  };
  EventBus.on('game:tick', ({ tick, steps }) => { if (tick % SECOND < steps) draw(); });
}
