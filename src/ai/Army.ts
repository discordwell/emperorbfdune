import type { GameContext } from '../core/GameContext';
import { AttackTarget, Body, Harvester, Health, MoveTarget, Position, hasComponent } from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { TILE_SIZE } from '../utils/MathUtils';
import { buildingsOfAllies } from './Allies';
import type { Book, Kind } from './Book';
import type { Point, Ways } from './Ground';
import type { Hands } from './Hands';
import type { AINote } from './Notes';
import type { Opening } from './Openings';
import type { Roster } from './Roster';
import type { Sight, Sighting } from './Sight';
import { MINUTE, type Skill } from './Skill';

/** What a mission script tells a computer player. 'defensive': everybody comes home and stays there. */
export type Mood = 'normal' | 'aggressive' | 'defensive';

/** Something that wants to be looked after; the same key for the same thing. */
export interface Matter { key: unknown; pressing: boolean; see(): void }

/** Somebody was hit here; `side` points to where the shot came from, one long. */
interface Hit extends Point { step: number; side: Point | null }

/** A group with one task. All groups of a wave start together and strike at the same moment. */
interface Squad {
  /** A landing is a few men whom a carrier has set down behind the enemy: what becomes of them says nothing about the next wave */
  sort: 'attack' | 'raid' | 'landing';
  wave: number;
  units: number[];
  /** A scout that walks with them and sees further than they do; 0 for none */
  spotter: number;
  stage: 'march' | 'wait' | 'strike' | 'retreat';
  since: number;
  way: Point[];
  leg: number;
  /** The leg it was last ordered to, -1 when it has to be ordered anew */
  ordered: number;
  goal: Point;
  target: number;
  front: string;
  startWorth: number;
  /** Step at which it went for the goal */
  struck: number;
  /** Thoughts in a row in which the fight looked lost */
  losing: number;
}

const T = TILE_SIZE;
/** With such odds against who is in its base the battle is lost by single men: then the rest stands together, so many at once. */
const LAST_STAND = 0.5, LAST_MEN = 6;
/** So much of its caution it loses in a minute. */
const CALMS_DOWN = 0.1;
/** Steps after which raiders who find no harvester any more go home */
const SEARCHES = 40 * 25;
/** From here a group looks for the enemy around it. */
const CONTACT = 20 * T;
const VALUE: [RegExp, number][] = [[/ConYard/, 6], [/Factory/, 6], [/Refinery/, 5], [/Barracks|Camp|FleshVat|ResCentre/, 4], [/Palace|Starport|Hanger/, 4], [/Windtrap/, 2.5]];

/** Leads every unit that can fight: scouts, guards of the base and the harvesters, raids, and attacks in waves. */
export class Army {
  home: Point = { x: 0, z: 0 };
  /** Where the reserve stands: before the base, towards the enemy */
  front: Point = { x: 0, z: 0 };
  mood: Mood = 'normal';
  /** An enemy force is in the base */
  inDanger = false;

  private squads: Squad[] = [];
  private busy = new Set<number>();
  private hurt = new Set<number>();
  private defenders = new Set<number>();
  private scouts = new Map<number, Point>();
  /** Taken by Specials for a while */
  private lent = new Set<number>();
  private alarm = 0;
  private wave = 0;
  private lastWave = -Infinity;
  private lastRaid = 0;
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

  constructor(
    private ctx: GameContext, private player: number, private skill: Skill, private opening: Opening,
    private book: Book, private roster: Roster, private sight: Sight, private ways: Ways, private hands: Hands,
    private note: (note: AINote) => void,
  ) {}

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
    this.defend(step);
    this.plan(step);
    for (const squad of [...this.squads]) this.lead(squad, step);
    this.assemble();
  }

  /** What needs nobody's eyes: the guns fire at what they reach. */
  keepUp(step: number): void {
    this.sortOut();
    this.manGuns();
    for (const [eid, hit] of this.shelled) if (step - hit.step >= 250) this.shelled.delete(eid);
  }

  /** The same as `think`, in parts that can be done one at a time. Pressing is what one is told: somebody is hit. */
  matters(step: number): Matter[] {
    this.sortOut();
    const told = [this.baseHit, this.harvesterHit].some(hit => hit && step - hit.step < 250);
    return [
      { key: 'defence', pressing: told || this.alarm > 0, see: () => this.defend(step) },
      { key: 'plans', pressing: false, see: () => { this.plan(step); this.assemble(); } },
      ...this.squads.map(squad => ({ key: squad, pressing: squad.units.some(eid => this.shelled.has(eid)), see: () => this.lead(squad, step) })),
    ];
  }

  private plan(step: number): void {
    this.scout();
    if (this.mood === 'defensive') {
      for (const squad of this.squads) if (squad.stage !== 'retreat') this.fallBack(squad, step, 'is called back');
    } else {
      this.raid(step);
      this.attack(step);
    }
  }

  /** Units that can be given a new task. */
  reserve(): number[] {
    return this.roster.fighters.filter(eid => !this.busy.has(eid));
  }

  lend(eids: number[]): void {
    for (const eid of eids) { this.lent.add(eid); this.busy.add(eid); this.defenders.delete(eid); this.hurt.delete(eid); }
    for (const squad of this.squads) squad.units = squad.units.filter(eid => !eids.includes(eid));
  }
  giveBack(eids: number[]): void { for (const eid of eids) { this.lent.delete(eid); this.busy.delete(eid); } }

  isStriking(): boolean { return this.squads.some(squad => squad.sort === 'attack' && squad.stage === 'strike'); }

  /** Where the biggest group is that is out to attack. */
  fighting(): Point | null {
    const [squad] = this.squads.filter(s => s.sort === 'attack' && s.units.length > 0).sort((a, b) => b.units.length - a.units.length);
    return squad ? this.roster.middle(squad.units) : null;
  }

  groupOf(eid: number): Point | null {
    const squad = this.squads.find(s => s.units.includes(eid));
    return squad ? this.roster.middle(squad.units) : null;
  }

  /** They are there already. */
  strikeAt(units: number[], goal: Point & { eid: number }, sort: Squad['sort'] = 'attack'): void {
    if (units.length === 0) return;
    this.wave++;
    this.send(sort, units, [], goal, goal.eid, 'rear', this.ctx.game.getTickCount());
    this.squads[this.squads.length - 1].stage = 'strike';
  }

  private sortOut(): void {
    const { roster } = this, alive = new Set([...roster.fighters, ...roster.helpers]);
    for (const squad of this.squads) {
      squad.units = squad.units.filter(eid => alive.has(eid));
      if (!alive.has(squad.spotter)) squad.spotter = 0;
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
    for (const eid of this.scouts.keys()) if (!alive.has(eid)) this.scouts.delete(eid);
    this.busy = new Set([...this.squads.flatMap(squad => [squad.spotter, ...squad.units]), ...this.hurt, ...this.scouts.keys(), ...this.lent]);
  }

  /** The reserve gathers before the base, in three crowds: one blast or one cloud of gas must not find them all. */
  private assemble(): void {
    const posts = this.posts(), postOf = (eid: number) => posts[eid % posts.length];
    const free = this.reserve().filter(eid => !this.defenders.has(eid) && this.hands.isIdle(eid)), away = new Set<number>();
    for (const post of posts) {
      const late = free.filter(eid => postOf(eid) === post && this.hands.distance(eid, post.x, post.z) > (posts.length > 1 ? 8 : 14) * T);
      for (const eid of late) away.add(eid);
      this.hands.attackMove(late, post.x, post.z);
    }
    for (const eid of this.reserve()) if (this.isBigGun(eid) && this.hands.isIdle(eid) && !away.has(eid)) this.hands.setUp(eid);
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

  private defend(step: number): void {
    const { roster, sight } = this;
    const posts: Point[] = roster.buildings.map(b => ({ x: b.x, z: b.z }));
    const near = (known: Sighting, places: Point[], reach: number) => places.some(p => Math.abs(p.x - known.x) < reach && Math.abs(p.z - known.z) < reach);
    const harvesters = roster.harvesters.map(eid => ({ x: Position.x[eid], z: Position.z[eid] }));
    const waiting = this.reserve(), shelled = this.lastHit(waiting);
    const intruders = [...sight.enemies.values()].filter(known => known.kind.unit && known.kind.armed && sight.isVisible(known)
      && (near(known, posts, 18 * T) || near(known, harvesters, 12 * T) || (shelled && near(known, [shelled], known.kind.range + 4 * T))));
    const inBase = intruders.filter(known => near(known, posts, 16 * T));
    const worth = inBase.reduce((sum, known) => sum + known.kind.cost, 0);
    this.inDanger = worth > 600;

    if (inBase.length === 0) this.standSince = 0;
    if (intruders.length === 0) {
      const hit = [this.baseHit, shelled, this.harvesterHit].find(h => h && step - h.step < 250);
      if (!hit) {
        this.firstHit = 0;
        if (step > this.outUntil) this.recall();
      } else {
        this.firstHit ||= step;
        if (step - this.firstHit >= this.skill.reaction && [...this.defenders].every(eid => this.hands.isIdle(eid))) {
          // Nobody is to be seen: a gun far off. Everybody goes out to where the shots come from
          const siege = hit !== this.harvesterHit && this.skill.allHands, to = siege ? this.towards(hit) : hit;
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

    if (inBase.length > 0 && this.book.odds(roster.combatants(roster.fighters), inBase) < LAST_STAND) { this.standTogether(inBase, step); return; }

    // In the base all at once: who comes in portions falls in portions, and there are more enemies than one sees.
    // Elsewhere as many as it takes, the nearest first. When that is not enough, the attackers come home
    const first = intruders.reduce((a, b) => this.fromHome(a) < this.fromHome(b) ? a : b);
    const theirs = intruders.filter(known => Math.hypot(known.x - first.x, known.z - first.z) < 20 * T);
    const willing = this.closest([...new Set([...this.defenders, ...this.reserve()])].filter(eid => !this.busy.has(eid)), first, 99);
    const chosen: number[] = [];
    for (const eid of willing) {
      if (!(this.inDanger && this.skill.allHands) && chosen.length >= 3 && this.book.odds(roster.combatants(chosen), theirs) > 1.8) break;
      chosen.push(eid);
    }
    this.defenders = new Set(chosen);
    // Against more than it can beat it does not go out: it stands by its guns before the base and lets them come
    const known = sight.around(first.x, first.z, 20 * T, 20 * 25).filter(e => e.kind.armed), { front } = this;
    const outside = Math.min(this.fromHome(first), Math.hypot(first.x - front.x, first.z - front.z)) > 20 * T;
    if (this.skill.allHands && outside && this.book.odds(roster.combatants(chosen), known) < (this.hasArtillery(chosen) ? 1.5 : 0.9)) {
      this.hold(chosen);
    } else if (this.hasArtillery(chosen)) this.fightWithGuns(chosen, first, theirs);
    else this.fight(chosen, theirs, first);
    if (this.inDanger && this.skill.allHands && this.book.odds(roster.combatants(chosen), theirs) < 0.7) {
      const away = this.squads.find(squad => squad.stage === 'march' || squad.stage === 'wait');
      if (away) this.fallBack(away, step, 'turns back to defend the base');
    }
  }

  /** The army is gone and the enemy is in the base: whoever can still fight comes, gathers at the yard, and then they go for him together. */
  private standTogether(inBase: Sighting[], step: number): void {
    for (const squad of this.squads) if (squad.stage !== 'retreat') this.fallBack(squad, step, 'comes home for the last stand', false);
    this.hurt.clear();
    const all = this.roster.fighters.filter(eid => !this.lent.has(eid) && this.hands.distance(eid, this.home.x, this.home.z) < 50 * T);
    this.defenders = new Set(all);
    const here = all.filter(eid => this.hands.distance(eid, this.home.x, this.home.z) < 10 * T), first = inBase.reduce((a, b) => this.fromHome(a) < this.fromHome(b) ? a : b);
    // Those at the yard wait for each other, but not when he is there already, and not for ever
    if (this.standSince === 0) this.standSince = step;
    const together = here.length >= LAST_MEN || this.fromHome(first) < 14 * T || step - this.standSince > MINUTE;
    if (together) { this.fight(all, inBase, first); if (step - this.standSince > MINUTE) this.standSince = step; return; }
    const late = all.filter(eid => !here.includes(eid) && !this.hands.isGoingTo(eid, this.home.x, this.home.z, 10 * T));
    this.hands.attackMove(late, this.home.x, this.home.z);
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

  private closest(eids: number[], to: Point, count: number): number[] {
    return [...eids].sort((a, b) => this.hands.distance(a, to.x, to.z) - this.hands.distance(b, to.x, to.z)).slice(0, count);
  }

  // --- Scouts ---

  private scout(): void {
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
    return this.roster.helpers.filter(eid => { const def = this.book.of(eid).unit!; return def.infantry && def.viewRange >= 15 && !def.engineer && !def.saboteur; });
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

  private raid(step: number): void {
    const { skill, opening, roster, sight } = this;
    if (!skill.raids || step < (opening.raids ? 2 : 6) * MINUTE || step - this.lastRaid < (opening.raids ? 1.2 : 2.5) * MINUTE) return;
    if (this.inDanger || this.squads.some(squad => squad.sort === 'raid')) return;
    const fast = this.reserve().filter(eid => { const kind = this.book.of(eid); return kind.speed >= 10 && kind.hitsGround && !kind.infantry && Health.current[eid] > Health.max[eid] * 0.6; });
    if (fast.length < 3) return;
    const units = fast.slice(0, 5), best = this.quarry(units, known => this.ways.costTo(known));
    this.lastRaid = step;
    if (!best) return;
    this.send('raid', units, this.ways.to(best), best, best.eid, 'side', step);
    this.note({ kind: 'raid', text: `sends ${this.describe(units)} against harvesters at ${place(best)}`, units: units.length });
  }

  /** A harvester on the ground, where one sees it or may still hope to find it */
  private isPrey(known: Sighting): boolean {
    if (!known.kind.name.includes('Harvester')) return false;
    return this.sight.isVisible(known) ? this.ctx.combatSystem.fighters.flies[known.eid] === 0 : !this.sight.sees(known.x, known.z);
  }

  /** The harvester that raiders should go for; `far` is the way there in cells. */
  private quarry(units: number[], far: (known: Sighting) => number): Sighting | null {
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

  // --- Attacks ---

  private attack(step: number): void {
    const { skill, opening, roster } = this;
    const minute = step / MINUTE, bold = this.mood === 'aggressive';
    const fighting = this.squads.filter(squad => squad.sort === 'attack' && squad.stage !== 'retreat');
    // Who goes round the enemy's army goes also while that stands in his own base
    let units = this.reserve().filter(eid => (skill.aside || !this.defenders.has(eid)) && Health.current[eid] > Health.max[eid] * 0.5);
    if ((this.inDanger && !skill.aside) || units.length < 3) return;
    this.caution = Math.max(1, this.caution - CALMS_DOWN * skill.armyEvery / MINUTE);
    const need = Math.min(skill.waveMost, skill.wave * (1 + (opening.wave - 1) * skill.surprise) + skill.waveGrowth * minute) * this.caution * (bold ? 0.5 : 1);

    // While a wave does well, what is ready follows it
    const winning = fighting.find(squad => this.doesWell(squad, step));
    const limit = Math.round(Math.min(skill.mostUnits, skill.waveUnits + Math.max(0, minute - skill.firstAttack) * skill.moreUnits));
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
    if (!skill.overlap && fighting.some(squad => squad.stage !== 'strike' || step - squad.struck < 3 * MINUTE)) return;
    const finish = this.canFinish(units, step);
    if (!bold && !finish && (minute < skill.firstAttack * (1 + (opening.attack - 1) * skill.surprise / 2) || step - this.lastWave < skill.quiet * MINUTE || step < this.restUntil)) return;

    // Every other wave goes round the army that stands in the way, for the edge of the base
    const aside = skill.aside && !finish && (this.inDanger || this.wave % 2 === 0), goal = this.chooseTarget(units, aside);
    const defence = this.sight.around(goal.x, goal.z, 18 * T, 2 * MINUTE).filter(e => e.kind.armed);
    const odds = this.book.odds(roster.combatants(units), defence), worth = roster.worth(units);
    const full = this.isFull(), idle = (step - Math.max(this.lastWave, 0)) / MINUTE;
    // Who cannot pay for a bigger army goes in the end with what he has
    const over = idle - skill.patience, patience = over > 0 ? Math.max(0, 0.6 - over * 0.9 / skill.patience) : 1;
    if (!full && !bold && !finish && (worth < need * patience || odds < skill.dare * (skill.patience < 6 ? patience : 1))) return;

    // Some stay at home
    if (minute > 6 && !bold && !finish) units = this.closest(units, goal, Math.ceil(units.length * 0.85));
    if (!finish) units = this.pick(units, need * skill.waveLimit, limit);
    this.sent = finish ? 0 : units.length;
    const places = this.stagingPlaces(goal), fronts = Math.min(skill.fronts, places.length, Math.max(1, Math.floor(units.length / 5)));
    if (places.length === 0) {
      const way = this.ways.to(goal);
      if (way.length > 0) places.push({ ...way[Math.max(0, way.length - 3)], front: 'front' });
      else { this.lastWave = step; return; }
    }
    if (aside) places.sort((a, b) => +(a.front === 'front') - +(b.front === 'front'));
    this.wave++;
    this.lastWave = step;
    EventBus.emit('computer:attack', { side: this.player, men: units });
    // The quick ones go round, the others straight at them
    const bySpeed = [...units].sort((a, b) => this.book.of(a).speed - this.book.of(b).speed || a - b);
    const main = fronts > 1 ? Math.ceil(units.length * (fronts === 2 ? 0.6 : 0.5)) : units.length;
    const groups = [bySpeed.slice(0, main)], rest = bySpeed.slice(main), share = Math.ceil(rest.length / Math.max(1, fronts - 1));
    for (let i = 0; i < rest.length; i += share) groups.push(rest.slice(i, i + share));
    groups.forEach((group, i) => {
      const from = places[Math.min(i, places.length - 1)];
      this.send('attack', group, this.ways.to(from), goal, goal.eid, from.front, step);
      this.note({ kind: 'attack', text: `sends ${this.describe(group)} from the ${from.front} at ${goal.name} at ${place(goal)}`, units: group.length, front: from.front });
    });
  }

  /** Late in the battle, when nothing that it has seen of the enemy lately is a match for what stands ready: then everybody goes, and at once. */
  private canFinish(units: number[], step: number): boolean {
    if (step < this.skill.finishFrom * MINUTE) return false;
    const goal = this.chooseTarget(units, false);
    if (this.sight.age(goal.x, goal.z) > 3 * MINUTE) return false;
    return this.book.odds(this.roster.combatants(units), this.sight.around(goal.x, goal.z, 40 * T, 3 * MINUTE).filter(e => e.kind.armed)) > 2;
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
  private isFull(): boolean {
    const { buildings, fighters } = this.roster;
    return (buildings.length === 0 && !this.roster.has('MCV')) || fighters.length >= this.skill.maxUnits * 0.85 || this.roster.worth(fighters) >= this.skill.maxWorth * 0.85 || this.ctx.productionSystem.roomForUnits(this.player) <= 2;
  }

  /** It has been at the enemy for a while, still stands, and something there has fallen or is about to. */
  private doesWell(squad: Squad, step: number): boolean {
    if (squad.stage !== 'strike' || squad.losing > 0 || step - squad.struck < 20 * 25) return false;
    const target = this.sight.enemies.get(squad.target);
    return this.roster.worth(squad.units) > squad.startWorth * 0.6 && (!target || target.health < target.kind.health * 0.9);
  }

  /** What to attack: dear, near and badly defended. Without a known building the place where one may be. */
  private chooseTarget(units: number[], edge = false): Point & { eid: number; name: string } {
    const ours = this.roster.combatants(units);
    let best: Sighting | null = null, bestScore = 0;
    for (const known of this.sight.buildings()) {
      const cost = this.ways.costTo(known);
      if (cost === Infinity) continue;
      const defence = this.sight.around(known.x, known.z, 14 * T, 2 * MINUTE).filter(e => e.kind.armed);
      const score = (edge ? 1 : valueOf(known)) * Math.min(3, 0.3 + this.book.odds(ours, defence)) / (60 + cost);
      if (score > bestScore) { best = known; bestScore = score; }
    }
    if (best) return { x: best.x, z: best.z, eid: best.eid, name: best.kind.name };
    const guess = this.enemyPlace();
    return { ...guess, eid: 0, name: 'the place where it expects the enemy' };
  }

  /** Places round the target where a group can gather unseen, the easiest way first, each from another side. */
  private stagingPlaces(goal: Point): (Point & { front: string })[] {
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

  private send(sort: Squad['sort'], units: number[], way: Point[], goal: Point, target: number, front: string, step: number): void {
    let spotter = 0;
    if (sort === 'attack' && this.skill.spotters) {
      const free = this.lookouts().filter(eid => !this.squads.some(squad => squad.spotter === eid));
      spotter = this.closest(free, this.roster.middle(units), 1)[0] ?? 0;
      this.scouts.delete(spotter);
      this.busy.add(spotter);
    }
    this.squads.push({
      sort, wave: this.wave, units: [...units], spotter, stage: 'march', since: step, way, leg: 0, ordered: -1,
      goal: { x: goal.x, z: goal.z }, target, front, startWorth: this.roster.worth(units), struck: step, losing: 0,
    });
    for (const eid of units) { this.busy.add(eid); this.defenders.delete(eid); }
  }

  // --- Leading a group ---

  private lead(squad: Squad, step: number): void {
    const { roster, sight, skill } = this;
    const middle = roster.middle(squad.units);
    if (squad.stage === 'retreat') { this.follow(squad, middle, step, false); return; }

    const enemies = sight.around(middle.x, middle.z, CONTACT, 8 * 25);
    const armed = enemies.filter(e => e.kind.armed);
    const together = squad.units.filter(eid => this.hands.distance(eid, middle.x, middle.z) < CONTACT);
    const odds = this.book.odds(roster.combatants(together), armed);
    const wasLosing = squad.losing;
    squad.losing = armed.length > 0 && odds < skill.giveUp ? squad.losing + 1 : 0;
    const left = roster.worth(squad.units) / squad.startWorth;
    // Whoever turns his back in the middle of a fight is shot down on the way home: it decides before. Raiders are quick enough
    const canLeave = skill.giveUp > 0 && (squad.sort === 'raid' || !this.isInContact(squad, armed));
    if (canLeave && (squad.losing > 1 || (armed.length > 0 && ((odds < 1 && left < 0.6) || left < 0.25)))) {
      this.fallBack(squad, step, `retreats with ${squad.units.length} units`);
      return;
    }
    if (wasLosing && !squad.losing) squad.ordered = -1;
    if (skill.pullBack && armed.length > 0) this.sendHurtHome(squad);
    if (squad.units.length === 0) return;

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
      if (this.follow(squad, middle, step, true)) { squad.stage = 'wait'; squad.since = step; }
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
      for (const other of wave) if (other.stage === 'wait') { other.stage = 'strike'; other.since = other.struck = step; other.ordered = -1; }
      return;
    }
    this.strike(squad, middle, enemies, step);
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
    if (squad.spotter === 0) return;
    const { goal } = squad, far = Math.hypot(goal.x - middle.x, goal.z - middle.z);
    const ahead = squad.stage === 'wait' ? Math.max(0, 1 - 15 * T / Math.max(1, far)) : 0;
    const x = middle.x + (goal.x - middle.x) * ahead, z = middle.z + (goal.z - middle.z) * ahead;
    if (this.hands.isIdle(squad.spotter) && this.hands.distance(squad.spotter, x, z) > 4 * T) this.hands.move([squad.spotter], x, z);
  }

  private strike(squad: Squad, middle: Point, enemies: Sighting[], step: number): void {
    const { sight } = this;
    const armed = enemies.filter(e => e.kind.armed && sight.isVisible(e)), siege = this.hasArtillery(squad.units);
    if (armed.length > 0 && !siege) { this.fight(squad.units, armed, armed[0]); squad.ordered = -1; return; }
    let target = sight.enemies.get(squad.target);
    if (!target) {
      target = this.nextTarget(squad.units, middle);
      squad.target = target?.eid ?? 0;
      if (target) squad.goal = { x: target.x, z: target.z };
    }
    if (siege && (target || armed.length > 0)) { this.fightWithGuns(squad.units, target, armed); squad.ordered = -1; return; }
    if (target && sight.isVisible(target)) {
      // The last man of a wave does not shoot at a factory for ten minutes, and where the enemy still has men, not for one
      const time = sight.around(target.x, target.z, 20 * T, MINUTE).some(e => e.kind.armed) ? 60 : 240;
      if (this.roster.worth(squad.units) < squad.startWorth * 0.5 && this.timeToFell(squad.units, target) > time) {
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
    const seen = [...sight.enemies.values()].filter(e => e.kind.armed && sight.isVisible(e)), left = new Map(seen.map(e => [e.eid, e.health]));
    for (const eid of this.roster.fighters) {
      if (!this.isBigGun(eid) || this.lent.has(eid)) continue;
      const kind = book.of(eid);
      let best: Sighting | null = null, bestScore = 0;
      for (const e of seen) {
        if (!combatSystem.inReach(eid, e.eid, true)) continue;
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

  private isBigGun(eid: number): boolean {
    const [near, far] = this.book.of(eid).reach;
    return far > near + 4 * T;
  }

  /** Together before the base, guns set up. */
  private hold(units: number[]): void {
    const { x, z } = this.front;
    this.hands.attackMove(units.filter(eid => this.hands.distance(eid, x, z) > 10 * T && !this.hands.isGoingTo(eid, x, z, 10 * T)), x, z);
    for (const eid of units) if (this.isBigGun(eid) && this.hands.isIdle(eid)) this.hands.setUp(eid);
  }

  /** Enough of it that the others should fight around it */
  private hasArtillery(units: number[]): boolean {
    return this.roster.worth(units.filter(eid => this.isBigGun(eid))) > this.roster.worth(units) * 0.25;
  }

  /** The guns set up as far off as they reach and fire from there; the others stand before them and let the enemy come. */
  private fightWithGuns(units: number[], target: Sighting | undefined, armed: Sighting[]): void {
    const guns = units.filter(eid => this.isBigGun(eid)), shield = units.filter(eid => !guns.includes(eid)), middle = this.roster.middle(guns);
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
      if (!this.follow(squad, middle, step, false)) return;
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
  private follow(squad: Squad, middle: Point, step: number, fight: boolean): boolean {
    const at = squad.way[squad.leg];
    if (!at) {
      if (squad.stage === 'retreat') this.end(squad, false);
      return true;
    }
    const last = squad.leg === squad.way.length - 1;
    if (Math.hypot(middle.x - at.x, middle.z - at.z) < (last ? 7 : 11) * T || step - squad.since > (last ? 30 : 60) * 25) {
      // Nobody runs ahead: slow ones catch up, unless it is a flight
      const behind = squad.units.filter(eid => this.hands.distance(eid, at.x, at.z) > 18 * T).length;
      if (squad.stage === 'retreat' || behind <= squad.units.length * 0.3 || step - squad.since > 12 * 25) {
        squad.leg = last ? squad.way.length : Math.min(squad.way.length - 1, squad.leg + 2);
        squad.since = step;
      }
    }
    if (squad.leg < squad.way.length && squad.ordered !== squad.leg) {
      squad.ordered = squad.leg;
      const next = squad.way[squad.leg];
      if (fight) this.hands.attackMove(squad.units, next.x, next.z);
      else this.hands.move(squad.units, next.x, next.z);
    }
    return false;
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
      this.callOff(squad, step);
    }
    if (!this.skill.overlap && squad.sort === 'attack') this.lastWave = step;
    this.note({ kind: 'retreat', text: `${text} at ${place(middle)}`, units: squad.units.length });
    if (squad.sort === 'raid') this.follow(squad, middle, step, false); // at once, they are among enemies
  }

  private end(squad: Squad, dead: boolean): void {
    this.squads = this.squads.filter(other => other !== squad);
    if (dead && squad.sort === 'attack') {
      this.caution = Math.min(2.2, this.caution * 1.2);
      this.restUntil = this.ctx.game.getTickCount() + this.skill.rest * MINUTE;
      if (!this.skill.overlap) this.lastWave = this.ctx.game.getTickCount();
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

  private sendHurtHome(squad: Squad): void {
    const lame = squad.units.filter(eid => Health.current[eid] < Health.max[eid] * 0.3 && this.book.of(eid).cost >= 500);
    if (lame.length === 0 || lame.length === squad.units.length) return;
    squad.units = squad.units.filter(eid => !lame.includes(eid));
    for (const eid of lame) this.hurt.add(eid);
    this.hands.move(lame, this.home.x, this.home.z);
  }

  // --- Fighting ---

  private fight(units: number[], enemies: Sighting[], first: Point): void {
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
      let best = 0, bestScore = 0;
      for (const e of !standing ? enemies : reached.length > 0 ? reached : enemies.filter(e => e.kind.range > kind.reach[1])) {
        const far = Math.max(0, this.hands.distance(eid, e.x, e.z) - (Body.radius[e.eid] || 0) - kind.range);
        const score = this.urge(eid, kind, e, left.get(e.eid)!) / (1 + far / (4 * T));
        if (score > bestScore) { best = e.eid; bestScore = score; }
      }
      if (best === 0) { if (!standing && this.hands.isIdle(eid)) idle.push(eid); continue; }
      left.set(best, left.get(best)! - this.book.damage(kind, enemies.find(e => e.eid === best)!.kind) * 2);
      const list = orders.get(best);
      if (list) list.push(eid); else orders.set(best, [eid]);
    }
    for (const [target, list] of orders) this.hands.aim(list, target);
    this.hands.attackMove(idle, first.x, first.z);
  }

  private describe(units: number[]): string {
    const counts = new Map<string, number>();
    for (const eid of units) { const name = this.book.of(eid).name; counts.set(name, (counts.get(name) ?? 0) + 1); }
    return [...counts].map(([name, n]) => `${n} ${name}`).join(', ');
  }
}

function valueOf(known: Sighting): number {
  return VALUE.find(([pattern]) => pattern.test(known.kind.name))?.[1] ?? 1.5;
}

/** How much one wants it gone. */
function threatOf(known: Sighting): number {
  return known.kind.armed ? 100 + known.kind.cost * 0.2 : known.kind.building ? 20 : 60;
}

function place(p: Point): string {
  return `${Math.round(p.x / T)},${Math.round(p.z / T)}`;
}
