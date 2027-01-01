import { existsSync, openAsBlob } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OwnAssets } from '../../src/import/assets';

const DATA = join(__dirname, '../../gamedata/data');

describe.skipIf(!existsSync(join(DATA, 'MAPS0001.RFD')))("Files from the player's own copy", () => {
  // The folders of M12 and M31 are written with "_" between the words: their ground was not found.
  it.each(['M1', 'M12', 'M31'])('map %s has its ground', async id => {
    const names = ['MAPS0001.RFH', 'MAPS0001.RFD'];
    const own = new OwnAssets(new Map(await Promise.all(names.map(async name => [name, await openAsBlob(join(DATA, name))] as const))));
    const answer = await own.answer(`/assets/maps/terrain/${id}.terrain.heights`);
    const { buffer } = answer!.body as Uint8Array;
    const [width, height] = new Uint16Array(buffer, 0, 2);
    expect(width).toBeGreaterThan(50);
    expect(buffer.byteLength).toBe(8 + (width + 1) * (height + 1) * 4);
  });
});
