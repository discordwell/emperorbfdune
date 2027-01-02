/**
 * What the lesson teaches, step by step. The course is the original's
 * (ATTutorial), and so are the lines that are spoken; but where the original
 * goes on after some seconds, a step here ends when the pupil has done it.
 * The steps about the harvester, the refinery, the defence and the
 * attack-move are ours: the original only tells of spice, and a worm eats its raiders.
 *
 * A step asks the picture too, whom the pupil has selected and where he looks: the only rules that do.
 */
import type { GameContext } from '../core/GameContext';
import { BuildingType, Health, MoveTarget, Owner, Position, UnitType, buildingQuery, unitQuery } from '../core/ECS';
import { place } from '../core/CampaignSpawn';
import { siteFor } from '../ai/Sites';
import { PLAYER } from '../simulation/Diplomacy';
import { directionOf } from '../utils/Compass';
import { TILE_SIZE, tileToWorld } from '../utils/MathUtils';
import { wordsOfHand } from './LessonLines';
import { entranceNear, placeOf, scriptPoint, sidePosition } from './scripting/tok/ScriptPlaces';

export interface Spot { x: number; z: number }

/** What the pupil has to do at this moment. */
export interface Now {
  text: string;
  /** So many of so many, and of what if the text does not say it */
  count?: [have: number, want: number, what?: string];
  /** Where the thing or the place lies that is meant */
  mark?: Spot & { /** A beacon burns there */ light?: boolean };
  /** What is to be pressed: the button that builds this, or the one in the panel that does this */
  press?: { build: string } | { act: string };
  /** The view goes to the mark by itself */
  lead?: true;
}

/** A moment of a scene: the view goes there, or with somebody, and a line of the original may be spoken. */
export interface Shot { at: Spot & { light?: boolean }; follow?: number; say?: string }

export interface Step {
  id: string;
  /** Once, before the scene */
  begin?(room: Classroom): void;
  /** What is shown first, while the pupil only watches */
  film?(room: Classroom): Shot[];
  /** Where the view then lies: the thing to be clicked in the middle, free of all panels. Without it the view goes back to where it was */
  view?(room: Classroom): Spot | undefined;
  now(room: Classroom): Now;
  done(room: Classroom): boolean;
  /** A line of the original at the end */
  praise?: string;
}

const SOLDIER = 'ATInfantry', SCOUT = 'ATScout', BIKE = 'ATTrike', YARD = 'ATConYard', BARRACKS = 'ATBarracks', REFINERY = 'ATRefinery';
/** As many as the queue takes at once, and as many as the pupil needs */
const FIVE = 5, TEN = 10;
/** With fewer the men on the rocks would win */
const ENOUGH = 6;
/** The original's squad without its flamer, who burns ten soldiers in two seconds */
const RAIDERS = ['HKLightInf', 'HKLightInf', 'HKLightInf', 'HKTrooper', 'HKTrooper'];
/** So few men are no defence any more */
const TOO_FEW = 3;
/** Share of the fighters that is as good as everybody: one may be on his way */
const ALL = 0.8;
/** In tiles; so far as the last one fighters who have arrived look for enemies by themselves */
const AT_THE_BEACON = 7, AT_THE_RAMP = 10, ROOM_FOR_THE_YARD = 14, IN_SIGHT = 12;
/** Bikes that come for the last attack, and again when all are lost */
const BIKES = 6;
/** The base that they destroy, and the men before it */
const BASE = ['HKRefinery', 'HKSmWindtrap', YARD.replace('AT', 'HK'), 'HKBarracks'], GUARDS: [x: number, z: number][] = [[7, 10], [6, 11], [5, 12], [8, 10], [9, 10], [10, 9]];
/** Ticks after which they wait for orders: from one house to the next they need a moment */
const PAUSE = 75;

/** The battlefield as the steps ask for it, and what the lesson remembers. */
export class Classroom {
  harvester = -1;
  windtrap = -1;
  raiders = -1;
  /** The pupil's men fell: the raiders wait in the north until he has new ones at the ramp */
  respite = false;
  guards = -1;
  base = -1;
  /** Where the view lay when the step began */
  view: Spot = { x: 0, z: 0 };
  /** Refineries that stood when the step began */
  refineries = 0;
  /** The pupil's last order to go somewhere in this step */
  order: { eids: number[]; x: number; z: number; /** It was an attack-move */ fights?: true } | null = null;
  /** Tick at which most of the fighters were last at work in the last attack */
  atWork = -PAUSE;

  constructor(readonly ctx: GameContext) {}

  units(side: number, ...names: string[]): number[] {
    const { unitTypeNames } = this.ctx.typeRegistry;
    return [...unitQuery(this.ctx.game.getWorld())].filter(eid => Owner.playerId[eid] === side && Health.current[eid] > 0
      && (names.length === 0 || names.includes(unitTypeNames[UnitType.id[eid]] ?? '')));
  }

  /** Barrels and the like do not count. */
  buildings(side: number, name?: string): number[] {
    const { buildingTypeNames } = this.ctx.typeRegistry;
    return [...buildingQuery(this.ctx.game.getWorld())].filter(eid => {
      const type = buildingTypeNames[BuildingType.id[eid]] ?? '';
      return Owner.playerId[eid] === side && Health.current[eid] > 0
        && (name ? type === name : this.ctx.gameRules.buildings.get(type)?.house !== 'Incidental');
    });
  }

  point(number: number): Spot {
    return scriptPoint(this.ctx, number);
  }

  near(eids: number[], to: Spot, tiles: number): number[] {
    return eids.filter(eid => apart(placeOf(eid), to) < tiles * TILE_SIZE);
  }

  selected(eids: number[]): number[] {
    const selected = this.ctx.selectionManager.getSelectedEntities();
    return eids.filter(eid => selected.includes(eid));
  }

  /** A side of Harkonnen who are enemies of the pupil. */
  enemies(): number {
    const { ctx } = this;
    const side = ctx.diplomacy.createSide();
    ctx.diplomacy.set(side, PLAYER, 'enemy');
    ctx.diplomacy.set(PLAYER, side, 'enemy');
    ctx.sideColours.set(side, HARKONNEN_RED);
    return side;
  }

  put(side: number, at: Spot, ...names: string[]): number[] {
    return names.map(name => place(this.ctx, side, name, at));
  }

  /** Where this building fits, near the yard and with a lane around it. */
  siteFor(name: string): Spot | null {
    const def = this.ctx.gameRules.buildings.get(name), yard = this.buildings(PLAYER, YARD)[0];
    return def && yard !== undefined ? siteFor(this.ctx, def, placeOf(yard), placeOf(yard), PLAYER) : null;
  }

  /** The purse never holds the lesson up. */
  purse(atLeast: number): void {
    const { harvestSystem, selectionPanel } = this.ctx;
    if (harvestSystem.getSolaris(PLAYER) >= atLeast) return;
    const gift = Math.ceil((atLeast - harvestSystem.getSolaris(PLAYER)) / 500 + 1) * 500;
    harvestSystem.addSolaris(PLAYER, gift);
    selectionPanel.addMessage(`$${gift} from the Duke`, 'var(--good)');
  }
}

const HARKONNEN_RED = 1;
const tile = (x: number, z: number): Spot => tileToWorld(x, z);
const offset = (from: Spot, x: number, z: number): Spot => ({ x: from.x + x * TILE_SIZE, z: from.z + z * TILE_SIZE });
const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);
/** Where the one stands who is nearest to the middle of them: between two heaps of men there is only sand. */
const middle = (eids: number[]): Spot | undefined => {
  if (eids.length === 0) return undefined;
  const at = { x: eids.reduce((sum, eid) => sum + Position.x[eid], 0) / eids.length, z: eids.reduce((sum, eid) => sum + Position.z[eid], 0) / eids.length };
  return eids.map(placeOf).sort((a, b) => apart(a, at) - apart(b, at))[0];
};

const nearest = (eids: number[], to: number) => Math.min(...eids.map(eid => apart(placeOf(eid), placeOf(to))));

const soldiers = (room: Classroom) => room.units(PLAYER, SOLDIER);
const yard = (room: Classroom): number | undefined => room.buildings(PLAYER, YARD)[0];
const mcv = (room: Classroom): number | undefined => room.units(PLAYER, 'MCV')[0];
/** "north-west", as the radar shows it, seen from the base */
const wayTo = (room: Classroom, to: Spot): string => {
  const home = sidePosition(room.ctx, PLAYER);
  return directionOf(to.x - home.x, to.z - home.z);
};
const beacon = (room: Classroom, number: number) => ({ ...room.point(number), light: true });
/** On the ramp to the new base: the only way in, and nobody can build there */
const ramp = () => ({ ...tile(6, 81), light: true });
/** Where the raiders come from, beyond the ramp */
const RAIDERS_CAMP = tile(5, 56);
/** The great field beside the old base */
const SPICE = tile(48, 78);

/** Ordering a building, waiting for it, putting it down. */
function build(room: Classroom, name: string, label: string, why: string): Now {
  const { buildingPlacement, productionSystem, finishedBuildings } = room.ctx, { click, Click } = wordsOfHand();
  if (finishedBuildings[PLAYER]?.includes(name)) {
    if (buildingPlacement.describe()?.typeName !== name) return { text: `The ${label} is ready. ${Click} its picture again and place it.`, press: { build: name } };
    const site = room.siteFor(name);
    if (!site) return { text: `There is no room left for the ${label}. Let go of it, sell a building that stands in the way, and try again.` };
    return { text: `The ${label} is ready. ${click === 'tap' ? 'Tap the ground under the arrow, then Place' : 'Click under the arrow to place it there'}. Any other green ground will do.${name === REFINERY ? ' Yellow is its way out.' : ''}`, mark: site, lead: true };
  }
  const ordered = productionSystem.getQueue(PLAYER, true).find(item => item.typeName === name);
  if (ordered) return { text: `${why} It is being built. When it is ready you place it.`, count: [Math.round(ordered.progress * 100), 100] };
  return { text: `${why} Open the tab with the building and ${click} ${label}.`, press: { build: name } };
}

/** So many of a kind; whoever is lost is trained again, and so is a lost barracks. */
function train(room: Classroom, name: string, want: number, text: string): Now {
  if (room.buildings(PLAYER, BARRACKS).length === 0) return build(room, BARRACKS, 'Barracks', 'You have no barracks any more.');
  const have = room.units(PLAYER, name).length;
  const ordered = room.ctx.productionSystem.getQueue(PLAYER, false, 'infantry').filter(item => item.typeName === name).length;
  return {
    text: have + ordered >= want ? 'They are being trained and come out of the barracks one by one.' : text,
    ...want > 1 ? { count: [have, want] as [number, number] } : {},
    ...have + ordered >= want ? {} : { press: { build: name } },
  };
}

export const LESSON_STEPS: Step[] = [
  {
    id: 'look',
    film: room => [{ at: placeOf(room.harvester), follow: room.harvester, say: 'ATtutorial1' }, { at: placeOf(yard(room)!), say: 'ATtutorial6' }],
    view: room => placeOf(yard(room)!),
    now: () => ({ text: `Look around. ${wordsOfHand().look} ${wordsOfHand().map}` }),
    done: room => apart(room.ctx.scene.getCameraTarget(), room.view) > 3 * TILE_SIZE,
  },
  {
    id: 'repair',
    view: room => placeOf(room.windtrap),
    now: room => (room.selected([room.windtrap]).length
      ? { text: 'Now press Repair in the panel at the bottom.', press: { act: 'repair' } }
      : { text: `One of your windtraps is damaged. They give the power for your base. ${wordsOfHand().Click} the damaged one.`, mark: placeOf(room.windtrap) }),
    done: room => room.ctx.repairingBuildings.has(room.windtrap) || Health.current[room.windtrap] >= Health.max[room.windtrap],
  },
  {
    id: 'harvester',
    begin: room => { if (Health.current[room.harvester] <= 0) [room.harvester] = room.put(PLAYER, SPICE, 'Harvester'); },
    view: room => placeOf(room.harvester),
    now: room => (room.selected([room.harvester]).length
      ? { text: `Now ${wordsOfHand().order} the spice, under the arrow. That is how you send anybody anywhere.`, mark: SPICE, lead: true }
      : { text: `Money comes from spice. Your harvester fetches it by itself, and you can tell it where. ${wordsOfHand().Click} the harvester.`, mark: placeOf(room.harvester) }),
    done: ({ order, harvester, ctx }) => !!order?.eids.includes(harvester)
      && [-1, 0, 1].some(x => [-1, 0, 1].some(z => ctx.terrain.getSpice(Math.floor(order.x / TILE_SIZE) + x, Math.floor(order.z / TILE_SIZE) + z) > 0)),
  },
  {
    id: 'pack',
    film: room => [{ at: beacon(room, 2), say: 'ATtutorial12' }],
    view: room => placeOf(yard(room) ?? mcv(room)!),
    now: room => {
      const there = yard(room);
      return there !== undefined && room.selected([there]).length
        ? { text: 'Now press Pack up in the panel at the bottom. It becomes an MCV, and that can drive.', press: { act: 'pack' } }
        : { text: `There is little room here. A beacon burns on better ground in the ${wayTo(room, room.point(2))}, and your construction yard can travel. ${wordsOfHand().Click} the yard.`, ...there === undefined ? {} : { mark: placeOf(there) } };
    },
    done: room => mcv(room) !== undefined,
  },
  {
    id: 'drive',
    now: room => {
      const vehicle = mcv(room), stands = yard(room);
      if (vehicle === undefined) {
        return { text: `That is too far from the beacon. ${wordsOfHand().Click} the yard and pack it up again.`, ...stands === undefined ? {} : { mark: placeOf(stands) } };
      }
      if (MoveTarget.active[vehicle] === 1 && apart({ x: MoveTarget.x[vehicle], z: MoveTarget.z[vehicle] }, room.point(2)) < ROOM_FOR_THE_YARD * TILE_SIZE) {
        return { text: 'The packed yard is called MCV. It is on its way. Follow it to the beacon with the view.', mark: beacon(room, 2) };
      }
      return room.selected([vehicle]).length
        ? { text: `${wordsOfHand().Order} beside the beacon to send the MCV there. The arrow shows the way, and the radar shows the beacon.`, mark: beacon(room, 2) }
        : { text: `The MCV stands. ${wordsOfHand().Click} it, then ${wordsOfHand().order} beside the beacon.`, mark: placeOf(vehicle) };
    },
    done: room => [mcv(room), yard(room)].some(eid => eid !== undefined && room.near([eid], room.point(2), AT_THE_BEACON).length > 0),
  },
  {
    id: 'unpack',
    view: room => placeOf(mcv(room) ?? yard(room)!),
    now: room => {
      const vehicle = mcv(room);
      if (vehicle === undefined) return { text: `That is too far from the beacon. ${wordsOfHand().Click} the yard, pack it up and send it to the beacon.`, mark: beacon(room, 2) };
      return room.selected([vehicle]).length
        ? { text: `Now ${wordsOfHand().unpack}. The MCV looks for level rock close by and unpacks there.`, press: { act: 'settle' } }
        : { text: `The MCV is there. ${wordsOfHand().Click} it, then ${wordsOfHand().unpack} to unpack it.`, mark: placeOf(vehicle) };
    },
    done: room => { const stands = yard(room); return stands !== undefined && room.near([stands], room.point(2), ROOM_FOR_THE_YARD).length > 0; },
  },
  {
    // Before the barracks: it is the greatest of all buildings, and beside another one there was often no room for it
    id: 'refinery',
    begin: room => {
      room.purse(1600);
      room.refineries = room.buildings(PLAYER, REFINERY).length;
    },
    view: room => placeOf(yard(room)!),
    now: room => build(room, REFINERY, 'Refinery', 'A refinery makes money out of spice, and each one brings a harvester. It needs much room.'),
    done: room => room.buildings(PLAYER, REFINERY).length > room.refineries,
    praise: 'ATtutorial5',
  },
  {
    id: 'barracks',
    begin: room => room.purse(300),
    now: room => build(room, BARRACKS, 'Barracks', 'In a barracks you train soldiers.'),
    done: room => room.buildings(PLAYER, BARRACKS).length > 0,
  },
  {
    id: 'five',
    begin: room => room.purse(700),
    now: room => train(room, SOLDIER, FIVE, `Open the tab with the soldier and ${wordsOfHand().click} Infantry five times. Each ${wordsOfHand().click} is one man.`),
    done: room => soldiers(room).length >= FIVE,
  },
  {
    id: 'ten',
    begin: room => room.purse(400),
    now: room => train(room, SOLDIER, TEN, `${wordsOfHand().Click} Infantry five times more, until you have ten.`),
    done: room => soldiers(room).length >= TEN,
  },
  {
    id: 'frame',
    view: room => middle(soldiers(room)),
    now: room => ({
      text: `Now take them all at once: ${wordsOfHand().frame}.`,
      count: [room.selected(soldiers(room)).length, soldiers(room).length],
      mark: middle(soldiers(room)),
    }),
    done: room => room.selected(soldiers(room)).length >= Math.min(TEN - 2, soldiers(room).length),
  },
  {
    id: 'post',
    film: () => [{ at: ramp() }],
    view: room => middle(soldiers(room)),
    now: room => ({
      text: `Whoever wants to get at your base comes up the ramp at the beacon. ${wordsOfHand().Order} beside it to send your soldiers there.`,
      count: [room.near(soldiers(room), ramp(), AT_THE_RAMP).length, Math.min(ENOUGH, soldiers(room).length)],
      mark: ramp(),
    }),
    done: room => room.near(soldiers(room), ramp(), AT_THE_RAMP).length >= Math.min(ENOUGH, soldiers(room).length),
  },
  {
    id: 'defend',
    begin: room => {
      room.raiders = room.enemies();
      room.put(room.raiders, RAIDERS_CAMP, ...RAIDERS);
      room.ctx.sideOrders.give(room.ctx, room.raiders, { kind: 'hunt', side: PLAYER });
    },
    film: () => [{ at: tile(6, 62), say: 'ATtutorial31' }],
    view: () => ramp(),
    now: room => {
      const left = room.units(room.raiders), men = soldiers(room), ready = room.near(men, ramp(), AT_THE_RAMP).length;
      if (!room.respite && men.length < TOO_FEW) {
        room.respite = true;
        room.ctx.sideOrders.give(room.ctx, room.raiders, { kind: 'move', to: RAIDERS_CAMP });
      } else if (room.respite && ready >= FIVE) {
        room.respite = false;
        room.ctx.sideOrders.give(room.ctx, room.raiders, { kind: 'hunt', side: PLAYER });
      }
      if (room.respite) {
        if (men.length < FIVE) return train(room, SOLDIER, FIVE, `You have lost too many, and the enemies have gone back. Take your time: ${wordsOfHand().click} Infantry until you have five.`);
        const hasAll = room.selected(men).length >= FIVE;
        return {
          text: hasAll ? `${wordsOfHand().Order} beside the beacon to send them to the ramp. Then the enemies come again.` : `Now take your new soldiers: ${wordsOfHand().frame}.`,
          count: [ready, FIVE], mark: hasAll ? ramp() : middle(men),
        };
      }
      return {
        text: 'Defence: let them come to you. Your soldiers hold their place and shoot by themselves at whoever comes near.',
        count: [RAIDERS.length - left.length, RAIDERS.length], ...left.length ? { mark: placeOf(left[0]) } : {},
      };
    },
    done: room => room.units(room.raiders).length === 0,
    praise: 'ATtutorial37',
  },
  {
    id: 'scout',
    view: room => placeOf(room.buildings(PLAYER, BARRACKS)[0] ?? yard(room)!),
    now: room => train(room, SCOUT, 1, `A scout finds out where the enemy stands. Train one: ${wordsOfHand().click} Scout in the tab with the soldier.`),
    done: room => room.units(PLAYER, SCOUT).length > 0,
  },
  {
    id: 'spy',
    film: room => [{ at: beacon(room, 5) }],
    view: room => middle(room.units(PLAYER, SCOUT).slice(0, 1)),
    now: room => {
      const scouts = room.units(PLAYER, SCOUT);
      if (scouts.length === 0) return train(room, SCOUT, 1, 'Your scout is dead. Train another one.');
      if (scouts.some(eid => MoveTarget.active[eid] === 1 && apart({ x: MoveTarget.x[eid], z: MoveTarget.z[eid] }, room.point(5)) < AT_THE_BEACON * TILE_SIZE)) {
        return { text: 'He is on his way. Where he goes the dark goes from the map.', mark: beacon(room, 5) };
      }
      return room.selected(scouts).length
        ? { text: `${wordsOfHand().Order} beside the beacon in the ${wayTo(room, room.point(5))}. A scout who stands still is not seen by anybody.`, mark: beacon(room, 5) }
        : { text: `${wordsOfHand().Click} your scout, then ${wordsOfHand().order} beside the beacon in the ${wayTo(room, room.point(5))}.`, mark: placeOf(scouts[0]) };
    },
    done: room => room.near(room.units(PLAYER, SCOUT), room.point(5), AT_THE_BEACON).length > 0,
  },
  {
    id: 'attack',
    begin: room => {
      room.purse(700);
      room.guards = room.enemies();
      room.put(room.guards, offset(room.point(6), 1, -8), 'HKLightInf', 'HKLightInf');
      room.put(room.guards, offset(room.point(6), -8, -7), 'HKLightInf', 'HKLightInf');
    },
    film: room => [{ at: beacon(room, 6), say: 'ATtutorial47' }],
    view: room => middle(soldiers(room)),
    now: room => {
      if (soldiers(room).length < ENOUGH) return train(room, SOLDIER, TEN, 'You need about ten soldiers for an attack. Train new ones.');
      if (room.ctx.commandManager.getMode()?.kind === 'attackMove') {
        return { text: `And now ${wordsOfHand().click} beside the beacon on the rocks, on the ground or on the radar.`, mark: beacon(room, 6) };
      }
      if (room.selected(soldiers(room)).length < ENOUGH) {
        return { text: `Attack: your men shall walk there and shoot at everybody they meet. First take your soldiers: ${wordsOfHand().frame}.`, count: [room.selected(soldiers(room)).length, soldiers(room).length], mark: middle(soldiers(room)) };
      }
      return { text: room.order ? `That was a simple move: they walk and do not stop to fight. First ${wordsOfHand().attack}, then ${wordsOfHand().click} beside the beacon.` : `Now ${wordsOfHand().attack}. Then ${wordsOfHand().click} beside the beacon on the rocks.`, mark: beacon(room, 6) };
    },
    done: room => room.units(room.guards).length === 0 || (!!room.order && apart(room.order, room.point(6)) < 12 * TILE_SIZE
      && room.order.eids.filter(eid => room.ctx.combatSystem.isAttackMove(eid)).length >= FIVE),
  },
  {
    id: 'rocks',
    now: room => {
      const left = room.units(room.guards);
      if (soldiers(room).length < 3) return train(room, SOLDIER, TEN, `You have lost too many. Train new soldiers, select them, ${wordsOfHand().attack} and ${wordsOfHand().click} beside the beacon.`);
      const idle = soldiers(room).every(eid => MoveTarget.active[eid] === 0) && left.length > 0 && room.near(soldiers(room), placeOf(left[0]), 15).length === 0;
      return {
        text: idle ? `Your men stand still. Select them, ${wordsOfHand().attack} and ${wordsOfHand().click} under the arrow.`
          : 'They go by themselves. Wait until the four men on the rocks are beaten, or go there with the view and watch.',
        count: [4 - left.length, 4], mark: left.length ? placeOf(left[0]) : room.point(6),
      };
    },
    done: room => room.units(room.guards).length === 0,
    praise: 'ATtutorial52',
  },
  {
    id: 'base',
    begin: room => bikes(room),
    film: room => [{ at: room.point(8), say: 'ATtutorial55' }, { at: entranceNear(room.ctx, room.point(2)), say: 'ATtutorial56' }],
    view: room => middle(room.units(PLAYER, BIKE)),
    now: room => {
      if (room.units(PLAYER, BIKE, SOLDIER).length === 0) bikes(room);
      const fighters = room.units(PLAYER, BIKE, SOLDIER), { combatSystem, game } = room.ctx, tick = game.getTickCount();
      const houses = room.buildings(room.base), men = room.units(room.base), hasBegun = houses.length < BASE.length || men.length < GUARDS.length;
      // Men come out of every building that falls: counted with the buildings there were more to destroy the more one destroyed
      const count: [number, number, string] | undefined = houses.length ? [BASE.length - houses.length, BASE.length, 'buildings destroyed'] : undefined;
      const rest = `The buildings are gone. ${men.length === 1 ? '1 man is' : `${men.length} men are`} left. `;
      // On a man the arrow led them astray: sent against him they stood still when he fell, far from the base
      const [next] = [...houses.length > 0 ? houses : men].sort((a, b) => nearest(fighters, a) - nearest(fighters, b));
      const there = next === undefined ? room.point(8) : placeOf(next);
      // Also who shoots without an order, and the others while one alone is sent somewhere; but not when three shoot and eighteen look on
      const atWork = fighters.filter(eid => combatSystem.targetOf(eid) >= 0 || (room.order && combatSystem.isAttackMove(eid))).length;
      if (atWork >= fighters.length / 2 || (room.order?.fights && room.near(fighters, there, IN_SIGHT).length > 0)) room.atWork = tick;
      if (tick - room.atWork < PAUSE) return { text: count ? 'They go by themselves and fight whoever they meet. Every building and every man has to fall: the arrow shows what comes next.' : `${rest}The arrow shows where.`, count, mark: there };
      // Six bikes went alone, or five old soldiers did, and all of them fell
      const selected = room.selected(fighters).length;
      if (selected < fighters.length * ALL) {
        const how = `Select everybody: ${wordsOfHand().all}.`;
        return hasBegun ? { text: `${count ? '' : rest}${how} Then ${wordsOfHand().attack}, and ${wordsOfHand().click} under the arrow${count ? ': that is what is left' : ''}.`, count, mark: there }
          : { text: `Your last task: destroy the enemy base in the ${wayTo(room, room.point(8))}. Six Sand Bikes have come to help. ${how}`, count: [selected, fighters.length], mark: there };
      }
      return { text: hasBegun ? `${count ? '' : rest}${atWork ? 'Most of them' : 'They'} wait for orders. Again ${wordsOfHand().attack}, then ${wordsOfHand().click} under the arrow.` : `Now ${wordsOfHand().attack}, then ${wordsOfHand().click} under the arrow: that is the enemy base. Its mark on the radar will do as well.`, count, mark: there };
    },
    done: room => room.buildings(room.base).length === 0 && room.units(room.base).length === 0,
    praise: 'ATtutorial58',
  },
];

function bikes(room: Classroom): void {
  room.put(PLAYER, entranceNear(room.ctx, room.point(2)), ...Array<string>(BIKES).fill(BIKE));
}

/** What stands on the map when the lesson begins. */
export function furnish(room: Classroom): void {
  const old = tile(48, 104), south = tile(49, 109);
  const { ctx } = room;
  room.put(PLAYER, old, YARD);
  [room.windtrap] = room.put(PLAYER, offset(south, -2, 0), 'ATSmWindtrap');
  room.put(PLAYER, offset(south, 2, 0), 'ATSmWindtrap');
  room.put(PLAYER, tile(57, 102), REFINERY);
  [room.harvester] = room.put(PLAYER, tile(56, 91), 'Harvester');
  Health.current[room.windtrap] = 750;

  room.base = room.enemies();
  const enemy = room.point(8);
  room.put(room.base, enemy, ...BASE);
  const barrels: [number, number][] = [[-10, 5], [5, -5], [2, 1], [3, 10], [2, -2], [9, 5], [-7, -5], [7, 4], [-8, 5], [9, -6]];
  barrels.forEach(([x, z], i) => room.put(room.base, offset(enemy, x, z), i % 2 ? 'INBarrel2' : 'INBarrel1'));
  for (const [x, z] of GUARDS) for (const eid of room.put(room.base, offset(enemy, x, z), 'HKLightInf')) Health.current[eid] = 300;
  ctx.scene.snapTo(Position.x[room.harvester], Position.z[room.harvester]);
}
