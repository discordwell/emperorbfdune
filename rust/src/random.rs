//! `simRng` of src/utils/DeterministicRNG.ts: one stream for all rules, on both sides of the door.
use crate::world::World;

/// 0 to 1, as Math.random
pub fn random(w: &mut World) -> f64 {
    let s = &mut w.random;
    let result = s[1].wrapping_mul(5).rotate_left(7).wrapping_mul(9) as u32;
    let t = s[1] << 9;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = s[3].rotate_left(11);
    result as f64 / 4294967296.0
}
