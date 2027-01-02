import type { GameContext } from '../core/GameContext';
import {
  Body, Health, MoveTarget, Owner, Position, Rotation, UnitType, Velocity, addComponent, removeComponent, unitQuery,
} from '../core/ECS';
import { EventBus } from '../core/EventBus';
import { GameConstants } from '../utils/Constants';
import { simRng } from '../utils/DeterministicRNG';
import { MODEL_SCALE, TILE_SIZE, stepAngle, worldToTile } from '../utils/MathUtils';
import { NOBODY } from './combat/Damage';
import { DESERT } from './Diplomacy';
import type { Peril } from './MovementSystem';

/** Steps in which the sand stirs before a crawling worm, and before the great one that comes up from below. */
const CRAWLER_SIGN = 250, GREAT_SIGN = 225;
const RISES = 25, STAYS_UP = 60, SINKS = 30;
/** In world units per step. [SurfaceWorm] has 5, as much as a Kobra, which then could not get away from one that hunts it. */
const HUNTS = 4 * MODEL_SCALE, CARRIES = 5 * MODEL_SCALE;
/** From the middle of a worm, in world units: what it swallows. */
const MOUTH = 2.5, GREAT_MOUTH = 6, SENT_MOUTH = 12;
/** So many tiles from rock a wild worm turns round: whoever has reached the edge of it is safe. */
const SHALLOW = 2;
/** Whoever drives by keeps so far from it. */
const ROOM = 8;
const THUMPER_CALLS = 40;
/** A vehicle counts two, a man one: after so much a worm has had enough. */
const FULL = 2, GREAT_FULL = 4;
/** Steps for which a worm chews and neither moves nor bites; the great one is quicker with a vehicle. */
const CHEWS_VEHICLE = 75, CHEWS_MAN = 15, GREAT_CHEWS_VEHICLE = 38;
/** No crawler comes so near to somebody, in world units, as long as it finds another place in so many tries. */
const ALONE = 24, SHY = 30;
/** From how near a worm frightens those who stand idle on the sand, in world units. */
const FRIGHT = 40, GREAT_FRIGHT = 14;
/** How far they look for rock, in tiles, and how far beside a fight; and how far they run where there is none. */
const ROCK_WITHIN = 24, ROCK_IN_A_FIGHT = 12, RUNS = 24;
/** The way to the rock may be so many times as long as it is far. */
const DETOURS = 1.5;
/** A fight is so near, and so many steps ago somebody fired there. */
const FIGHT_NEAR = 40, FIGHT_LATELY = 125;
/** Idle neighbours so near to each other run to the same rock; none that lies so near to an enemy with a gun */
const TOGETHER = 24, KEEPS_OFF = 28;
/** So many tiles more they run to a rock without an enemy. */
const DETOUR = 8;
/** So many steps nobody who has just landed is prey: men whom a mission gave stood on the sand, and half of them were eaten before anybody could react. */
const LANDED = 30 * 25;
/** Height of a worm's back. */
const BACK = 2.3;

export interface Worm {
  /** Crawls over the sand, rises from below, or carries a Fedaykin. */
  kind: 'crawler' | 'great' | 'ridden';
  /** 'sign': only the sand moves. */
  state: 'sign' | 'up' | 'sinking';
  eid: number;
  x: number;
  z: number;
  life: number;
  target: number;
  toX: number;
  toZ: number;
  /** Steps until a crawler breaks through. */
  stirs: number;
  /** What it has eaten, and steps until it can bite again. */
  eaten: number;
  chews: number;
  /** Who rides it, or -1. */
  rider: number;
  /** By a mission: no ground and no friend of worms is safe from it. */
  sent?: boolean;
}

export const hunts = (worm: Worm): boolean => worm.kind !== 'ridden' && worm.state !== 'sinking';

interface Thumper { x: number; z: number; ticksLeft: number }

function isFull({ kind, eaten }: Worm): boolean { return kind !== 'ridden' && eaten >= (kind === 'great' ? GREAT_FULL : FULL); }

/** Sandworms: signs in the sand, then a worm that eats whatever moves on it. Rock is safe. */
export class SandwormSystem {
  /** Worms come by themselves. */
  wild = true;
  private worms: Worm[] = [];
  private steps = 0;
  private thumpers: Thumper[] = [];
  private loved = new Set<number>();
  private spared = new Set<number>();
  /** Until which step a worm leaves somebody alone */
  private landed = new Map<number, number>();

  getWorms(): readonly Worm[] { return this.worms; }

  /** The crawlers. The great worm comes up too fast for a column to go round it. */
  perils(): Peril[] {
    return this.worms.filter(worm => worm.kind === 'crawler' && worm.state !== 'sinking').map(({ x, z }) => ({ x, z, room: ROOM, isWorm: true }));
  }

  /** A ship, a Carryall or a mission has just set him down. */
  hasLanded(eid: number): void { this.landed.set(eid, this.steps + LANDED); }
  private isSpared(eid: number): boolean { return this.landed.has(eid) || this.spared.has(Owner.playerId[eid]); }

  /** Thumps for a while and draws worms to it. */
  deployThumper(x: number, z: number): void {
    this.thumpers.push({ x, z, ticksLeft: GameConstants.THUMPER_DURATION });
    EventBus.emit('thumper:deployed', { x, z });
  }

  // Missions can make the worms go for one side, or leave it alone.
  setSideAttractsWorms(side: number): void { this.loved.add(side); this.spared.delete(side); }
  setSideRepelsWorms(side: number): void { this.spared.add(side); this.loved.delete(side); }
  doesSideAttractWorms(side: number): boolean { return this.loved.has(side); }
  doesSideRepelWorms(side: number): boolean { return this.spared.has(side); }

  update(ctx: GameContext): void {
    this.steps++;
    this.thump();
    for (const [eid, until] of this.landed) if (until < this.steps || Health.current[eid] <= 0) this.landed.delete(eid);
    if (this.wild && this.steps >= GameConstants.MIN_TICKS_WORM_CAN_APPEAR) this.maybeCome(ctx);
    for (const worm of [...this.worms]) {
      if (worm.eid >= 0 && Health.current[worm.eid] <= 0) this.lose(ctx, worm);
      else if (worm.kind === 'ridden') this.carry(ctx, worm);
      else if (worm.kind === 'great') this.rise(ctx, worm);
      else this.crawl(ctx, worm);
    }
    if (this.steps % 10 === 0) for (const worm of this.worms) if (hunts(worm)) this.frighten(ctx, worm);
    if (this.steps % 25 === 0 && ctx.combatSystem.strayed.size > 0) this.callBack(ctx);
  }

  /**
   * Whoever stands idle on the sand walks to the nearest rock by himself, or out of the way of the great worm. Beside a fight he goes only
   * where the rock is near, and otherwise stays and shoots: three men of a siege ran thirty tiles home. Orders count for more. Afterwards he comes back to where he stood: an army that had just arrived before the enemy's base was strewn over the
   * rocks around it for good, and the scripts of missions wait for their garrisons.
   */
  private frighten(ctx: GameContext, worm: Worm): void {
    const { nearby, fighters: f } = ctx.combatSystem, reach = worm.kind === 'great' ? GREAT_FRIGHT : FRIGHT;
    const count = nearby.units(worm.x, worm.z, reach, found);
    let idle: number[] = [];
    for (let i = 0; i < count; i++) {
      const eid = found[i];
      if (f.flies[eid] || this.spared.has(Owner.playerId[eid]) || !ctx.combatSystem.isWaiting(eid)) continue;
      const def = f.of(eid).unit!;
      if (def.harvester || !def.tastyToWorms || Math.hypot(Position.x[eid] - worm.x, Position.z[eid] - worm.z) > reach) continue;
      if (this.isDeep(ctx, Position.x[eid], Position.z[eid])) idle.push(eid);
    }
    while (idle.length > 0) {
      const { x, z } = { x: Position.x[idle[0]], z: Position.z[idle[0]] }, owner = Owner.playerId[idle[0]];
      const isNear = (eid: number) => Owner.playerId[eid] === owner && Math.hypot(Position.x[eid] - x, Position.z[eid] - z) < TOGETHER;
      const party = idle.filter(isNear);
      idle = idle.filter(eid => !isNear(eid));
      const isFighting = this.isInAFight(ctx, x, z, owner);
      const rock = worm.kind === 'great' ? null : this.nearestRock(ctx, x, z, Math.min(3, Math.ceil(Math.sqrt(party.length) / 2)), owner, isFighting ? ROCK_IN_A_FIGHT : ROCK_WITHIN);
      if (!rock && isFighting && worm.kind !== 'great') continue;
      const { strayed } = ctx.combatSystem;
      const surprised = party.filter(eid => !strayed.has(eid)).length;
      const posts = party.map(eid => [eid, strayed.get(eid) ?? { x: Position.x[eid], z: Position.z[eid] }] as const);
      if (rock) ctx.commands.execute({ type: 'move', eids: party, ...rock });
      else for (const eid of party) {
        const away = Math.atan2(Position.x[eid] - worm.x, Position.z[eid] - worm.z);
        ctx.commands.execute({ type: 'move', eids: [eid], x: Position.x[eid] + Math.sin(away) * RUNS, z: Position.z[eid] + Math.cos(away) * RUNS });
      }
      for (const [eid, post] of posts) strayed.set(eid, post);
      if (surprised > 0) EventBus.emit('worm:flight', { owner, count: surprised });
    }
  }

  /** Back to the post as soon as no worm is near it. */
  private callBack(ctx: GameContext): void {
    for (const [eid, post] of ctx.combatSystem.strayed) {
      const isDanger = this.worms.some(worm => hunts(worm) && Math.hypot(worm.x - post.x, worm.z - post.z) < FRIGHT + 10);
      if (!isDanger && ctx.combatSystem.isWaiting(eid)) ctx.commands.execute({ type: 'move', eids: [eid], ...post });
    }
  }

  private isInAFight({ combatSystem: combat, game }: GameContext, x: number, z: number, owner: number): boolean {
    const count = combat.nearby.units(x, z, FIGHT_NEAR, around), since = game.getTickCount() - FIGHT_LATELY;
    for (let i = 0; i < count; i++) if (Owner.playerId[around[i]] === owner && combat.firedAt[around[i]] > since) return true;
    return false;
  }

  /** Middle of the nearest place without sand, `half` tiles wide to each side, that one can walk to. One beside an enemy whom the side sees only when no other is about as near. */
  private nearestRock(ctx: GameContext, x: number, z: number, half: number, owner: number, within: number): { x: number; z: number } | null {
    const { tx, tz } = worldToTile(x, z), spots: { dx: number; dz: number; far: number }[] = [];
    for (let dz = -within; dz <= within; dz++) for (let dx = -within; dx <= within; dx++) {
      if (!ctx.terrain.isSand(tx + dx, tz + dz)) spots.push({ dx, dz, far: dx * dx + dz * dz });
    }
    spots.sort((a, b) => a.far - b.far || a.dz - b.dz || a.dx - b.dx);
    let besideAFoe: { x: number; z: number; far: number } | null = null;
    for (const { dx, dz, far } of spots) {
      if (besideAFoe && Math.sqrt(far) > besideAFoe.far + DETOUR) break;
      let free = true;
      for (let j = -half; free && j <= half; j++) for (let i = -half; free && i <= half; i++) {
        const cx = tx + dx + i, cz = tz + dz + j;
        free = !ctx.terrain.isSand(cx, cz) && !ctx.movement.isBlocked((cx + 0.5) * TILE_SIZE, (cz + 0.5) * TILE_SIZE);
      }
      const to = { x: (tx + dx + 0.5) * TILE_SIZE, z: (tz + dz + 0.5) * TILE_SIZE };
      const most = DETOURS * within * TILE_SIZE;
      if (!free || !ctx.movement.canReach(x, z, to.x, to.z) || ctx.movement.travelDistance(x, z, to.x, to.z, undefined, most) > most) continue;
      if (!this.isHeld(ctx, owner, to)) return to;
      besideAFoe ??= { ...to, far: Math.sqrt(far) };
    }
    return besideAFoe;
  }

  private isHeld(ctx: GameContext, owner: number, { x, z }: { x: number; z: number }): boolean {
    const { nearby, fighters: f } = ctx.combatSystem, count = nearby.units(x, z, KEEPS_OFF, around);
    const isFoe = (eid: number): boolean => f.lives(eid) && f.isFoe(owner, eid) && f.of(eid).guns.length > 0 && f.shownTo(eid, owner)
      && f.gapTo(x, z, eid) < KEEPS_OFF && ctx.combatSystem.sight.sees(owner, Position.x[eid], Position.z[eid], f.onRock[eid] === 1);
    for (let i = 0; i < count; i++) if (isFoe(around[i])) return true;
    return nearby.buildings.some(isFoe);
  }

  private thump(): void {
    for (const thumper of this.thumpers) {
      if (--thumper.ticksLeft % 75 === 0) EventBus.emit('thumper:rhythm', { x: thumper.x, z: thumper.z });
    }
    this.thumpers = this.thumpers.filter(thumper => thumper.ticksLeft > 0);
  }

  private maybeCome(ctx: GameContext): void {
    const crawlers = this.worms.filter(worm => worm.kind === 'crawler').length;
    const haste = this.thumpers.length > 0 ? 20 : 1;
    if (crawlers < GameConstants.MAX_SURFACE_WORMS && simRng.random() * GameConstants.CHANCE_OF_SURFACE_WORM < haste) this.sendCrawler(ctx);
    if (simRng.random() * GameConstants.CHANCE_OF_VERTICAL_WORM < haste) this.sendGreatWorm(ctx);
  }

  private isSand(ctx: GameContext, x: number, z: number): boolean {
    const tile = worldToTile(x, z);
    return ctx.terrain.isSand(tile.tx, tile.tz);
  }

  /** Where wild worms go and eat: sand, but not close to rock. */
  isDeepSand({ terrain }: GameContext, tx: number, tz: number): boolean {
    for (let z = Math.max(0, tz - SHALLOW); z <= Math.min(terrain.getMapHeight() - 1, tz + SHALLOW); z++) {
      for (let x = Math.max(0, tx - SHALLOW); x <= Math.min(terrain.getMapWidth() - 1, tx + SHALLOW); x++) if (!terrain.isSand(x, z)) return false;
    }
    return true;
  }

  private isDeep(ctx: GameContext, x: number, z: number): boolean {
    const tile = worldToTile(x, z);
    return this.isDeepSand(ctx, tile.tx, tile.tz);
  }

  /** A crawler comes up some way from what drew it, or anywhere in the sand. */
  sendCrawler(ctx: GameContext, near?: { x: number; z: number }): boolean {
    const w = ctx.terrain.getMapWidth() * TILE_SIZE, h = ctx.terrain.getMapHeight() * TILE_SIZE;
    const thumper = this.thumpers[0];
    const centre = near ?? thumper;
    for (let attempt = 0; attempt < 40; attempt++) {
      const turn = simRng.random() * Math.PI * 2, far = 24 + simRng.random() * 24;
      const x = centre ? centre.x + Math.cos(turn) * far : simRng.random() * w;
      const z = centre ? centre.z + Math.sin(turn) * far : simRng.random() * h;
      if (x < 4 || z < 4 || x > w - 4 || z > h - 4 || !this.isDeep(ctx, x, z) || (attempt < SHY && this.isCrowded(ctx, x, z))) continue;
      const life = GameConstants.SURFACE_WORM_MIN_LIFE + Math.floor(simRng.random() * (GameConstants.SURFACE_WORM_MAX_LIFE - GameConstants.SURFACE_WORM_MIN_LIFE));
      this.worms.push({ kind: 'crawler', state: 'sign', eid: -1, x, z, life: life + CRAWLER_SIGN, target: -1, toX: x, toZ: z, stirs: CRAWLER_SIGN, eaten: 0, chews: 0, rider: -1 });
      EventBus.emit('worm:sign', { x, z, great: false });
      return true;
    }
    return false;
  }

  private isCrowded(ctx: GameContext, x: number, z: number): boolean {
    const { nearby, fighters: f } = ctx.combatSystem, count = nearby.units(x, z, ALONE, found);
    return found.subarray(0, count).some(eid => !f.flies[eid] && f.lives(eid) && f.of(eid).unit?.tastyToWorms && this.isDeep(ctx, Position.x[eid], Position.z[eid]));
  }

  /** The great worm picks somebody and comes up where he is now. Whoever drives on in time gets away. */
  private sendGreatWorm(ctx: GameContext): void {
    const at = this.thumpers[0] ?? this.juiciest(ctx, null);
    if (at) this.sendGreat(at);
  }

  sendGreat({ x, z }: { x: number; z: number }): void {
    this.worms.push({ kind: 'great', state: 'sign', eid: -1, x, z, life: GREAT_SIGN + RISES + STAYS_UP + SINKS, target: -1, toX: x, toZ: z, stirs: 0, eaten: 0, chews: 0, rider: -1 });
    EventBus.emit('worm:sign', { x, z, great: true });
  }

  /** A mission lets the great worm come up right here, sand or not. It swallows whoever stands there. */
  strike(x: number, z: number): void {
    this.worms.push({ kind: 'great', state: 'sign', eid: -1, x, z, life: RISES + STAYS_UP + SINKS, target: -1, toX: x, toZ: z, stirs: 0, eaten: 0, chews: 0, rider: -1, sent: true });
  }

  /** What draws a worm most: `WormAttraction` of rules.txt, less with the distance. Rock, Makers and Fremen riders are safe. */
  private juiciest(ctx: GameContext, from: { x: number; z: number } | null): { x: number; z: number; eid: number } | null {
    const { fighters: f } = ctx.combatSystem;
    let best = null, most = 0;
    for (const eid of unitQuery(ctx.game.getWorld())) {
      if (!f.lives(eid) || f.flies[eid] || Owner.playerId[eid] === DESERT || this.isSpared(eid)) continue;
      const def = f.of(eid).unit!;
      if (!def.tastyToWorms || def.wormAttraction <= 0) continue;
      const x = Position.x[eid], z = Position.z[eid];
      const far = from ? Math.hypot(x - from.x, z - from.z) : 0;
      if (far > GameConstants.WORM_ATTRACTION_RADIUS * TILE_SIZE || !this.isDeep(ctx, x, z)) continue;
      const moves = MoveTarget.active[eid] === 1 ? 2 : 1;
      const pull = def.wormAttraction * moves * (this.loved.has(Owner.playerId[eid]) ? 4 : 1) / (far + 10) * (from ? 1 : simRng.random());
      if (pull > most) { most = pull; best = { x, z, eid }; }
    }
    return best;
  }

  // --- Three kinds of worms ---

  private crawl(ctx: GameContext, worm: Worm): void {
    worm.life--;
    if (worm.state === 'sinking') { this.sink(ctx, worm); return; }
    const beaten = worm.eid >= 0 && Health.current[worm.eid] < Health.max[worm.eid] * GameConstants.SURFACE_WORM_DISAPPEAR_HEALTH / 100;
    if (worm.state === 'up' && (beaten || worm.life <= 0 || isFull(worm))) { this.dive(ctx, worm); return; }
    if (worm.chews > 0) { worm.chews--; return; }
    if ((this.steps & 7) === 0 || worm.target < 0) this.lookAround(ctx, worm);
    this.glide(ctx, worm);
    if (worm.state === 'sign') {
      if (worm.stirs % 25 === 0) EventBus.emit('worm:stir', { x: worm.x, z: worm.z });
      if (--worm.stirs > 0) return;
      worm.state = 'up';
      worm.eid = this.show(ctx, 'SurfaceWorm', worm, DESERT);
      EventBus.emit('worm:emerge', { x: worm.x, z: worm.z });
      return;
    }
    this.swallow(ctx, worm, MOUTH, DESERT);
  }

  private lookAround(ctx: GameContext, worm: Worm): void {
    const prey = this.juiciest(ctx, worm);
    const thumper = this.thumpers.find(t => Math.hypot(t.x - worm.x, t.z - worm.z) < GameConstants.WORM_ATTRACTION_RADIUS * TILE_SIZE);
    const def = prey && ctx.combatSystem.fighters.of(prey.eid).unit!;
    if (thumper && !(def && def.wormAttraction / (Math.hypot(prey.x - worm.x, prey.z - worm.z) + 10) > THUMPER_CALLS / 100)) {
      worm.target = -1; worm.toX = thumper.x; worm.toZ = thumper.z;
    } else if (prey) {
      worm.target = prey.eid; worm.toX = prey.x; worm.toZ = prey.z;
    } else {
      worm.target = -1;
      if (Math.hypot(worm.toX - worm.x, worm.toZ - worm.z) < 3 || (this.steps % 200) < 8) {
        const turn = simRng.random() * Math.PI * 2;
        worm.toX = worm.x + Math.cos(turn) * 30; worm.toZ = worm.z + Math.sin(turn) * 30;
      }
    }
  }

  /** The rider of a worm drives it up to the rock. */
  private goesOn(ctx: GameContext, { kind }: Worm, x: number, z: number): boolean { return kind === 'ridden' ? this.isSand(ctx, x, z) : this.isDeep(ctx, x, z); }

  /** On through the sand; along the rock where that is in the way. */
  private glide(ctx: GameContext, worm: Worm): boolean {
    const dx = worm.toX - worm.x, dz = worm.toZ - worm.z, far = Math.hypot(dx, dz), speed = worm.kind === 'ridden' ? CARRIES : HUNTS;
    if (far < speed) return false;
    const ahead = Math.atan2(dx, dz);
    for (const turn of [0, 0.5, -0.5, 1.1, -1.1, 1.6, -1.6]) {
      const heading = ahead + turn, sin = Math.sin(heading), cos = Math.cos(heading);
      if (!this.goesOn(ctx, worm, worm.x + sin * 2, worm.z + cos * 2)) continue;
      worm.x += sin * speed;
      worm.z += cos * speed;
      if (worm.eid >= 0) this.place(ctx, worm, heading);
      return true;
    }
    return false;
  }

  private place(ctx: GameContext, worm: Worm, heading: number): void {
    Position.x[worm.eid] = worm.x;
    Position.z[worm.eid] = worm.z;
    Position.y[worm.eid] = ctx.terrain.getHeightAt(worm.x, worm.z);
    Rotation.y[worm.eid] = stepAngle(Rotation.y[worm.eid], heading, 0.12);
  }

  private rise(ctx: GameContext, worm: Worm): void {
    worm.life--;
    const upAt = STAYS_UP + SINKS + RISES;
    if (worm.state === 'sign' && worm.life <= upAt) {
      worm.state = 'up';
      worm.eid = this.show(ctx, 'BigWorm', worm, DESERT);
      EventBus.emit('worm:emerge', { x: worm.x, z: worm.z });
    }
    if (worm.state !== 'up') return;
    if (worm.chews > 0) worm.chews--;
    else if (worm.sent ? worm.life > STAYS_UP + SINKS : worm.life > SINKS) this.swallow(ctx, worm, worm.sent ? SENT_MOUTH : GREAT_MOUTH, DESERT);
    // Comes out of the sand, stands, and goes back
    const out = Math.min(1, (upAt - worm.life) / RISES, worm.life / SINKS);
    Position.y[worm.eid] = ctx.terrain.getHeightAt(worm.x, worm.z) - (1 - out) * 14;
    if (worm.life <= 0) this.remove(ctx, worm);
  }

  // --- The rider ---

  isRidden(eid: number): boolean { return this.worms.some(worm => worm.kind === 'ridden' && worm.eid === eid); }

  /** The worm that a Fedaykin called takes him on its back. It belongs to his side and goes where it is sent. */
  mount(ctx: GameContext, rider: number): number {
    const x = Position.x[rider], z = Position.z[rider], owner = Owner.playerId[rider];
    const worm: Worm = { kind: 'ridden', state: 'up', eid: -1, x, z, life: GameConstants.WORM_RIDER_LIFESPAN, target: -1, toX: x, toZ: z, stirs: 0, eaten: 0, chews: 0, rider };
    worm.eid = this.show(ctx, 'SurfaceWorm', worm, owner);
    this.worms.push(worm);
    this.seat(ctx, worm);
    MoveTarget.active[rider] = 0;
    EventBus.emit('worm:emerge', { x, z });
    EventBus.emit('worm:mounted', { worm: worm.eid, rider, owner });
    return worm.eid;
  }

  private carry(ctx: GameContext, worm: Worm): void {
    worm.life--;
    const beaten = Health.current[worm.eid] < Health.max[worm.eid] * GameConstants.SURFACE_WORM_DISAPPEAR_HEALTH / 100;
    if (worm.life <= 0 || beaten) { this.dismount(ctx, worm.eid); return; }
    const chased = ctx.combatSystem.targetOf(worm.eid);
    if (chased >= 0 && !ctx.combatSystem.fighters.building[chased]) { worm.toX = Position.x[chased]; worm.toZ = Position.z[chased]; }
    else if (MoveTarget.active[worm.eid] === 1) { worm.toX = MoveTarget.x[worm.eid]; worm.toZ = MoveTarget.z[worm.eid]; }
    else { worm.toX = worm.x; worm.toZ = worm.z; }
    if (!this.glide(ctx, worm) && chased < 0) MoveTarget.active[worm.eid] = 0;
    this.swallow(ctx, worm, MOUTH, Owner.playerId[worm.eid]);
    this.seat(ctx, worm);
  }

  /** The rider stands on the worm's back and goes where it goes. */
  private seat(ctx: GameContext, { rider, eid, x, z }: Worm): void {
    if (rider < 0 || Health.current[rider] <= 0) return;
    const { aboard, hidden } = ctx.combatSystem.fighters;
    if (!aboard[rider]) { aboard[rider] = 1; hidden[rider] = 0; removeComponent(ctx.game.getWorld(), Velocity, rider); }
    Position.x[rider] = x;
    Position.z[rider] = z;
    Position.y[rider] = ctx.terrain.getHeightAt(x, z) + BACK;
    Rotation.y[rider] = Rotation.y[eid];
  }

  /** The rider steps off, and the worm goes back into the sand. */
  dismount(ctx: GameContext, wormEid: number): void {
    const worm = this.worms.find(w => w.eid === wormEid && w.kind === 'ridden');
    if (!worm) return;
    if (Health.current[worm.rider] > 0) {
      ctx.combatSystem.fighters.aboard[worm.rider] = 0;
      addComponent(ctx.game.getWorld(), Velocity, worm.rider);
      Velocity.x[worm.rider] = Velocity.z[worm.rider] = MoveTarget.active[worm.rider] = 0;
      Position.y[worm.rider] = ctx.terrain.getHeightAt(worm.x, worm.z) + 0.1;
      EventBus.emit('worm:dismounted', { worm: worm.eid, rider: worm.rider, owner: Owner.playerId[worm.rider] });
    }
    worm.rider = -1;
    this.dive(ctx, worm);
  }

  // --- Coming and going ---

  /** No worm is left on the map. */
  sendAway(ctx: GameContext): void {
    for (const worm of [...this.worms]) {
      if (worm.kind === 'ridden') this.dismount(ctx, worm.eid);
      this.remove(ctx, worm);
    }
  }

  /** A script or a superweapon killed it. */
  private lose(ctx: GameContext, worm: Worm): void {
    if (worm.kind === 'ridden') this.dismount(ctx, worm.eid);
    this.leaveSight(ctx, worm.eid);
    this.worms.splice(this.worms.indexOf(worm), 1);
  }

  private show(ctx: GameContext, type: string, at: { x: number; z: number }, owner: number): number {
    const world = ctx.game.getWorld();
    const eid = ctx.spawnUnit(world, type, owner, at.x, at.z);
    // It goes through the sand by its own rules, below the others
    removeComponent(world, Velocity, eid);
    if (owner === DESERT) {
      removeComponent(world, UnitType, eid);
      ctx.combatSystem.nearby.wild.push(eid);
    }
    return eid;
  }

  /** A wild worm takes one and chews; the one that a Fedaykin rides and the one that a mission sends are never full. */
  private swallow(ctx: GameContext, worm: Worm, reach: number, rider: number): void {
    const { nearby, fighters: f, damage } = ctx.combatSystem;
    const count = nearby.units(worm.x, worm.z, reach + 2, found), prey: { eid: number; far: number }[] = [];
    for (let i = 0; i < count; i++) {
      const eid = found[i];
      if (eid === worm.eid || f.flies[eid] || !f.lives(eid) || f.isFriend(rider, eid) || (!worm.sent && !f.of(eid).unit!.tastyToWorms)) continue;
      if (hunts(worm) && !worm.sent && this.isSpared(eid)) continue;
      const far = Math.hypot(Position.x[eid] - worm.x, Position.z[eid] - worm.z);
      if (far <= reach + Body.radius[eid] * 0.4 && (worm.sent || this.goesOn(ctx, worm, Position.x[eid], Position.z[eid]))) prey.push({ eid, far });
    }
    prey.sort((a, b) => a.far - b.far || a.eid - b.eid);
    for (const { eid } of prey) {
      if (!worm.sent && isFull(worm)) return;
      const isMan = f.infantry[eid] === 1;
      EventBus.emit('worm:eat', { entityId: eid, x: worm.x, z: worm.z, ownerId: Owner.playerId[eid] });
      damage.take(eid, Infinity, worm.kind === 'ridden' ? { eid: -1, owner: Owner.playerId[worm.eid] } : NOBODY, 'swallowed');
      worm.eaten += isMan ? 1 : 2;
      if (worm.kind === 'ridden' || worm.sent) continue;
      worm.chews = isMan ? CHEWS_MAN : worm.kind === 'great' ? GREAT_CHEWS_VEHICLE : CHEWS_VEHICLE;
      return;
    }
  }

  private dive(ctx: GameContext, worm: Worm): void {
    EventBus.emit('worm:submerge', { x: worm.x, z: worm.z });
    worm.kind = 'crawler';
    worm.state = 'sinking';
    worm.life = SINKS;
    if (worm.eid >= 0) this.leaveSight(ctx, worm.eid);
  }

  private leaveSight(ctx: GameContext, eid: number): void {
    const { wild } = ctx.combatSystem.nearby;
    if (wild.includes(eid)) wild.splice(wild.indexOf(eid), 1);
    ctx.combatSystem.unregisterUnit(eid);
    Owner.playerId[eid] = DESERT;
  }

  private sink(ctx: GameContext, worm: Worm): void {
    if (worm.eid >= 0) Position.y[worm.eid] = ctx.terrain.getHeightAt(worm.x, worm.z) - (1 - worm.life / SINKS) * 4;
    if (worm.life <= 0) this.remove(ctx, worm);
  }

  private remove(ctx: GameContext, worm: Worm): void {
    this.worms.splice(this.worms.indexOf(worm), 1);
    if (worm.eid < 0) return;
    this.leaveSight(ctx, worm.eid);
    Health.current[worm.eid] = 0;
    addComponent(ctx.game.getWorld(), UnitType, worm.eid);
    EventBus.emit('unit:died', { entityId: worm.eid, killerEntity: -1, silent: true });
  }

  // --- Saved games ---
}
const found = new Int32Array(256), around = new Int32Array(256);
