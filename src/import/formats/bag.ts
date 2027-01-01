// The game's sounds, speech and music: one .BAG with a list at its head.

import { latin, viewOf } from './gamefile';

export interface BagEntry {
  name: string;
  offset: number;
  length: number;
  rate: number;
  flags: number;
  /** Length of each block of a packed sound, in bytes */
  block: number;
}

const STEREO = 1;
const PCM = 2;
const WIDE = 4;
const ADPCM = 8;
const MP3 = 32;

const HEAD = 16;

/** How long the list at the head is, or null if this is no BAG. */
export function bagListLength(head: Uint8Array): number | null {
  const view = viewOf(head);
  if (head.length < HEAD || latin(head.subarray(0, 4)) !== 'GABA' || view.getUint32(4, true) !== 4) return null;
  return HEAD + view.getUint32(8, true) * view.getUint32(12, true);
}

export function readBagList(list: Uint8Array): BagEntry[] {
  const view = viewOf(list);
  const count = view.getUint32(8, true);
  const stride = view.getUint32(12, true);
  return Array.from({ length: count }, (_, i) => {
    const at = HEAD + i * stride;
    return {
      name: latin(list.subarray(at, at + 32)),
      offset: view.getUint32(at + 32, true),
      length: view.getUint32(at + 36, true),
      rate: view.getUint32(at + 40, true),
      flags: view.getUint32(at + 44, true),
      block: view.getUint32(at + 48, true),
    };
  });
}

export const isMp3 = ({ flags }: BagEntry): boolean => (flags & MP3) !== 0;

/** The sound as a file that every browser plays: MP3 as it is, all else as WAV. */
export function decodeSound(entry: BagEntry, data: Uint8Array): Uint8Array {
  if (isMp3(entry)) return data;
  const channels = entry.flags & STEREO ? 2 : 1;
  if (entry.flags & ADPCM) return wav(unpackAdpcm(data, channels, entry.block), entry.rate, channels, 16);
  if (entry.flags & PCM) return wav(data, entry.rate, channels, entry.flags & WIDE ? 16 : 8);
  throw new Error(`${entry.name} is packed in an unknown way (${entry.flags})`);
}

function wav(samples: Uint8Array, rate: number, channels: number, bits: number): Uint8Array {
  const file = new Uint8Array(44 + samples.length);
  const view = viewOf(file);
  const letters = (at: number, text: string) => { for (let i = 0; i < 4; i++) file[at + i] = text.charCodeAt(i); };
  const block = channels * bits / 8;
  letters(0, 'RIFF'); view.setUint32(4, 36 + samples.length, true); letters(8, 'WAVE');
  letters(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * block, true); view.setUint16(32, block, true); view.setUint16(34, bits, true);
  letters(36, 'data'); view.setUint32(40, samples.length, true);
  file.set(samples, 44);
  return file;
}

const INDEX_STEPS = [-1, -1, -1, -1, 2, 4, 6, 8];
const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371,
  408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845,
  8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];

/**
 * IMA ADPCM as in a WAV file: blocks, each with the sample and the step it starts from in front, for each channel.
 * Then four bits for each further sample, eight samples of one channel and eight of the other.
 */
function unpackAdpcm(data: Uint8Array, channels: number, block: number): Uint8Array {
  const view = viewOf(data);
  const head = 4 * channels;
  const perBlock = (size: number): number => size > head ? 1 + Math.floor((size - head) / head) * 8 : 0;
  const frames = Math.floor(data.length / block) * perBlock(block) + perBlock(data.length % block);
  const samples = new Int16Array(frames * channels);
  for (let start = 0, first = 0; start + head < data.length; start += block, first += perBlock(block)) {
    const end = Math.min(start + block, data.length);
    for (let channel = 0; channel < channels; channel++) {
      let sample = view.getInt16(start + channel * 4, true);
      let index = Math.min(88, data[start + channel * 4 + 2]);
      let to = first * channels + channel;
      samples[to] = sample;
      for (let group = start + head + channel * 4; group + 4 <= end; group += head) {
        for (let i = 0; i < 8; i++) {
          const nibble = data[group + (i >> 1)] >> (i & 1 ? 4 : 0) & 15;
          const size = nibble & 7;
          const difference = STEPS[index] * (2 * size + 1) >> 3;
          sample = Math.max(-32768, Math.min(32767, nibble & 8 ? sample - difference : sample + difference));
          index = Math.max(0, Math.min(88, index + INDEX_STEPS[size]));
          samples[to += channels] = sample;
        }
      }
    }
  }
  return new Uint8Array(samples.buffer);
}
