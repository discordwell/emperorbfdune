import * as THREE from 'three';
import type { Ground, Rules } from '../../core/GameContext';
import { Health, Owner, Position, Rotation } from '../../core/ECS';
import { portOf } from '../../simulation/Doors';
import type { Ship } from '../../simulation/Starport';
import type { Effects } from '../Effects';
import type { FogOfWar } from '../FogOfWar';
import { loadModel, type OriginalModel } from '../original/OriginalModel';
import { Performer } from '../Performer';
import { Figure } from '../Stage';
import type { Dust } from './Dust';

/** In steps: coming from behind the starport, the last of it straight down, and away until it is out of sight */
const COMES = 290, SINKS = 90, LEAVES = 300;
/** How long the model moves while it sets down and while it lifts off */
const TOUCHES = 20;
/** In world units: how high it hovers over the pad, how far away it begins, how high the pad is, and how near the ground it stirs the dust */
const HIGH = 21, FAR = 170, PAD = 0.3, STIRS = 13;
const MODEL = 'G_Frigate_H0.xbf';

/** Places and turns are seen from the pad: its gates look towards +z. */
interface Flight {
  owner: number; port: number; pad: THREE.Vector3; front: number; side: number;
  figure: Figure; performer: Performer; at: THREE.Vector3; before: THREE.Matrix4; now: THREE.Matrix4;
  turn: number; bank: number; speed: number;
  /** Steps since it left the pad */
  away: number;
}

const ease = THREE.MathUtils.smootherstep;
const euler = new THREE.Euler(), place = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

/** The ships of the Guild that bring what was bought at the starport: out of the sky behind it, down on the pad, and away again. */
export class GuildShips {
  private readonly flights = new Map<Ship, Flight>();
  private model: OriginalModel | null = null;

  constructor(private readonly ctx: Rules & Ground, private readonly effects: Effects, private readonly dust: Dust, private readonly fog: FogOfWar) {}

  async load(): Promise<void> {
    this.model = await loadModel(MODEL);
    if (this.model) await this.ctx.scene.prepareModel(this.model);
  }

  tick(): void {
    const coming = new Set<Ship>();
    for (let owner = 0; owner < this.ctx.totalPlayers; owner++) for (const ship of this.ctx.productionSystem.getShips(owner)) {
      if (ship.ticksLeft > COMES) continue;
      coming.add(ship);
      if (!this.flights.has(ship)) this.begin(ship, owner);
    }
    for (const [ship, flight] of this.flights) {
      flight.figure.visible = flight.owner === 0 || this.fog.sees(flight.pad.x, flight.pad.z);
      const hasPort = Health.current[flight.port] > 0 && Owner.playerId[flight.port] === flight.owner;
      if (hasPort && coming.has(ship) && flight.away === 0) this.come(flight, Math.max(0, ship.ticksLeft));
      else this.leave(flight);
      if (flight.away < LEAVES) continue;
      flight.performer.end();
      this.ctx.scene.stage.remove(flight.figure);
      this.flights.delete(ship);
    }
  }

  private begin(ship: Ship, owner: number): void {
    const port = portOf(this.ctx, owner)?.eid;
    if (!this.model || port === undefined) return;
    const figure = new Figure(this.model), performer = new Performer(figure, this.effects.particles);
    figure.aboveShroud = true;
    // A building's door looks towards -z
    const flight: Flight = {
      owner, port, pad: new THREE.Vector3(Position.x[port], Position.y[port] + PAD, Position.z[port]), front: Rotation.y[port] + Math.PI,
      side: Position.x[port] > this.ctx.terrain.getMapWidth() ? -1 : 1,
      figure, performer, at: new THREE.Vector3(), before: new THREE.Matrix4(), now: new THREE.Matrix4(), turn: 0, bank: 0, speed: 0, away: 0,
    };
    performer.onSound = sound => { if (figure.visible) { place.setFromMatrixPosition(flight.now); this.effects.onSound?.(sound, place.x, place.z); } };
    this.come(flight, Math.max(0, ship.ticksLeft));
    flight.before.copy(flight.now);
    this.ctx.scene.stage.add(figure);
    this.flights.set(ship, flight);
  }

  /** Where it is so many steps before it touches the pad. */
  private come(flight: Flight, left: number): void {
    const way = Math.max(0, left - SINKS * 0.7) / (COMES - SINKS * 0.7), down = 1 - Math.min(1, left / SINKS);
    flight.at.set(flight.side * FAR * 0.25 * way ** 2.2, HIGH * (1 - ease(down, 0, 1)) + 26 * way ** 2, -FAR * way ** 1.7);
    flight.turn = -flight.side * 0.35 * way;
    // Its nose comes up while it slows down
    this.put(flight, left > 0 ? -0.1 * Math.sin(Math.PI * Math.min(1, way * 2.5)) : 0);
    this.move(flight, left > SINKS + 40 ? 'Fly' : left > SINKS + 30 ? 'FlyToHover' : left > TOUCHES ? 'Hover' : left > 0 ? 'Land' : 'Stationary');
  }

  /** Straight up, then off in a long curve. */
  private leave(flight: Flight): void {
    const t = ++flight.away, { at, side } = flight, off = ease(t, 45, 130), turn = side * 0.021 * ease(t, 50, 90) * (1 - ease(t, 165, 210));
    flight.turn += turn;
    flight.bank += (-turn * 14 - flight.bank) * 0.06;
    flight.speed += 0.011 * off;
    at.x += Math.sin(flight.turn) * flight.speed;
    at.z += Math.cos(flight.turn) * flight.speed;
    at.y += 0.34 * ease(t, 6, 60) * (1 - 0.6 * ease(t, 70, 120)) + 0.3 * ease(t, 170, 260);
    this.put(flight, 0.08 * off * (1 - ease(t, 150, 260)));
    this.move(flight, t <= TOUCHES ? 'Takeoff' : t < 50 ? 'Hover' : t < 60 ? 'HoverToFly' : 'Fly');
  }

  private put(flight: Flight, nose: number): void {
    flight.before.copy(flight.now);
    place.copy(flight.at).applyAxisAngle(UP, flight.front).add(flight.pad);
    flight.now.makeRotationFromEuler(euler.set(nose, flight.front + flight.turn, flight.bank, 'YXZ')).setPosition(place);
  }

  private move({ performer, figure, at, now }: Flight, name: string): void {
    performer.play(figure.model.clip(name, 'Hover'), { loop: name === 'Fly' || name === 'Hover' || name === 'Stationary' });
    performer.tick(figure.visible);
    if (!figure.visible || at.y > STIRS || name === 'Stationary') return;
    const near = 1 - at.y / STIRS;
    place.setFromMatrixPosition(now);
    if (Math.random() < 0.35 + near * 0.65) this.dust.round(place.x, place.z, 17 + 5 * near, 10 + 5 * near, 1 + Math.round(near * 4), 0.9 + near * 0.5);
  }

  frame(alpha: number): void {
    for (const { figure, performer, before, now } of this.flights.values()) {
      for (let i = 0; i < 16; i++) figure.place.elements[i] = before.elements[i] + (now.elements[i] - before.elements[i]) * alpha;
      performer.show(alpha);
    }
  }
}
