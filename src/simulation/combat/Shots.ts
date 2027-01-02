import { Owner, Position, Rotation } from '../../core/ECS';
import { EventBus } from '../../core/EventBus';
import { GameConstants } from '../../utils/Constants';
import { MODEL_SCALE } from '../../utils/MathUtils';
import type { SpatialTerrain } from './Terrain';
import { Flight, streamWidth, type Gun } from './Arsenal';
import { Damage, type Culprit } from './Damage';
import type { Fighters } from './Fighters';
import type { Nearby } from './Nearby';

const MOST = 4096;
/** Steps between two bites of gas that stays where its jet ended. */
const GAS_BITES = 10;
/** A straight shell hits what stands this near to where it comes down. */
const TOUCH = 0.75;

/** Steps from the gun to what stands so far away; for what does not fly along a line to there, as if it did. */
export function flightTime(gun: Gun, far: number): number {
  if (gun.flight === Flight.Instant) return 0;
  // Thrown at 45 degrees: far = speed² / gravity
  if (gun.flight === Flight.Arc) return Math.max(4, Math.round(Math.sqrt(2 * far / (GameConstants.BULLET_GRAVITY * MODEL_SCALE))));
  return Math.max(1, Math.round(far / gun.speed));
}

const f32 = () => new Float32Array(MOST);
const i32 = () => new Int32Array(MOST);

/** All that flies: shells, rockets, flames. The pictures are drawn from these numbers. */
export class Shots {
  static readonly transient = ['terrain', 'found', 'aim', 'by', 'fireEvent', 'impactEvent'];

  count = 0;
  readonly gun: Gun[] = [];
  /** Every shot has a number of its own; its place in these lists changes when another one is over. */
  readonly serial = i32();
  private fired = 0;
  readonly x = f32(); readonly y = f32(); readonly z = f32();
  /** Step of one simulation step. */
  readonly vx = f32(); readonly vz = f32();
  readonly fromX = f32(); readonly fromY = f32(); readonly fromZ = f32();
  readonly toX = f32(); readonly toY = f32(); readonly toZ = f32();
  readonly age = i32();
  readonly life = i32();
  readonly owner = i32();
  private shooter = i32();
  private shooterSerial = i32();
  readonly target = i32();
  private targetSerial = i32();
  private strength = f32();
  private expected = f32();
  private sparesOwn = new Uint8Array(MOST);
  private found = new Int32Array(1024);
  private aim = { x: 0, z: 0 };
  private by: Required<Culprit> = { eid: -1, owner: 0, sparesOwn: false };
  private fireEvent = {
    attackerX: 0, attackerZ: 0, targetX: 0, targetZ: 0, weaponType: '', attackerEntity: 0, targetEntity: 0,
    impactType: 0, impactDamage: 0, instant: false,
  };
  private impactEvent = { x: 0, y: 0, z: 0, owner: 0, impactType: 0, damage: 0, weaponType: '' };

  constructor(private fighters: Fighters, private nearby: Nearby, private damage: Damage, private terrain: SpatialTerrain) {}

  /** Fire at a body (`target` >= 0) or at a place. */
  fire(gun: Gun, shooter: number, target: number, x: number, z: number, strength: number): void {
    const f = this.fighters;
    const sx = Position.x[shooter], sz = Position.z[shooter];
    if (target >= 0) {
      Damage.aimAt(f, target, sx, sz, this.aim);
      x = this.aim.x; z = this.aim.z;
    }
    const e = this.fireEvent;
    e.attackerX = sx; e.attackerZ = sz; e.targetX = x; e.targetZ = z;
    e.weaponType = gun.bullet.name; e.attackerEntity = shooter; e.targetEntity = target;
    e.impactType = gun.impact; e.impactDamage = gun.damage; e.instant = gun.flight === Flight.Instant;
    EventBus.emit('combat:fire', e);
    if (target >= 0) EventBus.emit('unit:attacked', { attackerEid: shooter, targetEid: target });

    this.by.eid = shooter; this.by.owner = Owner.playerId[shooter]; this.by.sparesOwn = target >= 0 && (f.building[target] === 1 || f.of(target).unit?.worm === true);
    if (gun.flight === Flight.Instant) {
      if (gun.blast > 0) this.damage.blast(gun, x, z, target >= 0 && f.flies[target] === 1, this.by, strength);
      else if (target >= 0) this.damage.hit(gun, target, this.by, strength);
      return;
    }
    if (this.count === MOST) return;

    const i = this.count++;
    this.gun[i] = gun;
    this.serial[i] = ++this.fired;
    const dx = x - sx, dz = z - sz, far = Math.max(0.01, Math.sqrt(dx * dx + dz * dz));
    this.x[i] = this.fromX[i] = sx; this.z[i] = this.fromZ[i] = sz;
    this.y[i] = this.fromY[i] = Position.y[shooter] + 1;
    this.toX[i] = x; this.toZ[i] = z;
    this.toY[i] = (target >= 0 ? Position.y[target] : this.terrain.height(x, z)) + 0.5;
    let speed = gun.speed, life = flightTime(gun, far);
    if (gun.flight === Flight.Arc) speed = far / life; else if (gun.flight === Flight.Stream) {
      life = Math.max(2, Math.round((Math.max(gun.range, far) + 1) / speed));
    } else if (gun.flight === Flight.Homing) {
      life = Math.round((gun.range * 2 + 8) / speed);
    }
    this.vx[i] = dx / far * speed; this.vz[i] = dz / far * speed;
    if (gun.flight === Flight.Homing && gun.turns === false && gun.bullet.homingDelay > 0) {
      this.vx[i] = Math.sin(Rotation.y[shooter]) * speed; this.vz[i] = Math.cos(Rotation.y[shooter]) * speed;
    }
    this.age[i] = 0; this.life[i] = life;
    this.owner[i] = this.by.owner;
    this.sparesOwn[i] = this.by.sparesOwn ? 1 : 0;
    this.shooter[i] = shooter; this.shooterSerial[i] = f.serial[shooter];
    this.target[i] = target; this.targetSerial[i] = target >= 0 ? f.serial[target] : 0;
    this.strength[i] = strength;
    this.expected[i] = 0;
    if (target >= 0 && gun.flight !== Flight.Stream) {
      this.expected[i] = gun.damage * strength * this.damage.share(gun, target);
      f.incoming[target] += this.expected[i];
    }
  }

  update(): void {
    for (let i = this.count - 1; i >= 0; i--) if (this.advance(i)) this.remove(i);
  }

  /** True when the shot is over. */
  private advance(i: number): boolean {
    const f = this.fighters, gun = this.gun[i];
    const shooter = this.shooter[i];
    this.by.eid = f.serial[shooter] === this.shooterSerial[i] && f.lives(shooter) ? shooter : -1;
    this.by.owner = this.owner[i];
    this.by.sparesOwn = this.sparesOwn[i] === 1;
    let target = this.target[i];
    if (target >= 0 && (f.serial[target] !== this.targetSerial[i] || !f.lives(target))) target = this.target[i] = -1;
    this.age[i]++;
    if (gun.flight === Flight.Stream) return this.flow(i, gun);

    if (gun.flight === Flight.Homing) {
      if (target >= 0) {
        Damage.aimAt(f, target, this.x[i], this.z[i], this.aim);
        this.toX[i] = this.aim.x; this.toZ[i] = this.aim.z; this.toY[i] = Position.y[target] + 0.5;
      }
      const dx = this.toX[i] - this.x[i], dz = this.toZ[i] - this.z[i], far = Math.sqrt(dx * dx + dz * dz);
      if (far <= gun.speed + 0.5 || this.age[i] >= this.life[i]) {
        this.x[i] = this.toX[i]; this.y[i] = this.toY[i]; this.z[i] = this.toZ[i];
        this.land(i, target);
        return true;
      }
      if (this.age[i] > gun.bullet.homingDelay) this.steer(i, dx, dz, far, gun);
      this.y[i] += (this.toY[i] - this.y[i]) * Math.min(1, gun.speed / far);
    } else {
      const t = this.age[i] / this.life[i];
      this.y[i] = this.fromY[i] + (this.toY[i] - this.fromY[i]) * t;
      if (gun.flight === Flight.Arc) {
        const far = Math.hypot(this.toX[i] - this.fromX[i], this.toZ[i] - this.fromZ[i]);
        this.y[i] += far * t * (1 - t);
      }
    }
    this.x[i] += this.vx[i];
    this.z[i] += this.vz[i];
    if (this.age[i] < this.life[i]) return false;
    if (gun.flight !== Flight.Homing) this.land(i, target);
    return true;
  }

  /** Through everybody to the end of its range. Gas stays there for `LingerDuration` steps with `LingerDamage` percent of its strength. */
  private flow(i: number, gun: Gun): boolean {
    const over = this.age[i] - this.life[i], { lingerDuration, lingerDamage } = gun.bullet;
    if (over <= 0) {
      this.x[i] += this.vx[i];
      this.z[i] += this.vz[i];
      this.y[i] = this.fromY[i] + (this.toY[i] - this.fromY[i]) * this.age[i] / this.life[i];
      this.sweep(i, this.strength[i]);
    } else if (over === 1) this.vx[i] = this.vz[i] = 0;
    else if (over % GAS_BITES === 0) this.sweep(i, this.strength[i] * GAS_BITES * lingerDamage / 100);
    return over >= lingerDuration;
  }

  private steer(i: number, dx: number, dz: number, far: number, gun: Gun): void {
    const now = Math.atan2(this.vx[i], this.vz[i]);
    let turn = Math.atan2(dx, dz) - now;
    if (turn > Math.PI) turn -= 2 * Math.PI; else if (turn < -Math.PI) turn += 2 * Math.PI;
    // Near its target it turns as sharply as it must, or it would circle around it
    const most = far < 4 ? Math.PI : gun.steer;
    const angle = now + Math.max(-most, Math.min(most, turn));
    this.vx[i] = Math.sin(angle) * gun.speed;
    this.vz[i] = Math.cos(angle) * gun.speed;
  }

  private land(i: number, target: number): void {
    const f = this.fighters, gun = this.gun[i], x = this.x[i], z = this.z[i];
    const e = this.impactEvent;
    e.x = x; e.y = this.y[i]; e.z = z; e.owner = this.owner[i];
    e.impactType = gun.impact; e.damage = gun.damage; e.weaponType = gun.bullet.name;
    EventBus.emit('combat:impact', e);
    const inAir = target >= 0 && f.flies[target] === 1;
    if (gun.blast > 0) {
      this.damage.blast(gun, x, z, inAir, this.by, this.strength[i]);
      return;
    }
    const victim = target >= 0 && (gun.flight === Flight.Homing || f.gapTo(x, z, target) <= TOUCH) ? target : this.standingAt(x, z, gun, i);
    if (victim >= 0) this.damage.hit(gun, victim, this.by, this.strength[i]);
  }

  /** The enemy whose body a shell meets where it comes down. */
  private standingAt(x: number, z: number, gun: Gun, i: number): number {
    const f = this.fighters;
    if (!gun.hitsGround) return -1;
    let best = -1, near = TOUCH;
    const count = this.nearby.units(x, z, 3, this.found);
    for (let k = 0; k < count; k++) {
      const eid = this.found[k];
      if (f.flies[eid] || !f.isFoe(this.owner[i], eid)) continue;
      const gap = f.gapTo(x, z, eid);
      if (gap <= near && f.lives(eid)) { near = gap; best = eid; }
    }
    if (best < 0) for (const eid of this.nearby.buildings) {
      if (f.isFoe(this.owner[i], eid) && f.gapTo(x, z, eid) <= 0.2 && f.lives(eid)) return eid;
    }
    return best;
  }

  /** A jet hurts whoever is in it in each step, as in the original, so one behind the other gets it too. */
  private sweep(i: number, strength: number): void {
    const f = this.fighters, gun = this.gun[i], width = streamWidth(gun), x = this.x[i], z = this.z[i];
    const count = this.nearby.units(x, z, width + 3, this.found);
    for (let k = 0; k < count; k++) {
      const eid = this.found[k];
      if (eid !== this.shooter[i] && f.flies[eid] === 0 && f.lives(eid) && this.damage.blastGap(x, z, eid) < width) this.sear(i, gun, eid, strength);
    }
    for (const eid of this.nearby.buildings) if (f.gapTo(x, z, eid) < width) this.sear(i, gun, eid, strength);
  }

  private sear(i: number, gun: Gun, eid: number, strength: number): void {
    const share = this.damage.sideOf(gun, eid, this.by);
    if (share > 0) this.damage.hit(gun, eid, this.by, strength * share);
  }

  private remove(i: number): void {
    const f = this.fighters;
    if (this.expected[i] > 0) {
      const target = this.target[i];
      if (target >= 0) f.incoming[target] = Math.max(0, f.incoming[target] - this.expected[i]);
    }
    const last = --this.count;
    if (i !== last) {
      this.gun[i] = this.gun[last];
      for (const list of this.columns) list[i] = list[last];
    }
    this.gun.length = this.count;
  }

  private columns: (Float32Array | Int32Array | Uint8Array)[] = [
    this.serial, this.x, this.y, this.z, this.vx, this.vz, this.fromX, this.fromY, this.fromZ, this.toX, this.toY, this.toZ,
    this.age, this.life, this.owner, this.shooter, this.shooterSerial, this.target, this.targetSerial, this.strength, this.expected, this.sparesOwn,
  ];
}
