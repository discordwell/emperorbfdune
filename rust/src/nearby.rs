//! Who stands near a place: src/simulation/combat/Nearby.ts. The units lie sorted by cells in one row of memory, those of a cell
//! in the order of the query, and cells beside each other lie beside each other. Made anew in every step, and not changed in it.
use crate::between::target_of;
use crate::fighters::{lives, rest, FOE};
use crate::lists::attack_moves;
use crate::math::{max, min};
use crate::world::{at, World, MAX, SIDES};

const CELL: f64 = 8.0;
const TILE: f64 = 2.0;
/// No side has this number.
const NOBODY: u8 = 254;

/// For a map of so many tiles
pub fn fit(w: &mut World) {
    w.nb_w[0] = (w.map_width[0] as f64 * TILE / CELL).ceil() as i32;
    w.nb_h[0] = (w.map_height[0] as f64 * TILE / CELL).ceil() as i32;
}

#[inline(always)]
fn cell(v: f64, size: i32) -> usize { min(size as f64 - 1.0, max(0.0, (v / CELL).floor())) as usize }

pub fn rebuild(w: &mut World) {
    let (wide, high) = (w.nb_w[0], w.nb_h[0]);
    let cells = (wide * high) as usize;
    let known = w.units_count[0] as usize;
    let all = known + w.nb_wild_count[0] as usize;
    w.nb_start[..=cells].fill(0);
    // First how many stand in each cell, then from the last to the first each to his place at its end
    for i in 0..all {
        let eid = if i < known { w.units[i] } else { w.nb_wild[i - known] };
        let e = at(eid);
        let c = if lives(w, eid) { (cell(w.Position_x[e] as f64, wide) + cell(w.Position_z[e] as f64, high) * wide as usize) as i32 } else { -1 };
        w.nb_cell[i & (MAX - 1)] = c;
        if c >= 0 { w.nb_start[c as usize] += 1; }
    }
    for c in 1..=cells { w.nb_start[c] += w.nb_start[c - 1]; }
    for i in (0..all).rev() {
        let c = w.nb_cell[i & (MAX - 1)];
        if c < 0 { continue; }
        let end = &mut w.nb_start[c as usize];
        *end -= 1;
        let (place, eid) = (*end as usize & (MAX - 1), if i < known { w.units[i] } else { w.nb_wild[i - known] });
        let e = at(eid);
        w.nb_eids[place] = eid;
        w.nb_at[e] = place as i32;
        w.nb_x[place] = w.Position_x[e];
        w.nb_z[place] = w.Position_z[e];
        w.nb_body[place] = w.Body_radius[e];
        w.nb_range[place] = w.Combat_attackRange[e];
        w.nb_side[place] = w.Owner_playerId[e];
        w.nb_fighting[place] = if fights(w, eid) { w.Owner_playerId[e] } else { NOBODY };
    }
    let mut count = 0;
    for i in 0..w.buildings_count[0] as usize {
        let eid = w.buildings[i];
        if !lives(w, eid) { continue; }
        let e = at(eid);
        w.nb_buildings[count] = eid;
        w.nb_houseX[count] = w.Position_x[e];
        w.nb_houseZ[count] = w.Position_z[e];
        w.nb_houseHalfX[count] = w.Body_halfX[e];
        w.nb_houseHalfZ[count] = w.Body_halfZ[e];
        w.nb_houseSide[count] = w.Owner_playerId[e];
        count += 1;
    }
    w.nb_buildings_count[0] = count as i32;
}

/// On an attack-move and at somebody, or setting up his gun for it
fn fights(w: &World, eid: i32) -> bool { attack_moves::has(w, eid) && (target_of(w, eid) >= 0 || w.ft_idle[at(eid)] & rest::SETTING_UP != 0) }

/// Something of him has changed in the middle of a step: his side, his range, or that he fights now.
pub fn changed(w: &mut World, eid: i32) {
    let e = at(eid);
    let place = w.nb_at[e] as usize & (MAX - 1);
    if w.nb_eids[place] != eid { return; }
    w.nb_range[place] = w.Combat_attackRange[e];
    w.nb_side[place] = w.Owner_playerId[e];
    // Who has stopped may stay in it: each is looked at closely afterwards
    if w.nb_fighting[place] != NOBODY || fights(w, eid) { w.nb_fighting[place] = w.Owner_playerId[e]; }
}

/// The units in the cells that a square around a point touches, `most` at the most: pieces of `nb_eids`, one for each row of cells
#[derive(Clone, Copy)]
pub struct Square { x0: usize, x1: usize, z: usize, z1: usize, wide: usize, left: usize }

pub fn square(w: &World, x: f64, z: f64, radius: f64, most: usize) -> Square {
    let (wide, high) = (w.nb_w[0], w.nb_h[0]);
    Square { x0: cell(x - radius, wide), x1: cell(x + radius, wide), z: cell(z - radius, high), z1: cell(z + radius, high), wide: wide as usize, left: most }
}

impl Square {
    /// First and behind the last of the next piece
    #[inline(always)]
    pub fn next(&mut self, w: &World) -> Option<(usize, usize)> {
        if self.z > self.z1 || self.left == 0 { return None; }
        let row = self.z * self.wide;
        self.z += 1;
        let (start, end) = (w.nb_start[row + self.x0] as usize, w.nb_start[row + self.x1 + 1] as usize);
        let end = end.min(start + self.left);
        self.left -= end - start;
        Some((start, end))
    }
}

/// Shows `look` each of them in turn. `look` may do what it wants: nobody is moved to another cell before the next step.
#[inline(always)]
pub fn each(w: &mut World, x: f64, z: f64, radius: f64, most: usize, mut look: impl FnMut(&mut World, i32)) {
    let mut pieces = square(w, x, z, radius, most);
    while let Some((start, end)) = pieces.next(w) {
        for i in start..end { let eid = w.nb_eids[i & (MAX - 1)]; look(w, eid); }
    }
}

/// Writes them into `nb_found` and says how many there are, for TypeScript.
pub fn list(w: &mut World, x: f64, z: f64, radius: f64, most: usize) -> usize {
    let mut count = 0;
    each(w, x, z, radius, most.min(MAX), |w, eid| { w.nb_found[count & (MAX - 1)] = eid; count += 1; });
    count
}

// --- A first look over sixteen at once, which lets nobody go whom the exact rule would take ---

/// So much farther than asked for it looks, since it counts with fewer digits
const SPARE: f64 = 0.01;

/// `passes`: by side, 0 = look at him
#[derive(Clone, Copy)]
pub struct Around { x: f32, z: f32, reach: f32, passes: [u8; SIDES] }

impl Around {
    /// Whoever `side` takes for an enemy (`all`: everybody), up to `reach` from the edge of his body
    pub fn foes(w: &World, side: i32, all: bool, x: f64, z: f64, reach: f64) -> Around {
        let mut passes = [0; SIDES];
        if !all && side < SIDES as i32 { for to in 0..SIDES { passes[to] = (w.relations[side as usize * SIDES + to] != FOE) as u8; } }
        Around { x: x as f32, z: z as f32, reach: (reach + SPARE) as f32, passes }
    }
    pub fn all(w: &World, x: f64, z: f64, reach: f64) -> Around { Around::foes(w, 0, true, x, z, reach) }
    /// Those of one side. Who belongs to none of the table comes too.
    pub fn own(side: i32, x: f64, z: f64, reach: f64) -> Around {
        let mut passes = [1; SIDES];
        if let Some(own) = passes.get_mut(side as usize) { *own = 0; }
        Around { x: x as f32, z: z as f32, reach: (reach + SPARE) as f32, passes }
    }
}

/// Shows `look` whoever of `eids` from `from` up to `end` has his bit in `first_look`, which looks at sixteen places at once.
#[inline(always)]
fn sift(w: &mut World, mut from: usize, end: usize, eids: fn(&World, usize) -> i32, first_look: impl Fn(&World, usize) -> u32, look: &mut impl FnMut(&mut World, i32)) {
    while from < end {
        let mut bits = first_look(w, from & (MAX - 1)) & if end - from >= 16 { 0xffff } else { (1 << (end - from)) - 1 };
        while bits != 0 {
            let eid = eids(w, (from + bits.trailing_zeros() as usize) & (MAX - 1));
            bits &= bits - 1;
            look(w, eid);
        }
        from += 16;
    }
}

/// Like `each`, in the same order, but only those who may be meant.
#[inline(always)]
pub fn each_within(w: &mut World, x: f64, z: f64, radius: f64, most: usize, around: Around, mut look: impl FnMut(&mut World, i32)) {
    let mut pieces = square(w, x, z, radius, most);
    while let Some((start, end)) = pieces.next(w) { sift(w, start, end, |w, i| w.nb_eids[i], |w, i| wide::within(w, i, &around), &mut look); }
}

/// The same with all of a side who fight on an attack-move and shoot at least so far
#[inline(always)]
pub fn each_fighting(w: &mut World, x: f64, z: f64, radius: f64, most: usize, side: i32, range: f64, mut look: impl FnMut(&mut World, i32)) {
    let mut pieces = square(w, x, z, radius, most);
    let range = (range - SPARE) as f32;
    while let Some((start, end)) = pieces.next(w) { sift(w, start, end, |w, i| w.nb_eids[i], |w, i| wide::fighting(w, i, side as u8, range), &mut look); }
}

/// The same with all buildings that stood when the step began. They do not change sides while combat runs.
#[inline(always)]
pub fn each_building(w: &mut World, around: Around, mut look: impl FnMut(&mut World, i32)) {
    sift(w, 0, w.nb_buildings_count[0] as usize, |w, i| w.nb_buildings[i], |w, i| wide::houses(w, i, &around), &mut look);
}

#[cfg(target_arch = "wasm32")]
mod wide {
    use super::*;
    use core::arch::wasm32::*;

    #[inline(always)]
    fn floats(column: &[f32; MAX + 16], from: usize) -> v128 { debug_assert!(from + 4 <= MAX + 16); unsafe { v128_load(column.as_ptr().add(from) as *const v128) } }
    #[inline(always)]
    fn bytes(column: &[u8; MAX + 16], from: usize) -> v128 { debug_assert!(from + 16 <= MAX + 16); unsafe { v128_load(column.as_ptr().add(from) as *const v128) } }

    /// Sides outside of the table give 0: they are everybody's enemies.
    #[inline(always)]
    fn meant(sides: v128, around: &Around) -> u32 {
        let passes = unsafe { v128_load(around.passes.as_ptr() as *const v128) };
        i8x16_bitmask(i8x16_eq(i8x16_swizzle(passes, sides), i8x16_splat(0))) as u32
    }

    /// A bit for each of the sixteen from `from` on, which is below MAX
    #[inline(always)]
    pub fn within(w: &World, from: usize, around: &Around) -> u32 {
        let sides = meant(bytes(&w.nb_side, from), around);
        if sides == 0 { return 0; }
        let (x, z, reach) = (f32x4_splat(around.x), f32x4_splat(around.z), f32x4_splat(around.reach));
        let mut near = 0;
        for n in 0..4 {
            if sides >> (n * 4) & 15 == 0 { continue; }
            let i = from + n * 4;
            let (dx, dz, far) = (f32x4_sub(floats(&w.nb_x, i), x), f32x4_sub(floats(&w.nb_z, i), z), f32x4_add(floats(&w.nb_body, i), reach));
            near |= (i32x4_bitmask(f32x4_le(f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dz, dz)), f32x4_mul(far, far))) as u32) << (n * 4);
        }
        sides & near
    }

    #[inline(always)]
    pub fn houses(w: &World, from: usize, around: &Around) -> u32 {
        let sides = meant(bytes(&w.nb_houseSide, from), around);
        if sides == 0 { return 0; }
        let (x, z, reach, none) = (f32x4_splat(around.x), f32x4_splat(around.z), f32x4_splat(around.reach), f32x4_splat(0.0));
        let mut near = 0;
        for n in 0..4 {
            if sides >> (n * 4) & 15 == 0 { continue; }
            let i = from + n * 4;
            let dx = f32x4_max(none, f32x4_sub(f32x4_abs(f32x4_sub(floats(&w.nb_houseX, i), x)), floats(&w.nb_houseHalfX, i)));
            let dz = f32x4_max(none, f32x4_sub(f32x4_abs(f32x4_sub(floats(&w.nb_houseZ, i), z)), floats(&w.nb_houseHalfZ, i)));
            near |= (i32x4_bitmask(f32x4_le(f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dz, dz)), f32x4_mul(reach, reach))) as u32) << (n * 4);
        }
        sides & near
    }

    #[inline(always)]
    pub fn fighting(w: &World, from: usize, side: u8, range: f32) -> u32 {
        let sides = i8x16_bitmask(i8x16_eq(bytes(&w.nb_fighting, from), u8x16_splat(side))) as u32;
        if sides == 0 { return 0; }
        let (mut far, least) = (0, f32x4_splat(range));
        for n in 0..4 { far |= (i32x4_bitmask(f32x4_ge(floats(&w.nb_range, from + n * 4), least)) as u32) << (n * 4); }
        sides & far
    }
}

#[cfg(not(target_arch = "wasm32"))]
mod wide {
    use super::*;

    fn is_meant(side: u8, around: &Around) -> bool { around.passes.get(side as usize).is_none_or(|&passes| passes == 0) }

    pub fn within(w: &World, from: usize, around: &Around) -> u32 {
        (from..from + 16).enumerate().fold(0, |bits, (n, i)| {
            let (dx, dz, far) = (w.nb_x[i] - around.x, w.nb_z[i] - around.z, w.nb_body[i] + around.reach);
            bits | ((is_meant(w.nb_side[i], around) && dx * dx + dz * dz <= far * far) as u32) << n
        })
    }

    pub fn houses(w: &World, from: usize, around: &Around) -> u32 {
        (from..from + 16).enumerate().fold(0, |bits, (n, i)| {
            let (dx, dz) = (((w.nb_houseX[i] - around.x).abs() - w.nb_houseHalfX[i]).max(0.0), ((w.nb_houseZ[i] - around.z).abs() - w.nb_houseHalfZ[i]).max(0.0));
            bits | ((is_meant(w.nb_houseSide[i], around) && dx * dx + dz * dz <= around.reach * around.reach) as u32) << n
        })
    }

    pub fn fighting(w: &World, from: usize, side: u8, range: f32) -> u32 {
        (0..16).fold(0, |bits, n| bits | ((w.nb_fighting[from + n] == side && w.nb_range[from + n] >= range) as u32) << n)
    }
}
