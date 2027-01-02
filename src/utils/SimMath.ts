/**
 * Sine, arc tangent and the like differ in the last digit from browser to browser, and two computers that play the same
 * game would drift apart by it. The functions here use nothing but + - * / and the square root, which are the same
 * everywhere, and take the place of the built-in ones for the whole program. Write Math.pow for a broken power: `**` is the browser's own. After fdlibm (Sun Microsystems, 1993).
 */

const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, PI_LOW = 1.2246467991473532e-16;
/** pi/2 in three parts, so that angles of many turns lose nothing */
const P1 = 1.5707963267341256, P2 = 6.077100506303966e-11, P3 = 2.0222662487959506e-21;

/** sine for |x| <= pi/4; `y` is the rest that did not fit into x */
function kernelSin(x: number, y: number): number {
  const z = x * x, v = z * x;
  const r = 0.00833333333332248946 + z * (-0.000198412698298579493 + z * (2.75573137070700676e-6 + z * (-2.50507602534068634e-8 + z * 1.58969099521155010e-10)));
  return x - ((z * (0.5 * y - v * r) - y) - v * -0.166666666666666324);
}

function kernelCos(x: number, y: number): number {
  const z = x * x;
  const r = z * (0.0416666666666666019 + z * (-0.00138888888888741096 + z * (2.48015872894767294e-5 + z * (-2.75573143513906633e-7 + z * (2.08757232129817483e-9 + z * -1.13596475577881948e-11)))));
  const half = 0.5 * z, w = 1 - half;
  return w + (((1 - w) - half) + (z * r - x * y));
}

const rest = new Float64Array(2);
/** Takes off quarter turns: leaves `rest` (and its own rest) within pi/4 and returns how many it took, 0 to 3. */
function quarterTurns(x: number): number {
  if (x > 1e6 || x < -1e6) x %= 2 * PI;
  const n = Math.round(x / HALF_PI);
  const a = x - n * P1, b = n * P2, r = a - b;
  const low = n * P3 - ((a - r) - b);
  rest[0] = r - low;
  rest[1] = (r - rest[0]) - low;
  return n & 3;
}

export function sin(x: number): number {
  if (x < 0.785 && x > -0.785) return x === 0 ? x : kernelSin(x, 0);
  switch (quarterTurns(x)) {
    case 0: return kernelSin(rest[0], rest[1]);
    case 1: return kernelCos(rest[0], rest[1]);
    case 2: return -kernelSin(rest[0], rest[1]);
    default: return -kernelCos(rest[0], rest[1]);
  }
}

export function cos(x: number): number {
  if (x < 0.785 && x > -0.785) return kernelCos(x, 0);
  switch (quarterTurns(x)) {
    case 0: return kernelCos(rest[0], rest[1]);
    case 1: return -kernelSin(rest[0], rest[1]);
    case 2: return -kernelCos(rest[0], rest[1]);
    default: return kernelSin(rest[0], rest[1]);
  }
}

export function tan(x: number): number {
  return sin(x) / cos(x);
}

const ATAN_HIGH = [0.46364760900080609, 0.78539816339744828, 0.98279372324732905, 1.5707963267948966];
const ATAN_LOW = [2.2698777452961687e-17, 3.0616169978683830e-17, 1.3903311031230998e-17, 6.1232339957367660e-17];

export function atan(x: number): number {
  if (x !== x) return x;
  const positive = x < 0 ? -x : x;
  if (positive > 1e17) return x < 0 ? -HALF_PI : HALF_PI;
  let part = -1, t = positive;
  if (positive >= 2.4375) { part = 3; t = -1 / positive; }
  else if (positive >= 1.1875) { part = 2; t = (positive - 1.5) / (1 + 1.5 * positive); }
  else if (positive >= 0.6875) { part = 1; t = (positive - 1) / (positive + 1); }
  else if (positive >= 0.4375) { part = 0; t = (2 * positive - 1) / (2 + positive); }
  const z = t * t, w = z * z;
  const s = z * (0.333333333333329318 + w * (0.142857142725034664 + w * (0.0909088713343650656 + w * (0.0666107313738753121 + w * (0.0497687799461593236 + w * 0.0162858201153657824)))))
    + w * (-0.199999999998764832 + w * (-0.111111104054623558 + w * (-0.0769187620504482999 + w * (-0.0583357013379057348 + w * -0.0365315727442169155))));
  const angle = part < 0 ? t - t * s : ATAN_HIGH[part] - ((t * s - ATAN_LOW[part]) - t);
  return x < 0 || (x === 0 && 1 / x < 0) ? -angle : angle;
}

export function atan2(y: number, x: number): number {
  if (x !== x || y !== y) return NaN;
  const down = y < 0 || (y === 0 && 1 / y < 0), left = x < 0 || (x === 0 && 1 / x < 0);
  if (y === 0) return left ? (down ? -PI : PI) : y;
  if (x === 0) return down ? -HALF_PI : HALF_PI;
  const ay = down ? -y : y, ax = left ? -x : x;
  const angle = ay === Infinity && ax === Infinity ? PI / 4 : atan(ay / ax);
  const turned = left ? PI - (angle - PI_LOW) : angle;
  return down ? -turned : turned;
}

export function asin(x: number): number {
  return atan2(x, Math.sqrt((1 - x) * (1 + x)));
}

export function acos(x: number): number {
  return atan2(Math.sqrt((1 - x) * (1 + x)), x);
}

export function hypot(x = 0, y = 0, z = 0, ...more: number[]): number {
  let sum = x * x + y * y + z * z;
  for (const value of more) sum += value * value;
  return Math.sqrt(sum);
}

const LN2_HIGH = 0.6931471803691238, LN2_LOW = 1.9082149292705877e-10;
const double = new Float64Array(1), halves = new Uint32Array(double.buffer);

/** 2 to the power of a whole number */
function twoTo(n: number): number {
  if (n > 1023) return Infinity;
  if (n < -1022) return n < -1074 ? 0 : twoTo(n + 60) * 8.673617379884035e-19;
  halves[0] = 0;
  halves[1] = (n + 1023) << 20;
  return double[0];
}

export function exp(x: number): number {
  if (x !== x) return x;
  if (x > 709.782712893384) return Infinity;
  if (x < -745.1332191019411) return 0;
  const k = Math.round(x / 0.6931471805599453);
  const high = x - k * LN2_HIGH, low = k * LN2_LOW, r = high - low, t = r * r;
  const c = r - t * (0.166666666666666019 + t * (-0.00277777777770155933 + t * (6.61375632143793436e-5 + t * (-1.65339022054652515e-6 + t * 4.13813679705723846e-8))));
  const y = 1 - ((low - (r * c) / (2 - c)) - high);
  return k > 1000 ? y * twoTo(1000) * twoTo(k - 1000) : y * twoTo(k);
}

export function log(x: number): number {
  if (!(x >= 0)) return NaN;
  if (x === 0) return -Infinity;
  if (x === Infinity) return x;
  let k = 0;
  if (x < 2.2250738585072014e-308) { x *= 18014398509481984; k = -54; }
  double[0] = x;
  k += (halves[1] >>> 20) - 1023;
  halves[1] = (halves[1] & 0xfffff) | 0x3ff00000;
  let m = double[0];
  if (m > 1.4142135623730951) { m /= 2; k++; }
  const f = m - 1, s = f / (2 + f), z = s * s, w = z * z;
  const r = w * (0.399999999994094190 + w * (0.222221984321497839 + w * 0.153138376992093733))
    + z * (0.666666666666673513 + w * (0.285714287436623915 + w * (0.181835721616180501 + w * 0.147981986051165859)));
  const half = 0.5 * f * f;
  return k * LN2_HIGH - ((half - (s * (half + r) + k * LN2_LOW)) - f);
}

export function pow(x: number, y: number): number {
  if (y === 2) return x * x;
  if (y === 0.5) return Math.sqrt(x);
  if (y === Math.floor(y) && y > -64 && y < 64) {
    let result = 1, square = x;
    for (let n = y < 0 ? -y : y; n > 0; n = n >> 1, square *= square) if (n & 1) result *= square;
    return y < 0 ? 1 / result : result;
  }
  if (y !== y || x < 0 && y !== Math.floor(y)) return NaN;
  if (x === 1) return 1;
  const size = exp(y * log(x < 0 ? -x : x));
  return x < 0 && y % 2 !== 0 ? -size : size;
}

Object.assign(Math, { sin, cos, tan, atan, atan2, asin, acos, hypot, exp, log, pow });
