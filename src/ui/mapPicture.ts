import type { MapData } from '../config/MapLoader';
import { MAP_SPICE_BIT } from '../rendering/TerrainRenderer';

/** Sand, rock, cliff, rock without building ground, infantry rock, dust bowl, edge, ramp: the tile types of the map files */
const COLORS = [[216, 178, 122], [142, 96, 80], [74, 52, 50], [122, 84, 72], [128, 90, 84], [196, 156, 104], [40, 30, 32], [178, 134, 98]];
/** How high each of them stands. The files' own heights are too coarse to draw. */
const LEVEL = [0, 2, 1, 2, 2, 0, 0, 1];
const SPICE = [232, 112, 34];
const TEXELS = 4;

/** Six maps of the homeworlds have none. */
export const hasSpice = ({ terrain }: MapData): boolean => terrain.some(tile => tile & MAP_SPICE_BIT);

/** A map from above, lit from the upper left. It stands as the battle shows it at first, and the radar: what is low on both axes lies at the lower right. */
export function paintMap(canvas: HTMLCanvasElement, map: MapData): void {
  const { width, height, terrain } = map;
  const small = document.createElement('canvas');
  small.width = width;
  small.height = height;
  const picture = new ImageData(width, height);
  const level = (x: number, z: number): number => LEVEL[terrain[Math.min(height - 1, Math.max(0, z)) * width + Math.min(width - 1, Math.max(0, x))] & ~MAP_SPICE_BIT] ?? 0;
  for (let z = 0; z < height; z++) {
    for (let x = 0; x < width; x++) {
      const i = z * width + x, pixel = (width * height - 1 - i) * 4;
      const color = terrain[i] & MAP_SPICE_BIT ? SPICE : COLORS[terrain[i]] ?? COLORS[0];
      const slope = level(x - 1, z) - level(x + 1, z) + level(x, z - 1) - level(x, z + 1);
      const light = Math.min(1.3, Math.max(0.5, 1 + slope * 0.13));
      for (let k = 0; k < 3; k++) picture.data[pixel + k] = color[k] * light;
      picture.data[pixel + 3] = 255;
    }
  }
  small.getContext('2d')!.putImageData(picture, 0, 0);
  canvas.width = width * TEXELS;
  canvas.height = height * TEXELS;
  const pen = canvas.getContext('2d')!;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(small, 0, 0, canvas.width, canvas.height);
}
