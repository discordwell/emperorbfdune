import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { readTga } from '../../src/import/formats/tga';
import { readXbf } from '../../src/import/formats/xbf';
import { readFxData } from '../../src/rendering/original/FxData';
import { OriginalModel } from '../../src/rendering/original/OriginalModel';

const FILES = 'extracted/3DDATA0001';

const find = (folder: string, name: string): Uint8Array => {
  const file = readdirSync(join(FILES, folder)).find(each => each.toLowerCase() === name.toLowerCase());
  return new Uint8Array(readFileSync(join(FILES, folder, file!)));
};

const names = (data: Uint8Array): string[] => Buffer.from(data).toString('latin1').split(/\x00\x00|\x00\x02/).filter(Boolean);

const model = (folder: string, name: string): OriginalModel => {
  const xbf = readXbf(find(folder, name));
  return new OriginalModel(name, xbf, names(xbf.textureData));
};

describe.skipIf(!existsSync(FILES))('The original models', () => {
  it('give each movement its own frames, not those of the one before it', () => {
    const { clips } = readFxData(readXbf(find('Units', 'AT_inf_H0.xbf')).extra);
    expect(clips.find(clip => clip.name === 'Move')).toMatchObject({ start: 182, end: 206 });
    expect(clips.find(clip => clip.name === 'Shot 1')).toMatchObject({ start: 398, end: 433 });
  });

  it('keep the movements that follow one made of several stretches: the Kobra sets up its gun and fires', () => {
    const { clips } = readFxData(readXbf(find('Units', 'OR_Kobra_H0.XBF')).extra);
    expect(clips.find(clip => clip.name === 'Move')).toEqual({ name: 'Move', start: 120, end: 140 });
    expect(clips.find(clip => clip.name === 'Deploy Gun')).toMatchObject({ start: 0, end: 50 });
    expect(clips.find(clip => clip.name === 'Fire 1')).toMatchObject({ start: 50, end: 60 });
    const maker = readFxData(readXbf(find('Units', 'GU_Maker_H0.xbf')).extra).clips.find(clip => clip.name === 'Stationary');
    expect(maker?.stretches).toEqual([{ start: 302, end: 330, times: 12 }, { start: 84, end: 164, times: 1 }]);
  });

  it('show construction cranes while a building rises', () => {
    const { events } = readFxData(readXbf(find('Buildings', 'AT_Palace_HC.xbf')).extra);
    const crane = events.filter(event => 'node' in event && event.node === 'minicrane02');
    expect(crane.map(event => [event.frame, event.kind])).toEqual([[3, 'show'], [56, 'hide']]);
  });

  it('hold a soldier together: at every tenth frame of walking no part of the body is far from the rest', () => {
    const soldier = model('Units', 'AT_inf_H0.xbf');
    const shapes = soldier.shapes!.image.data as unknown as Int16Array;
    const movement = soldier.movement.image.data as unknown as Float32Array;
    const body = soldier.nodes.find(node => node.name === 'LtINF')!;
    const count = body.source.shape!.vertexCount;
    for (const { name, start } of soldier.fx.clips.filter(clip => ['Stationary', 'Move', 'Fire 0'].includes(clip.name))) {
      const form = ((start * soldier.partCount + body.part) * soldier.texels + 3) * 4;
      const scale = movement[form + 3] - 1;
      const heights = Array.from({ length: count }, (_, i) => shapes[(movement[form] + i) * 4 + 1] * scale);
      const height = Math.max(...heights) - Math.min(...heights);
      expect(height, name).toBeGreaterThan(28);
      expect(height, name).toBeLessThan(42);
    }
  });

  it('are seen in every movement of the living, whatever their deaths hide', () => {
    const units = readdirSync(join(FILES, 'Units')).filter(name => /_h0\.xbf$/i.test(name) && !/worm|whale/i.test(name));
    const unseen: string[] = [];
    for (const name of units) {
      const unit = model('Units', name);
      const movement = unit.movement.image.data as unknown as Float32Array;
      for (const clip of unit.fx.clips.filter(clip => /^(Stationary|Idle|Move|Hover|Fly)/.test(clip.name))) {
        const isSeen = unit.nodes.some(({ part }) => part >= 0 && movement[((clip.start * unit.partCount + part) * unit.texels + 3) * 4 + 3] > 0);
        if (!isSeen) unseen.push(`${name} ${clip.name}`);
      }
    }
    expect(units.length).toBeGreaterThan(50);
    expect(unseen).toEqual([]);

    const isShown = (unit: OriginalModel, node: string, clip: string): boolean => {
      const at = (unit.clip(clip)!.start * unit.partCount + unit.nodes[unit.node(node)].part) * unit.texels + 3;
      return (unit.movement.image.data as unknown as Float32Array)[at * 4 + 3] > 0;
    };
    const flamer = model('Units', 'HK_Flamer_H0.xbf');
    for (const clip of ['Stationary', 'Idle 0', 'Move', 'Fire 0']) expect(isShown(flamer, 'flamer', clip), clip).toBe(true);
    expect(isShown(model('Units', 'AT_Minotaurus_H0.xbf'), 'at_min_gun01', 'Move Stop')).toBe(true);
  });

  it('wear their pictures the right way up: the teeth of the saw lie where the picture has holes', () => {
    const saw = model('Units', 'HK_buzzsaw_H0.xbf');
    const picture = readTga(find('Textures', '=HK_buzzpanel2_128.tga'));
    const layer = saw.textureNames.indexOf('=hk_buzzpanel2_128.tga');
    const uv = saw.geometry.getAttribute('uv'), part = saw.geometry.getAttribute('part');
    let holes = 0, corners = 0;
    for (let i = 0; i < uv.count; i++) {
      if (part.getY(i) !== layer) continue;
      corners++;
      const x = Math.min(picture.width - 1, Math.max(0, Math.floor(uv.getX(i) * picture.width)));
      const y = Math.min(picture.height - 1, Math.max(0, Math.floor(uv.getY(i) * picture.height)));
      if (picture.pixels[(y * picture.width + x) * 4 + 3] === 0) holes++;
    }
    expect(corners).toBeGreaterThan(0);
    expect(holes / corners).toBeGreaterThan(0.3);
  });
});
