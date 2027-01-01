/**
 * What lies behind all screens of the campaign: black space with nebulae, the
 * golden rings, the columns of runes, and a planet that turns.
 */
import { el } from '../dom';
import { calm, loadImage, texture } from './theme';

export type Planet = 'Arrakis' | 'Caladan' | 'Draconis' | 'Giedi Prime';
const PLANET_TEXTURE: Record<Planet, { file: string; repeat: number; glow: string }> = {
  Arrakis: { file: 'Arrakistexture', repeat: 2, glow: '70,160,255' },
  Caladan: { file: 'Caladan01', repeat: 1, glow: '90,170,255' },
  Draconis: { file: 'Ordos01', repeat: 1, glow: '120,230,240' },
  'Giedi Prime': { file: 'Geidi01', repeat: 1, glow: '255,96,40' },
};

/** Where the planet stands, in pixels of the page */
export interface PlanetPlace { planet: Planet; x: number; y: number; radius: number }

export class Space {
  readonly element = el('div');
  private sky = el('canvas', 'space');
  private globe = el('canvas');
  private halo = el('i');
  private planet = el('div', 'globe', [this.halo, this.globe]);
  private place: PlanetPlace | null = null;
  private turning = 0;
  private painting = 0;

  constructor() {
    this.element.append(this.sky, this.planet);
  }

  /** Paints the sky for the size of the page. */
  async resize(width: number, height: number): Promise<void> {
    const run = ++this.painting;
    const scale = Math.min(devicePixelRatio, 2);
    const images = await Promise.all(['_pct_harkonnen nebula256', '_pct_ordos nebula256', '_pct_ATnebula256', '_pct_symbol', 'Geidi01', 'Ordos01', 'Caladan01'].map(name => loadImage(texture(name))));
    if (run !== this.painting) return;
    this.sky.width = width * scale;
    this.sky.height = height * scale;
    this.sky.style.width = `${width}px`;
    this.sky.style.height = `${height}px`;
    const ctx = this.sky.getContext('2d')!;
    ctx.scale(scale, scale);
    paintSky(ctx, width, height, images);
  }

  /** Moves the planet; another planet fades in. */
  async show(place: PlanetPlace): Promise<void> {
    const other = this.place?.planet !== place.planet;
    this.place = place;
    this.planet.style.transform = `translate(${place.x}px, ${place.y}px) scale(${place.radius / 100})`;
    if (!other) return;
    this.planet.style.opacity = '0';
    const look = PLANET_TEXTURE[place.planet];
    const image = await loadImage(texture(look.file));
    if (this.place.planet !== place.planet || !image) return;
    this.halo.style.background = `radial-gradient(closest-side, rgba(${look.glow},.9) 49%, rgba(${look.glow},.34) 53%, rgba(${look.glow},.13) 62%, rgba(${look.glow},.04) 76%, transparent)`;
    this.turn(image, look.repeat);
    this.planet.style.opacity = '1';
  }

  /** Turns the planet slowly until another one comes or the screens are closed. */
  private turn(image: HTMLImageElement, repeat: number): void {
    const run = ++this.turning;
    const size = innerWidth < 900 ? 300 : 460;
    this.globe.width = this.globe.height = size;
    const ctx = this.globe.getContext('2d')!;
    const paint = sphere(image, size, repeat);
    let angle = 0;
    const step = () => {
      if (run !== this.turning) return;
      ctx.putImageData(paint(angle), 0, 0);
      angle += 0.0009;
      if (!calm()) setTimeout(() => requestAnimationFrame(step), 90);
    };
    step();
  }

  dispose(): void {
    this.turning++;
    this.element.remove();
  }
}

/** Prepares a picture of a ball with light from the upper left; returns a painter for any turn (1 = once around). */
function sphere(image: HTMLImageElement, size: number, repeat: number): (turn: number) => ImageData {
  const flat = document.createElement('canvas');
  flat.width = image.width;
  flat.height = image.height;
  const flatContext = flat.getContext('2d', { willReadFrequently: true })!;
  flatContext.drawImage(image, 0, 0);
  const source = flatContext.getImageData(0, 0, image.width, image.height).data;
  const [w, h] = [image.width, image.height];

  const radius = size / 2;
  const pixels: number[] = [], across: number[] = [], down: number[] = [], light: number[] = [];
  const picture = new ImageData(size, size);
  for (let py = 0; py < size; py++) for (let px = 0; px < size; px++) {
    const x = (px + 0.5 - radius) / radius, y = (py + 0.5 - radius) / radius, flatness = x * x + y * y;
    if (flatness >= 1) continue;
    const z = Math.sqrt(1 - flatness);
    pixels.push(py * size + px);
    across.push((Math.atan2(x, z) / (2 * Math.PI) + 0.5) * w * repeat);
    down.push(Math.min(h - 1.01, (Math.asin(y) / Math.PI + 0.5) * h));
    light.push(Math.max(0.03, Math.min(1.12, (-x * 0.55 - y * 0.45 + z * 0.7) * 1.2)));
    picture.data[(py * size + px) * 4 + 3] = 255 * Math.min(1, (1 - Math.sqrt(flatness)) * radius);
  }
  return turn => {
    const shift = turn * w * repeat;
    for (let i = 0; i < pixels.length; i++) {
      const u = (across[i] + shift) % w, v = down[i];
      const u0 = u | 0, v0 = v | 0, fu = u - u0, fv = v - v0;
      const a = (v0 * w + u0) * 4, b = (v0 * w + (u0 + 1) % w) * 4, c = a + w * 4, d = b + w * 4;
      const out = pixels[i] * 4, shade = light[i];
      for (let k = 0; k < 3; k++) {
        picture.data[out + k] = shade * ((source[a + k] * (1 - fu) + source[b + k] * fu) * (1 - fv) + (source[c + k] * (1 - fu) + source[d + k] * fu) * fv);
      }
    }
    return picture;
  };
}

function paintSky(ctx: CanvasRenderingContext2D, width: number, height: number, images: (HTMLImageElement | null)[]): void {
  const [harkonnen, ordos, atreides, runes, giedi, draconis, caladan] = images;
  const tall = height > width;
  const unit = Math.min(width, height);
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  // Stars: always the same ones
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 260; i++) {
    ctx.fillStyle = `rgba(200,215,255,${0.15 + random() * 0.5})`;
    const dot = random() < 0.08 ? 1.6 : 0.9;
    ctx.fillRect(random() * width, random() * height, dot, dot);
  }

  ctx.globalCompositeOperation = 'lighter';
  const cloud = (image: HTMLImageElement | null, x: number, y: number, size: number) => {
    if (image) ctx.drawImage(image, x * width - size / 2, y * height - size / 2, size, size);
  };
  cloud(harkonnen, tall ? 0.72 : 0.27, tall ? 0.07 : 0.26, unit * 0.75);
  cloud(ordos, tall ? 0.8 : 0.36, tall ? 0.8 : 0.72, unit * 0.95);
  cloud(atreides, tall ? 0.5 : 0.3, tall ? 0.95 : 0.93, unit * 0.62);

  // Columns of runes at both edges
  if (runes) {
    const wide = Math.min(128, width * 0.1);
    for (const x of [0, width - wide]) for (let y = 0; y < height; y += 128) ctx.drawImage(runes, 0, 0, wide, 128, x, y, wide, 128);
  }
  ctx.globalCompositeOperation = 'source-over';

  // The three homeworlds, each in its cloud
  const world = (image: HTMLImageElement | null, x: number, y: number, radius: number) => {
    if (!image) return;
    const small = document.createElement('canvas');
    small.width = small.height = Math.ceil(radius * 4);
    small.getContext('2d')!.putImageData(sphere(image, small.width, 1)(0.1), 0, 0);
    ctx.drawImage(small, x * width - radius, y * height - radius, radius * 2, radius * 2);
  };
  if (!tall) {
    world(giedi, 0.265, 0.26, unit * 0.038);
    world(draconis, 0.392, 0.71, unit * 0.028);
    world(caladan, 0.283, 0.935, unit * 0.028);
  }

  // Rings and lines
  const line = (draw: () => void, colour: string, thick: number, strength: number) => {
    ctx.strokeStyle = colour;
    for (const [grow, alpha] of [[7, 0.07], [4, 0.13], [2, 0.25], [1, 1]]) {
      ctx.globalAlpha = strength * alpha;
      ctx.lineWidth = thick * grow;
      ctx.beginPath();
      draw();
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  };
  const [cx, cy] = [width / 2, height / 2];
  const ring = (rx: number, ry: number) => () => ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  line(ring(width * 0.492, height * 0.482), '#ff9d2b', 1.8, 0.95);
  line(ring(width * 0.425, height * 0.4), '#ff9d2b', 1, 0.55);
  for (const side of [-1, 1]) {
    const node = Math.min(22, unit * 0.035);
    line(() => ctx.arc(cx + side * width * 0.4585, cy, node, 0, Math.PI * 2), '#ff9d2b', 1, 0.6);
  }
  const ray = (x1: number, y1: number, x2: number, y2: number) =>
    line(() => { ctx.moveTo(x1 * width, y1 * height); ctx.lineTo(x2 * width, y2 * height); }, '#c9301a', 0.8, 0.55);
  ray(0.21, 0, 0.36, 0.6);
  ray(0.16, 0, -0.02, 0.32);
  ray(0.35, 0.58, 0.73, 0);
}
