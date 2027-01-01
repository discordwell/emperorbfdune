import { zlibSync } from 'fflate';
import { viewOf } from './gamefile';
import type { Picture } from './tga';

const CRC = new Uint32Array(256).map((_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

/** Without compression: it is read once, on this computer, and packing would take longer than everything else. */
export function writePng({ width, height, pixels }: Picture): Uint8Array {
  const row = width * 4;
  const rows = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * row, (y + 1) * row), y * (row + 1) + 1);
  const data = zlibSync(rows, { level: 0 });

  const file = new Uint8Array(8 + 25 + 12 + data.length + 12);
  const view = viewOf(file);
  file.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
  let at = 8;
  const chunk = (name: string, length: number, fill: (at: number) => void) => {
    view.setUint32(at, length);
    for (let i = 0; i < 4; i++) file[at + 4 + i] = name.charCodeAt(i);
    fill(at + 8);
    let crc = ~0;
    for (let i = at + 4; i < at + 8 + length; i++) crc = CRC[(crc ^ file[i]) & 255] ^ (crc >>> 8);
    view.setUint32(at + 8 + length, ~crc);
    at += 12 + length;
  };
  chunk('IHDR', 13, p => {
    view.setUint32(p, width);
    view.setUint32(p + 4, height);
    file.set([8, 6, 0, 0, 0], p + 8);
  });
  chunk('IDAT', data.length, p => file.set(data, p));
  chunk('IEND', 0, () => {});
  return file;
}
