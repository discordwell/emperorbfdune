import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bagListLength, decodeSound, readBagList } from '../../src/import/formats/bag';

const RATE = 22050;
const BLOCK = 512;
const folder = mkdtempSync(join(tmpdir(), 'bag-'));
const haveTools = ['ffmpeg', 'python3'].every(tool => spawnSync(tool, ['-version']).error === undefined);

const samples = (raw: Buffer): Int16Array => new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const ffmpeg = (args: string[], input?: Buffer): Buffer =>
  execFileSync('ffmpeg', ['-v', 'error', ...args, '-'], { input, maxBuffer: 1 << 26 });

/** An archive as on the discs, with one compressed recording. */
function bag(name: string, compressed: Buffer): Buffer {
  const head = Buffer.alloc(16 + 64);
  head.write('GABA', 0);
  [4, 1, 64].forEach((value, i) => head.writeUInt32LE(value, 4 + i * 4));
  head.write(name, 16);
  [head.length, compressed.length, RATE, 12, BLOCK].forEach((value, i) => head.writeUInt32LE(value, 48 + i * 4));
  return Buffer.concat([head, compressed]);
}

const tone = Int16Array.from({ length: RATE }, (_, i) => 8000 * Math.sin(i * 2 * Math.PI * 440 / RATE));

afterAll(() => rmSync(folder, { recursive: true }));

describe('recordings unpacked from the archives of the discs', () => {
  it.skipIf(!haveTools)('sound as they were recorded, without drifting or clipping', () => {
    const wav = ffmpeg(['-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', '-', '-c:a', 'adpcm_ima_wav',
      '-block_size', String(BLOCK), '-f', 'wav'], Buffer.from(tone.buffer));
    const data = wav.indexOf('data');
    writeFileSync(join(folder, 'TEST.BAG'), bag('LINE', wav.subarray(data + 8)));

    execFileSync('python3', ['tools/extract_ebfd.py', folder, folder]);
    isTheTone(samples(ffmpeg(['-i', join(folder, 'TEST/LINE.wav'), '-f', 's16le'])), tone);
  });

  it.skipIf(!haveTools)('and the same in the browser, from the disc of the player', () => {
    const file = new Uint8Array(readFileSync(join(folder, 'TEST.BAG')));
    const [entry] = readBagList(file.subarray(0, bagListLength(file)!));
    const wav = decodeSound(entry, file.subarray(entry.offset, entry.offset + entry.length));
    isTheTone(samples(Buffer.from(wav.subarray(44))), tone);
  });
});

function isTheTone(heard: Int16Array, tone: Int16Array): void {
  expect(Math.abs(heard.length - tone.length)).toBeLessThan(2 * BLOCK);
  // The compression needs a few samples to find the loudness of the tone
  const settled = 100;
  const worst = tone.slice(settled).reduce((most, value, i) => Math.max(most, Math.abs(value - heard[settled + i])), 0);
  expect(worst).toBeLessThan(500);
}
