import { expect, test, type Page } from '@playwright/test';
import { waitForGameReady } from './helpers/game-navigation.js';

/** What a player must be able to tell apart on the screen of a dark map, read from the picture itself. */
async function night(page: Page): Promise<void> {
  test.setTimeout(240_000);
  await page.goto('/?skirmish=OR,T22,AT&seed=3&engine=page');
  await waitForGameReady(page);
  await page.evaluate(() => {
    const view = window as any, { ctx } = view, { scene } = ctx, draw = scene.render.bind(scene);
    ctx.game.paused = true;
    scene.render = () => {};
    view.fogOfWar.setEnabled(false);
    scene.setZoom(60);
    /** The picture as the next frame shows it, round a place on the ground */
    view.look = (x: number, z: number, size: number): Uint8ClampedArray => {
      draw(0);
      const { canvas } = scene.renderer.getContext(), pen = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d')!;
      pen.drawImage(canvas, 0, 0);
      const at = scene.camera.position.clone().set(x, ctx.terrain.getHeightAt(x, z), z).project(scene.camera);
      return pen.getImageData((at.x + 1) / 2 * canvas.width - size / 2, (1 - at.y) / 2 * canvas.height - size / 2, size, size).data;
    };
  });
}

// The moon turned the mint of the Ordos into the blue of the Atreides
test('at night the paint of the Ordos is green and that of the Atreides blue', async ({ page }) => {
  await night(page);
  await page.evaluate(() => {
    const { ctx, spawnUnit } = window as any, { x, z } = ctx.scene.getCameraTarget();
    (window as any).tanks = [spawnUnit('ORKobra', 0, x - 5, z + 5), spawnUnit('ATMinotaurus', 1, x + 5, z - 5)];
    ctx.game.tick();
  });
  await page.waitForFunction(() => (window as any).tanks.every((eid: number) => (window as any).ctx.unitRenderer.actors.get(eid)?.figure));
  const [ordos, atreides] = await page.evaluate(() => {
    const { ctx, tanks, look, _ecsRefs: { Position } } = window as any;
    for (let i = 0; i < 3; i++) ctx.game.tick();
    return tanks.map((eid: number) => {
      const { house } = ctx.unitRenderer.actors.get(eid).figure, own = house.clone();
      const shot = (): Uint8ClampedArray => look(Position.x[eid], Position.z[eid], 90), real = shot();
      house.setRGB(1, 1, 1, 'srgb-linear'); const white = shot();
      house.setRGB(0, 0, 0, 'srgb-linear'); const black = shot();
      house.copy(own);
      // Only what the paint covers
      const sum = [0, 0, 0];
      for (let i = 0; i < real.length; i += 4) if (white[i] + white[i + 1] + white[i + 2] - black[i] - black[i + 1] - black[i + 2] > 250) for (let k = 0; k < 3; k++) sum[k] += real[i + k];
      return sum;
    });
  });
  // Green against blue: 0.74 to 0.76 under the moon as it was
  expect(ordos[1] / ordos[2]).toBeGreaterThan(0.9);
  expect(atreides[1] / atreides[2]).toBeLessThan(0.8);
});

// Craters were as dark as the rock in which they lie, and after a battle at night nothing was left of it
test('at night a crater is seen on dark rock', async ({ page }) => {
  await night(page);
  const seen = await page.evaluate(async () => {
    const { ctx, look } = window as any, { terrain, scene } = ctx, { x, z } = scene.getCameraTarget();
    // Bare rock away from the base, where nothing moves and no lamp burns
    let spot = { x, z };
    for (let r = 20; r < 60; r += 0.5) {
      spot = { x: x + Math.cos(r) * r, z: z + Math.sin(r) * r };
      if ([-3, 0, 3].every(i => [-3, 0, 3].every(j => !terrain.isSand(Math.floor(spot.x / 2) + i, Math.floor(spot.z / 2) + j) && terrain.isPassable(Math.floor(spot.x / 2) + i, Math.floor(spot.z / 2) + j)))) break;
    }
    scene.snapTo(spot.x, spot.z);
    const before = look(spot.x, spot.z, 110);
    ctx.effectsManager.wounds.crater(spot.x, spot.z, 100000);
    for (let i = 0; i < 10; i++) ctx.game.tick();
    let brighter = 0;
    // On a busy machine the picture of a crater arrives some moments later
    for (let tries = 0; tries < 60 && brighter <= 25; tries++) {
      await new Promise(done => setTimeout(done, 250));
      const after = look(spot.x, spot.z, 110);
      brighter = 0;
      for (let i = 0; i < after.length; i += 4) if (after[i] - before[i] > 20) brighter++;
    }
    return brighter;
  });
  // Some 40 to 60 points; how the ground lies under the picture moves it by a few
  expect(seen).toBeGreaterThan(25);
});
