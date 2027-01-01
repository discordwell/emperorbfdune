/** A map with the ways of the units as a PNG, seen from above. */
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';

export class Picture {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.pixels = Buffer.alloc(width * height * 3);
  }

  dot(x, z, [r, g, b]) {
    x = Math.floor(x); z = Math.floor(z);
    if (x < 0 || z < 0 || x >= this.width || z >= this.height) return;
    const i = (z * this.width + x) * 3;
    this.pixels[i] = r; this.pixels[i + 1] = g; this.pixels[i + 2] = b;
  }

  line(x0, z0, x1, z1, color) {
    const n = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(z1 - z0))));
    for (let i = 0; i <= n; i++) this.dot(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, color);
  }

  disc(x, z, radius, color, edge = color) {
    for (let dz = -Math.ceil(radius); dz <= radius; dz++) {
      for (let dx = -Math.ceil(radius); dx <= radius; dx++) {
        const d = Math.hypot(dx, dz);
        if (d <= radius) this.dot(x + dx, z + dz, d > radius - 1.2 ? edge : color);
      }
    }
  }

  save(path) {
    const rows = Buffer.alloc((this.width * 3 + 1) * this.height);
    for (let z = 0; z < this.height; z++) this.pixels.copy(rows, z * (this.width * 3 + 1) + 1, z * this.width * 3, (z + 1) * this.width * 3);
    const chunk = (type, data) => {
      const out = Buffer.alloc(data.length + 12);
      out.writeUInt32BE(data.length, 0);
      out.write(type, 4, 'latin1');
      data.copy(out, 8);
      out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
      return out;
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(this.width, 0);
    head.writeUInt32BE(this.height, 4);
    head[8] = 8; head[9] = 2;
    writeFileSync(path, Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
    ]));
  }
}
