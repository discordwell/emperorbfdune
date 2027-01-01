import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputManager } from '../../src/input/InputManager';

type Listener = (event: object) => void;

function start() {
  const listeners = new Map<string, Listener>();
  const addEventListener = (name: string, f: Listener) => listeners.set(name, f);
  vi.stubGlobal('window', { addEventListener });
  vi.stubGlobal('document', { addEventListener, body: { classList: { contains: () => false } } });
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 800);
  const panCamera = vi.fn();
  const input = new InputManager({ getZoom: () => 50, panCamera } as never);
  return { input, panCamera, moveMouse: (clientX: number, clientY: number) => listeners.get('pointermove')!({ clientX, clientY, pointerType: 'mouse' }) };
}

afterEach(() => { vi.unstubAllGlobals(); });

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
