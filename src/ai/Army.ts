import type { GameContext } from '../core/GameContext';
import { AttackTarget, Body, Harvester, Health, MoveTarget, Position, hasComponent } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { simRng } from '../utils/DeterministicRNG';
import { TILE_SIZE } from '../utils/MathUtils';
import { buildingsOfAllies } from './Allies';
import { Force, type Book, type Kind } from './Book';
import type { Point, Ways } from './Ground';
import type { Hands } from './Hands';
import type { Manner } from './houses/Manner';
import { walkOn, type March } from './March';
import { roundTo, sideOf } from './ventures/slyly';
import type { AINote } from './Notes';
import type { Opening } from './Openings';
import type { Roster } from './Roster';
import type { Sight, Sighting } from './Sight';
import { LEFT_ALONE, MINUTE, grown, type Skill } from './Skill';

/** What a mission script tells a computer player. 'defensive': everybody comes home and stays there. */
export type Mood = 'normal' | 'aggressive' | 'defensive';

/** Something that wants to be looked after; the same key for the same thing. */
export interface Matter { key: unknown; pressing: boolean; see(): void }

/** Somebody was hit here; `side` points to where the shot came from, one long. */
interface Hit extends Point { step: number; side: Point | null }

/** A group with one task. All groups of a wave start together and strike at the same moment. */
export interface Squad extends March {
  /** A landing is a few men whom a carrier has set down behind the enemy: what becomes of them says nothing about the next wave */
  sort: 'attack' | 'raid' | 'landing' | 'counter';
  wave: number;
  /** A scout that walks with them and sees further than they do, or `NONE` */
  spotter: number;
  stage: 'march' | 'wait' | 'strike' | 'retreat';
  goal: Point;
  target: number;
  front: string;
  startWorth: number;
  /** Step at which it went for the goal */
  struck: number;
  /** Thoughts in a row in which the fight looked lost */
  losing: number;
  /** Buildings that it has pulled down */
  felled: number;
  /** Which of its wave it is, when they strike one after the other, and the step at which it may: once all are there */
  turn: number;
  due: number;
  /** How often it has gone round to another side */
  slid: number;
}

/** No target and no spotter: 0 is somebody, most often the yard of the person */
export const NONE = -1;
/** Where a group goes, with the building or harvester there, or `NONE` */
interface Target extends Point { eid: number; name: string }

interface Mark { at: Target; score: number }

const T = TILE_SIZE;
/** With such odds against who is in its base the battle is lost by single men, as they come out of the barracks: then they gather first, and strike so many at once. */
const LAST_STAND = 0.8, LAST_MEN = 6;
/** With less hope than this he leaves a base for another, if that stands so far away. */
const LEAVES = 0.35, APART = 24 * T;
/** Who is no farther from a yard belongs to its base. */
const BASE = 50 * T;
/** So long they wait for his army to leave. */
const LIES_IN_WAIT = 2 * MINUTE;
/** Between two such strikes. */
const COUNTER_EVERY = 1.5 * MINUTE;
/** So much of its caution it loses in a minute. */
const CALMS_DOWN = 0.1;
/** Steps after which raiders who find no harvester any more go home */
const SEARCHES = 40 * 25;
/** What raiders need longer for than so many seconds is none of their business, except while his army is away. */
const RAID_TIME = 90, SIEGE_TIME = 240;
/** From here a group looks for the enemy around it. */
const CONTACT = 20 * T;
/** So long before a great attack he keeps his men together, so long before it he has more of them trained, and so long he waits for those who are missing. */
const GATHERS = 1.3 * MINUTE, ARMS = 3 * MINUTE, WAITS = 1.2 * MINUTE;
/** Until then he has so many times as many men as later: whoever came with everybody at minute 4 had won at minute 6, before there was a battle. */
const EARLY = 8 * MINUTE, STANDS = 1.7;
/** Fewer are no great attack, and nobody is told. */
const CROWD = 6;
/** Of what his army may be worth otherwise, after a great attack. */
const KEEPS = 0.5;
/** An army that a newcomer may have; for each so much above it, seen by him who answers, he wants a refinery more, and so many at most. */
const USUAL = 9000, EACH = 3500, MOST_ANSWERS = 2;
/** So long until an army that he sees no more counts for nothing. */
const FADES = 8 * MINUTE;
/** Who wants only some buildings stays no longer than this. */
const VISIT = 3.5 * MINUTE;
/** Where a wave was beaten the way seems so many times as long, and after so long as it is again. */
const SHY = 2.5, FORGETS = 9 * MINUTE;
/** How much a wave likes harvesters, beside the numbers for buildings */
const HARVESTERS = 4;
const VALUE: [RegExp, number][] = [[/ConYard/, 6], [/Factory/, 6], [/Refinery/, 5], [/Barracks|Camp|FleshVat|ResCentre/, 4], [/Palace|Starport|Hanger/, 4], [/Windtrap/, 2.5]];

/** Leads every unit that can fight: scouts, guards of the base and the harvesters, raids, and attacks in waves. */
export class Army {
  home: Point = { x: 0, z: 0 };
  /** Where the reserve stands: before the base, towards the enemy */
  front: Point = { x: 0, z: 0 };
  mood: Mood = 'normal';
  /** An enemy force is in the base */
  inDanger = false;
  /** So near to the base and to its harvesters nobody is let in */
  protected guarded = { base: 18 * T, harvesters: 12 * T };

  protected squads: Squad[] = [];
  protected busy = new Set<number>();
  private hurt = new Set<number>();
  protected defenders = new Set<number>();
  private scouts = new Map<number, Point>();
  /** Taken by Specials or a venture for a while */
  private lent = new Set<number>();
  /** They wait in the base for a venture: they defend it, but go with no wave. */
  readonly promised = new Set<number>();
  private alarm = 0;
  protected wave = 0;
  protected lastWave = -Infinity;
  private lastRaid = 0;
  private lastCounter = -Infinity;
  /** The base that he has left to the enemy: nobody fights for it until the enemy has gone */
  private given: Point | null = null;
  /** Last step at which his army was not in the base */
  private peace = 0;
  /** Men who stand by a yard, with the yard */
  private guards = new Map<number, number>();
  private wasAttacked = false;
  /** Grows with every wave that was beaten back, so that the next one is bigger */
  private caution = 1;
  /** Fighters that were hit, and from which side */
  private shelled = new Map<number, Hit>();
  /** Places where a squad went to look for the enemy, with the step */
  private searched = new Map<string, number>();
  /** No new wave before this step: a beaten one wins the other side some quiet */
  private restUntil = 0;
  /** Units sent out since the last wave set off, those who followed it too */
  private sent = 0;
  private harvesterHit: Hit | null = null;
  private baseHit: Hit | null = null;
  /** Since when somebody shoots whom nobody sees; 0 when nobody does */
  private firstHit = 0;
  private standSince = 0;
  /** Whoever went out against him stays out so long */
  private outUntil = 0;
  /** Minutes from which waves and raids go out in this battle */
  private wavesFrom: number;
  private raidsFrom: number;
  /** Step of the next great attack, and whether the waves that are out now want everything */
  private greatAt: number;
  private lastGreat = -Infinity;
  private isLast = false;
  /** Worth of the largest enemy army that he has seen at once; it fades when he sees no more of it */
  private foe = 0;
  private foeStep = 0;
  /** When he was beaten last on which side of the enemy's base */
  private beatenAt = new Map<string, number>();

  constructor(
    protected ctx: GameContext, protected player: number, protected skill: Skill, private opening: Opening,
    protected book: Book, protected roster: Roster, protected sight: Sight, protected ways: Ways, protected hands: Hands,
    protected note: (note: AINote) => void,
  ) {
    this.wavesFrom = skill.firstAttack;
    this.raidsFrom = skill.raidsFrom;
    this.greatAt = skill.great.from < Infinity ? (skill.great.from + simRng.float(-1, 1)) * MINUTE : Infinity;
    if (skill.varies === 0) return;
    // Now the wave comes first and now the raid, at a minute that nobody knows, and the other one some time after it
    const first = skill.firstAttack + simRng.float(-skill.varies, skill.varies), second = first + simRng.float(0.4, 1);
    [this.wavesFrom, this.raidsFrom] = simRng.random() < 0.5 ? [first, second] : [second, first];
  }

  /** One of our own was hit. */
  hitAt(eid: number, x: number, z: number, step: number, attacker: number): void {
    // One sees from which side a shot comes, and no more: who fired it, and how far off, one has to find out
    const dx = Position.x[attacker] - x, dz = Position.z[attacker] - z, far = Math.hypot(dx, dz);
    const hit: Hit = { x, z, step, side: attacker >= 0 && far > 0 ? { x: dx / far, z: dz / far } : null };
    if (hasComponent(this.ctx.game.getWorld(), Harvester, eid)) this.harvesterHit = hit;
    else if (this.roster.isBuilding(eid)) this.baseHit = hit;
    else this.shelled.set(eid, hit);
  }

  /** The last shot that hit one of them in the last seconds. */
  private lastHit(units: number[]): Hit | null {
    let last: Hit | null = null;
    for (const eid of units) {
      const hit = this.shelled.get(eid);
      if (hit && (!last || hit.step > last.step)) last = hit;
    }
    return last;
  }

  /** So far out towards whoever fired that shot that one sees him. */
  private towards(hit: Hit): Point {
    const from = this.enemyPlace(), way = Math.max(1, Math.hypot(from.x - hit.x, from.z - hit.z));
    const side = hit.side ?? { x: (from.x - hit.x) / way, z: (from.z - hit.z) / way };
    const inside = (at: number, size: number) => Math.max(2 * T, Math.min((size - 2) * T, at)), { terrain } = this.ctx;
    return { x: inside(hit.x + side.x * 15 * T, terrain.getMapWidth()), z: inside(hit.z + side.z * 15 * T, terrain.getMapHeight()) };
  }

  think(step: number): void {
    this.keepUp(step);
    this.guardYards(step);
    this.defend(step);
    this.strikeBack(step);
    this.plan(step);
    for (const squad of [...this.squads]) this.lead(squad, step);
    this.assemble();
  }

  /** What needs nobody's eyes: the guns fire at what they reach, and who was sent along a way goes on along it. */
  keepUp(step: number): void {
    this.sortOut();
    this.manGuns();
    for (const squad of this.squads) if (squad.ordered >= 0 && (squad.stage === 'march' || squad.stage === 'retreat')) this.walk(squad, step);
    for (const [eid, hit] of this.shelled) if (step - hit.step >= 250) this.shelled.delete(eid);
  }

  /** The same as `think`, in parts that can be done one at a time. Pressing is what one is told: somebody is hit. */
  matters(step: number): Matter[] {
    this.sortOut();
    const told = [this.baseHit, this.harvesterHit].some(hit => hit && step - hit.step < 250);
    return [
      { key: 'defence', pressing: told || this.alarm > 0, see: () => { this.guardYards(step); this.defend(step); this.strikeBack(step); } },
      { key: 'plans', pressing: false, see: () => { this.plan(step); this.assemble(); } },
      ...this.squads.map(squad => ({ key: squad, pressing: squad.units.some(eid => this.shelled.has(eid)) || this.standsAbout(squad), see: () => this.lead(squad, step) })),
    ];
  }

  /** Raiders who stand still are seen and shot. */
  private standsAbout(squad: Squad): boolean { return (squad.sort === 'raid' || squad.sort === 'counter') && squad.units.every(eid => this.hands.isIdle(eid)); }

  private plan(step: number): void {
    this.scout();
    // Who was besieged when it was time for his great attack has spent his men at home
    if (step > this.greatAt + 2 * WAITS) this.hasGone(step);
    if (this.mood === 'defensive') {
      for (const squad of this.squads) if (squad.stage !== 'retreat') this.fallBack(squad, step, 'is called back');
    } else {
      this.strikeBack(step);
      this.raid(step);
      this.attack(step);
    }
  }

  /** In a large battle a thought goes on for several steps. */
  goOn(_step: number): void {}

  /** Units that can be given a new task. */
  reserve(): number[] {
    return this.roster.fighters.filter(eid => !this.busy.has(eid));
  }

  /** And of them those who wait for nothing else, see `promised`. */
  free(): number[] { return this.reserve().filter(eid => !this.promised.has(eid)); }

  /** The same of those without a weapon: nobody who scouts, and nobody whom Specials has sent out */
  freeHelpers(): number[] { return this.roster.helpers.filter(eid => !this.busy.has(eid) && !this.promised.has(eid)); }

  /** Where his groups are out, without those who come home */
  parties(): number[][] { return this.squads.filter(squad => squad.stage !== 'retreat').map(squad => squad.units); }

  isLent(eid: number): boolean { return this.lent.has(eid); }

  lend(eids: number[]): void {
    for (const eid of eids) { this.lent.add(eid); this.busy.add(eid); this.defenders.delete(eid); this.hurt.delete(eid); }
    for (const squad of this.squads) squad.units = squad.units.filter(eid => !eids.includes(eid));
  }
  giveBack(eids: number[]): void { for (const eid of eids) { this.lent.delete(eid); this.busy.delete(eid); } }

  /** What a wave is about to fall upon that gathers before it now */
  get mark(): Point | null { return this.squads.find(squad => squad.sort === 'attack' && squad.stage === 'wait')?.goal ?? null; }

  /** A wave is on its way, or he arms for a great one. */
  isComing(step: number): boolean { return this.isArming(step) || this.squads.some(squad => squad.sort === 'attack' && squad.stage === 'march'); }

  isStriking(): boolean { return this.squads.some(squad => squad.sort === 'attack' && squad.stage === 'strike'); }

  /** Where the tanks are that are out to attack; nowhere when only one or two are left of them. */
  tanksOut(): Point | null {
    const vehicles = this.squads.filter(s => s.sort === 'attack' && s.stage !== 'retreat').map(s => s.units.filter(eid => !this.book.of(eid).infantry));
    const most = vehicles.reduce((a, b) => b.length > a.length ? b : a, []);
    return most.length >= 3 ? this.roster.middle(most) : null;
  }

  groupOf(eid: number): Point | null {
    const squad = this.squads.find(s => s.units.includes(eid));
    return squad ? this.roster.middle(squad.units) : null;
  }

  /** All is lost. Everybody, wherever he stands and whatever he was told: at the enemy, to the yard, or away in all directions. */
  lastHour(how: Manner['end']): void {
    this.squads = [];
    this.guards.clear(); this.hurt.clear(); this.defenders.clear();
    const { roster, hands, home } = this, goal = how === 'stands' ? home : this.enemyPlace(), { terrain } = this.ctx;
    for (const eid of roster.fighters) this.busy.add(eid);
    const idle = roster.fighters.filter(eid => hands.isIdle(eid) && (how !== 'stands' || hands.distance(eid, home.x, home.z) > 12 * T));
    if (how !== 'scatters') { hands.attackMove(idle, goal.x, goal.z); return; }
    const inside = (at: number, size: number) => Math.max(4 * T, Math.min((size - 4) * T, at)), marks = this.sight.buildings().filter(b => !b.kind.armed);
    // Each at something else of his, as long as he has something that they know
    idle.forEach((eid, i) => {
      const to = marks[(i * 7 + eid) % marks.length] ?? { x: inside(home.x + Math.cos(eid * 2.4) * 60 * T, terrain.getMapWidth()), z: inside(home.z + Math.sin(eid * 2.4) * 60 * T, terrain.getMapHeight()) };
      hands.attackMove([eid], to.x, to.z);
    });
  }

  /** They are there already. */
  strikeAt(units: number[], goal: Point & { eid: number }, sort: Squad['sort'] = 'attack'): void {
    if (units.length === 0) return;
    this.wave++;
    this.send(sort, units, [], goal, goal.eid, 'rear', this.ctx.game.getTickCount());
    this.squads[this.squads.length - 1].stage = 'strike';
  }

  protected sortOut(): void {
    const { roster } = this, alive = new Set([...roster.fighters, ...roster.helpers]);
    for (const squad of this.squads) {
      squad.units = squad.units.filter(eid => alive.has(eid));
      if (!alive.has(squad.spotter)) squad.spotter = NONE;
    }
    this.squads = this.squads.filter(squad => {
      if (squad.units.length > 0) return true;
      if (squad.stage !== 'retreat') this.end(squad, true);
      return false;
    });
    for (const eid of this.lent) if (!roster.owns(eid)) this.lent.delete(eid);
    for (const eid of this.hurt) {
      if (!alive.has(eid) || Health.current[eid] > Health.max[eid] * 0.9) this.hurt.delete(eid);
    }
    for (const eid of this.defenders) if (!alive.has(eid)) this.defenders.delete(eid);
    for (const eid of this.scouts.keys()) if (!alive.has(eid) || this.lent.has(eid)) this.scouts.delete(eid);
    this.busy = new Set([...this.squads.flatMap(squad => [squad.spotter, ...squad.units]), ...this.hurt, ...this.scouts.keys(), ...this.lent, ...this.guards.keys()]);
  }

  /** The reserve gathers before the base, in three crowds: one blast or one cloud of gas must not find them all. */
  protected assemble(): void {
    const posts = this.posts(), postOf = (eid: number) => posts[eid % posts.length];
    const free = this.reserve().filter(eid => !this.defenders.has(eid) && this.hands.isIdle(eid)), away = new Set<number>();
    for (const post of posts) {
      const late = free.filter(eid => postOf(eid) === post && this.hands.distance(eid, post.x, post.z) > (posts.length > 1 ? 8 : 14) * T);
      for (const eid of late) away.add(eid);
      this.hands.attackMove(late, post.x, post.z);
    }
    for (const eid of this.reserve()) if (this.isBigGun(eid) && this.hands.isIdle(eid) && !away.has(eid)) this.hands.setUp(eid);
    this.restOfHurt();
  }

  /** Who was hurt and sent home goes all the way. */
  protected restOfHurt(): void {
    const lame = [...this.hurt].filter(eid => this.hands.isIdle(eid) && this.hands.distance(eid, this.home.x, this.home.z) > 14 * T);
    this.hands.move(lame, this.home.x, this.home.z);
  }

  /** The place before the base, and one on either side of it where the ground allows. */
  private posts(): Point[] {
    const { front, home } = this, far = Math.hypot(front.x - home.x, front.z - home.z);
    if (!this.skill.allHands || far < 1) return [front];
    const side = (n: number): Point => ({ x: front.x - (front.z - home.z) / far * n * T, z: front.z + (front.x - home.x) / far * n * T });
    return [front, ...[side(-13), side(13)].filter(p => this.ways.costTo(p) < Infinity && Math.abs(this.ways.costTo(p) - this.ways.costTo(front)) < 20)];
  }

  // --- Defence ---

  /**
   * An engineer needs only to touch a yard. From the first attack on a few men stand by each that has no turret, and by every further yard from
   * the day it stands; they go nowhere else.
   */
  protected guardYards(step: number): void {
    const { roster, sight, hands } = this, yards = roster.buildings.filter(b => b.kind.name.endsWith('ConYard'));
    if (this.inDanger || this.baseHit) this.wasAttacked = true;
    for (const [eid, yard] of this.guards) if (!roster.owns(eid) || !yards.some(b => b.eid === yard)) this.guards.delete(eid);
    for (const yard of yards) {
      const isFirst = this.fromHome(yard) < 4 * T, hasTurret = roster.buildings.some(b => b.kind.armed && Math.hypot(b.x - yard.x, b.z - yard.z) < 12 * T);
      const wanted = isFirst ? (this.wasAttacked && !hasTurret ? 3 : 0) : roster.fighters.length >= 10 ? 4 : 0, mine = [...this.guards].filter(([, at]) => at === yard.eid).map(([eid]) => eid);
      if (mine.length < wanted) {
        const cheap = this.reserve().filter(eid => this.book.of(eid).hitsGround && !this.isBigGun(eid) && this.book.of(eid).cost <= 400);
        for (const eid of this.closest(cheap, yard, wanted - mine.length)) { mine.push(eid); this.guards.set(eid, yard.eid); this.busy.add(eid); this.defenders.delete(eid); }
      } else for (const eid of mine.splice(wanted)) { this.guards.delete(eid); this.busy.delete(eid); }
      if (mine.length === 0) continue;
      const near = sight.around(yard.x, yard.z, 14 * T, 25).filter(e => e.kind.unit && (e.kind.armed || isIntruder(e)) && sight.isVisible(e));
      if (near.length > 0) { this.fight(mine, near, near[0]); continue; }
      const late = mine.filter(eid => hands.distance(eid, yard.x, yard.z) > 8 * T && !hands.isGoingTo(eid, yard.x, yard.z, 8 * T));
      hands.move(late, yard.x, yard.z); // past enemies whom they see on the way
    }
    // Whoever stands near goes for an engineer, whatever else there is to do: he needs ten seconds
    for (const e of sight.enemies.values()) {
      if (!isIntruder(e) || !sight.isVisible(e) || !roster.buildings.some(b => Math.hypot(b.x - e.x, b.z - e.z) < 14 * T)) continue;
      const near = roster.fighters.filter(eid => !this.lent.has(eid) && this.book.damage(this.book.of(eid), e.kind) > 0 && hands.distance(eid, e.x, e.z) < 16 * T);
      hands.attack(this.closest(near, e, 4), e.eid);
    }
  }

  protected defend(step: number): void {
    const { roster, sight } = this;
    const posts: Point[] = roster.buildings.filter(b => !this.isGiven(b)).map(b => ({ x: b.x, z: b.z }));
    if (this.given && sight.around(this.given.x, this.given.z, BASE / 2, MINUTE / 2).every(e => !e.kind.armed)) this.given = null;
    const near = (known: Sighting, places: Point[], reach: number) => places.some(p => Math.abs(p.x - known.x) < reach && Math.abs(p.z - known.z) < reach);
    const harvesters = roster.harvesters.map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
    const waiting = this.reserve().filter(eid => !this.staysHome(eid)), shelled = this.lastHit(waiting);
    const intruders = [...sight.enemies.values()].filter(known => known.kind.unit && known.kind.armed && sight.isVisible(known)
      && (near(known, posts, this.guarded.base) || near(known, harvesters, this.guarded.harvesters) || (shelled && near(known, [shelled], known.kind.range + 4 * T))));
    const inBase = intruders.filter(known => near(known, posts, 16 * T));
    const worth = inBase.reduce((sum, known) => sum + known.kind.cost, 0);
    this.inDanger = this.isDanger(worth);

    if (inBase.length === 0) this.standSince = 0;
    if (intruders.length === 0) {
      const hit = [this.baseHit, shelled, this.harvesterHit].find(h => h && step - h.step < 250);
      if (!hit) {
        this.firstHit = 0;
        if (step > this.outUntil) this.recall();
      } else {
        this.firstHit ||= step;
        if (step - this.firstHit >= this.skill.reaction && [...this.defenders].every(eid => this.hands.isIdle(eid))) {
          // Nobody is to be seen: a gun far off. Everybody goes out to where the shots come from, but the last few men stay at the yard
          const siege = hit !== this.harvesterHit && this.skill.allHands, to = !siege ? hit : roster.fighters.length < LAST_MEN ? this.home : this.towards(hit);
          const guard = this.closest(waiting, hit, siege ? 99 : 5);
          for (const eid of guard) this.defenders.add(eid);
          this.hands.attackMove(guard, to.x, to.z);
          this.outUntil = step + 15 * 25;
        }
      }
      this.alarm = 0;
      return;
    }
    if (this.alarm === 0) {
      this.alarm = step;
      if (worth > 600) this.note({ kind: 'defend', text: `sees ${intruders.length} enemies come at its base` });
    }
    if (step - this.alarm < this.skill.reaction) return;

    const hope = inBase.length > 0 ? this.book.odds(roster.combatants(roster.fighters), inBase) : Infinity;
    if (hope < LAST_STAND) { if (hope > LEAVES || !this.leaveBase(inBase, step)) this.standTogether(inBase, step); return; }

    // In the base all at once: who comes in portions falls in portions, and there are more enemies than one sees.
    // Elsewhere as many as it takes, the nearest first. When that is not enough, the attackers come home
    const first = intruders.reduce((a, b) => this.fromHome(a) < this.fromHome(b) ? a : b);
    const theirs = intruders.filter(known => Math.hypot(known.x - first.x, known.z - first.z) < 20 * T);
    const willing = this.closest([...new Set([...this.defenders, ...this.reserve()])].filter(eid => !this.busy.has(eid) && !this.staysHome(eid)), first, 99);
    const chosen: number[] = [], ours = new Force(), against = new Force(theirs);
    for (const eid of willing) {
      if (chosen.length >= 3 && this.isEnough(ours, against)) break;
      chosen.push(eid);
      ours.add({ kind: this.book.of(eid), health: Health.current[eid] });
    }
    this.defenders = new Set(chosen);
    // Against more than it can beat it does not go out: it stands by its guns before the base and lets them come
    const known = sight.around(first.x, first.z, 20 * T, 20 * 25).filter(e => e.kind.armed), base = this.baseAt(first), front = base === this.home ? this.front : base;
    const outside = Math.min(Math.hypot(first.x - base.x, first.z - base.z), Math.hypot(first.x - front.x, first.z - front.z)) > 20 * T;
    if (this.skill.allHands && outside && this.book.odds(roster.combatants(chosen), known) < (this.hasArtillery(chosen) ? 1.5 : 0.9)) {
      this.hold(chosen, front);
    } else if (this.hasArtillery(chosen)) this.fightWithGuns(chosen, first, theirs);
    else this.fight(chosen, theirs, first);
    if (this.inDanger && this.skill.allHands && this.book.odds(roster.combatants(chosen), theirs) < 0.7) {
      // Who is nearer to his base than to this one goes on: nobody guards that now
      const isNearer = (squad: Squad) => { const { x, z } = roster.middle(squad.units); return Math.hypot(x - squad.goal.x, z - squad.goal.z) < this.fromHome({ x, z }); };
      const away = this.squads.find(squad => squad.sort !== 'counter' && (squad.stage === 'march' || squad.stage === 'wait') && !isNearer(squad));
      if (away) this.fallBack(away, step, 'turns back to defend the base');
    }
  }

  /** Is that a fight for the base, and no longer a few stray enemies? */
  protected isDanger(worth: number): boolean { return worth > 600; }

  protected isEnough(ours: Force, theirs: Force): boolean {
    return !(this.inDanger && this.skill.allHands) && this.book.oddsOf(ours, theirs) > 1.8;
  }

  /**
   * More than he can hold, and he has another yard: who does not fight to the last man leaves this base to the enemy and gathers at that one, while
   * there is still somebody to gather. So the fall of the first base is not the end.
   */
  private leaveBase(inBase: Sighting[], step: number): boolean {
    const { roster, hands } = this, far = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z), lost = this.baseAt(inBase[0]);
    if (this.skill.giveUp === 0) return false;
    const yards = roster.buildings.filter(b => b.kind.name.endsWith('ConYard') && far(b, lost) > APART && inBase.every(e => far(e, b) > APART));
    if (yards.length === 0) return false;
    const to = yards.reduce((a, b) => far(a, lost) <= far(b, lost) ? a : b);
    this.given = { x: lost.x, z: lost.z };
    this.home = this.front = { x: to.x, z: to.z };
    for (const squad of this.squads) if (squad.stage !== 'retreat' && squad.sort !== 'counter') this.fallBack(squad, step, 'comes to the other base', false);
    const all = roster.fighters.filter(eid => !this.busy.has(eid));
    this.defenders.clear();
    hands.move(all, to.x, to.z);
    this.note({ kind: 'retreat', text: `leaves its base at ${place(lost)} to the enemy and gathers at ${place(to)}`, units: all.length });
    return true;
  }

  private isGiven(b: Point): boolean { return this.given !== null && Math.hypot(b.x - this.given.x, b.z - this.given.z) < Math.min(BASE, Math.hypot(this.home.x - this.given.x, this.home.z - this.given.z) / 2); }

  /** The army is gone and the enemy is in the base: whoever can still fight comes, gathers at the yard, and then they go for him together. */
  private standTogether(inBase: Sighting[], step: number): void {
    const { hands } = this, first = inBase.reduce((a, b) => this.fromHome(a) < this.fromHome(b) ? a : b), base = this.baseAt(first);
    for (const squad of this.squads) if (squad.stage !== 'retreat' && squad.sort !== 'counter') this.fallBack(squad, step, 'comes home for the last stand', false);
    this.hurt.clear();
    const striking = new Set(this.squads.filter(squad => squad.sort === 'counter').flatMap(squad => squad.units));
    const all = this.roster.fighters.filter(eid => !this.lent.has(eid) && !striking.has(eid) && hands.distance(eid, base.x, base.z) < BASE);
    this.defenders = new Set(all);
    const here = all.filter(eid => hands.distance(eid, base.x, base.z) < 10 * T);
    // Those at the yard wait for each other, but not when he is there already, and not for ever
    if (this.standSince === 0) this.standSince = step;
    const together = here.length >= LAST_MEN || Math.hypot(first.x - base.x, first.z - base.z) < 14 * T || step - this.standSince > MINUTE;
    if (together) { this.fight(all, inBase, first); if (step - this.standSince > MINUTE) this.standSince = step; return; }
    const late = all.filter(eid => !here.includes(eid) && !hands.isGoingTo(eid, base.x, base.z, 10 * T));
    hands.move(late, base.x, base.z);
  }

  /** Home, or the middle of the base that he is in when that is another one: seven men waited for three minutes before the new yard while the old base burned. */
  private baseAt(enemy: Point): Point {
    if (this.fromHome(enemy) < BASE) return this.home;
    const near = this.roster.buildings.filter(b => Math.hypot(b.x - enemy.x, b.z - enemy.z) < BASE), middle = this.roster.middle(near.map(b => b.eid));
    if (near.length === 0) return this.home; // he is at a harvester
    return near.reduce((a, b) => Math.hypot(a.x - middle.x, a.z - middle.z) <= Math.hypot(b.x - middle.x, b.z - middle.z) ? a : b);
  }

  /** The enemy is gone: nobody runs after him into his own base. */
  private recall(): void {
    const far = [...this.defenders].filter(eid => !this.busy.has(eid) && this.hands.distance(eid, this.front.x, this.front.z) > 14 * T);
    this.hands.move(far, this.front.x, this.front.z);
    this.defenders.clear();
  }

  private fromHome(place: Point): number {
    return Math.hypot(place.x - this.home.x, place.z - this.home.z);
  }

  protected closest(eids: number[], to: Point, count: number): number[] {
    return [...eids].sort((a, b) => this.hands.distance(a, to.x, to.z) - this.hands.distance(b, to.x, to.z)).slice(0, count);
  }

  // --- Scouts ---

  protected scout(): void {
    const { roster, skill, sight } = this;
    const able = this.lookouts().filter(eid => !this.squads.some(squad => squad.spotter === eid));
    for (const eid of able) {
      const goal = this.scouts.get(eid);
      if (goal && !this.hands.isIdle(eid) && !sight.sees(goal.x, goal.z)) continue;
      if (!goal && this.scouts.size >= skill.scouts) continue;
      const next = this.nextToScout(eid);
      if (!next) { this.scouts.delete(eid); continue; }
      this.scouts.set(eid, next);
      this.hands.move([eid], next.x, next.z);
    }
  }

  private lookouts(): number[] {
    return this.roster.helpers.filter(eid => { const def = this.book.of(eid).unit!; return def.infantry && def.viewRange >= 15 && !def.engineer && !def.saboteur && !this.lent.has(eid) && !this.promised.has(eid); });
  }

  /** Start places first, then spice, then what has not been looked at for longest. */
  private nextToScout(eid: number): Point | null {
    const { ctx, sight } = this, taken = [...this.scouts.values()];
    let best: Point | null = null, bestScore = 0;
    const weigh = (x: number, z: number, value: number) => {
      const age = Math.min(6 * MINUTE, sight.age(x, z));
      if (age < 1.5 * MINUTE || taken.some(p => Math.hypot(p.x - x, p.z - z) < 16 * T)) return;
      const score = value * age / (60 + this.hands.distance(eid, x, z));
      if (score > bestScore && this.ways.costTo({ x, z }) < Infinity) { best = { x, z }; bestScore = score; }
    };
    for (const p of this.startPlaces()) weigh(p.x, p.z, sight.age(p.x, p.z) === Infinity ? 6 : 2);
    for (const p of ctx.mapMetadata?.spiceFields ?? []) weigh(p.x * T, p.z * T, 1.2);
    const w = ctx.terrain.getMapWidth() * T, h = ctx.terrain.getMapHeight() * T;
    for (let z = h / 12; z < h; z += h / 6) for (let x = w / 12; x < w; x += w / 6) weigh(x, z, 0.8);
    return best;
  }

  /** Where others may have begun: the start places of the map are no secret. */
  startPlaces(): Point[] {
    const { startPositions, mapMetadata, diplomacy } = this.ctx;
    // In the campaign everybody knows where the other one comes from
    if (startPositions.length > 0) return startPositions.filter((_p, side) => diplomacy.isEnemy(this.player, side));
    const allies = buildingsOfAllies(this.ctx, this.player);
    return (mapMetadata?.spawnPoints ?? [])
      .map(p => ({ x: p.x * T, z: p.z * T }))
      .filter(p => this.fromHome(p) > 30 * T && !allies.some(ally => Math.hypot(ally.x - p.x, ally.z - p.z) < 30 * T));
  }

  /** The place it holds to be the enemy's: the nearest building it knows, or a start place nobody has looked at. */
  enemyPlace(): Point {
    let best: Point | null = null, bestCost = Infinity;
    for (const known of this.sight.buildings()) {
      const cost = this.fromHome(known);
      if (cost < bestCost) { best = known; bestCost = cost; }
    }
    if (best) return { x: best.x, z: best.z };
    for (const p of this.startPlaces()) {
      const cost = this.fromHome(p) + (this.sight.age(p.x, p.z) === Infinity ? 0 : 10000 - Math.min(9000, this.sight.age(p.x, p.z)));
      if (cost < bestCost) { best = p; bestCost = cost; }
    }
    return best ?? { x: this.ctx.terrain.getMapWidth() * T / 2, z: this.ctx.terrain.getMapHeight() * T / 2 };
  }

  // --- Raids ---

  protected raid(step: number): void {
    const { skill, opening, roster, sight } = this;
    if (!skill.raids || step < (opening.raids ? 2 : 6) * MINUTE || step - this.lastRaid < (opening.raids ? 1.2 : 2.5) * MINUTE) return;
    if (this.squads.some(squad => squad.sort === 'raid')) return;
    const speed = (eid: number) => this.book.of(eid).speed;
    const fast = this.free().filter(eid => this.isQuick(eid) && Health.current[eid] > Health.max[eid] * 0.6).sort((a, b) => speed(b) - speed(a) || a - b);
    if (fast.length < 3) return;
    const units = fast.slice(0, 5), best = this.quarry(units, known => this.ways.costTo(known));
    this.lastRaid = step;
    if (!best) return;
    this.send('raid', units, this.ways.to(best), best, best.eid, 'side', step);
    this.note({ kind: 'raid', text: `sends ${this.describe(units)} against harvesters at ${place(best)}`, units: units.length });
  }

  /** A harvester on the ground, where one sees it or may still hope to find it */
  isPrey(known: Sighting): boolean {
    if (!isHarvester(known)) return false;
    return this.sight.isVisible(known) ? this.ctx.combatSystem.fighters.flies[known.eid] === 0 : !this.sight.sees(known.x, known.z);
  }

  /** The harvester that raiders should go for; `far` is the way there in cells. */
  quarry(units: number[], far: (known: Sighting) => number): Sighting | null {
    const { sight } = this, ours = this.roster.combatants(units);
    let best: Sighting | null = null, bestScore = 0;
    for (const known of sight.enemies.values()) {
      if (!this.isPrey(known) || this.ways.costTo(known) === Infinity) continue;
      const odds = this.book.odds(ours, sight.around(known.x, known.z, 14 * T, MINUTE).filter(e => e.kind.armed));
      if (odds < 1) continue;
      const score = Math.min(odds, 3) / (40 + far(known));
      if (score > bestScore) { best = known; bestScore = score; }
    }
    return best;
  }

  /** A light vehicle that is soon there and soon away. No artillery, and nothing that the army would miss. */
  private isQuick(eid: number): boolean {
    const kind = this.book.of(eid);
    return kind.speed >= 8 && kind.cost <= 900 && kind.hitsGround && !kind.flies && !kind.infantry && kind.range < 14 * T;
  }

  /**
   * A few go by a side way for the edge of his base and his harvesters: every few minutes, and at once when his army is here or on its way,
   * for then nobody guards it. Those who are out already when he marches find it empty.
   */
  protected strikeBack(step: number): void {
    const { skill, roster, sight, hands } = this;
    if (!this.inDanger) this.peace = step;
    // Once when he comes into the base, whenever the last raid left
    const isNews = this.inDanger && this.lastCounter <= this.peace && step - this.lastCounter > COUNTER_EVERY / 3;
    if (skill.strikesBack === 0 || this.mood === 'defensive' || (step - this.lastCounter < COUNTER_EVERY && !isNews) || this.squads.filter(squad => squad.sort === 'counter').length > 1) return;
    const coming = this.comers(step);
    const due = step >= this.raidsFrom * MINUTE && step - this.lastCounter >= skill.raidEvery * MINUTE;
    if (!due && !isNews && !this.isThreatened(step)) return;
    if (this.inDanger && roster.fighters.length < LAST_MEN + 3) return; // the last men stand at the yard
    const speed = (eid: number) => this.book.of(eid).speed, isFree = (eid: number) => coming.every(e => hands.distance(eid, e.x, e.z) > Math.max(12 * T, e.kind.range));
    const units = this.free().filter(eid => { const kind = this.book.of(eid); return kind.hitsGround && kind.range < 14 * T && Health.current[eid] > Health.max[eid] * 0.5 && isFree(eid); })
      .sort((a, b) => speed(b) - speed(a) || a - b).slice(0, skill.strikesBack);
    if (units.length < 3) return;
    const goal = this.raidTarget(units, step);
    // Not where a cliff lies between: the nearest by road, if that is near enough
    const sides = this.sidesOf(goal).filter(({ front }) => front !== 'front').map(at => ({ at, road: this.roadBetween(at, goal) })).sort((a, b) => a.road - b.road);
    const side = sides[0]?.road < 60 * T ? sides[0].at : undefined;
    this.lastCounter = step;
    this.send('counter', units, this.ways.to(side ?? goal), goal, goal.eid, 'side', step);
    this.note({ kind: 'raid', text: `strikes back with ${this.describe(units)} at ${goal.name} at ${place(goal)}`, units: units.length });
  }

  /**
   * Harvesters, the spice beside his base where they drive, and buildings that they can fell before somebody comes. Not always the best of
   * them: he would soon know where to stand.
   */
  private raidTarget(units: number[], step: number): Target {
    const { sight } = this, ours = this.roster.combatants(units), time = this.raidTime(step), marks: Mark[] = [];
    const weigh = (at: Target, hope = 1) => {
      const cost = this.ways.costTo(at), guards = sight.around(at.x, at.z, 14 * T, 2 * MINUTE).filter(e => e.kind.armed);
      if (cost < Infinity) marks.push({ at, score: hope * Math.min(3, 0.3 + this.book.odds(ours, guards)) / (60 + cost) });
    };
    for (const known of sight.enemies.values()) if (this.isPrey(known) || this.canFell(units, known, time)) weigh(targetAt(known));
    const spice = this.hisSpice();
    if (spice) weigh(spice, 0.5);
    return this.draw(marks) ?? this.guess();
  }

  /** The spice where his harvesters most likely drive */
  hisSpice(): Target | null {
    const his = this.sight.buildings().filter(b => b.kind.building!.refinery || b.kind.building!.dockable), far = (p: Point) => Math.min(...his.map(b => Math.hypot(b.x - p.x, b.z - p.z)));
    const fields = (this.ctx.mapMetadata?.spiceFields ?? []).map(({ x, z }) => ({ x: x * T, z: z * T, eid: NONE, name: 'the spice beside his base' })).filter(field => far(field) < Math.min(35 * T, this.fromHome(field)));
    return fields.length > 0 ? fields.reduce((a, b) => far(a) <= far(b) ? a : b) : null;
  }

  /** The nearest place of his where harvesters unload. */
  private landing(from: Point): Sighting | undefined {
    const far = (p: Point) => Math.hypot(p.x - from.x, p.z - from.z);
    return this.sight.buildings().filter(b => (b.kind.building!.refinery || b.kind.building!.dockable) && far(b) < 50 * T && this.ways.costTo(b) < Infinity).sort((a, b) => far(a) - far(b))[0];
  }

  /** One of the best three that are not beside each other, the better the more often. */
  private draw(marks: Mark[]): Target | undefined {
    marks.sort((a, b) => b.score - a.score || a.at.eid - b.at.eid);
    const good: Mark[] = [];
    for (const mark of marks) {
      if (good.length < 3 && mark.score > marks[0].score * 0.4 && good.every(({ at }) => Math.hypot(at.x - mark.at.x, at.z - mark.at.z) > 12 * T)) good.push(mark);
    }
    let roll = simRng.random() * good.reduce((sum, { score }) => sum + score, 0);
    return (good.find(({ score }) => (roll -= score) < 0) ?? good[0])?.at;
  }

  /** Is this a building that these few bring down before somebody comes? */
  private canFell(units: number[], known: Sighting, time: number): boolean {
    return !!known.kind.building && !known.kind.building.wall && this.timeToFell(units, known) < time;
  }

  private raidTime(step: number): number { return this.isThreatened(step) ? SIEGE_TIME : RAID_TIME; }

  /** About how long the road is from one place to another, reckoned from where the ways to them from home part. */
  private roadBetween(a: Point, b: Point): number {
    const one = [...this.ways.to(a), a], other = [...this.ways.to(b), b];
    let apart = 0, best = Infinity;
    for (let i = one.length - 1; i >= 0; i--) {
      if (i < one.length - 1) apart += Math.hypot(one[i].x - one[i + 1].x, one[i].z - one[i + 1].z);
      let rest = 0;
      for (let j = other.length - 1; j >= 0; j--) {
        if (j < other.length - 1) rest += Math.hypot(other[j].x - other[j + 1].x, other[j].z - other[j + 1].z);
        const gap = Math.hypot(one[i].x - other[j].x, one[i].z - other[j].z);
        if (gap < 10 * T) best = Math.min(best, apart + gap + rest);
      }
    }
    return best;
  }

  /** Armed enemies seen in the last seconds who stand here, or nearer to here than to their own base. */
  private comers(step: number): Sighting[] {
    const his = this.enemyPlace();
    return [...this.sight.enemies.values()].filter(e => e.kind.unit && e.kind.armed && step - e.step <= 10 * 25
      && this.fromHome(e) < Math.max(45 * T, Math.hypot(e.x - his.x, e.z - his.z)));
  }

  /** His army is in the base, or on its way and near. */
  isThreatened(step: number): boolean {
    return this.inDanger || this.comers(step).reduce((sum, e) => sum + e.kind.cost, 0) >= Math.max(1500, this.roster.worth(this.roster.fighters) * 0.5);
  }

  /** They do not stop for anybody on the way, lie in wait beside his base until his army has left it, and stay as long as there is something for them. */
  private leadCounter(squad: Squad, middle: Point, enemies: Sighting[], step: number): void {
    const near = enemies.filter(e => Math.hypot(e.x - middle.x, e.z - middle.z) < 14 * T), arrived = near.some(e => e.kind.building);
    const prey = near.filter(e => this.isPrey(e) && this.sight.isVisible(e));
    if (prey.length > 0) { this.hands.attack(squad.units, prey.reduce((a, b) => a.health < b.health ? a : b).eid); squad.ordered = -1; return; }
    if (squad.stage === 'march') {
      if (!arrived && !this.follow(squad, step)) return;
      squad.stage = 'wait';
      squad.since = step;
    }
    if (squad.stage === 'wait') {
      const guard = this.sight.around(squad.goal.x, squad.goal.z, 25 * T, 2 * MINUTE).filter(e => e.kind.armed), found = enemies.some(e => e.kind.armed && this.sight.isVisible(e) && Math.hypot(e.x - middle.x, e.z - middle.z) < e.kind.range + 2 * T);
      const isGuarded = this.book.odds(this.roster.combatants(squad.units), guard) < 1;
      // While his army goes past they keep quiet
      const passes = this.sight.around(middle.x, middle.z, 25 * T, 6 * 25).some(e => e.kind.unit && e.kind.armed);
      if (!found && (isGuarded || passes) && (passes || !this.isThreatened(step)) && step - squad.since < LIES_IN_WAIT) return;
      squad.stage = 'strike';
      squad.since = squad.struck = step;
    }
    // His army that marches past is not what they have come for
    const { goal } = squad, here = enemies.filter(e => e.kind.building || Math.hypot(e.x - goal.x, e.z - goal.z) < 18 * T);
    const target = this.sight.enemies.get(squad.target), time = this.raidTime(step);
    if (!here.some(e => e.kind.armed && this.sight.isVisible(e)) && !(target && this.canFell(squad.units, target, time))) {
      const next = this.nextMark(squad, middle, time);
      if (!next) { // nothing that they can hurt: a while they wait where a harvester will come
        const pad = this.landing(middle);
        if (pad && Math.hypot(pad.x - goal.x, pad.z - goal.z) > 12 * T) Object.assign(squad, { target: NONE, goal: { x: pad.x, z: pad.z }, since: step, ordered: -1 });
        else if (step - squad.since > SEARCHES) this.fallBack(squad, step, 'ends its raid', false);
        else if (squad.ordered < 0 && Math.hypot(goal.x - middle.x, goal.z - middle.z) > 8 * T) { this.hands.attackMove(squad.units, goal.x, goal.z); squad.ordered = 0; }
        return;
      }
      if (next.eid !== squad.target) Object.assign(squad, { target: next.eid, goal: { x: next.x, z: next.z }, since: step, ordered: -1 });
    }
    this.strike(squad, middle, here, step);
  }

  /** The nearest that raiders can hurt, harvesters before buildings. */
  private nextMark(squad: Squad, from: Point, time: number): Sighting | null {
    const far = (known: Sighting) => Math.hypot(known.x - from.x, known.z - from.z);
    const quarry = this.quarry(squad.units, known => far(known) / (2 * T));
    if (quarry && far(quarry) < 50 * T) return quarry;
    const near = this.sight.around(from.x, from.z, 40 * T, 0).filter(known => this.canFell(squad.units, known, time) && this.ways.costTo(known) < Infinity);
    return near.sort((a, b) => far(a) - far(b) || a.eid - b.eid)[0] ?? null;
  }

  // --- Attacks ---

  protected attack(step: number): void {
    const { skill, opening, roster } = this;
    const minute = step / MINUTE, bold = this.mood === 'aggressive', isGreat = step >= this.greatAt;
    const fighting = this.squads.filter(squad => squad.sort === 'attack' && squad.stage !== 'retreat');
    // Who goes round the enemy's army goes also while that stands in his own base
    let units = this.free().filter(eid => (skill.aside || !this.defenders.has(eid)) && Health.current[eid] > Health.max[eid] * 0.5);
    if ((this.inDanger && !skill.aside) || units.length < 3) return;
    if (!isGreat && step > this.greatAt - GATHERS && !bold) return;
    this.caution = Math.max(1, this.caution - CALMS_DOWN * skill.armyEvery / MINUTE);
    const grows = grown(skill, minute), need = Math.min(skill.waveMost, skill.wave * (1 + (opening.wave - 1) * skill.surprise) + skill.waveGrowth * minute) * grows * this.caution * (bold ? 0.5 : 1);

    // While a wave does well, what is ready follows it
    const winning = fighting.find(squad => this.doesWell(squad, step));
    const limit = Math.round(Math.min(skill.mostUnits, skill.waveUnits + Math.max(0, minute - skill.firstAttack) * skill.moreUnits) * grows);
    const followers = Math.min(Math.ceil(units.length * 0.6), limit * 1.5 - this.sent); // the others guard the base
    if (winning && skill.fronts > 1 && step - this.lastWave > 0.7 * MINUTE && roster.worth(units) > need * 0.3 && followers >= 3) {
      this.lastWave = step;
      units = this.closest(units, winning.goal, followers);
      this.sent += units.length;
      const way = this.ways.to(winning.goal);
      if (way.length > 1) this.send('attack', units, way.slice(0, -1), winning.goal, winning.target, winning.front, step);
      return;
    }
    // Two guns can shell his base for half an hour: after a while whoever is still there holds up nobody
    if (!isGreat && !skill.overlap && fighting.some(squad => squad.stage !== 'strike' || step - squad.struck < 3 * MINUTE)) return;
    const finish = this.canFinish(units, step);
    if (!bold && !finish && !isGreat && (minute < this.wavesFrom * (1 + (opening.attack - 1) * skill.surprise / 2) || step - this.lastWave < skill.quiet * MINUTE || step < this.restUntil)) return;

    // Every other wave goes round the army that stands in the way, for the edge of the base
    const aside = skill.aside && !finish && (this.inDanger || this.wave % 2 === 0), goal = this.chooseTarget(units, aside, skill.varies > 0 && !isGreat);
    const defence = this.sight.around(goal.x, goal.z, 18 * T, 2 * MINUTE).filter(e => e.kind.armed);
    const odds = this.book.odds(roster.combatants(units), defence), worth = roster.worth(units);
    const full = this.isFull(), idle = (step - Math.max(this.lastWave, 0)) / MINUTE;
    // Who cannot pay for a bigger army goes in the end with what he has
    const over = idle - skill.patience, patience = over > 0 ? Math.max(0, 0.6 - over * 0.9 / skill.patience) : 1;
    const force = this.greatForce(step);
    if (isGreat ? worth < force * 0.8 && !full && step < this.greatAt + WAITS : !full && !bold && !finish && (worth < need * patience || odds < skill.dare * (skill.patience < 6 ? patience : 1))) return;

    // Some stay at home
    if (minute > 6 && !bold && !finish) units = this.closest(units, goal, Math.ceil(units.length * 0.85));
    if (!finish) units = isGreat ? this.pick(units, force, Infinity) : this.pick(units, need * skill.waveLimit, limit);
    this.sent = finish ? 0 : units.length;
    this.isLast = finish;
    if (isGreat) this.hasGone(step);
    const places = this.sidesOf(goal), usual = places[0]?.front, fronts = Math.min(skill.fronts, places.length, Math.max(1, Math.floor(units.length / (skill.apart ? 3 : 5))));
    if (places.length === 0) {
      const way = this.ways.to(goal);
      if (way.length > 0) places.push({ ...way[Math.max(0, way.length - 3)], front: 'front', cost: 0 });
      else { this.lastWave = step; return; }
    }
    if (aside) {
      places.sort((a, b) => +(a.front === 'front') - +(b.front === 'front'));
      const sides = places.filter(p => p.front !== 'front').length;
      if (skill.varies > 0 && sides > 1) places.unshift(...places.splice(Math.floor(simRng.random() * sides), 1));
    }
    // Where he was beaten a while ago he does not go again at once. Whoever stays to the last man learns nothing from it
    const shy = (front: string) => 1 + Math.max(0, 1 - (step - (this.beatenAt.get(front) ?? -Infinity)) / FORGETS) * SHY;
    if (this.beatenAt.size > 0 && !aside && skill.giveUp > 0) places.sort((a, b) => a.cost * shy(a.front) - b.cost * shy(b.front));
    if (places.length > 1 && places[0].front !== usual && !aside) this.note({ kind: 'attack', text: `tries the other side, the ${places[0].front}` });
    this.wave++;
    this.lastWave = step;
    EventBus.emit('computer:attack', { side: this.player, men: units, at: goal, isGreat: (isGreat || finish) && skill.great.isTold && units.length >= CROWD });
    // The quick ones go round, the others straight at them
    const bySpeed = [...units].sort((a, b) => this.book.of(a).speed - this.book.of(b).speed || a - b);
    const main = fronts > 1 ? Math.ceil(units.length * (fronts === 2 ? 0.6 : 0.5)) : units.length;
    const groups = [bySpeed.slice(0, main)], rest = bySpeed.slice(main), share = Math.ceil(rest.length / Math.max(1, fronts - 1));
    for (let i = 0; i < rest.length; i += share) groups.push(rest.slice(i, i + share));
    groups.forEach((group, i) => {
      const from = places[Math.min(i, places.length - 1)], mark = skill.apart && i > 0 ? this.chooseTarget(group, true, true) : goal;
      this.send('attack', group, this.ways.to(from), mark, mark.eid, from.front, step, i);
      this.note({ kind: 'attack', text: `${isGreat && units.length >= CROWD ? 'comes with everything: ' : ''}sends ${this.describe(group)} from the ${from.front} at ${mark.name} at ${place(mark)}`, units: group.length, front: from.front });
    });
  }

  /** How large the enemy's army is, as far as he knows */
  foeWorth(step: number): number {
    if (step - this.foeStep < 25) return this.foe;
    let seen = 0;
    for (const e of this.sight.enemies.values()) if (e.kind.unit && e.kind.armed && step - e.step < MINUTE) seen += e.kind.cost;
    this.foe = Math.max(seen, this.foe * (1 - (step - this.foeStep) / FADES));
    this.foeStep = step;
    return this.foe;
  }

  /** Worth of the next great attack: a part of what he has seen of the enemy's army lately */
  private greatForce(step: number): number {
    const { share, least, most } = this.skill.great, over = this.skill.answers > 0 ? Math.max(0, this.ctx.harvestSystem.getSolaris(this.player) - LEFT_ALONE) / 2 : 0;
    return (Math.max(least, Math.min(most, this.foeWorth(step) * share)) + Math.min(over, least)) * grown(this.skill, step / MINUTE);
  }

  private hasGone(step: number): void {
    this.lastGreat = step;
    this.greatAt = step + this.skill.great.every * MINUTE;
  }

  /** He has given all that he had in a great attack, and for some minutes little comes after it. */
  isSpent(step: number): boolean { return step - this.lastGreat < this.skill.great.gap * MINUTE && step < this.greatAt - ARMS; }

  /** So much his army may be worth */
  mostWorth(step: number): number {
    const { maxWorth, answers } = this.skill;
    if (this.isSpent(step)) return maxWorth * KEEPS;
    return Math.max(maxWorth, Math.min(maxWorth * 4, this.foeWorth(step) * answers)) * (answers > 0 && step < EARLY ? STANDS : 1) * grown(this.skill, step / MINUTE);
  }

  /** How many refineries more he needs against what he has seen, if he is one who answers */
  get answers(): number { return this.skill.answers > 0 ? Math.max(0, Math.min(MOST_ANSWERS, Math.floor((this.foeWorth(this.foeStep) - USUAL) / EACH))) : 0; }

  /** He has seen more than he has, and is one who answers: then men are trained as fast as it goes. */
  isOutgunned(step: number): boolean {
    return this.skill.answers > 0 && !this.isSpent(step) && Math.min(this.foeWorth(step) * this.skill.answers * (step < EARLY ? STANDS : 1), this.mostWorth(step)) > this.roster.worth(this.roster.fighters);
  }

  /** So much the army may be worth now whatever its usual limit: he arms for a great attack. */
  armsFor(step: number): number { return this.isArming(step) ? this.greatForce(step) * 1.25 : 0; }

  isArming(step: number): boolean { return step > this.greatAt - ARMS; }

  /** One of the enemy's buildings has fallen here. */
  fell(at: Point): void {
    for (const squad of this.squads) if (squad.stage === 'strike') { const { x, z } = this.roster.middle(squad.units); if (Math.hypot(x - at.x, z - at.z) < 25 * T) squad.felled++; }
  }

  /**
   * Late in the battle, when nothing that it has seen of the enemy lately is a match for what stands ready: then everybody goes, and at once. Who is
   * content with a few buildings wants to be twice as strong for it, and who wants all less and less so: on Hard battles stood for forty minutes.
   */
  protected canFinish(units: number[], step: number): boolean {
    const late = step / MINUTE - this.skill.finishFrom, clear = this.skill.content < Infinity ? 2 : Math.max(1.2, 2 - late * 0.08);
    if (late < 0) return false;
    const goal = this.chooseTarget(units, false);
    if (this.sight.age(goal.x, goal.z) > 3 * MINUTE) return false;
    return this.book.odds(this.roster.combatants(units), this.sight.around(goal.x, goal.z, 40 * T, 3 * MINUTE).filter(e => e.kind.armed)) > clear;
  }

  /** So many of them that are worth so much together at most, in their order; more than half of the number in any case, and then the cheapest. */
  private pick(units: number[], worth: number, count: number): number[] {
    const chosen: number[] = [], cost = (eid: number) => this.book.of(eid).cost;
    let left = worth;
    for (const eid of units) if (chosen.length < count && cost(eid) <= left) { chosen.push(eid); left -= cost(eid); }
    const least = Number.isFinite(count) ? Math.ceil(count * 0.65) : 3;
    return chosen.length >= least ? chosen : [...units].sort((a, b) => cost(a) - cost(b) || a - b).slice(0, least);
  }

  /** More will not come, by its own measure, by the limit of the battle or because there is no base: who waits now waits for ever. */
  protected isFull(): boolean {
    const { buildings, fighters } = this.roster;
    return (buildings.length === 0 && !this.roster.has('MCV')) || fighters.length >= this.skill.maxUnits * 0.85 || this.roster.worth(fighters) >= this.mostWorth(this.ctx.game.getTickCount()) * 0.85 || this.ctx.productionSystem.roomForUnits(this.player) <= 2;
  }

  /** It has been at the enemy for a while, still stands, and something there has fallen or is about to. */
  private doesWell(squad: Squad, step: number): boolean {
    if (squad.stage !== 'strike' || squad.losing > 0 || step - squad.struck < 20 * 25) return false;
    const target = this.sight.enemies.get(squad.target);
    return this.roster.worth(squad.units) > squad.startWorth * 0.6 && (!target || target.health < target.kind.health * 0.9);
  }

  /** What to attack: dear, near and badly defended. Without a known building the place where one may be. */
  protected chooseTarget(units: number[], edge = false, varies = false): Target {
    const { sight } = this, ours = this.roster.combatants(units), marks: Mark[] = [];
    const weigh = (at: Target, value: number) => {
      const cost = this.ways.costTo(at), defence = sight.around(at.x, at.z, 14 * T, 2 * MINUTE).filter(e => e.kind.armed);
      if (cost < Infinity) marks.push({ at, score: (edge ? 1 : value) * Math.min(3, 0.3 + this.book.odds(ours, defence)) / (60 + cost) });
    };
    for (const known of sight.buildings()) weigh(targetAt(known), valueOf(known));
    if (varies) { // also for what drives about, and for the yard before anybody has seen it
      for (const known of sight.enemies.values()) if (this.isPrey(known)) weigh(targetAt(known), HARVESTERS);
      const spice = this.hisSpice(), start = this.startPlaces().sort((a, b) => this.toKnown(a) - this.toKnown(b))[0];
      if (spice) weigh(spice, HARVESTERS);
      if (start && this.toKnown(start) < 50 * T && !sight.buildings().some(b => b.kind.name.endsWith('ConYard'))) weigh({ ...start, eid: NONE, name: 'his yard' }, HARVESTERS);
    }
    return (varies ? this.draw(marks) : marks.reduce<Mark | null>((a, b) => a && a.score >= b.score ? a : b, null)?.at) ?? this.guess();
  }

  /** How far it is from there to the nearest building that it knows */
  private toKnown(p: Point): number { return Math.min(Infinity, ...this.sight.buildings().map(b => Math.hypot(b.x - p.x, b.z - p.z))); }

  private guess(): Target { return { ...this.enemyPlace(), eid: NONE, name: 'the place where it expects the enemy' }; }

  /** Places round the target where a group can gather unseen, the easiest way first, each from another side. */
  sidesOf(goal: Point): (Point & { front: string; cost: number })[] {
    const homeward = Math.atan2(this.home.z - goal.z, this.home.x - goal.x);
    const best = new Map<string, Point & { front: string; cost: number }>();
    for (let i = 0; i < 16; i++) {
      const turn = (i - 8) * Math.PI / 8, a = homeward + turn;
      const front = Math.abs(turn) < 0.8 ? 'front' : Math.abs(turn) > 2.3 ? 'rear' : turn > 0 ? 'right' : 'left';
      for (const r of [22, 28, 34]) {
        const p = { x: goal.x + Math.cos(a) * r * T, z: goal.z + Math.sin(a) * r * T };
        if (p.x < 8 || p.z < 8 || p.x > this.ctx.terrain.getMapWidth() * T - 8 || p.z > this.ctx.terrain.getMapHeight() * T - 8) continue;
        const cost = this.ways.costTo(p) + this.ways.dangerAt(p) * 40;
        if (cost < (best.get(front)?.cost ?? Infinity)) best.set(front, { ...p, front, cost });
      }
    }
    const list = [...best.values()].sort((a, b) => a.cost - b.cost);
    // The long way round is worth it only so far
    return list.filter(p => p.cost < list[0].cost * 2.2 + 30);
  }

  protected send(sort: Squad['sort'], units: number[], way: Point[], goal: Point, target: number, front: string, step: number, turn = 0): void {
    let spotter = NONE;
    if (sort === 'attack' && this.skill.spotters) {
      const free = this.lookouts().filter(eid => !this.squads.some(squad => squad.spotter === eid));
      spotter = this.closest(free, this.roster.middle(units), 1)[0] ?? NONE;
      this.scouts.delete(spotter);
      this.busy.add(spotter);
    }
    this.squads.push({
      sort, wave: this.wave, units: [...units], spotter, stage: 'march', since: step, way, leg: 0, ordered: -1,
      goal: { x: goal.x, z: goal.z }, target, front, startWorth: this.roster.worth(units), struck: step, losing: 0, felled: 0, turn, due: Infinity, slid: 0,
    });
    for (const eid of units) { this.busy.add(eid); this.defenders.delete(eid); }
  }

  // --- Leading a group ---

  protected lead(squad: Squad, step: number): void {
    const { roster, sight, skill } = this;
    const middle = roster.middle(squad.units);
    if (squad.stage === 'retreat') { this.follow(squad, step); return; }

    const enemies = sight.around(middle.x, middle.z, CONTACT, 8 * 25);
    const armed = enemies.filter(e => e.kind.armed);
    const together = squad.units.filter(eid => this.hands.distance(eid, middle.x, middle.z) < CONTACT);
    const odds = this.book.odds(roster.combatants(together), armed);
    const wasLosing = squad.losing;
    squad.losing = armed.length > 0 && odds < skill.giveUp ? squad.losing + 1 : 0;
    const left = roster.worth(squad.units) / squad.startWorth;
    // Whoever turns his back in the middle of a fight is shot down on the way home: it decides before. Raiders are quick enough
    const isQuick = squad.sort === 'raid' || (skill.slides !== undefined && !this.hasArtillery(squad.units));
    const canLeave = skill.giveUp > 0 && squad.sort !== 'counter' && (isQuick || !this.isInContact(squad, armed));
    if (canLeave && (squad.losing > 1 || (armed.length > 0 && ((odds < 1 && left < 0.6) || left < 0.25)))) {
      this.fallBack(squad, step, `retreats with ${squad.units.length} units`);
      return;
    }
    if (wasLosing && !squad.losing) squad.ordered = -1;
    if (skill.pullBack && armed.length > 0) this.sendHurtHome(squad);
    if (squad.units.length === 0) return;

    if ((squad.sort === 'raid' || squad.sort === 'counter' || (squad.stage === 'march' && !skill.pullBack)) && this.sendLameHome(squad, step)) return;
    if (squad.sort === 'counter') { this.leadCounter(squad, middle, enemies, step); return; }
    this.spot(squad, middle);
    if (squad.sort === 'raid') { this.leadRaid(squad, middle, enemies, step); return; }
    if (squad.stage !== 'strike') {
      // Whoever is near, and whoever can shell us from where he is
      const close = armed.filter(e => Math.hypot(e.x - middle.x, e.z - middle.z) < Math.max(e.kind.unit ? 12 * T : 0, e.kind.range + 3 * T) && sight.isVisible(e));
      if (close.length > 0) { this.fight(squad.units, close, close[0]); squad.ordered = -1; return; }
    }
    // Who stands and waits for the others, or looks for a target, goes for the gun that shells him from far off
    const hit = squad.stage !== 'march' && !armed.some(e => sight.isVisible(e)) && !this.sight.enemies.has(squad.target) ? this.lastHit(squad.units) : null;
    if (hit && skill.allHands) {
      if (squad.units.some(eid => this.hands.isIdle(eid))) { const to = this.towards(hit); this.hands.attackMove(squad.units, to.x, to.z); }
      squad.ordered = -1;
      return;
    }
    if (squad.stage === 'march') {
      if (this.follow(squad, step)) { squad.stage = 'wait'; squad.since = step; }
      return;
    }
    if (squad.stage === 'wait') {
      const wave = this.squads.filter(other => other.wave === squad.wave && other.sort === 'attack' && other.stage !== 'retreat');
      const waited = step - squad.since;
      if (waited < 8 * 25 || (wave.some(other => other.stage === 'march') && waited < MINUTE)) return;
      // Look before you leap: the spotter has been ahead meanwhile
      const defence = sight.around(squad.goal.x, squad.goal.z, 22 * T, 20 * 25).filter(e => e.kind.armed);
      const hope = this.book.odds(roster.combatants(wave.flatMap(other => other.units)), defence);
      if (skill.turnsBack && hope < skill.dare * 0.8 && this.mood === 'normal' && !this.isFull()) {
        for (const other of wave) this.fallBack(other, step, `finds ${defence.length} defenders, too many, and turns back`, false);
        this.caution = Math.min(2.2, this.caution * 1.15);
        return;
      }
      for (const other of wave) {
        if (other.stage !== 'wait') continue;
        other.due = Math.min(other.due, step + other.turn * (skill.apart ?? 0) * MINUTE);
        if (other.due > step || this.slide(other, step)) continue;
        other.stage = 'strike'; other.since = other.struck = step; other.ordered = -1;
      }
      return;
    }
    this.strike(squad, middle, enemies, step);
  }

  /** Too many stand where it wants to strike: round the base to something that nobody guards. */
  private slide(squad: Squad, step: number): boolean {
    const { sight, roster, skill, ctx, ways } = this, ours = roster.combatants(squad.units), at = roster.middle(squad.units);
    const hope = (goal: Point) => this.book.odds(ours, sight.around(goal.x, goal.z, 16 * T, MINUTE).filter(e => e.kind.armed));
    if (squad.slid >= (skill.slides ?? 0) || hope(squad.goal) >= 1) return false;
    const marks = sight.buildings().filter(b => !b.kind.armed && ways.costTo(b) < Infinity && Math.hypot(b.x - squad.goal.x, b.z - squad.goal.z) > 14 * T).map(b => ({ b, odds: hope(b) })).sort((a, b) => b.odds - a.odds || a.b.eid - b.b.eid);
    if (!marks[0] || marks[0].odds < 1) return false;
    const goal = marks[0].b, staff = { ctx, sight, ways, army: this };
    Object.assign(squad, { way: roundTo(staff, at, sideOf(staff, goal, at)), leg: 1, ordered: -1, stage: 'march', since: step, goal: { x: goal.x, z: goal.z }, target: goal.eid, due: Infinity, slid: squad.slid + 1 });
    this.note({ kind: 'attack', text: `finds too many there and goes round to ${goal.kind.name} at ${place(goal)}`, units: squad.units.length });
    return true;
  }

  /** One of them has an enemy in range, or is in his, or nearly so. */
  private isInContact(squad: Squad, armed: Sighting[]): boolean {
    return armed.some(e => this.sight.isVisible(e)
      && squad.units.some(eid => this.hands.distance(eid, e.x, e.z) < Math.max(e.kind.reach[0], this.book.of(eid).reach[0]) + 2 * T));
  }

  /** Seconds until these would have shot it down. */
  private timeToFell(units: number[], target: Sighting): number {
    return target.health / Math.max(1, units.reduce((sum, eid) => sum + this.book.damage(this.book.of(eid), target.kind), 0));
  }

  /** The spotter walks in the middle of its group; while they wait it goes ahead and looks at the goal. */
  private spot(squad: Squad, middle: Point): void {
    if (squad.spotter === NONE) return;
    const { goal } = squad, far = Math.hypot(goal.x - middle.x, goal.z - middle.z);
    const ahead = squad.stage === 'wait' ? Math.max(0, 1 - 15 * T / Math.max(1, far)) : 0;
    const x = middle.x + (goal.x - middle.x) * ahead, z = middle.z + (goal.z - middle.z) * ahead;
    if (this.hands.isIdle(squad.spotter) && this.hands.distance(squad.spotter, x, z) > 4 * T) this.hands.move([squad.spotter], x, z);
  }

  private strike(squad: Squad, middle: Point, enemies: Sighting[], step: number): void {
    const { sight } = this;
    const grows = grown(this.skill, step / MINUTE);
    if (squad.sort === 'attack' && !this.isLast && this.mood === 'normal' && this.skill.content < Infinity && (squad.felled >= this.skill.content * grows || step - squad.struck > VISIT * grows)) {
      this.fallBack(squad, step, squad.felled > 0 ? `is content with ${squad.felled} buildings and goes home` : 'has been there long enough', false);
      return;
    }
    const armed = enemies.filter(e => e.kind.armed && sight.isVisible(e)), siege = this.hasArtillery(squad.units);
    if (armed.length > 0 && !siege) { this.fight(squad.units, armed, armed[0]); squad.ordered = -1; return; }
    let target = sight.enemies.get(squad.target);
    if (!target || (isHarvester(target) && !this.isPrey(target))) {
      target = this.nextTarget(squad.units, middle);
      squad.target = target?.eid ?? NONE;
      if (target) squad.goal = { x: target.x, z: target.z };
    }
    if (siege && (target || armed.length > 0)) { this.fightWithGuns(squad.units, target, armed); squad.ordered = -1; return; }
    // Whoever shoots from as far off as he can does not always see what he hits
    const isThere = (known: Sighting) => sight.isVisible(known) || squad.units.some(eid => this.ctx.combatSystem.targetOf(eid) === known.eid);
    const time = squad.sort === 'attack' ? this.skill.waveTime : this.raidTime(step);
    if (target && isThere(target) && !isHarvester(target) && this.timeToFell(squad.units, target) > time) {
      // Eight men at a refinery stand there for six minutes: first what is near and falls sooner
      const easier = this.easierMark(squad.units, middle, target, time);
      if (easier) { target = easier; squad.target = easier.eid; squad.goal = { x: easier.x, z: easier.z }; squad.since = step; }
    }
    if (target && isThere(target)) {
      // The last man of a wave does not shoot at a factory for ten minutes, and where the enemy still has men, not for one
      const most = sight.around(target.x, target.z, 20 * T, MINUTE).some(e => e.kind.armed) ? 60 : 240;
      if (this.roster.worth(squad.units) < squad.startWorth * 0.5 && this.timeToFell(squad.units, target) > most) {
        this.fallBack(squad, step, `is too few with ${squad.units.length} units and goes home`);
        return;
      }
      this.hands.aim(squad.units, target.eid);
      return;
    }
    // Not in view yet, or nothing known: go and look
    const left = Math.hypot(middle.x - squad.goal.x, middle.z - squad.goal.z);
    if (!target && (left < 8 * T || step - squad.since > (left > 30 * T ? 3 : 1.5) * MINUTE)) {
      this.searched.set(place(squad.goal), step);
      const next = this.unseen(middle, step);
      if (!next) { this.fallBack(squad, step, 'finds nobody left and comes home'); return; }
      squad.goal = next; squad.since = step; squad.ordered = -1;
    }
    if (squad.ordered < 0 || squad.units.some(eid => this.hands.isIdle(eid) && this.hands.distance(eid, squad.goal.x, squad.goal.z) > 10 * T)) {
      this.hands.attackMove(squad.units, squad.goal.x, squad.goal.z);
      squad.ordered = 0;
    }
  }

  /** A big gun that hits an enemy from where it stands is set up and fires, whatever its group does: packing and walking costs it more. */
  private manGuns(): void {
    const { ctx: { combatSystem }, hands, book, sight } = this;
    hands.firing.clear();
    if (this.mood === 'defensive' || !this.skill.mansGuns) return;
    const seen = [...sight.enemies.values()].filter(e => e.kind.armed && sight.isVisible(e)), left = new Map(seen.map(e => [e.eid, e.health])), eids = seen.map(e => e.eid);
    for (const eid of this.roster.fighters) {
      if (!this.isBigGun(eid) || this.lent.has(eid)) continue;
      const kind = book.of(eid);
      let best: Sighting | null = null, bestScore = 0;
      for (const i of combatSystem.reached(eid, eids, true)) {
        const e = seen[i];
        const score = this.urge(eid, kind, e, left.get(e.eid)!);
        if (score > bestScore) { best = e; bestScore = score; }
      }
      if (!best) continue;
      left.set(best.eid, left.get(best.eid)! - book.damage(kind, best.kind) * 2);
      hands.attack([eid], best.eid);
      hands.setUp(eid);
      hands.firing.add(eid);
    }
  }

  /** How much it should shoot at this one: where it hurts most, at what is nearly dead, and not now here, now there. `left`: health after the shots of the others. */
  private urge(eid: number, kind: Kind, e: Sighting, left: number): number {
    const score = threatOf(e) * this.book.damage(kind, e.kind) / (Math.max(50, left) + 300);
    return score * (left <= 0 ? 0.15 : 1) * (AttackTarget.active[eid] === 1 && AttackTarget.entityId[eid] === e.eid ? 1.4 : 1);
  }

  protected isBigGun(eid: number): boolean {
    const [near, far] = this.book.of(eid).reach;
    return far > near + 4 * T;
  }

  /** Together before the base, guns set up. */
  protected hold(units: number[], { x, z }: Point): void {
    this.hands.attackMove(units.filter(eid => this.hands.distance(eid, x, z) > 10 * T && !this.hands.isGoingTo(eid, x, z, 10 * T)), x, z);
    for (const eid of units) if (this.isBigGun(eid) && this.hands.isIdle(eid)) this.hands.setUp(eid);
  }

  /** Enough of it that the others should fight around it */
  private hasArtillery(units: number[]): boolean {
    return this.roster.worth(units.filter(eid => this.isBigGun(eid))) > this.roster.worth(units) * 0.25;
  }

  /** The guns set up as far off as they reach and fire from there; the others stand before them and let the enemy come. */
  private fightWithGuns(units: number[], target: Sighting | undefined, armed: Sighting[]): void {
    const guns = units.filter(eid => this.isBigGun(eid)), shield = units.filter(eid => !this.isBigGun(eid)), middle = this.roster.middle(guns);
    const near = armed.filter(e => Math.hypot(e.x - middle.x, e.z - middle.z) < 15 * T);
    if (near.length > 0) { this.fight(guns, near, near[0]); this.fight(shield, near, near[0]); return; }
    const to = target ?? armed[0], far = Math.max(1, Math.hypot(to.x - middle.x, to.z - middle.z));
    this.hands.aim(guns, to.eid);
    // The shorter the weapon the further before the guns: at their side whoever shoots as far
    const rows = new Map<number, number[]>();
    for (const eid of shield) {
      const row = Math.max(0, Math.min(4, Math.round(7 - this.book.of(eid).range / T * 0.6)));
      rows.set(row, [...rows.get(row) ?? [], eid]);
    }
    for (const [row, units] of rows) {
      const x = middle.x + (to.x - middle.x) / far * row * T, z = middle.z + (to.z - middle.z) / far * row * T;
      this.hands.attackMove(units.filter(eid => this.hands.distance(eid, x, z) > 6 * T && !this.hands.isGoingTo(eid, x, z, 6 * T)), x, z);
    }
  }

  /** A harvester that one sees, or else the nearest building that falls in time, or at least much sooner than this one. */
  private easierMark(units: number[], from: Point, than: Sighting, time: number): Sighting | undefined {
    const far = (known: Sighting) => Math.hypot(known.x - from.x, known.z - from.z), order = (a: Sighting, b: Sighting) => far(a) - far(b) || a.eid - b.eid;
    const near = this.sight.around(from.x, from.z, 25 * T, 25), falls = (within: number) => near.filter(known => this.canFell(units, known, within) && this.ways.costTo(known) < Infinity).sort(order)[0];
    return near.filter(known => this.isPrey(known) && this.sight.isVisible(known)).sort(order)[0] ?? falls(time) ?? falls(this.timeToFell(units, than) * 0.6);
  }

  private nextTarget(units: number[], from: Point): Sighting | undefined {
    let best: Sighting | undefined, bestScore = 0;
    for (const known of this.sight.buildings()) {
      // Windtraps and walls are not needed for the victory
      const counts = known.kind.building!.excludeFromSkirmishLose ? 0.2 : 1;
      const score = counts * valueOf(known) / (24 + Math.hypot(known.x - from.x, known.z - from.z));
      if (score > bestScore && this.ways.costTo(known) < Infinity) { best = known; bestScore = score; }
    }
    if (best) return best;
    // No building known any more: whatever is left of him, but nobody stands under a carryall that he cannot shoot down
    const canHit = (known: Sighting) => units.filter(eid => this.book.damage(this.book.of(eid), known.kind) > 0).length * 2 >= units.length;
    const far = (known: Sighting) => Math.hypot(known.x - from.x, known.z - from.z);
    for (const known of this.sight.enemies.values()) if (this.sight.isVisible(known) && (!best || far(known) < far(best)) && canHit(known)) best = known;
    return best;
  }

  /** Where to look next: first where the map lets somebody begin, then nearby, wherever nobody has been for long. */
  private unseen(from: Point, step: number): Point | null {
    const { ctx, sight } = this, w = ctx.terrain.getMapWidth() * T, h = ctx.terrain.getMapHeight() * T;
    let best: Point | null = null, bestScore = 0;
    const weigh = (x: number, z: number, weight: number) => {
      // Some places never come into view, like the far side of a cliff: to have gone there is enough
      const age = Math.min(5 * MINUTE, sight.age(x, z), step - (this.searched.get(place({ x, z })) ?? -Infinity));
      const score = weight * age / (40 + Math.hypot(x - from.x, z - from.z));
      if (age >= 2 * MINUTE && score > bestScore && this.ways.costTo({ x, z }) < Infinity) { best = { x, z }; bestScore = score; }
    };
    for (const p of this.startPlaces()) weigh(p.x, p.z, 6);
    for (let z = 16; z < h; z += 24) for (let x = 16; x < w; x += 24) weigh(x, z, 1);
    if (best) this.searched.set(place(best), step);
    return best;
  }

  private leadRaid(squad: Squad, middle: Point, enemies: Sighting[], step: number): void {
    const { sight } = this, prey = enemies.filter(e => this.isPrey(e) && sight.isVisible(e));
    if (prey.length > 0) {
      squad.stage = 'strike';
      squad.since = step;
      const first = prey.reduce((a, b) => a.health < b.health ? a : b);
      this.hands.attack(squad.units, first.eid);
      return;
    }
    if (squad.stage === 'march') {
      if (!this.follow(squad, step)) return;
      squad.stage = 'strike';
      squad.since = step;
    }
    // It was carried off: at once on to another one, or home. Whoever stands about there is shot
    const target = sight.enemies.get(squad.target);
    const next = target && this.isPrey(target) ? target : this.quarry(squad.units, known => Math.hypot(known.x - middle.x, known.z - middle.z) / (2 * T));
    if (!next || step - squad.since > SEARCHES) { this.fallBack(squad, step, 'ends its raid', false); return; }
    if (next.eid === squad.target && !squad.units.some(eid => this.hands.isIdle(eid))) return;
    squad.target = next.eid;
    squad.goal = { x: next.x, z: next.z };
    this.hands.move(squad.units, next.x, next.z);
  }

  /** Walk along the way; true at its end. */
  private follow(squad: Squad, step: number): boolean {
    if (squad.leg < squad.way.length) { this.walk(squad, step); return false; }
    if (squad.stage === 'retreat') this.end(squad, false);
    return true;
  }

  private walk(squad: Squad, step: number): void {
    const flees = squad.stage === 'retreat';
    walkOn(squad, step, this.hands, this.roster, { waits: !flees, fights: !flees && squad.sort !== 'raid' && squad.sort !== 'counter' });
  }

  private fallBack(squad: Squad, step: number, text: string, beaten = true): void {
    const middle = this.roster.middle(squad.units);
    squad.way = this.ways.to(middle).reverse();
    squad.way.push(this.front);
    squad.leg = Math.min(1, squad.way.length - 1);
    squad.ordered = -1;
    squad.stage = 'retreat';
    squad.since = step;
    if (beaten && squad.losing > 0 && squad.sort === 'attack') { // a handful of raiders says nothing about the next wave
      this.caution = Math.min(2.2, this.caution * 1.25);
      this.restUntil = step + this.skill.rest * MINUTE;
      this.beatenAt.set(squad.front, step);
      this.callOff(squad, step);
    }
    if (!this.skill.overlap && squad.sort === 'attack') this.lastWave = step;
    this.note({ kind: 'retreat', text: `${text} at ${place(middle)}`, units: squad.units.length });
    if (squad.sort === 'raid') this.follow(squad, step); // at once, they are among enemies
  }

  private end(squad: Squad, dead: boolean): void {
    this.squads = this.squads.filter(other => other !== squad);
    if (dead && squad.sort === 'attack') {
      this.caution = Math.min(2.2, this.caution * 1.2);
      this.restUntil = this.ctx.game.getTickCount() + this.skill.rest * MINUTE;
      if (!this.skill.overlap) this.lastWave = this.ctx.game.getTickCount();
      this.beatenAt.set(squad.front, this.ctx.game.getTickCount());
      this.callOff(squad, this.ctx.game.getTickCount());
    }
  }

  /** One group of a wave is beaten: those that have not struck yet do not run into the same after it. */
  private callOff(beaten: Squad, step: number): void {
    if (!this.skill.turnsBack) return;
    for (const other of this.squads) {
      if (other !== beaten && other.wave === beaten.wave && other.sort === 'attack' && other.units.length > 0 && (other.stage === 'march' || other.stage === 'wait')) {
        this.fallBack(other, step, 'goes home, the others are beaten', false);
      }
    }
  }

  /** A vehicle that is nearly shot down */
  private isLame(eid: number): boolean { return !this.book.of(eid).infantry && Health.current[eid] < Health.max[eid] / 3; }

  /** Who came home badly hit stays there, unless they are in the base. On Hard `sendHurtHome` looks after them, and its armies can spare nobody. */
  private staysHome(eid: number): boolean { return !this.skill.pullBack && !this.inDanger && this.isLame(eid); }

  /** Vehicles of raiders, and of a wave that has not arrived yet, drive home before they fall; true when that was everybody. */
  private sendLameHome(squad: Squad, step: number): boolean {
    const lame = squad.units.filter(eid => this.isLame(eid));
    if (lame.length === 0) return false;
    if (lame.length === squad.units.length) { this.fallBack(squad, step, 'drives home badly hit', false); return true; }
    squad.units = squad.units.filter(eid => !lame.includes(eid));
    this.hands.move(lame, this.front.x, this.front.z);
    return false;
  }

  private sendHurtHome(squad: Squad): void {
    const lame = squad.units.filter(eid => Health.current[eid] < Health.max[eid] * 0.3 && this.book.of(eid).cost >= 500);
    if (lame.length === 0 || lame.length === squad.units.length) return;
    squad.units = squad.units.filter(eid => !lame.includes(eid));
    for (const eid of lame) this.hurt.add(eid);
    this.hands.move(lame, this.home.x, this.home.z);
  }

  // --- Fighting ---

  fight(units: number[], enemies: Sighting[], first: Point): void {
    if (units.length === 0) return;
    if (!this.skill.focusFire) {
      const lost = units.filter(eid => AttackTarget.active[eid] !== 1 && (MoveTarget.active[eid] !== 1 || !this.ctx.combatSystem.isAttackMove(eid)));
      this.hands.attackMove(lost, first.x, first.z);
      return;
    }
    // Everybody takes what he hurts most and what is nearly dead, but no more shots than it takes
    const left = new Map(enemies.map(e => [e.eid, e.health]));
    const orders = new Map<number, number[]>(), idle: number[] = [];
    for (const eid of units) {
      if (this.hands.firing.has(eid)) continue;
      // A gun that stands waits for what comes into its range. Who shoots further than it does not come
      const { combatSystem } = this.ctx, kind = this.book.of(eid), standing = combatSystem.isDeployed(eid);
      const reached = standing && !this.skill.mansGuns ? enemies.filter(e => combatSystem.inReach(eid, e.eid)) : [];
      let best = NONE, bestScore = 0;
      for (const e of !standing ? enemies : reached.length > 0 ? reached : enemies.filter(e => e.kind.range > kind.reach[1])) {
        const far = Math.max(0, this.hands.distance(eid, e.x, e.z) - (Body.radius[e.eid] || 0) - kind.range);
        const score = this.urge(eid, kind, e, left.get(e.eid)!) / (1 + far / (4 * T));
        if (score > bestScore) { best = e.eid; bestScore = score; }
      }
      if (best === NONE) { if (!standing && this.hands.isIdle(eid)) idle.push(eid); continue; }
      left.set(best, left.get(best)! - this.book.damage(kind, enemies.find(e => e.eid === best)!.kind) * 2);
      const list = orders.get(best);
      if (list) list.push(eid); else orders.set(best, [eid]);
    }
    for (const [target, list] of orders) this.hands.aim(list, target);
    this.hands.attackMove(idle, first.x, first.z);
  }

  describe(units: number[]): string {
    const counts = new Map<string, number>();
    for (const eid of units) { const name = this.book.of(eid).name; counts.set(name, (counts.get(name) ?? 0) + 1); }
    return [...counts].map(([name, n]) => `${n} ${name}`).join(', ');
  }
}

export function valueOf(known: Sighting): number {
  return VALUE.find(([pattern]) => pattern.test(known.kind.name))?.[1] ?? 1.5;
}

function isHarvester({ kind }: Sighting): boolean { return kind.name.includes('Harvester'); }

function targetAt({ x, z, eid, kind: { name } }: Sighting): Target { return { x, z, eid, name }; }

/** Harmless to look at: engineers, saboteurs and infiltrators. */
const isIntruder = ({ kind: { unit } }: Sighting) => !!unit && (unit.engineer || unit.saboteur || unit.infiltrator);

/** How much one wants it gone. */
function threatOf(known: Sighting): number {
  return known.kind.armed ? 100 + known.kind.cost * 0.2 : known.kind.building ? 20 : 60;
}

export function place(p: Point): string {
  return `${Math.round(p.x / T)},${Math.round(p.z / T)}`;
}
