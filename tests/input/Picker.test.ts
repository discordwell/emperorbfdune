import * as THREE from 'three';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { addComponent, addEntity, Body, createGameWorld, Health, Owner, Position, Selectable, UnitType } from '../../src/core/ECS';
import { Picker } from '../../src/input/Picker';

beforeAll(() => { vi.stubGlobal('innerWidth', 1280); vi.stubGlobal('innerHeight', 720); });
afterAll(() => { vi.unstubAllGlobals(); });

it('of tanks that stand close, and of a man in front of one, a click on the middle takes the one that is clicked', () => {
  const world = createGameWorld(), objects = new Map<number, THREE.Object3D>();
  const put = (radius: number, x: number, z: number) => {
    const eid = addEntity(world), object = new THREE.Object3D();
    for (const component of [Position, Health, Owner, Body, Selectable, UnitType]) addComponent(world, component, eid);
    Position.x[eid] = x; Position.z[eid] = z; Body.radius[eid] = radius; Health.current[eid] = 1; Owner.playerId[eid] = 0;
    object.position.set(x, 0, z);
    object.updateMatrixWorld();
    objects.set(eid, object);
    return eid;
  };
  const all = [put(2, 0, 0), put(2, 0.5, 4), put(2, 1, 8), put(0.5, 0, 11)];
  const camera = new THREE.PerspectiveCamera(50, 1280 / 720, 1, 500);
  const units = {
    isShown: () => true,
    roomOf: (eid: number, box: THREE.Box3) => { const r = Body.radius[eid]; box.min.set(-r, 0, -r); box.max.set(r, 2 * r, r); return objects.get(eid)!.matrixWorld; },
  };
  const picker = new Picker({ camera } as never, units as never, () => true, () => false, () => world, { lying: () => [] });
  for (const turn of [0, 0.7, 1.6, 3]) {
    camera.position.set(Math.sin(turn) * 50, 70, Math.cos(turn) * 50);
    camera.lookAt(0, 0, 4);
    camera.updateMatrixWorld();
    for (const eid of all) {
      const { x, y } = picker.toScreen(eid)!;
      expect(picker.at(x, y)).toBe(eid);
    }
  }
});
