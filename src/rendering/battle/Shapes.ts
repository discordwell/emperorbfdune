import * as THREE from 'three';
import { NEVER, type Clip, type Emitter } from '../original/FxData';
import type { OriginalModel } from '../original/OriginalModel';

/** Small helpers that all effects of the battlefield share. */

const x = new THREE.Vector3(), y = new THREE.Vector3();

/** A place that looks in a direction, with its top up as far as it can. */
export function aimed(at: THREE.Vector3, direction: THREE.Vector3, out: THREE.Matrix4): THREE.Matrix4 {
  x.set(direction.z, 0, -direction.x);
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0);
  x.normalize();
  y.crossVectors(direction, x).normalize();
  return out.makeBasis(x, y, direction).setPosition(at);
}

/** An emitter of our own with the original's fields; what is not said is still. */
export function own(given: Partial<Emitter> & Pick<Emitter, 'texture' | 'pictures' | 'size' | 'life'>): Emitter {
  return {
    mode: 'up', count: 1, lifeMore: 0, speed: 0, gravity: 0, color: [255, 255, 255], alpha: 255, wait: 0,
    cone: 0, speedMore: 0, brake: 0, pictureTime: 0, colorStep: [0, 0, 0, 0], colorAfter: NEVER, grow: 1, growAfter: NEVER, ...given,
  };
}

const firings = new WeakMap<OriginalModel, Map<string, { gun: number; wait: number }[]>>();

/** Which barrels go off in a model's movement for shooting, and how many ticks after its beginning. */
export function gunsOf(model: OriginalModel, { name, start, end }: Clip): { gun: number; wait: number }[] {
  let known = firings.get(model);
  if (!known) firings.set(model, known = new Map());
  let guns = known.get(name);
  if (!guns) {
    guns = model.fx.events.flatMap(event => event.kind === 'fire' && event.frame >= start && event.frame <= end ? [{ gun: event.gun, wait: event.frame - start }] : []);
    if (!guns.length) guns = [{ gun: 0, wait: 0 }];
    known.set(name, guns);
  }
  return guns;
}
