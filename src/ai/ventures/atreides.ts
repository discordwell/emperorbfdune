/** Reach and care: Atreides shoot from where nobody shoots back, go when somebody comes for them, and are there again on the other side. */
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { MINUTE } from '../Skill';
import { airWay, guardsAt, hisFields, isUnderGuns, perchBeside, reachesSky, refugeNear, setOffTo } from './Places';
import { canHave, far as gap, isHarvester, some } from './slyly';
import { allAt, around, enter, goHome, goOn, left, middleOf, minutesIn, setWay, turnBack, type Staff, type Venture, type VentureKind } from './Venture';
import { comers, isNoticed, meets, odds, sendWoundedHome } from './Watch';

const T = TILE_SIZE;

/** A Mongoose that is there already goes along: with it men need not fear a tank. */
const cover = ({ roster }: Staff): string[] => some(Math.min(1, roster.has('ATMongoose')), 'ATMongoose');

// --- Sand Bikes on his roads ---

/** So long they stop for somebody whom they meet, and so long they then drive past everybody; in minutes. */
const STOPS = 0.2, DRIVES_ON = 0.25;

/** Two or three Sand Bikes drive from one of his fields to the next before he has an army, shoot at whoever is on the road, and never stay. */
export const patrol: VentureKind = {
  name: 'patrol', text: 'to cross the roads to', from: 1.7, size: [2, 3],
  wants: ({ army }, step) => step < 6 * MINUTE ? 2.5 : army.isThreatened(step) ? 0 : 0.5,
  suits: kind => kind.name === 'ATTrike' ? 1 : 0,
  aim(staff) {
    const [field] = hisFields(staff).filter(field => !isUnderGuns(staff, field));
    return field ? { ...field, name: 'his spice' } : null;
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const at = middleOf(staff, venture), foes = around(staff, at, 13), { memo } = venture;
    sendWoundedHome(staff, venture);
    if (left(staff, venture) < 0.6 || odds(staff, venture, foes.filter(e => e.kind.armed)) < 0.35) return turnBack(staff, venture, step, 'turns back');
    if (venture.stage === 'bite') {
      if (foes.length > 0 && minutesIn(venture, step) < STOPS) { allAt(staff, venture, foes.find(e => e.kind.infantry) ?? foes[0]); return true; }
      memo.past = step + DRIVES_ON * MINUTE;
      enter(venture, memo.crossed ? 'cross' : 'go', step);
    }
    if (foes.length > 0 && step > (memo.past ?? 0)) { enter(venture, 'bite', step); allAt(staff, venture, foes.find(e => e.kind.infantry) ?? foes[0]); return true; }
    if (!goOn(staff, venture, step)) return true;
    const next = hisFields(staff).find(field => gap(field, at) > 15 * T && !isUnderGuns(staff, field));
    if (memo.crossed || !next) return turnBack(staff, venture, step, 'has crossed his roads');
    memo.crossed = 1;
    setOffTo(staff, venture, next, step);
    enter(venture, 'cross', step);
    return true;
  },
};

// --- Snipers ---

/** Snipers reach twelve tiles, and so do Kindjals when they stand. So long they shoot from one place, in minutes, and so many places they try. */
const SNIPES_FROM = 11.5 * T, SNIPES_FOR = 1, PLACES = 3;

/** What they would like to have before their guns: a harvester that nobody guards, his men, or the spice where he digs. */
function preyForSnipers(staff: Staff, units: number[], from: Point | null): Point[] {
  const { army, sight, ways } = staff, prey = army.quarry(units, known => from ? gap(known, from) / (2 * T) : ways.costTo(known)), near = (p: Point) => !from || gap(p, from) < 45 * T;
  const men = [...sight.enemies.values()].filter(e => e.kind.infantry && near(e)).sort((a, b) => ways.costTo(a) - ways.costTo(b) || a.eid - b.eid);
  return [...prey ? [prey] : [], ...hisFields(staff).filter(near).slice(0, 2), ...men.slice(0, 1)];
}

/** Snipers and Kindjals climb a rock beside his spice, shoot whom they reach, leave when somebody comes, and shoot again from another side. */
export const picket: VentureKind = {
  name: 'picket', text: 'to shoot from afar at', from: 3, size: [2, 2],
  wants: ({ army }, step) => army.isThreatened(step) ? 0 : 1.4,
  crew: (staff, times) => [...some(2 * times, 'ATSniper'), ...canHave(staff, 'ATKindjal') ? some(times, 'ATKindjal') : [], ...cover(staff)],
  aim(staff, units) {
    for (const prey of preyForSnipers(staff, units, null)) {
      const place = perchBeside(staff, prey, SNIPES_FROM);
      if (place) return { ...place, way: [...staff.ways.to(place), place], name: 'his harvesters' };
    }
    return null;
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { hands, book } = staff, at = middleOf(staff, venture), foes = around(staff, at, 16), { memo } = venture;
    sendWoundedHome(staff, venture);
    if (left(staff, venture) < 0.5) return turnBack(staff, venture, step, 'brings the others home');
    if (venture.stage !== 'stand') {
      const whom = meets(staff, venture, foes, step), rock = whom === 'strong' && venture.stage === 'go' ? refugeNear(staff, at, 14 * T, foes) : null;
      if (rock) { setOffTo(staff, venture, rock, step); enter(venture, 'climb', step); return true; }
      if (whom === 'strong' && venture.stage !== 'climb') return turnBack(staff, venture, step, 'turns round before him');
      if (whom === 'weak' || !goOn(staff, venture, step)) return true;
      enter(venture, 'stand', step);
      memo.places = (memo.places ?? 0) + 1;
    }
    const close = comers(at, foes), isPressed = isNoticed(staff, venture, close.length > 0 && odds(staff, venture, close) < 2, step);
    const mark = foes.find(isHarvester) ?? foes.find(e => e.kind.armed) ?? foes[0];
    if (mark) hands.aim(venture.units.filter(eid => book.of(eid).reach[1] > book.of(eid).reach[0] && !hands.isGoingTo(eid, venture.goal.x, venture.goal.z, 5 * T)), mark.eid);
    if (!isPressed && minutesIn(venture, step) < (foes.length > 0 ? SNIPES_FOR : SNIPES_FOR / 2)) return true;
    if (memo.places < PLACES) for (const prey of preyForSnipers(staff, venture.units, at)) {
      const next = perchBeside(staff, prey, SNIPES_FROM, [at, ...close]);
      if (!next) continue;
      setOffTo(staff, venture, next, step);
      enter(venture, 'shift', step);
      return true;
    }
    return turnBack(staff, venture, step, isPressed ? 'does not wait for him' : 'has shot enough');
  },
};

// --- From the air ---

/** So often they fly, loading between; so near to each other lie two targets of one flight; and whoever stands so near to a target guards it. */
const FLIGHTS = 2, BESIDE = 22 * T, GUARDED = 16 * T;
/** So long ago, in steps, somebody looked there. */
const LOOKED = 1.5 * MINUTE;
/** Until this minute two of them fly, and then one more every so many minutes. */
const FIRST_FLIGHTS = 7, ONE_MORE = 5;
/** With worse odds against guns that reach the sky they turn back on their way, and do not stay above a target. */
const DARES = 1.2, STAYS = 1.8;

/** A harvester, a windtrap or a lonely gun under an open sky. What they have not looked at lately may be full of guns, and a harvester beside his houses soon is at home. */
function openMark({ sight, army }: Staff, from: Point, within = Infinity): Sighting | null {
  const flak = [...sight.enemies.values()].filter(reachesSky), houses = sight.buildings();
  let best: Sighting | null = null, bestScore = 0;
  for (const known of sight.enemies.values()) {
    const { kind: { building, armed } } = known, likes = building ? building.powerGenerated > 0 ? 1.6 : armed && !reachesSky(known) ? 1.2 : 0 : army.isPrey(known) ? 2 : 0, away = gap(known, from);
    if (likes === 0 || away > within) continue;
    const guards = flak.reduce((sum, e) => sum + (gap(e, known) < GUARDED ? e.kind.cost : 0), 0), isKnown = sight.age(known.x, known.z) < LOOKED;
    const isOutside = building !== null || houses.every(b => gap(b, known) > GUARDED), score = likes * (isKnown ? 1 : 0.4) * (isOutside ? 1 : 0.4) / (60 * T + away) / (1 + guards / 100);
    if (guards < 500 && score > bestScore) { best = known; bestScore = score; }
  }
  return best;
}

/** Ornithopters against what stands under an open sky. They fly home to load and come once more: who builds guns against them meanwhile has won. */
export const airStrike: VentureKind = {
  name: 'airstrike', text: 'through the air against', from: 5, size: [1, 2], every: 2.5,
  wants: staff => openMark(staff, staff.army.home) ? 1 : 0,
  crew({ ctx, skill }) {
    const more = Math.floor((ctx.game.getTickCount() / MINUTE - FIRST_FLIGHTS) / ONE_MORE);
    return some(Math.max(1, (2 + Math.max(0, Math.min(3, more))) * skill.ventures.size), 'ATOrni');
  },
  aim(staff, units) {
    const from = staff.roster.middle(units), mark = openMark(staff, from);
    return mark && { x: mark.x, z: mark.z, target: mark.eid, name: mark.kind.name, way: airWay(staff, from, mark) };
  },
  lead(staff, venture, step) {
    const { ctx, hands, sight, army } = staff, { memo } = venture, at = middleOf(staff, venture);
    const flyHome = (why: string): boolean => { turnBack(staff, venture, step, why); setWay(venture, airWay(staff, at, army.home), step); return true; };
    if (venture.stage === 'home') return goHome(staff, venture, step);
    if (left(staff, venture) < 0.6) return flyHome('has lost some and flies home');
    const empty = venture.units.filter(eid => ctx.rearmingAircraft.has(eid)), ready = venture.units.filter(eid => !empty.includes(eid));
    if (venture.stage === 'load') {
      if (empty.length > 0) return true;
      sendWoundedHome(staff, venture);
      const mark = openMark(staff, at);
      if (!mark || memo.flights >= FLIGHTS) return false;
      memo.searched = 0;
      staff.note({ kind: 'special', text: `sends its Ornithopters once more, against ${mark.kind.name}`, units: ready.length });
      venture.target = mark.eid;
      setWay(venture, airWay(staff, at, mark), step);
      enter(venture, 'go', step);
      return true;
    }
    if (ready.length === 0) { memo.flights = (memo.flights ?? 0) + 1; enter(venture, 'load', step); return true; }
    const flak = around(staff, at, 13).filter(reachesSky);
    if (odds(staff, venture, flak) < (venture.stage === 'strike' ? STAYS : DARES)) return flyHome('meets guns that reach the sky');
    // Between two runs they are past their target and do not see it: as long as they have their order they are at work
    if (venture.stage === 'strike' && ready.some(eid => !hands.isIdle(eid))) return true;
    const target = sight.enemies.get(venture.target);
    if (target && sight.isVisible(target) && (target.kind.building || army.isPrey(target))) { enter(venture, 'strike', step); hands.attack(ready, target.eid); return true; }
    if (venture.stage === 'go' && !goOn(staff, venture, step)) { const seen = around(staff, at, 12).find(e => isHarvester(e) && army.isPrey(e)); if (seen) venture.target = seen.eid; return true; }
    // It has driven on: they look for it where he digs
    const next = openMark(staff, at, BESIDE), field = memo.searched || (next && next !== target) ? undefined : hisFields(staff).find(({ x, z }) => gap({ x, z }, at) > 8 * T);
    if (field) memo.searched = 1;
    const to = next && next !== target ? next : field;
    if (!to) return flyHome('flies home');
    if (to === next) venture.target = next.eid;
    setWay(venture, airWay(staff, at, to), step);
    enter(venture, 'go', step);
    return true;
  },
};

// --- Guns from afar ---

/** A Minotaurus reaches sixteen tiles and a Kindjal that stands twelve. So long they shell from one place, in minutes, and so many they try. */
const MINOTAURUS = 15.5 * T, KINDJAL = 11.5 * T, SHELLS_FOR = 1.5, HILLS = 2;
/** So far around a building guards count, and where more than so much worth of them stands guns do not go. */
const ROUND = 22, MOST_GUARDS = 1000;

interface Mark extends Point { target: number; name: string; place: Point }

const isGun = (name: string): boolean => name === 'ATMinotaurus' || name === 'ATKindjal';

/** What guns that reach so far can shell and where they stand for it: a building that his army does not guard, and else the spice where he digs. */
function markForGuns(staff: Staff, far: number, from: Point | null, not: Point[] = []): Mark | null {
  const { sight, ways } = staff, cost = (p: Point) => from ? gap(p, from) / (2 * T) : ways.costTo(p), near = (p: Point) => (!from || gap(p, from) < 50 * T) && guardsAt(staff, p, ROUND) < MOST_GUARDS;
  const houses = sight.buildings().filter(b => !b.kind.building!.dockable && near(b)).sort((a, b) => cost(a) - cost(b) || a.eid - b.eid).slice(0, 5);
  const marks = [...houses.map(b => ({ x: b.x, z: b.z, target: b.eid, name: b.kind.name })), ...hisFields(staff).filter(near).slice(0, 1).map(field => ({ ...field, target: -1, name: 'his spice' }))];
  for (const mark of marks) {
    const place = perchBeside(staff, mark, far, not);
    if (place) return { ...mark, place };
  }
  return null;
}

/** Guns are set up where no turret reaches them, with snipers as their eyes, and shell the edge of his base or his spice until somebody comes. */
export const battery: VentureKind = {
  name: 'battery', text: 'to shell', from: 5, size: [2, 2],
  wants: staff => markForGuns(staff, KINDJAL, null) ? 1.4 : 0,
  // Guns of one kind, so that they stand side by side: the heavy ones that are there, or else men with theirs on their backs
  crew(staff, times) {
    const heavy = Math.min(Math.round(2 * times), staff.roster.has('ATMinotaurus'));
    return [...heavy > 0 ? some(heavy, 'ATMinotaurus') : some(3 * times, 'ATKindjal'), 'ATSniper', ...cover(staff)];
  },
  aim(staff, units) {
    const mark = markForGuns(staff, staff.book.of(units[0]).name === 'ATMinotaurus' ? MINOTAURUS : KINDJAL, null);
    return mark && { ...mark.place, target: mark.target, name: mark.name, way: [...staff.ways.to(mark.place), mark.place] };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { hands, sight, book, army } = staff, { memo } = venture, at = middleOf(staff, venture), foes = around(staff, at, 18), close = comers(at, foes);
    const guns = venture.units.filter(eid => isGun(book.of(eid).name)), eyes = venture.units.filter(eid => !guns.includes(eid));
    sendWoundedHome(staff, venture);
    if (left(staff, venture) < 0.5 || guns.length === 0) return turnBack(staff, venture, step, 'brings the others home');
    if (venture.stage !== 'shell') {
      const whom = meets(staff, venture, foes, step);
      if (whom === 'strong') return turnBack(staff, venture, step, 'turns round before him');
      if (whom === 'weak' || !goOn(staff, venture, step)) return true;
      enter(venture, 'shell', step);
      memo.hills = (memo.hills ?? 0) + 1;
      hands.move(eyes, at.x, at.z);
    }
    if (close.length > 0 && odds(staff, venture, close) >= 1.2) { army.fight(venture.units, close, close[0]); return true; }
    const isPressed = isNoticed(staff, venture, close.length > 0, step);
    const target = sight.enemies.get(venture.target) ?? foes.find(isHarvester) ?? foes.find(e => e.kind.armed) ?? foes[0];
    if (!isPressed && minutesIn(venture, step) < (target ? SHELLS_FOR : SHELLS_FOR / 3)) { if (target) hands.aim(guns, target.eid); return true; }
    const next = memo.hills < HILLS && !isPressed ? markForGuns(staff, book.of(guns[0]).name === 'ATMinotaurus' ? MINOTAURUS : KINDJAL, at, [at]) : null;
    if (!next) return turnBack(staff, venture, step, isPressed ? 'folds its guns up before he is there' : 'has shelled enough');
    venture.target = next.target;
    setOffTo(staff, venture, next.place, step);
    enter(venture, 'shift', step);
    return true;
  },
};
