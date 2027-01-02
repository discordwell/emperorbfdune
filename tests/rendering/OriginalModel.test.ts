import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { describe, expect, it } from 'vitest';
import { readTga } from '../../src/import/formats/tga';
import { readXbf } from '../../src/import/formats/xbf';
import { ONCE, readFxData } from '../../src/rendering/original/FxData';
import { noLarger } from '../../src/rendering/original/Larger';
import { OriginalModel } from '../../src/rendering/original/OriginalModel';
import { isLamp } from '../../src/rendering/Particles';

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

  it('let an explosion flash only until its dome of fire opens', () => {
    for (const name of ['explosion.XBF', 'MidExplosion.xbf', 'BigExplosion.xbf']) {
      const { fx } = model('Explosion', name), flash = fx.emitters.findIndex(({ texture }) => texture === '!%Flash');
      const frames = (kind: 'emit' | 'emitStop'): number[] => fx.events.flatMap(event => event.kind === kind && event.emitter === flash ? [event.frame] : []);
      expect([frames('emit'), frames('emitStop')], name).toEqual([[0], [4]]);
      expect(fx.events.map(({ frame }) => frame), name).toEqual(fx.events.map(({ frame }) => frame).sort((a, b) => a - b));
    }
  });

  it('let one look through glass by its alpha, also where its picture bears a ! beside the @: added as light it was a white lamp', () => {
    for (const [name, glass] of [['TL_Fleshvat_H0.XBF', '!@fv_window128.tga'], ['GU_refinery_H0.xbf', '!@fv_window128.tga']]) {
      const vat = model('Buildings', name);
      vat.wear({ pictures: { value: null! }, layers: vat.textureNames.map((_, i) => i), holes: vat.textureNames.map(() => false), larger: { ...noLarger } });
      const clear = vat.plain.ranges.clear, part = vat.geometry.getAttribute('part'), index = vat.geometry.getIndex()!, picture = vat.textureNames.indexOf(glass);
      const places = Array.from({ length: index.count }, (_, i) => i).filter(i => part.getY(index.getX(i)) === picture);
      expect(places.length, name).toBeGreaterThan(0);
      expect(places.every(i => i >= clear.start && i < clear.start + clear.count), name).toBe(true);
    }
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

  it('let no lightning of a worm sign reach across the map, though the files have bolts that do', () => {
    for (const size of [0, 1, 2]) {
      const sign = model('Explosion', `SFX_WormSign_${size}.xbf`);
      const shapes = sign.shapes!.image.data as unknown as Int16Array, movement = sign.movement.image.data as unknown as Float32Array;
      let reach = 0;
      for (let frame = 0; frame < sign.frameCount; frame++) for (const { part, source } of sign.nodes) {
        if (part < 0) continue;
        const row = (frame * sign.partCount + part) * sign.texels * 4, [start, , , form] = movement.subarray(row + 12);
        for (let i = 0; i < source.shape!.vertexCount; i++) {
          const [x, y, z] = Array.from(shapes.subarray((start + i) * 4, (start + i) * 4 + 3), number => number * (form - 1));
          for (let axis = 0; axis < 3; axis++) {
            const [a, b, c, d] = movement.subarray(row + axis * 4);
            reach = Math.max(reach, Math.abs(a * x + b * y + c * z + d));
          }
        }
      }
      // In the units of the models: 32 are a tile
      expect(reach, `sign ${size}`).toBeGreaterThan(64);
      expect(reach, `sign ${size}`).toBeLessThan(400);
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

  it('burst as often as their makers meant: a shell hits once, a chimney has one flame at a time, a lamp burns steadily', () => {
    const emitters = (folder: string, name: string) => readFxData(readXbf(find(folder, name)).extra).emitters;
    expect(emitters('Explosion', 'shellhit.xbf').find(({ size }) => size === 32)).toMatchObject({ count: 2, wait: ONCE, life: 21, brake: 0 });
    const flame = emitters('Buildings', 'HK_Factory_H0.xbf').find(({ texture }) => texture === '!sess')!;
    expect(flame.wait + 1).toBe(flame.life);
    expect(emitters('Explosion', 'BigExplosion.xbf').find(({ texture }) => texture === '!%Bru')).toMatchObject({ mode: 'flat', speed: 15, colorAfter: 1, growAfter: 1 });
    expect(emitters('Buildings', 'hk_palace_h3.xbf').some(isLamp)).toBe(true);
  });

  it('fly apart when they blow up, each loose part by itself, and then are gone', () => {
    for (const [folder, name] of [['Buildings', 'at_conyard_H3.xbf'], ['Buildings', 'OR_refinery_M3.xbf'], ['Units', 'AT_APC_H0.xbf']]) {
      const ruin = model(folder, name), movement = ruin.movement.image.data as unknown as Float32Array, { start, end } = ruin.clip('Explode')!;
      const at = (part: number, frame: number): number => (frame * ruin.partCount + part) * ruin.texels * 4;
      const loose = ruin.nodes.filter(node => node.part >= 0 && node.name.includes('%'));
      expect(loose.length, name).toBeGreaterThan(2);
      // By chance a slow piece may turn back to where it was
      const ways = loose.map(({ part }) => [3, 7, 11].map(i => movement[at(part, start + 4) + i] - movement[at(part, start) + i]));
      expect(ways.filter(way => Math.hypot(...way) > 5).length, name).toBeGreaterThan(loose.length * 0.7);
      expect(new Set(ways.map(way => way.map(Math.round).join())).size, name).toBeGreaterThan(loose.length * 0.7);
      expect(loose.every(({ part }) => movement[at(part, end) + 15] === 0), name).toBe(true);
    }
    const carrier = model('Units', 'AT_APC_H0.xbf'), { part } = carrier.nodes.find(node => node.part >= 0 && node.name.includes('%'))!;
    expect((carrier.movement.image.data as unknown as Float32Array)[(carrier.clip('Move')!.start * carrier.partCount + part) * carrier.texels * 4 + 15]).toBeGreaterThan(0);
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
