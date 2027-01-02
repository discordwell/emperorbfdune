//! Sine, arc tangent and the like, and the arithmetic of JavaScript where Rust's differs. The same numbers as
//! src/utils/SimMath.ts to the last digit, on every machine: nothing but + - * / and the square root.

pub const PI: f64 = 3.141592653589793;
pub const TAU: f64 = 2.0 * PI;
const HALF_PI: f64 = 1.5707963267948966;
const PI_LOW: f64 = 1.2246467991473532e-16;
const P1: f64 = 1.5707963267341256;
const P2: f64 = 6.077100506303966e-11;
const P3: f64 = 2.0222662487959506e-21;

fn kernel_sin(x: f64, y: f64) -> f64 {
    let z = x * x;
    let v = z * x;
    let r = 0.00833333333332248946 + z * (-0.000198412698298579493 + z * (2.75573137070700676e-6 + z * (-2.50507602534068634e-8 + z * 1.58969099521155010e-10)));
    x - ((z * (0.5 * y - v * r) - y) - v * -0.166666666666666324)
}

fn kernel_cos(x: f64, y: f64) -> f64 {
    let z = x * x;
    let r = z * (0.0416666666666666019 + z * (-0.00138888888888741096 + z * (2.48015872894767294e-5 + z * (-2.75573143513906633e-7 + z * (2.08757232129817483e-9 + z * -1.13596475577881948e-11)))));
    let half = 0.5 * z;
    let w = 1.0 - half;
    w + (((1.0 - w) - half) + (z * r - x * y))
}

fn quarter_turns(mut x: f64) -> (i32, f64, f64) {
    if !(-1e6..=1e6).contains(&x) { x %= 2.0 * PI; }
    let n = round(x / HALF_PI);
    let a = x - n * P1;
    let b = n * P2;
    let r = a - b;
    let low = n * P3 - ((a - r) - b);
    let high = r - low;
    (n as i64 as i32 & 3, high, (r - high) - low)
}

pub fn sin(x: f64) -> f64 {
    if x < 0.785 && x > -0.785 { return if x == 0.0 { x } else { kernel_sin(x, 0.0) }; }
    let (turns, high, low) = quarter_turns(x);
    match turns { 0 => kernel_sin(high, low), 1 => kernel_cos(high, low), 2 => -kernel_sin(high, low), _ => -kernel_cos(high, low) }
}

pub fn cos(x: f64) -> f64 {
    if x < 0.785 && x > -0.785 { return kernel_cos(x, 0.0); }
    let (turns, high, low) = quarter_turns(x);
    match turns { 0 => kernel_cos(high, low), 1 => -kernel_sin(high, low), 2 => -kernel_cos(high, low), _ => kernel_sin(high, low) }
}

/// Both at once, for less than one and a half of them
pub fn sin_cos(x: f64) -> (f64, f64) {
    if x < 0.785 && x > -0.785 { return (if x == 0.0 { x } else { kernel_sin(x, 0.0) }, kernel_cos(x, 0.0)); }
    let (turns, high, low) = quarter_turns(x);
    let (s, c) = (kernel_sin(high, low), kernel_cos(high, low));
    match turns { 0 => (s, c), 1 => (c, -s), 2 => (-s, -c), _ => (-c, s) }
}

const ATAN_HIGH: [f64; 4] = [0.46364760900080609, 0.78539816339744828, 0.98279372324732905, 1.5707963267948966];
const ATAN_LOW: [f64; 4] = [2.2698777452961687e-17, 3.0616169978683830e-17, 1.3903311031230998e-17, 6.1232339957367660e-17];

pub fn atan(x: f64) -> f64 {
    if x.is_nan() { return x; }
    let positive = if x < 0.0 { -x } else { x };
    if positive > 1e17 { return if x < 0.0 { -HALF_PI } else { HALF_PI }; }
    let (mut part, mut t) = (4, positive);
    if positive >= 2.4375 { part = 3; t = -1.0 / positive; }
    else if positive >= 1.1875 { part = 2; t = (positive - 1.5) / (1.0 + 1.5 * positive); }
    else if positive >= 0.6875 { part = 1; t = (positive - 1.0) / (positive + 1.0); }
    else if positive >= 0.4375 { part = 0; t = (2.0 * positive - 1.0) / (2.0 + positive); }
    let z = t * t;
    let w = z * z;
    let s = z * (0.333333333333329318 + w * (0.142857142725034664 + w * (0.0909088713343650656 + w * (0.0666107313738753121 + w * (0.0497687799461593236 + w * 0.0162858201153657824)))))
        + w * (-0.199999999998764832 + w * (-0.111111104054623558 + w * (-0.0769187620504482999 + w * (-0.0583357013379057348 + w * -0.0365315727442169155))));
    let angle = if part == 4 { t - t * s } else { ATAN_HIGH[part] - ((t * s - ATAN_LOW[part]) - t) };
    if x < 0.0 || (x == 0.0 && x.is_sign_negative()) { -angle } else { angle }
}

pub fn atan2(y: f64, x: f64) -> f64 {
    if x.is_nan() || y.is_nan() { return f64::NAN; }
    let down = y < 0.0 || (y == 0.0 && y.is_sign_negative());
    let left = x < 0.0 || (x == 0.0 && x.is_sign_negative());
    if y == 0.0 { return if left { if down { -PI } else { PI } } else { y }; }
    if x == 0.0 { return if down { -HALF_PI } else { HALF_PI }; }
    let ay = if down { -y } else { y };
    let ax = if left { -x } else { x };
    let angle = if ay == f64::INFINITY && ax == f64::INFINITY { PI / 4.0 } else { atan(ay / ax) };
    let turned = if left { PI - (angle - PI_LOW) } else { angle };
    if down { -turned } else { turned }
}

/// Math.hypot of SimMath.ts
#[inline(always)]
pub fn hypot(x: f64, y: f64) -> f64 { (x * x + y * y + 0.0).sqrt() }

/// Math.round: halves go up, also below zero
#[inline(always)]
pub fn round(x: f64) -> f64 { let floor = x.floor(); if x - floor >= 0.5 { floor + 1.0 } else { floor } }

/// Math.min and Math.max: NaN if one of them is
#[inline(always)]
pub fn min(a: f64, b: f64) -> f64 { if a < b || a.is_nan() { a } else if a == b { if a.is_sign_negative() { a } else { b } } else { b } }
#[inline(always)]
pub fn max(a: f64, b: f64) -> f64 { if a > b || a.is_nan() { a } else if a == b { if a.is_sign_negative() { b } else { a } } else { b } }

/// Math.sign
#[inline(always)]
pub fn sign(x: f64) -> f64 { if x > 0.0 { 1.0 } else if x < 0.0 { -1.0 } else { x } }

/// A number that JavaScript puts into a column of whole numbers
#[inline(always)]
pub fn to_i32(x: f64) -> i32 { if x.abs() < 2147483648.0 { x as i32 } else if x.is_finite() { (x % 4294967296.0) as i64 as i32 } else { 0 } }

pub fn angle_between(x1: f64, z1: f64, x2: f64, z2: f64) -> f64 { atan2(x2 - x1, z2 - z1) }

pub fn step_angle(a: f64, b: f64, most: f64) -> f64 {
    let mut diff = b - a;
    while diff > PI { diff -= TAU; }
    while diff < -PI { diff += TAU; }
    if diff.abs() <= most { return b; }
    a + sign(diff) * most
}

pub fn wrap(mut angle: f64) -> f64 {
    while angle > PI { angle -= TAU; }
    while angle < -PI { angle += TAU; }
    angle
}
