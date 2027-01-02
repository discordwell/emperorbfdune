//! Short questions about units and buildings: src/simulation/combat/Fighters.ts and Diplomacy.ts.
use crate::math::{max, min};
use crate::world::{at, World, ARMOURS, GUNS_OF_ONE, LOADOUTS, RANKS, SIDES};

pub const FRIEND: u8 = 0;
pub const FOE: u8 = 2;
pub const HOSTILE: i32 = 14;
pub const DESERT: i32 = 255;

/// Bits of `ft_idle` (Rest)
pub mod rest {
    pub const OTHER: u8 = 1; pub const FUSE: u8 = 2; pub const SETTING_UP: u8 = 4; pub const ASLEEP: u8 = 8; pub const CALLING: u8 = 16; pub const FLEEING: u8 = 32; pub const RISING: u8 = 64;
    pub const ROOTED: u8 = FUSE | SETTING_UP | ASLEEP | CALLING;
}

#[inline(always)]
pub fn owner(w: &World, eid: i32) -> i32 { w.Owner_playerId[at(eid)] as i32 }

#[inline(always)]
pub fn relation(w: &World, from: i32, to: i32) -> u8 {
    if (from as usize) < SIDES && (to as usize) < SIDES { w.relations[from as usize * SIDES + to as usize] } else if from == to { FRIEND } else { FOE }
}

/// Does this side fire at that unit or building without being told?
#[inline(always)]
pub fn is_foe(w: &World, side: i32, eid: i32) -> bool { relation(w, side, owner(w, eid)) == FOE }
/// Its own, or an ally's
#[inline(always)]
pub fn is_friend(w: &World, side: i32, eid: i32) -> bool { relation(w, side, owner(w, eid)) == FRIEND }
/// Made by a mission script, or the map's own: no player leads it
#[inline(always)]
pub fn is_unled(w: &World, side: i32) -> bool { side >= w.led_sides[0] }

/// A person or a computer player commands it. The guards and squads of a mission script stand and march each for themselves.
#[inline(always)]
pub fn is_led(w: &World, eid: i32) -> bool { !is_unled(w, owner(w, eid)) }

#[inline(always)]
pub fn lives(w: &World, eid: i32) -> bool {
    let e = at(eid);
    w.ft_loadout[e] >= 0 && w.Health_current[e] > 0.0 && w.Position_x[e] >= 0.0 && w.ft_aboard[e] == 0
}

/// A bit for each side whose sight this one has
#[inline(always)]
pub fn eyes_of(w: &World, side: i32) -> u16 { if (side as usize) < SIDES { w.eyes[side as usize] } else { 0 } }

#[inline(always)]
pub fn shown_to(w: &World, eid: i32, player: i32) -> bool {
    let e = at(eid);
    w.ft_hidden[e] == 0 || w.ft_foundBy[e] & eyes_of(w, player) != 0 || (owner(w, eid) != player && is_friend(w, player, eid))
}

/// Its entry in the tables of the arsenal
#[inline(always)]
pub fn of(w: &World, eid: i32) -> usize { w.ft_loadout[at(eid)] as usize & (LOADOUTS - 1) }
/// Its rank there
#[inline(always)]
pub fn rank(w: &World, eid: i32) -> usize { let lo = of(w, eid); lo * RANKS + (w.Veterancy_rank[at(eid)] as usize).min(w.lo_ranks[lo] as usize - 1) }
#[inline(always)]
pub fn gun(w: &World, lo: usize, n: usize) -> usize { w.lo_guns[lo * GUNS_OF_ONE + n] as usize }
#[inline(always)]
pub fn gun_count(w: &World, lo: usize) -> usize { w.lo_gunCount[lo] as usize }

/// Damage per step to be expected against a target
#[inline(always)]
pub fn power_against(w: &World, eid: i32, target: i32) -> f64 {
    let (e, t) = (at(eid), at(target));
    w.lo_power[(of(w, eid) * 4 + w.ft_deployed[e] as usize * 2 + w.ft_flies[t] as usize) * ARMOURS + w.Armour_type[t] as usize]
}

/// From a point to the edge of a body; 0 inside
#[inline(always)]
pub fn gap_to(w: &World, x: f64, z: f64, target: i32) -> f64 {
    let t = at(target);
    let dx = (w.Position_x[t] as f64 - x).abs();
    let dz = (w.Position_z[t] as f64 - z).abs();
    if w.ft_building[t] != 0 {
        let ox = max(0.0, dx - w.Body_halfX[t] as f64);
        let oz = max(0.0, dz - w.Body_halfZ[t] as f64);
        return (ox * ox + oz * oz).sqrt();
    }
    max(0.0, (dx * dx + dz * dz).sqrt() - w.Body_radius[t] as f64)
}

/// Height of the ground (TerrainRenderer.getHeightAt)
pub fn height_at(w: &World, x: f64, z: f64) -> f64 {
    let (fx, fz) = (x / 2.0, z / 2.0);
    let (tx, tz) = (fx.floor(), fz.floor());
    let (gw, gh) = (w.map_width[0] as f64, w.map_height[0] as f64);
    let tx0 = if tx < 0.0 { 0.0 } else if tx >= gw { gw - 1.0 } else { tx };
    let tz0 = if tz < 0.0 { 0.0 } else if tz >= gh { gh - 1.0 } else { tz };
    let (tx1, tz1) = (min(tx0 + 1.0, gw) as usize, min(tz0 + 1.0, gh) as usize);
    let (across, down) = (max(0.0, min(1.0, fx - tx)), max(0.0, min(1.0, fz - tz)));
    let (tx0, tz0, stride) = (tx0 as usize, tz0 as usize, gw as usize + 1);
    let h = |x: usize, z: usize| w.heights[z * stride + x] as f64;
    let top = h(tx0, tz0) + (h(tx1, tz0) - h(tx0, tz0)) * across;
    let low = h(tx0, tz1) + (h(tx1, tz1) - h(tx0, tz1)) * across;
    top + (low - top) * down
}
