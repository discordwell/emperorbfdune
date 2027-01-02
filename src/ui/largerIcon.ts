import { enlarged } from '../rendering/enlarge/enlarged';

/** A picture of the side bar twice as large, made in this browser out of the player's own; null where that cannot be done. It waits behind the skins of the battle. */
export async function largerUrl(image: HTMLImageElement): Promise<string | null> {
  const { naturalWidth: width, naturalHeight: height, src } = image;
  const pen = Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', { willReadFrequently: true });
  if (!pen || !width || !height) return null;
  pen.drawImage(image, 0, 0);
  const large = await enlarged(src.slice(src.lastIndexOf('/') + 1), { width, height, pixels: new Uint8Array(pen.getImageData(0, 0, width, height).data) }, 2, 0.1);
  if (!large) return null;
  const canvas = Object.assign(document.createElement('canvas'), { width: large.width, height: large.height });
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(large.pixels), large.width, large.height), 0, 0);
  const file = await new Promise<Blob | null>(done => canvas.toBlob(done));
  return file && URL.createObjectURL(file);
}
