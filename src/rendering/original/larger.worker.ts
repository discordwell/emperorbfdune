// Makes a larger picture ready for the graphics card, beside the game: opens it, makes its smaller levels, packs each as BC7.

import { resize } from './resize';
import { packBc7 } from './bc7';

/** An address, where colour lies above and, if `hasAlpha`, alpha as grey below; or the points themselves. */
export interface LargerOrder { id: number; size: number; levels: number; isPacked: boolean; address?: string; hasAlpha?: boolean; pixels?: Uint8Array; width?: number; height?: number }
export interface LargerNews { id: number; levels: Uint8Array[] | null }

self.onmessage = async ({ data: order }: MessageEvent<LargerOrder>) => {
  const levels = await make(order).catch(() => null);
  const news: LargerNews = { id: order.id, levels };
  self.postMessage(news, { transfer: levels?.map(({ buffer }) => buffer as ArrayBuffer) ?? [] });
};

async function make(order: LargerOrder): Promise<Uint8Array[] | null> {
  const picture = order.address ? await open(order.address, order.hasAlpha ?? false) : order.pixels ? { width: order.width!, height: order.height!, pixels: order.pixels } : null;
  if (!picture) return null;
  let pixels: Uint8Array = new Uint8Array(order.size * order.size * 4);
  resize(picture.pixels, picture.width, picture.height, pixels, order.size, true);
  const levels: Uint8Array[] = [];
  for (let level = 0, size = order.size; level < order.levels; level++, size >>= 1) {
    if (level) pixels = halved(pixels, size * 2);
    levels.push(order.isPacked ? packBc7(pixels, size, size) : pixels);
  }
  return levels;
}

async function open(address: string, hasAlpha: boolean): Promise<{ width: number; height: number; pixels: Uint8Array } | null> {
  const answer = await fetch(address);
  if (!answer.ok) return null;
  const image = await createImageBitmap(await answer.blob()), { width } = image, height = hasAlpha ? image.height >> 1 : image.height;
  const pen = new OffscreenCanvas(width, image.height).getContext('2d', { willReadFrequently: true })!;
  pen.drawImage(image, 0, 0);
  image.close();
  const all = pen.getImageData(0, 0, width, hasAlpha ? height * 2 : height).data, pixels = new Uint8Array(all.buffer, 0, width * height * 4);
  if (hasAlpha) for (let at = 3, from = width * height * 4; at < pixels.length; at += 4, from += 4) pixels[at] = all[from];
  return { width, height, pixels };
}

/** Half as wide and high, each point the mean of four. */
function halved(from: Uint8Array, size: number): Uint8Array {
  const half = size >> 1, to = new Uint8Array(half * half * 4), row = size * 4;
  for (let y = 0, at = 0; y < half; y++) for (let x = 0; x < half; x++) for (let k = 0, p = y * 2 * row + x * 8; k < 4; k++, p++, at++) to[at] = (from[p] + from[p + 4] + from[p + row] + from[p + row + 4] + 2) >> 2;
  return to;
}
