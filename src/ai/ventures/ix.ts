/** The Ixians let one see what is not there, and what is there nobody sees. */
import { Position } from '../../core/ECS';
import { canUse, use } from '../../simulation/abilities';
import { TILE_SIZE } from '../../utils/MathUtils';
import { canHave, creepAll, far, isArmed, lairNear, party, sideOf, some, stab, toBlowUp } from './slyly';
import { around, enter, goHome, goOn, homeward, middleOf, minutesIn, type Party, type Staff, type Venture, type VentureKind } from './Venture';

const T = TILE_SIZE;
/** Who strikes meanwhile on the other side, for each house */
const STRIKERS: Record<string, string> = { AT: 'ATMongoose', HK: 'HKBuzzsaw', OR: 'ORLaserTank' };
/** So many phantoms in a row, by the size of his ventures; at least and at most so long from one to the next, in minutes: they shoot as well as what they look like, and none shall do so for long. Nobody may come so near to who makes them. */
const PHANTOMS = 4, NEXT = 0.3, LASTS = 0.6, CLOSE = 13 * T;

/** The dearest tank that he sees now, also one of the enemy's: whose own Devastator comes at him does not forget it. */
function modelFor(staff: Staff, projector: number): { x: number; z: number; eid: number } | undefined {
  const { ctx, book, roster, sight } = staff, seen = [...sight.enemies.values()].filter(e => e.kind.unit && !e.kind.infantry && e.kind.armed && sight.isVisible(e)).map(e => e.eid);
  const tanks = [...seen, ...roster.fighters.filter(eid => eid !== projector && !book.of(eid).infantry)].sort((a, b) => book.of(b).cost - book.of(a).cost || a - b);
  return tanks.map(eid => ({ x: Position.x[eid], z: Position.z[eid], eid })).find(model => canUse(ctx, projector, model));
}

/** Far off and off every road he sits still and makes one phantom after the other, which drives at the base; the first shot that hits it shows what it is. */
function deceive(staff: Staff, venture: Venture, maker: Party, step: number): boolean {
  const { ctx, hands, skill } = staff, [projector] = maker.units;
  if (projector === undefined || maker.stage === 'done') return false;
  if (maker.stage === 'home') { if (goHome(staff, maker, step)) return true; maker.stage = 'done'; return false; }
  if (maker.stage === 'go') { if (!goOn(staff, maker, step)) return true; enter(maker, 'make', step); }
  const at = middleOf(staff, maker), isFound = around(staff, at, 16).some(e => isArmed(e) && far(e, at) < CLOSE);
  const phantom = [...ctx.specials.replicas].find(([, { eid }]) => eid === projector)?.[0];
  const isLast = venture.memo.made >= PHANTOMS * skill.ventures.size, since = minutesIn(maker, step);
  if (isFound || (isLast && (phantom === undefined || since > LASTS))) { homeward(staff, maker, step); return true; }
  if (phantom !== undefined) {
    if (hands.isIdle(phantom)) hands.attackMove([phantom], maker.goal.x, maker.goal.z);
    // From now on they look there
    if (ctx.combatSystem.targetOf(phantom) >= 0) venture.memo.noise ??= step;
  }
  if (venture.memo.made > 0 && since < (phantom === undefined ? NEXT : LASTS)) return true;
  const model = modelFor(staff, projector);
  if (!model || !use(ctx, projector, model)) { homeward(staff, maker, step); return true; }
  venture.memo.made++;
  maker.stageSince = step;
  if (venture.memo.made === 1) staff.note({ kind: 'special', text: `sends phantoms of a ${staff.book.of(model.eid).name}` });
  return true;
}

/** Phantoms come from one side, and while everybody shoots at them fast tanks come from the other. */
export const phantoms: VentureKind = {
  name: 'phantoms', text: 'to send phantoms against', from: 7, size: [1, 4],
  wants: ({ sight }) => sight.buildings().length > 1 ? 1.5 : 0,
  crew(staff, times) { const striker = STRIKERS[staff.house]; return ['IXProjector', ...canHave(staff, striker) ? some(Math.max(1, 2 * times), striker) : []]; },
  aim(staff) {
    const front = staff.army.enemyPlace(), target = toBlowUp(staff, [], front);
    return target && { x: target.x, z: target.z, target: target.eid, name: target.kind.name };
  },
  lead(staff, venture, step) {
    if (!venture.parties) {
      const { book, ways, army } = staff, makers = venture.units.filter(eid => book.of(eid).unit!.projector), goal = { ...venture.goal, eid: venture.target };
      const front = army.enemyPlace(), before = sideOf(staff, front), side = lairNear(staff, sideOf(staff, goal, before)), lair = lairNear(staff, before);
      venture.memo.made = 0;
      venture.parties = [party(makers, ways.to(lair), front, step), party(venture.units.filter(eid => !makers.includes(eid)), ways.to(side), goal, step)];
    }
    const [maker, knife] = venture.parties, strikes = stab(staff, venture, knife, step), deceives = deceive(staff, venture, maker, step);
    venture.stage = strikes || maker.stage === 'make' ? 'busy' : 'home';
    return strikes || deceives;
  },
};

/** An Infiltrator walks into his base. Nobody sees him but who stands beside him, and everybody in the two seconds before the bang. */
export const infiltrate: VentureKind = {
  name: 'infiltrate', text: 'unseen to', from: 5, razes: true, size: [1, 2],
  wants: ({ sight }) => sight.buildings().length > 2 ? 1.2 : 0,
  crew: (_staff, times) => some(Math.max(1, Math.min(2, times)), 'IXInfiltrator'),
  aim(staff) { const at = toBlowUp(staff, []); return at && { x: at.x, z: at.z, target: at.eid, name: at.kind.name }; },
  lead: creepAll,
};
