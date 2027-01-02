// The two parts of enlarging that take the time: the net, row by row, and holding what it made to the small picture.
// tools/sharp/build.sh makes kernels.wasm of it. Numbers are 32-bit floats; the page lays everything out in memory (processor.ts).

#include <wasm_simd128.h>

#define BY 4
#define EXPORT(name) __attribute__((export_name(#name))) name
#define MOST_LAYERS 32
/** A browser runs a function slowly at first, and quickly from the next call on: so what takes long is called for each row. */
#define OFTEN __attribute__((noinline))

extern unsigned char __heap_base;
/** From here on the memory is the page's. */
unsigned char *EXPORT(heap)(void) { return &__heap_base; }

static inline float limit(float v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

/**
 * One row of a layer out of three rows of the one before it, `count` points of `to` numbers (a multiple of 16).
 * Two points and sixteen of their numbers at a time: as many sums as the registers hold.
 */
static OFTEN void layer(const float *rows[3], int from, int to, int count, const float *field, const float *shifts, const float *slopes, float *out) {
  for (int part = 0; part < to; part += 16, field += 9 * from * 16) {
    for (int x = 0; x < count; x += 2) {
      // An odd last point is made together with the one before it, once more
      if (x + 2 > count) x = count - 2;
      v128_t sums[8];
      for (int k = 0; k < 4; k++) sums[k] = sums[k + 4] = wasm_v128_load(shifts + part + k * 4);
      v128_t a = sums[0], b = sums[1], c = sums[2], d = sums[3], e = a, f = b, g = c, h = d;
      const float *w = field;
      for (int row = 0; row < 3; row++) {
        const float *in = rows[row] + x * from;
        for (int i = 0; i < 3 * from; i++, w += 16) {
          const v128_t one = wasm_v128_load32_splat(in + i), two = wasm_v128_load32_splat(in + i + from);
          const v128_t p = wasm_v128_load(w), q = wasm_v128_load(w + 4), r = wasm_v128_load(w + 8), s = wasm_v128_load(w + 12);
          a = wasm_f32x4_add(a, wasm_f32x4_mul(one, p)); b = wasm_f32x4_add(b, wasm_f32x4_mul(one, q));
          c = wasm_f32x4_add(c, wasm_f32x4_mul(one, r)); d = wasm_f32x4_add(d, wasm_f32x4_mul(one, s));
          e = wasm_f32x4_add(e, wasm_f32x4_mul(two, p)); f = wasm_f32x4_add(f, wasm_f32x4_mul(two, q));
          g = wasm_f32x4_add(g, wasm_f32x4_mul(two, r)); h = wasm_f32x4_add(h, wasm_f32x4_mul(two, s));
        }
      }
      sums[0] = a; sums[1] = b; sums[2] = c; sums[3] = d; sums[4] = e; sums[5] = f; sums[6] = g; sums[7] = h;
      const v128_t none = wasm_f32x4_splat(0);
      for (int k = 0; k < 8; k++) {
        v128_t v = sums[k];
        if (slopes) v = wasm_f32x4_add(wasm_f32x4_pmax(none, v), wasm_f32x4_mul(wasm_f32x4_pmin(none, v), wasm_v128_load(slopes + part + (k & 3) * 4)));
        wasm_v128_store(out + (x + (k >> 2)) * to + part + (k & 3) * 4, v);
      }
    }
  }
}

/** The net's last layer says of each point how its 4 by 4 new ones differ from it, colour after colour. `small`: the row's points, 4 numbers each. */
OFTEN void EXPORT(spread)(const float *made, const float *small, int width, float *out, int row, int plane) {
  for (int colour = 0; colour < 3; colour++) {
    for (int y = 0; y < BY; y++) {
      float *to = out + colour * plane + (row * BY + y) * width * BY;
      const float *from = made + colour * BY * BY + y * BY;
      for (int x = 0; x < width; x++, from += 3 * BY * BY) {
        for (int k = 0; k < BY; k++) *to++ = limit(from[k] + small[x * 4 + colour]);
      }
    }
  }
}

/**
 * The whole net. `in`: (width + 2 layers) by (height + 2 layers) points of 4 numbers, the last one 0. `numbers`: for each layer
 * field, shifts and slopes as net.ts lays them. Of each layer only the last three rows are kept, so a large picture takes little
 * memory and the numbers stay near the processor. `room`: for 3 rows of each layer and the last one.
 */
void EXPORT(net)(const float *numbers, int channels, int layers, const float *in, int width, int height, float *room, float *out) {
  const int across = width + 2 * layers, down = height + 2 * layers;
  const float *fields[MOST_LAYERS];
  float *kept[MOST_LAYERS + 1];
  int made[MOST_LAYERS + 1];
  for (int k = 0; k < layers; k++) {
    const int from = k ? channels : 4, to = k < layers - 1 ? channels : 3 * BY * BY;
    fields[k] = numbers;
    numbers += 9 * from * to + to + (k < layers - 1 ? to : 0);
    kept[k + 1] = room;
    made[k + 1] = 0;
    room += (k < layers - 1 ? 3 : 1) * (across - 2 * (k + 1)) * to;
  }
  for (int y = 0; y < down; y++) {
    made[0] = y + 1;
    for (int k = 0; k < layers && made[k] >= 3; k++) {
      const int isLast = k == layers - 1, from = k ? channels : 4, to = isLast ? 3 * BY * BY : channels;
      const int count = across - 2 * (k + 1), nth = made[k + 1]++;
      const float *rows[3];
      for (int r = 0; r < 3; r++) {
        const int at = made[k] - 3 + r;
        rows[r] = k ? kept[k] + at % 3 * (count + 2) * from : in + at * across * 4;
      }
      const float *shifts = fields[k] + 9 * from * to;
      float *to_row = kept[k + 1] + (isLast ? 0 : nth % 3 * count * to);
      layer(rows, from, to, count, fields[k], shifts, isLast ? 0 : shifts + to, to_row);
      if (isLast) spread(to_row, in + ((nth + layers) * across + layers) * 4, width, out, nth, width * height * BY * BY);
    }
  }
}

/** Which point lies there beyond the edge: the picture goes on at its other side, or in the mirror. */
static inline int beyond(int at, int size, int tiles) {
  const int turn = tiles ? size : 2 * size;
  at = (at % turn + turn) % turn;
  return at < size ? at : 2 * size - 1 - at;
}

/** What a new point takes from the four old ones around it, by its place in the old point: the cubic way with -0.75. */
static const float SHARES[BY][4] = {
  { -0.06591796875f, 0.42626953125f, 0.74951171875f, -0.10986328125f },
  { -0.01025390625f, 0.11474609375f, 0.96728515625f, -0.07177734375f },
  { -0.07177734375f, 0.96728515625f, 0.11474609375f, -0.01025390625f },
  { -0.10986328125f, 0.74951171875f, 0.42626953125f, -0.06591796875f },
};

/** Adds the small picture, smoothly enlarged. `wide`: width * 4 * height */
static OFTEN void addSmooth(float *large, const float *small, int width, int height, int tilesAcross, int tilesDown, float *wide) {
  for (int y = 0; y < height; y++) {
    const float *row = small + y * width;
    float *to = wide + y * width * BY;
    for (int x = 0; x < width; x++) {
      float near[5];
      const int isInside = x >= 2 && x < width - 2;
      for (int k = 0; k < 5; k++) near[k] = row[isInside ? x - 2 + k : beyond(x - 2 + k, width, tilesAcross)];
      for (int i = 0; i < BY; i++) {
        const float *from = near + (i >> 1);
        *to++ = from[0] * SHARES[i][0] + from[1] * SHARES[i][1] + from[2] * SHARES[i][2] + from[3] * SHARES[i][3];
      }
    }
  }
  for (int y = 0; y < height * BY; y++) {
    const float *share = SHARES[y % BY], *rows[4];
    for (int k = 0; k < 4; k++) rows[k] = wide + beyond(y / BY - 2 + (y % BY >> 1) + k, height, tilesDown) * width * BY;
    const float *a = rows[0], *b = rows[1], *c = rows[2], *d = rows[3];
    float *restrict to = large + y * width * BY;
    for (int x = 0; x < width * BY; x++) to[x] = limit(to[x] + a[x] * share[0] + b[x] * share[1] + c[x] * share[2] + d[x] * share[3]);
  }
}

/**
 * One colour. Made small again it is the picture that it was, and no point is brighter or darker than those around it were, but
 * for a little: nothing rings, nothing is invented. `room`: width * height * 5
 */
void EXPORT(hold)(float *large, const float *small, int width, int height, int tilesAcross, int tilesDown, float *room) {
  float *missing = room, *wide = room + width * height;
  for (int turn = 0; turn < 2; turn++) {
    for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
      float sum = 0;
      for (int k = 0; k < BY; k++) {
        const float *from = large + ((y * BY + k) * width + x) * BY;
        sum += from[0] + from[1] + from[2] + from[3];
      }
      missing[y * width + x] = small[y * width + x] - sum / (BY * BY);
    }
    addSmooth(large, missing, width, height, tilesAcross, tilesDown, wide);
  }
  for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
    float most = 0, least = 1;
    for (int i = -1; i < 2; i++) for (int k = -1; k < 2; k++) {
      const float v = small[beyond(y + i, height, tilesDown) * width + beyond(x + k, width, tilesAcross)];
      if (v > most) most = v;
      if (v < least) least = v;
    }
    const float spare = (most - least) * 0.15f + 2.f / 255;
    const v128_t top = wasm_f32x4_splat(limit(most + spare)), bottom = wasm_f32x4_splat(limit(least - spare));
    for (int k = 0; k < BY; k++) {
      float *at = large + ((y * BY + k) * width + x) * BY;
      wasm_v128_store(at, wasm_f32x4_pmin(wasm_f32x4_pmax(wasm_v128_load(at), bottom), top));
    }
  }
}
