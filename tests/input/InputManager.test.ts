import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { InputManager } from '../../src/input/InputManager';
import { SceneManager } from '../../src/rendering/SceneManager';

type Listener = (event: object) => void;

function start() {
  const listeners = new Map<string, Listener>();
  const addEventListener = (name: string, f: Listener) => listeners.set(name, f);
  vi.stubGlobal('window', { addEventListener });
  vi.stubGlobal('document', { addEventListener, body: { classList: { contains: () => false } } });
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 800);
  const panCamera = vi.fn();
  const input = new InputManager({ getZoom: () => 50, panCamera } as never, {} as never);
  return { input, panCamera, moveMouse: (clientX: number, clientY: number) => listeners.get('pointermove')!({ clientX, clientY, pointerType: 'mouse' }) };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('scrolling at the edge of the screen', () => {
  // The view used to drift to the upper left from the start of every battle until the mouse moved
  it('waits for the first move of the mouse', () => {
    const { input, panCamera, moveMouse } = start();
    input.render(0, 0.04);
    expect(panCamera).not.toHaveBeenCalled();
    moveMouse(640, 400);
    input.render(0, 0.04);
    expect(panCamera).not.toHaveBeenCalled();
    moveMouse(2, 400);
    input.render(0, 0.04);
    expect(panCamera).toHaveBeenCalledTimes(1);
  });
});

/** The real camera over a plateau, 8 high, that falls off from x = 100 to 116, so gently that it hides nothing. No picture is drawn. */
function startAtPlateau(turn: number, x: number) {
  vi.stubGlobal('window', { innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, addEventListener: () => {} });
  vi.stubGlobal('document', { getElementById: () => null, addEventListener: () => {} });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 720);
  let time = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  const nothing = () => {};
  const renderer = { setSize: nothing, setPixelRatio: nothing, getDrawingBufferSize: (size: THREE.Vector2) => size.set(1, 1), setRenderTarget: nothing, clear: nothing, render: nothing, shadowMap: {}, debug: {}, extensions: { has: () => false } };
  const scene = new SceneManager(renderer as never);
  scene.setGround(at => THREE.MathUtils.clamp((116 - at) * 0.5, 0, 8));
  scene.rotateCamera(turn);
  scene.snapTo(x, 100);
  const input = new InputManager(scene, { placeAt: (px: number, py: number) => scene.screenToWorld(px, py) } as never);
  return {
    input, scene,
    rest: () => { for (let i = 0; i < 120; i++) { time += 16; scene.render(1); } },
    onScreen: (place: THREE.Vector3) => {
      const { x: right, y: up } = place.clone().project(scene.camera);
      return [(right + 1) * 640, (1 - up) * 360];
    },
  };
}

// The wheel and the finger were only ever tried in a view that looks along the map. In the usual one the ground went off at a right angle
describe.each([['the usual view', 0], ['a turned view', 0.8]])('what lies under the pointer, in %s', (_view, turn) => {
  it.each([['below the plateau', 120], ['on it', 92]])('stays there while the wheel zooms, with the middle of the picture %s', (_where, x) => {
    for (const notches of [-7, -1, 3]) for (const [px, py] of [[300, 200], [900, 250], [500, 600]]) {
      const { input, scene, rest, onScreen } = startAtPlateau(turn, x);
      rest();
      const place = scene.screenToWorld(px, py)!, before = scene.getZoom();
      for (let i = 0; i < Math.abs(notches); i++) { input.wheel(100 * Math.sign(notches), px, py); scene.render(1); }
      expect(Math.sign(scene.getZoom() - before)).toBe(Math.sign(notches));
      expect(onScreen(place)[0]).toBeCloseTo(px, 0);
      expect(onScreen(place)[1]).toBeCloseTo(py, 0);
      rest();
      expect(onScreen(place)[0]).toBeCloseTo(px, 0);
      expect(onScreen(place)[1]).toBeCloseTo(py, 0);
    }
  });

  it.each([['right', 150, 0], ['left', -150, 0], ['down', 0, 150], ['up', 0, -150]])('goes with a finger to the %s', (_way, dx, dy) => {
    const { input, scene, rest, onScreen } = startAtPlateau(turn, 100);
    rest();
    const place = scene.screenToWorld(600, 300)!;
    for (let i = 0; i < 10; i++) { input.drag(600 + dx * i / 10, 300 + dy * i / 10, 600 + dx * (i + 1) / 10, 300 + dy * (i + 1) / 10); scene.render(1); }
    rest();
    expect(onScreen(place)[0]).toBeCloseTo(600 + dx, 0);
    expect(onScreen(place)[1]).toBeCloseTo(300 + dy, 0);
  });
});
