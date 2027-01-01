import * as THREE from 'three';
import type { Superweapon } from '../../simulation/SuperweaponSystem';
import type { Effects } from '../Effects';
import type { SceneManager } from '../SceneManager';
import { Stain, type Marks } from './Marks';
import { own } from './Shapes';
import type { Wounds } from './Wounds';

/** The weapons of the palaces: Death Hand, Hawk Strike and Chaos Lightning, from the palace to the place they strike. */
/** The frame of its timeline at which the eagle has come down. */
const EAGLE_STRIKES = 80;
const UP = new THREE.Vector3(0, 1, 0);
const EXHAUST = own({ mode: 'any', life: 34, lifeMore: 20, speed: 0.4, speedMore: 0.5, size: 17, color: [255, 235, 215], alpha: 210, texture: '!@%Bru', pictures: 21, grow: 1.025, growAfter: 0 });
const exhaust = new THREE.Matrix4();
const turn = new THREE.Quaternion(), way = new THREE.Vector3(), here = new THREE.Vector3();

export class Palace {
  constructor(
    private readonly scene: SceneManager, private readonly effects: Effects, private readonly marks: Marks, private readonly wounds: Wounds,
    private readonly ground: (x: number, z: number) => number,
  ) {}

  /** What is seen until it strikes, in so many ticks. from: the palace, if it is known. */
  fire(type: Superweapon, x: number, z: number, from: { x: number; z: number } | null, ticks: number): void {
    const y = this.ground(x, z), rotation = this.scene.getCameraRotation();
    if (type === 'DeathHand') {
      if (from) this.missile(new THREE.Vector3(from.x, this.ground(from.x, from.z) + 5, from.z), age => way.set(0.12, 1, 0.05).multiplyScalar(age * 0.055), 30, null);
      const top = new THREE.Vector3(x - 26, y + 70, z - 14), end = new THREE.Vector3(x, y, z);
      this.missile(top, age => way.subVectors(end, top).multiplyScalar((0.55 + 0.9 * age / ticks) / ticks), ticks, end);
    } else if (type === 'HawkStrike') {
      if (from) this.effects.playArt('ATPalaceBeam', from.x, this.ground(from.x, from.z) + 5, from.z);
      const eagle = this.effects.playArt('ATHawk', x, y, z, {
        rotation, move: (_, age) => { if (age === 1 && eagle?.performer) eagle.performer.time = EAGLE_STRIKES - ticks; return !eagle?.performer?.isOver; },
      });
    } else {
      if (from) this.effects.playArt('ORPalaceLightning', from.x, this.ground(from.x, from.z) + 4, from.z);
      this.effects.playArt('ORLightning', x, y, z, { rotation });
    }
  }

  /** The blow. */
  strike(type: Superweapon, x: number, z: number): void {
    const y = this.ground(x, z);
    if (type === 'DeathHand') {
      this.effects.playArt('DHBigExplosion', x, y + 0.5, z, { rotation: this.scene.getCameraRotation() });
      this.effects.flash(x, y + 5, z, '#ffd090', 40, 26);
      this.wounds.debris('DebrisLarge', here.set(x, y + 1, z), 12, { force: 1.2, spread: 5 });
      this.marks.lay(Stain.Burnt, x, z, 20, { turn: Math.random() * 6, seconds: 200 });
      this.craters(x, z, 16, 9, 100);
      for (let i = 0; i < 9; i++) { const angle = Math.random() * Math.PI * 2, out = Math.random() * 6; this.wounds.smoulder(x + Math.cos(angle) * out, z + Math.sin(angle) * out, 1.3, 200 + i * 20); }
      this.ring(x, z, 9, 40);
      this.scene.shake(1.6);
    } else if (type === 'HawkStrike') {
      this.scene.shake(0.9);
      this.effects.flash(x, y + 4, z, '#7060ff', 36, 30);
      this.ring(x, z, 8, 34);
    } else {
      this.scene.shake(0.8);
      this.craters(x, z, 9, 7, 80);
      this.effects.flash(x, y + 4, z, '#90b0ff', 34, 26);
    }
  }

  private craters(x: number, z: number, count: number, width: number, damage: number): void {
    for (let i = 0; i < count; i++) { const angle = Math.random() * Math.PI * 2, out = Math.random() * width; this.wounds.crater(x + Math.cos(angle) * out, z + Math.sin(angle) * out, damage); }
  }

  /** The ground leaps up all round. */
  private ring(x: number, z: number, width: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2, out = width * (0.45 + Math.random() * 0.65), px = x + Math.cos(angle) * out, pz = z + Math.sin(angle) * out;
      this.wounds.puff(here.set(px, this.ground(px, pz) + 0.4, pz), 1.4 + Math.random() * 1.6);
    }
  }

  private missile(from: THREE.Vector3, speed: (age: number) => THREE.Vector3, ticks: number, end: THREE.Vector3 | null): void {
    const at = from.clone();
    this.effects.play('HK_Deathhand_H0', from.x, from.y, from.z, {
      loop: true, clip: 'Move',
      move: (place, age) => {
        const step = speed(age);
        at.add(step);
        // Its nose is up in the model.
        for (let i = 0; i < 6; i++) this.effects.particles.burst(EXHAUST, exhaust.makeTranslation(at.x - step.x * i / 6, at.y - step.y * i / 6, at.z - step.z * i / 6));
        place.makeRotationFromQuaternion(turn.setFromUnitVectors(UP, step.normalize())).setPosition(at);
        return age < ticks && !(end && at.y <= end.y);
      },
    });
    this.effects.flash(from.x, from.y, from.z, '#ffb060', 16, 16);
  }
}
