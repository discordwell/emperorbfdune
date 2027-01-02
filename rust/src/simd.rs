//! Several numbers at once. What four short ones find is looked at again one by one with the exact numbers, so they may find too much,
//! but never too little.
use core::ops::{Add, Div, Mul, Sub};

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32 as cpu;
#[cfg(target_arch = "x86_64")]
use core::arch::x86_64 as cpu;

/// Four numbers of a row
#[derive(Clone, Copy)]
pub struct F4(
    #[cfg(target_arch = "wasm32")] cpu::v128,
    #[cfg(target_arch = "x86_64")] cpu::__m128,
    #[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))] [f32; 4],
);

#[cfg(target_arch = "wasm32")]
impl F4 {
    #[inline(always)]
    pub fn all(v: f32) -> F4 { F4(cpu::f32x4_splat(v)) }
    #[inline(always)]
    pub fn of([a, b, c, d]: [f32; 4]) -> F4 { F4(cpu::f32x4(a, b, c, d)) }
    /// A bit for each that is not greater
    #[inline(always)]
    pub fn up_to(self, most: F4) -> u32 { cpu::i32x4_bitmask(cpu::f32x4_le(self.0, most.0)) as u32 }
}
#[cfg(target_arch = "wasm32")]
impl Add for F4 { type Output = F4; #[inline(always)] fn add(self, o: F4) -> F4 { F4(cpu::f32x4_add(self.0, o.0)) } }
#[cfg(target_arch = "wasm32")]
impl Sub for F4 { type Output = F4; #[inline(always)] fn sub(self, o: F4) -> F4 { F4(cpu::f32x4_sub(self.0, o.0)) } }
#[cfg(target_arch = "wasm32")]
impl Mul for F4 { type Output = F4; #[inline(always)] fn mul(self, o: F4) -> F4 { F4(cpu::f32x4_mul(self.0, o.0)) } }

// SSE2 belongs to every processor of this kind
#[cfg(target_arch = "x86_64")]
impl F4 {
    #[inline(always)]
    pub fn all(v: f32) -> F4 { F4(unsafe { cpu::_mm_set1_ps(v) }) }
    #[inline(always)]
    pub fn of(v: [f32; 4]) -> F4 { F4(unsafe { cpu::_mm_loadu_ps(v.as_ptr()) }) }
    #[inline(always)]
    pub fn up_to(self, most: F4) -> u32 { unsafe { cpu::_mm_movemask_ps(cpu::_mm_cmple_ps(self.0, most.0)) as u32 } }
}
#[cfg(target_arch = "x86_64")]
impl Add for F4 { type Output = F4; #[inline(always)] fn add(self, o: F4) -> F4 { F4(unsafe { cpu::_mm_add_ps(self.0, o.0) }) } }
#[cfg(target_arch = "x86_64")]
impl Sub for F4 { type Output = F4; #[inline(always)] fn sub(self, o: F4) -> F4 { F4(unsafe { cpu::_mm_sub_ps(self.0, o.0) }) } }
#[cfg(target_arch = "x86_64")]
impl Mul for F4 { type Output = F4; #[inline(always)] fn mul(self, o: F4) -> F4 { F4(unsafe { cpu::_mm_mul_ps(self.0, o.0) }) } }

#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))]
impl F4 {
    pub fn all(v: f32) -> F4 { F4([v; 4]) }
    pub fn of(v: [f32; 4]) -> F4 { F4(v) }
    pub fn up_to(self, most: F4) -> u32 { (0..4).fold(0, |bits, i| bits | ((self.0[i] <= most.0[i]) as u32) << i) }
}
#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))]
impl Add for F4 { type Output = F4; fn add(self, o: F4) -> F4 { F4(core::array::from_fn(|i| self.0[i] + o.0[i])) } }
#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))]
impl Sub for F4 { type Output = F4; fn sub(self, o: F4) -> F4 { F4(core::array::from_fn(|i| self.0[i] - o.0[i])) } }
#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))]
impl Mul for F4 { type Output = F4; fn mul(self, o: F4) -> F4 { F4(core::array::from_fn(|i| self.0[i] * o.0[i])) } }

impl F4 {
    #[inline(always)]
    pub fn from(row: &[f32], at: usize) -> F4 { F4::of(row[at..at + 4].try_into().unwrap()) }
    /// For a distance: its square, and a little more than that
    #[inline(always)]
    pub fn widened(self) -> F4 { self * self * F4::all(SLACK) + F4::all(GRAIN) }
}

/// Two exact numbers: the same arithmetic as one after the other
#[derive(Clone, Copy)]
pub struct D2(
    #[cfg(target_arch = "wasm32")] cpu::v128,
    #[cfg(target_arch = "x86_64")] cpu::__m128d,
    #[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))] [f64; 2],
);

macro_rules! both {
    ($($of:ident $does:ident $sign:tt $wasm:ident $x86:ident;)*) => { $(
        impl $of for D2 {
            type Output = D2;
            #[inline(always)]
            fn $does(self, o: D2) -> D2 {
                #[cfg(target_arch = "wasm32")] { D2(cpu::$wasm(self.0, o.0)) }
                #[cfg(target_arch = "x86_64")] { D2(unsafe { cpu::$x86(self.0, o.0) }) }
                #[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))] { D2([self.0[0] $sign o.0[0], self.0[1] $sign o.0[1]]) }
            }
        }
    )* };
}
both! { Add add + f64x2_add _mm_add_pd; Sub sub - f64x2_sub _mm_sub_pd; Mul mul * f64x2_mul _mm_mul_pd; Div div / f64x2_div _mm_div_pd; }

#[cfg(target_arch = "wasm32")]
impl D2 {
    #[inline(always)]
    pub fn of([a, b]: [f64; 2]) -> D2 { D2(cpu::f64x2(a, b)) }
    #[inline(always)]
    pub fn sqrt(self) -> D2 { D2(cpu::f64x2_sqrt(self.0)) }
    #[inline(always)]
    pub fn over(self, o: D2) -> Which { Which(cpu::f64x2_gt(self.0, o.0)) }
    /// The other one where that is greater, or smaller
    #[inline(always)]
    pub fn or_more(self, o: D2) -> D2 { D2(cpu::f64x2_pmax(self.0, o.0)) }
    #[inline(always)]
    pub fn or_less(self, o: D2) -> D2 { D2(cpu::f64x2_pmin(self.0, o.0)) }
    #[inline(always)]
    pub fn get(self, lane: usize) -> f64 { if lane == 0 { cpu::f64x2_extract_lane::<0>(self.0) } else { cpu::f64x2_extract_lane::<1>(self.0) } }
}
#[cfg(target_arch = "x86_64")]
impl D2 {
    #[inline(always)]
    pub fn of(v: [f64; 2]) -> D2 { D2(unsafe { cpu::_mm_loadu_pd(v.as_ptr()) }) }
    #[inline(always)]
    pub fn sqrt(self) -> D2 { D2(unsafe { cpu::_mm_sqrt_pd(self.0) }) }
    #[inline(always)]
    pub fn over(self, o: D2) -> Which { Which(unsafe { cpu::_mm_cmpgt_pd(self.0, o.0) }) }
    #[inline(always)]
    pub fn or_more(self, o: D2) -> D2 { D2(unsafe { cpu::_mm_max_pd(o.0, self.0) }) }
    #[inline(always)]
    pub fn or_less(self, o: D2) -> D2 { D2(unsafe { cpu::_mm_min_pd(o.0, self.0) }) }
    #[inline(always)]
    pub fn get(self, lane: usize) -> f64 { let mut v = [0.0; 2]; unsafe { cpu::_mm_storeu_pd(v.as_mut_ptr(), self.0) }; v[lane & 1] }
}
#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))]
impl D2 {
    pub fn of(v: [f64; 2]) -> D2 { D2(v) }
    pub fn sqrt(self) -> D2 { D2(self.0.map(f64::sqrt)) }
    pub fn over(self, o: D2) -> Which { Which([self.0[0] > o.0[0], self.0[1] > o.0[1]]) }
    pub fn or_more(self, o: D2) -> D2 { o.over(self).pick(o, self) }
    pub fn or_less(self, o: D2) -> D2 { self.over(o).pick(o, self) }
    pub fn get(self, lane: usize) -> f64 { self.0[lane & 1] }
}

/// For which of two something holds: `D2::over` says which are greater.
#[derive(Clone, Copy)]
pub struct Which(
    #[cfg(target_arch = "wasm32")] cpu::v128,
    #[cfg(target_arch = "x86_64")] cpu::__m128d,
    #[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))] [bool; 2],
);
#[cfg(target_arch = "wasm32")]
impl Which {
    #[inline(always)]
    pub fn and(self, o: Which) -> Which { Which(cpu::v128_and(self.0, o.0)) }
    #[inline(always)]
    pub fn pick(self, yes: D2, no: D2) -> D2 { D2(cpu::v128_bitselect(yes.0, no.0, self.0)) }
}
#[cfg(target_arch = "x86_64")]
impl Which {
    #[inline(always)]
    pub fn and(self, o: Which) -> Which { Which(unsafe { cpu::_mm_and_pd(self.0, o.0) }) }
    #[inline(always)]
    pub fn pick(self, yes: D2, no: D2) -> D2 { D2(unsafe { cpu::_mm_or_pd(cpu::_mm_and_pd(self.0, yes.0), cpu::_mm_andnot_pd(self.0, no.0)) }) }
}
#[cfg(not(any(target_arch = "wasm32", target_arch = "x86_64")))]
impl Which {
    pub fn and(self, o: Which) -> Which { Which([self.0[0] && o.0[0], self.0[1] && o.0[1]]) }
    pub fn pick(self, yes: D2, no: D2) -> D2 { D2([if self.0[0] { yes.0[0] } else { no.0[0] }, if self.0[1] { yes.0[1] } else { no.0[1] }]) }
}

impl D2 {
    #[inline(always)]
    pub fn all(v: f64) -> D2 { D2::of([v, v]) }
    #[inline(always)]
    pub fn from(row: &[f64], at: usize) -> D2 { D2::of([row[at], row[at + 1]]) }
}

/// Numbers of 32 bits lose the last digits. This much more is let through: far more than that is, and less than anybody notices.
pub const SLACK: f32 = 1.0001;
pub const GRAIN: f32 = 0.001;

/// Writes down the places in a row of all that lie within `reach` of a point, in their order.
pub fn near_ones(xs: &[f32], zs: &[f32], x: f32, z: f32, reach: f32, found: &mut Vec<u32>) {
    found.clear();
    let most = reach * reach * SLACK + GRAIN;
    let (four_x, four_z, four_most) = (F4::all(x), F4::all(z), F4::all(most));
    let (rows_x, rest_x) = xs.as_chunks::<4>();
    let (rows_z, rest_z) = zs.as_chunks::<4>();
    for (i, (&xs, &zs)) in rows_x.iter().zip(rows_z).enumerate() {
        let (dx, dz) = (F4::of(xs) - four_x, F4::of(zs) - four_z);
        let mut hits = (dx * dx + dz * dz).up_to(four_most);
        while hits != 0 {
            found.push(i as u32 * 4 + hits.trailing_zeros());
            hits &= hits - 1;
        }
    }
    for (i, (&ox, &oz)) in rest_x.iter().zip(rest_z).enumerate() {
        let (dx, dz) = (ox - x, oz - z);
        if dx * dx + dz * dz <= most { found.push((rows_x.len() * 4 + i) as u32); }
    }
}
