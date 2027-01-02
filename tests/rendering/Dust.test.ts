import { describe, expect, it } from 'vitest';
import type { UnitDef } from '../../src/config/UnitDefs';
import type { World } from '../../src/config/Worlds';
import { Health, Position } from '../../src/core/ECS';
import { Dust } from '../../src/rendering/battle/Dust';
import type { Effects } from '../../src/rendering/Effects';
import type { Marks } from '../../src/rendering/battle/Marks';
import type { UnitRenderer } from '../../src/rendering/UnitRenderer';

describe('tracks in the sand', () => {
  // In a large battle they ended where the picture ended, and one saw that as soon as the view moved or went farther out
  it('are there too from who drives outside the picture, and no dust', () => {
    let tracks = 0, clouds = 0;
    const dust = new Dust({} as never, { isOn: false } as never, 
      { particles: { burst: () => { clouds++; } } } as unknown as Effects, { lay: () => { tracks++; } } as unknown as Marks, { isShown: () => true } as unknown as UnitRenderer,
      () => 0, () => true, () => ({ dust: 1, track: [1, 1, 1] }) as unknown as World, () => ({ x: 0, z: 0, distance: 80 }),
    );
    const tank = { name: 'ATMinotank', size: 2, terrain: [] as string[] } as unknown as UnitDef, isMan = new Uint8Array(8);
    Health.current[1] = Health.max[1] = 100;
    for (let step = 0; step < 200; step++) { Position.x[1] = step * 0.2; Position.z[1] = 0; dust.tick([], step % 4 === 0 ? [1] : [], () => tank, isMan); }
    expect(tracks).toBeGreaterThan(15);
    expect(clouds).toBe(0);
  });
});
