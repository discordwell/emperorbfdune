import * as THREE from 'three';
import type { LightSpec } from './original/FxData';
import { MODEL_SCALE } from './original/OriginalModel';
import type { Performer } from './Performer';
import { MAX_LIGHTS, type PointGlow } from './Surroundings';

/** At its range a light has this share of its strength. */
const LAST = 0.03;
/** Of two lights that are as near to each other as this share of their range only the larger one counts. */
const SAME_PLACE = 0.12;
/** So many of the strongest are looked at closely. */
const CLOSER = MAX_LIGHTS * 4;

interface Lamp {
  /** About where it is, and for a flash exactly */
  x: number; y: number; z: number;
  weight: number;
  color: { r: number; g: number; b: number };
  /** For a flash how it swells and goes out, and its age after the last step; else it is the lamp of a model. */
  glow: Glow | null;
  age: number;
  light: LightSpec | null;
  performer: Performer | null;
  node: number;
}

/** A light that swells to its range and goes out again, in so many steps. `dims`: keeps it from being many times too bright near by. */
export interface Glow { range: number; swells: number; shrinks: number; dims?: number }
const rangeAt = ({ range, swells, shrinks }: Glow, age: number): number => range * (age < swells ? age / swells : 1 - (age - swells) / shrinks);

/** In a large battle there are hundreds of lights, and the shaders take a few. Which ones is settled once after each step; for a picture only those are looked up. */
export class Lamps {
  /** Used again and again */
  private readonly lamps: Lamp[] = [];
  private count = 0;
  private middle = new THREE.Vector3();
  private readonly best: Lamp[] = [];
  private chosen: Lamp[] = [];
  private readonly glows: PointGlow[] = Array.from({ length: MAX_LIGHTS }, () => ({ position: new THREE.Vector3(), color: new THREE.Color(), range: 0, fade: new THREE.Vector3() }));

  begin(middle: THREE.Vector3): void {
    this.count = 0;
    this.middle.copy(middle);
  }

  private next(x: number, y: number, z: number, range: number): Lamp {
    const lamp = this.lamps[this.count++] ??= { x: 0, y: 0, z: 0, weight: 0, color: { r: 0, g: 0, b: 0 }, glow: null, age: 0, light: null, performer: null, node: 0 };
    lamp.x = x; lamp.y = y; lamp.z = z;
    lamp.weight = range / (20 + Math.hypot(x - this.middle.x, y - this.middle.y, z - this.middle.z));
    return lamp;
  }

  /** A flash, so many steps old. `weighs`: the age at which it is compared with the others */
  add(x: number, y: number, z: number, glow: Glow, age: number, weighs: number, color: THREE.Color): void {
    const lamp = this.next(x, y, z, rangeAt(glow, weighs));
    lamp.glow = glow;
    lamp.age = age;
    lamp.color = color;
    lamp.light = lamp.performer = null;
  }

  addThoseOf(performer: Performer): void {
    const { figure } = performer;
    if (!figure.visible) return;
    figure.settle();
    const e = figure.place.elements;
    for (const { light, node } of performer.lights) {
      const [, far, farther] = light.attenuation;
      // The lightning of the palace and of the worms has a light that never gets weaker. It lies in the ground and would only colour its hollows
      if (far <= 0 && farther <= 0) continue;
      const lamp = this.next(e[12], e[13], e[14], light.range * MODEL_SCALE);
      lamp.glow = null;
      lamp.light = light;
      lamp.performer = performer;
      lamp.node = node;
    }
  }

  /** As many as the shaders take: the widest, and of several in one place only one. */
  choose(): void {
    const { lamps, count } = this;
    if (count <= MAX_LIGHTS) { this.chosen = lamps.slice(0, count); return; }
    const { best } = this, chosen: Lamp[] = [];
    // The strongest in order, without sorting hundreds
    best.length = 0;
    for (let i = 0; i < count; i++) {
      const lamp = lamps[i];
      if (best.length === CLOSER && lamp.weight <= best[CLOSER - 1].weight) continue;
      if (best.length < CLOSER) best.push(lamp);
      let at = best.length - 1;
      for (; at > 0 && best[at - 1].weight < lamp.weight; at--) best[at] = best[at - 1];
      best[at] = lamp;
    }
    for (const lamp of best) {
      const near = SAME_PLACE * this.rangeOf(lamp, 0);
      if (chosen.some(other => Math.hypot(other.x - lamp.x, other.y - lamp.y, other.z - lamp.z) < Math.max(near, SAME_PLACE * this.rangeOf(other, 0)))) continue;
      chosen.push(lamp);
      if (chosen.length === MAX_LIGHTS) break;
    }
    this.chosen = chosen;
  }

  private rangeOf({ glow, age, light }: Lamp, time: number): number { return glow ? rangeAt(glow, age + time) : light!.range * MODEL_SCALE; }

  /** Those that were chosen, as they are so far between two steps. */
  shine(time: number): PointGlow[] {
    let count = 0;
    for (const lamp of this.chosen) {
      const glow = this.glows[count], { light, performer } = lamp;
      glow.range = this.rangeOf(lamp, time);
      if (glow.range <= 0.5) continue;
      if (!light) {
        glow.position.set(lamp.x, lamp.y, lamp.z);
        glow.color.setRGB(lamp.color.r, lamp.color.g, lamp.color.b);
        glow.fade.set(lamp.glow?.dims ?? 0, 0.001 / MODEL_SCALE, 1 / LAST / (glow.range * glow.range));
      } else {
        if (!performer!.nodePoint(lamp.node, glow.position)) continue;
        const [still, far, farther] = light.attenuation;
        glow.color.setRGB(light.color[0], light.color[1], light.color[2]);
        glow.fade.set(still, far / MODEL_SCALE, farther / (MODEL_SCALE * MODEL_SCALE));
      }
      count++;
    }
    return this.glows.slice(0, count);
  }
}
