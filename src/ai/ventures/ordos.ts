/** Tricks: they strike where nobody looks, and when somebody comes they are gone. */
import { Health, Position } from '../../core/ECS';
import { TerrainType } from '../../rendering/TerrainRenderer';
import { board, canWorkOn, use } from '../../simulation/abilities';
import { canBeDeviated } from '../../simulation/abilities/deviator';
import { simRng } from '../../utils/DeterministicRNG';
import { TILE_SIZE } from '../../utils/MathUtils';
import type { Kind } from '../Book';
import type { Point } from '../Ground';
import type { Sighting } from '../Sight';
import { GUARDS, REMEMBERED, TOO_MANY, baseOf, canHave, creep, creepAll, far, isArmed, isHarvester, isTime, lairNear, party, preyAt, roundTo, sideOf, some, stab, toBlowUp } from './slyly';
import { around, enter, goHome, goOn, homeward, left, middleOf, minutesIn, setOut, turnBack, type Aim, type Party, type Staff, type Venture, type VentureKind } from './Venture';

const T = TILE_SIZE;

// --- Strike and vanish ---

/** So long they bite, and so long they keep quiet before they come again, in minutes. */
const BITES = 0.45, HIDES = 0.4;
/** While the enemy stands in their base nobody comes after them: they bite so many times shorter and hide so many times longer. */
const LAST = 1.8;
/** After such losses they go home. */
const ENOUGH = 0.34;
/** So far from his yard they do not stop for anybody. */
const OWN_DOOR = 30 * T;

/** Away from here, to a place where nobody looks for them, and from there to something else */
function vanish(staff: Staff, venture: Venture, step: number, most: number): true {
  const at = middleOf(staff, venture), bites = venture.memo.bites = (venture.memo.bites ?? 0) + (venture.stage === 'bite' ? 1 : 0);
  // Whoever has lost his own base has nowhere else to go
  if (bites >= most && !staff.army.inDanger) return turnBack(staff, venture, step, 'has struck often enough');
  const next = nextPrey(staff, venture, at);
  venture.goal = { x: next.x, z: next.z };
  venture.target = next.eid;
  setOut(staff, venture, 'away', roundTo(staff, at, lairNear(staff, next)), step);
  return true;
}

/** Something else than the last time, if they know anything else */
function nextPrey(staff: Staff, venture: Venture, at: Point): Point & { eid: number } {
  const { army } = staff, quarry = army.quarry(venture.units, known => far(known, at) / (2 * T));
  if (quarry && far(quarry, venture.goal) > 12 * T) return quarry;
  const base = baseOf(staff), others = staff.sight.buildings().filter(b => !b.kind.armed && far(b, venture.goal) > 12 * T);
  const outer = others.sort((a, b) => far(b, base) - far(a, base) || a.eid - b.eid).slice(0, 4);
  return outer.length > 0 ? outer[Math.floor(simRng.random() * outer.length)] : { ...venture.goal, eid: -1 };
}

function strikeAndVanish(staff: Staff, venture: Venture, step: number, most: number): boolean {
  if (venture.stage === 'home') return goHome(staff, venture, step);
  const { sight, book, roster, hands } = staff, at = middleOf(staff, venture), armed = around(staff, at, 16).filter(isArmed);
  const odds = armed.length > 0 ? book.odds(roster.combatants(venture.units), armed) : Infinity, care = staff.army.inDanger ? LAST : 1;
  if (left(staff, venture) < ENOUGH && !staff.army.inDanger) return turnBack(staff, venture, step, 'has had enough');
  switch (venture.stage) {
    case 'go': case 'look': {
      const prey = preyAt(staff, venture.units, at, 14);
      // Past whoever stands before their own door
      if (odds < TOO_MANY && hands.distance(venture.units[0], staff.army.home.x, staff.army.home.z) > OWN_DOOR) return vanish(staff, venture, step, most);
      if (prey && sight.isVisible(prey)) { enter(venture, 'bite', step); hands.attack(venture.units, prey.eid); return true; }
      if (!goOn(staff, venture, step)) return true;
      if (venture.stage === 'go') { enter(venture, 'look', step); hands.move(venture.units, venture.goal.x, venture.goal.z); }
      return minutesIn(venture, step) < 0.4 || vanish(staff, venture, step, most);
    }
    case 'bite': {
      const prey = preyAt(staff, venture.units, at, 16);
      if (!prey || odds < TOO_MANY || minutesIn(venture, step) > BITES / care) return vanish(staff, venture, step, most);
      const last = venture.units.map(eid => sight.enemies.get(staff.ctx.combatSystem.targetOf(eid))).find(e => e && sight.isVisible(e));
      hands.attack(venture.units, (last ?? prey).eid);
      return true;
    }
    case 'away':
      if (goOn(staff, venture, step)) enter(venture, 'hide', step);
      return true;
    default:
      if (odds < TOO_MANY) return vanish(staff, venture, step, most);
      if (minutesIn(venture, step) < HIDES * care) return true;
      setOut(staff, venture, 'go', [...roundTo(staff, at, sideOf(staff, venture.goal)), venture.goal], step);
      return true;
  }
}

/** Light vehicles that hurt what cannot defend itself */
function suitsToStrike(kind: Kind, { book }: Staff): number {
  if (!kind.hitsGround || kind.flies || kind.infantry || kind.speed < 10 || kind.cost > 900 || kind.reach[1] > kind.reach[0]) return 0;
  const harm = book.damage(kind, book.named('Harvester')) + book.damage(kind, book.named('ORSmWindtrap'));
  return harm * kind.speed / Math.sqrt(kind.cost);
}

function aimToStrike(staff: Staff, units: number[]): Aim | null {
  const { army, ways } = staff, prey = army.quarry(units, known => ways.costTo(known)), at = prey ?? nextPrey(staff, { goal: army.enemyPlace(), units } as Venture, army.home);
  return { x: at.x, z: at.z, target: at.eid, way: [...ways.to(sideOf(staff, at)), { x: at.x, z: at.z }], name: prey ? 'his harvesters' : 'the edge of his base' };
}

/** So often a band strikes before it comes home, for each strength by the size of its ventures. */
const strikesOf = ({ skill }: Staff) => Math.round(6 * skill.ventures.size);

/** Two or three fast tanks live between the two bases: they strike at a harvester or a pad, are gone before anybody is there, and come again from another side. */
export const dash: VentureKind = {
  name: 'dash', text: 'to strike and vanish, at', from: 2.2, size: [2, 3],
  wants: () => 1.3,
  suits: suitsToStrike,
  aim: aimToStrike,
  lead: (staff, venture, step) => strikeAndVanish(staff, venture, step, strikesOf(staff)),
};

/** The enemy's army stands in his base: whoever is quick enough does not wait for it, and something burns at the enemy's home instead. They come back only when he has gone. */
export const slip: VentureKind = {
  name: 'slip', text: 'past his army, to', from: 4, size: [1, 4], slips: 'only',
  wants: () => 1,
  suits: suitsToStrike,
  aim: aimToStrike,
  lead: (staff, venture, step) => strikeAndVanish(staff, venture, step, strikesOf(staff)),
};

// --- On the road between the two bases ---

/** So long they lie at one place and so long they shoot before they look for another, in minutes; and so often before they come home. */
const LIES = 0.5, SHOOTS = 0.5;

/** A place beside the road where his men come along: in a bowl of dust, when there is one, where nobody sees them before they shoot. */
function besideTheRoad(staff: Staff, last?: Point): Point | null {
  const { army, ways, ctx: { terrain } } = staff, road = ways.to(army.enemyPlace()), places = road.slice(Math.floor(road.length * 0.35), Math.ceil(road.length * 0.8)).filter(p => !last || far(p, last) > 12 * T);
  if (places.length === 0) return null;
  const at = places[Math.floor(simRng.random() * places.length)], i = road.indexOf(at), next = road[Math.min(road.length - 1, i + 1)], gap = Math.max(1, far(at, next));
  for (let r = 4; r <= 12; r += 2) {
    for (let turn = 0; turn < 8; turn++) {
      const x = at.x + Math.cos(turn * Math.PI / 4) * r * T, z = at.z + Math.sin(turn * Math.PI / 4) * r * T;
      if (terrain.getTerrainType(Math.floor(x / T), Math.floor(z / T)) === TerrainType.Dunes) return { x, z };
    }
  }
  const beside = [-7, 7].map(n => ({ x: at.x - (next.z - at.z) / gap * n * T, z: at.z + (next.x - at.x) / gap * n * T })).filter(p => ways.costTo(p) < Infinity);
  return beside.length > 0 ? beside[Math.floor(simRng.random() * beside.length)] : at;
}

/** Dust Scouts lie beside the road and shoot down who comes along it alone. Before a crowd they are gone, and lie at another place. */
export const waylay: VentureKind = {
  name: 'waylay', text: 'to lie in wait beside', from: 3.4, size: [2, 3],
  wants: ({ sight }) => sight.buildings().length > 0 ? 1 : 0,
  suits: kind => kind.name === 'ORDustScout' ? 1 : 0,
  aim(staff) { const at = besideTheRoad(staff); return at && { ...at, name: 'the road' }; },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { book, roster, hands } = staff, at = middleOf(staff, venture), foes = around(staff, at, 14), armed = foes.filter(isArmed), odds = armed.length > 0 ? book.odds(roster.combatants(venture.units), armed) : Infinity;
    const isOver = (venture.memo.bites ?? 0) >= strikesOf(staff) && !staff.army.inDanger;
    if (isOver || (left(staff, venture) < ENOUGH && !staff.army.inDanger)) return turnBack(staff, venture, step, isOver ? 'has lain there long enough' : 'has had enough');
    const elsewhere = (): true => {
      const next = besideTheRoad(staff, at);
      if (venture.stage === 'bite') venture.memo.bites = (venture.memo.bites ?? 0) + 1;
      venture.goal = next ?? at;
      setOut(staff, venture, 'away', [at, venture.goal], step);
      return true;
    };
    if (odds < TOO_MANY && venture.stage !== 'away' && hands.distance(venture.units[0], staff.army.home.x, staff.army.home.z) > OWN_DOOR) return elsewhere();
    const prey = odds >= TOO_MANY ? preyAt(staff, venture.units, at, 14) : null;
    if (prey && prey.kind.unit && !isHarvester(prey) && venture.stage !== 'bite') enter(venture, 'bite', step);
    if (venture.stage === 'bite') {
      if (!prey || !prey.kind.unit || minutesIn(venture, step) > SHOOTS) return elsewhere();
      const last = venture.units.map(eid => staff.sight.enemies.get(staff.ctx.combatSystem.targetOf(eid))).find(e => e && e.kind.unit && staff.sight.isVisible(e));
      hands.attack(venture.units, (last ?? prey).eid);
      return true;
    }
    if (venture.stage === 'lie') return minutesIn(venture, step) < LIES || elsewhere();
    if (goOn(staff, venture, step)) enter(venture, 'lie', step);
    return true;
  },
};

// --- Some are loud, and others do it ---

/** One or two saboteurs, each on a way of his own round the guns. Whoever sees one in time shoots him. */
export const sabotage: VentureKind = {
  name: 'sabotage', text: 'with a bomb to', from: 3.6, razes: true, size: [1, 2], slips: 'also',
  wants: ({ sight }) => sight.buildings().length > 2 ? 1 : 0,
  crew: (_staff, times) => some(Math.max(1, Math.min(3, times * 1.4)), 'ORSaboteur'),
  aim(staff) { const at = toBlowUp(staff, []); return at && { x: at.x, z: at.z, target: at.eid, name: at.kind.name }; },
  lead: creepAll,
};

/** The loud ones go so near to the base, and back from whoever is nearer than this */
const LOUD = 20 * T, CLOSE = 11 * T;
const isLoud = ({ infantry, unit }: Kind) => infantry && !unit!.saboteur;

/** They shell the front from as far off as they can, give way before whoever comes, and begin anew when he leaves them. */
function makeNoise(staff: Staff, venture: Venture, loud: Party, step: number): boolean {
  if (loud.units.length === 0 || loud.stage === 'done') return false;
  const { hands, sight, roster } = staff, at = middleOf(staff, loud);
  if (loud.stage === 'home') { if (goHome(staff, loud, step)) return true; loud.stage = 'done'; return false; }
  const guns = loud.units.filter(eid => staff.book.of(eid).armed), armed = around(staff, at, 18).filter(e => e.kind.armed && e.kind.unit);
  if (guns.length === 0 || minutesIn(venture, step) > 5) { homeward(staff, loud, step); return true; }
  if (armed.some(e => far(e, at) < CLOSE) && loud.stage !== 'give') homeward(staff, loud, step, 'give');
  if (loud.stage === 'give') {
    goOn(staff, loud, step);
    if (minutesIn(loud, step) < 0.3 || armed.length > 0) { if (minutesIn(loud, step) > 1) homeward(staff, loud, step); return true; }
    enter(loud, 'noise', step);
  }
  const front = sight.buildings().reduce<Sighting | null>((a, b) => a && far(a, at) < far(b, at) ? a : b, null);
  if (!front) return !goOn(staff, loud, step);
  if (loud.stage === 'go') { if (far(front, at) > LOUD && !goOn(staff, loud, step)) return true; enter(loud, 'noise', step); }
  venture.memo.noise ??= step;
  hands.aim(guns, front.eid);
  // Their eyes: the guns reach further than they see
  const eyes = loud.units.filter(eid => !guns.includes(eid)), share = Math.max(0, 1 - 13 * T / Math.max(1, far(front, at)));
  if (eyes.some(eid => hands.isIdle(eid))) hands.move(eyes, at.x + (front.x - at.x) * share, at.z + (front.z - at.z) * share);
  if (roster.worth(guns) < venture.memo.loud * 0.4) homeward(staff, loud, step);
  return true;
}

/** Mortars shell the front and give way, so that everybody runs there; a moment later fast tanks and a saboteur come in on the other side. */
export const feint: VentureKind = {
  name: 'feint', text: 'to make a noise before', from: 4, razes: true, size: [3, 8],
  wants: ({ sight }) => sight.buildings().length > 1 ? 1.5 : 0,
  crew(staff, times) {
    const loud = canHave(staff, 'ORMortar') ? 'ORMortar' : 'ORAATrooper', quick = canHave(staff, 'ORLaserTank') ? 'ORLaserTank' : 'ORDustScout';
    return [...some(Math.max(2, 3 * times), loud), ...canHave(staff, 'ORSaboteur') ? ['ORSaboteur'] : [], ...some(Math.max(1, times), quick), 'ORScout'];
  },
  aim(staff) {
    const { army, ways } = staff, front = army.enemyPlace(), target = toBlowUp(staff, [], front);
    return target && { x: target.x, z: target.z, target: target.eid, way: ways.to(front), name: 'the front of his base' };
  },
  lead(staff, venture, step) {
    if (!venture.parties) {
      const { book, roster, ways } = staff, loud = venture.units.filter(eid => isLoud(book.of(eid))), bombs = venture.units.filter(eid => book.of(eid).unit!.saboteur), knife = venture.units.filter(eid => !loud.includes(eid) && !bombs.includes(eid));
      const goal = { ...venture.goal, eid: venture.target }, lair = lairNear(staff, sideOf(staff, goal, venture.way.at(-3))), other = toBlowUp(staff, [goal.eid], venture.way.at(-1)) ?? goal;
      venture.parties = [party(loud, venture.way, venture.way.at(-1)!, step), party(knife, ways.to(lair), goal, step), party(bombs, ways.to(sideOf(staff, other, lair)), other, step)];
      venture.memo.loud = roster.worth(loud);
    }
    const [loud, knife, bomb] = venture.parties, isSilenced = loud.units.length === 0 || loud.stage === 'home' || loud.stage === 'done';
    const strikes = [stab(staff, venture, knife, step), creep(staff, bomb, step, !isTime(venture, step) && !isSilenced)].some(Boolean);
    if (!strikes && !isSilenced) homeward(staff, loud, step);
    const isLoudStill = makeNoise(staff, venture, loud, step);
    venture.stage = venture.parties.some(({ stage, units }) => units.length > 0 && !['go', 'home', 'done'].includes(stage)) ? 'busy' : loud.stage === 'go' ? 'go' : 'home';
    return strikes || isLoudStill;
  },
};

// --- Gas behind the lines ---

/** So long they spray whoever comes, in minutes. */
const SPRAYS = 0.15;
/** So long men climb in and so long they stay, in minutes; and so near to the place they get out. */
const CLIMBS = 0.35, STAYS = 0.8, GETS_OUT = 10 * T;

/** A carrier sets men with gas down where the enemy's men come out of their barracks, and takes them away again when it gets hot. */
export const gas: VentureKind = {
  name: 'gas', text: 'with gas behind the lines, to', from: 4.5, razes: true, size: [4, 6],
  wants: ({ sight }) => sight.buildings().some(b => /Barracks/.test(b.kind.name)) ? 1.1 : 0.4,
  crew(staff, times) {
    const bomb = canHave(staff, 'ORSaboteur') ? ['ORSaboteur'] : [];
    return ['ORAPC', ...some(Math.max(3, Math.min(5 - bomb.length, 4 * times)), 'ORChemical'), ...bomb];
  },
  aim(staff) {
    const { sight, ways } = staff, places = sight.buildings().filter(b => ways.costTo(b) < Infinity && !b.kind.armed);
    const score = (b: Sighting) => (/Barracks/.test(b.kind.name) ? 3 : 1) / (1 + sight.around(b.x, b.z, GUARDS, REMEMBERED).filter(isArmed).length);
    const at = places.length > 0 ? places.reduce((a, b) => score(b) > score(a) ? b : a) : null;
    return at && { x: at.x, z: at.z, target: at.eid, name: at.kind.name };
  },
  lead(staff, venture, step) {
    const { ctx, hands, book, roster, ways } = staff, carrier = venture.units.find(eid => book.of(eid).unit!.apc), men = venture.units.filter(eid => eid !== carrier), inside = carrier === undefined ? 0 : ctx.specials.passengers.get(carrier)?.length ?? 0;
    const out = men.filter(eid => Position.x[eid] >= 0);
    if (carrier === undefined && venture.stage !== 'gas') enter(venture, 'gas', step); // who sat in it is dead, the others walk
    switch (venture.stage) {
      case 'go':
        if (!board(ctx, out, carrier!)) return false;
        enter(venture, 'climb', step);
        return true;
      case 'climb': {
        if (inside < men.length && minutesIn(venture, step) < CLIMBS) return true;
        if (inside === 0) return false;
        const side = sideOf(staff, venture.goal), gap = Math.max(1, far(side, venture.goal)), near = (at: number, to: number) => to + (at - to) * GETS_OUT / gap;
        venture.parties = [party([carrier!], [...ways.to(side), { x: near(side.x, venture.goal.x), z: near(side.z, venture.goal.z) }], venture.goal, step)];
        enter(venture, 'drive', step);
        return true;
      }
      case 'drive': {
        const [drive] = venture.parties!, isHit = Health.current[carrier!] < Health.max[carrier!]; // its shield is gone
        if (!goOn(staff, drive, step) && !isHit) return true;
        use(ctx, carrier!);
        enter(venture, 'gas', step);
        return true;
      }
      case 'gas': {
        if (out.length === 0) { if (carrier === undefined) return false; homeward(staff, venture.parties![0], step); enter(venture, 'home', step); return true; }
        const at = roster.middle(out), foes = around(staff, at, 14), armed = foes.filter(e => e.kind.armed && e.kind.unit), prey = foes.filter(e => e.kind.unit && e.kind.infantry && e.kind.armed)[0] ?? armed[0];
        const isHot = minutesIn(venture, step) > SPRAYS && armed.length > 0 && book.odds(roster.combatants(venture.units), armed) < 0.7;
        if (carrier !== undefined && (isHot || minutesIn(venture, step) > STAYS)) {
          board(ctx, out, carrier);
          enter(venture, 'flee', step);
          return true;
        }
        // The saboteur is who they have brought him for; gas does nothing to a house
        const [bomb] = out.filter(eid => book.of(eid).unit!.saboteur), sprayers = out.filter(eid => eid !== bomb), target = staff.sight.enemies.get(venture.target) ?? toBlowUp(staff, []);
        if (bomb !== undefined && target && canWorkOn(ctx, bomb, target.eid)) hands.attack([bomb], target.eid);
        if (prey) hands.attack(carrier === undefined ? sprayers : [...sprayers, carrier], prey.eid);
        else hands.attackMove(sprayers.filter(eid => hands.isIdle(eid)), venture.goal.x, venture.goal.z);
        return minutesIn(venture, step) < STAYS * 2;
      }
      case 'flee':
        if (out.length > 0 && minutesIn(venture, step) < CLIMBS / 2) return true;
        homeward(staff, venture.parties![0], step);
        enter(venture, 'home', step);
        staff.note({ kind: 'retreat', text: `picks ${inside} of its men up again (gas)`, units: inside });
        return true;
      default: {
        if (goHome(staff, venture.parties![0], step)) return true;
        use(ctx, carrier!);
        return false;
      }
    }
  },
};

// --- Theft ---

/** Deviators with a guard go for whoever drives alone: a harvester, or a tank at the edge of his army. What they have turned shoots at its friends (Specials.ts). */
export const theft: VentureKind = {
  name: 'theft', text: 'to steal', from: 6, size: [1, 4],
  wants: () => 1.5,
  crew: (_staff, times) => [...some(Math.max(1, Math.min(3, 1.5 * times)), 'ORDeviator'), ...some(Math.max(1, 2 * times), 'ORLaserTank')],
  aim(staff, units) {
    const { army, ways, sight, ctx } = staff, alone = (e: Sighting) => sight.around(e.x, e.z, 9 * T, REMEMBERED).filter(isArmed).length;
    const tanks = [...sight.enemies.values()].filter(e => e.kind.unit && e.kind.armed && canBeDeviated(ctx, e.eid) && alone(e) <= 3 && ways.costTo(e) < Infinity);
    const at = army.quarry(units, known => ways.costTo(known)) ?? tanks.sort((a, b) => b.kind.cost - a.kind.cost)[0] ?? army.hisSpice();
    return at && { x: at.x, z: at.z, target: at.eid, name: 'what is his' };
  },
  lead(staff, venture, step) {
    if (venture.stage === 'home') return goHome(staff, venture, step);
    const { ctx, book, roster, hands, sight } = staff, thieves = venture.units.filter(eid => book.of(eid).name === 'ORDeviator'), guard = venture.units.filter(eid => !thieves.includes(eid));
    const at = middleOf(staff, venture), foes = around(staff, at, 18), armed = foes.filter(isArmed), odds = armed.length > 0 ? book.odds(roster.combatants(venture.units), armed) : Infinity;
    if (thieves.length === 0) return turnBack(staff, venture, step, 'has lost its thieves');
    const loot = foes.filter(e => e.kind.unit && canBeDeviated(ctx, e.eid) && (!isHarvester(e) || staff.army.isPrey(e))).sort((a, b) => b.kind.cost - a.kind.cost || a.eid - b.eid);
    if (loot.length === 0) {
      if (!goOn(staff, venture, step)) return true;
      if (venture.stage !== 'look') { enter(venture, 'look', step); hands.attackMove(venture.units, venture.goal.x, venture.goal.z); }
      return minutesIn(venture, step) < 0.6 || turnBack(staff, venture, step, 'finds nothing to steal');
    }
    if (venture.stage !== 'bite') enter(venture, 'bite', step);
    // Each at another one: what is turned already needs no second cloud
    thieves.forEach((eid, i) => hands.attack([eid], loot[Math.min(i, loot.length - 1)].eid));
    const other = armed.find(e => !loot.slice(0, thieves.length).includes(e) && sight.isVisible(e));
    if (other) hands.attack(guard, other.eid);
    else hands.attackMove(guard.filter(eid => hands.isIdle(eid) && hands.distance(eid, at.x, at.z) > 6 * T), at.x, at.z);
    return (minutesIn(venture, step) < 1 && odds > 0.35) || turnBack(staff, venture, step, 'leaves with what it has');
  },
};

// --- The eye in the sky ---

/** It gives up what it carries where it is, before it is shot down for nothing. */
const SINKS = 0.45;

/** An Eye in the Sky flies over his base, drops its bombs on something dear, and its saboteur comes down beside it. Whoever has guns against aircraft is rid of it. */
export const eye: VentureKind = {
  name: 'eye', text: 'over his base, to', from: 10, size: [1, 1],
  wants: ({ sight }) => sight.buildings().length > 2 ? 1.5 : 0,
  crew: () => ['OREITS'],
  aim(staff) {
    const at = toBlowUp(staff, [], staff.army.enemyPlace());
    if (!at) return null;
    const side = sideOf(staff, at);
    return { x: at.x, z: at.z, target: at.eid, way: [staff.army.home, side, { x: at.x, z: at.z }], name: at.kind.name };
  },
  lead(staff, venture, step) {
    const { ctx, hands, roster, book, sight } = staff, [flyer] = venture.units;
    if (venture.parties) return creep(staff, venture.parties[0], step);
    const target = sight.enemies.get(venture.target), isOver = target !== undefined && hands.distance(flyer, target.x, target.z) < 2 * T;
    const isThere = goOn(staff, venture, step);
    if (isThere && hands.isIdle(flyer) && !isOver) hands.move([flyer], venture.goal.x, venture.goal.z);
    if (!isOver && Health.current[flyer] > Health.max[flyer] * SINKS && !(isThere && minutesIn(venture, step) > 2)) return true;
    const at = { x: Position.x[flyer], z: Position.z[flyer] };
    use(ctx, flyer);
    staff.note({ kind: 'special', text: 'drops the bombs of its Eye in the Sky, and a saboteur comes down' });
    roster.read(); // the saboteur
    const man = roster.helpers.find(eid => book.of(eid).unit!.saboteur && hands.distance(eid, at.x, at.z) < 2 * T);
    if (man === undefined) return false;
    staff.army.lend([man]);
    venture.units = [man];
    venture.parties = [party([man], [at], { ...venture.goal, eid: venture.target }, step)];
    enter(venture, 'busy', step);
    return true;
  },
};
