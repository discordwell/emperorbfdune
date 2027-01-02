//! Everything that takes health away from something goes through here: src/simulation/combat/Damage.ts.
use crate::calls;
use crate::combat;
use crate::fighters::{gap_to, is_friend, lives, of, owner, rank};
use crate::math::{hypot, max, min, to_i32};
use crate::nearby::{self, Around};
use crate::random::random;
use crate::sight;
use crate::world::{at, has, is, World, ARMOURS, RANKS};

/// Who did it. `eid` is -1 when he is dead or nobody. `spares_own`: a shot meant for a building or a worm, which does nothing to his own side.
#[derive(Clone, Copy)]
pub struct Culprit { pub eid: i32, pub owner: i32, pub spares_own: bool }
pub const NOBODY: Culprit = Culprit { eid: -1, owner: 255, spares_own: false };

/// How somebody dies: places in `DEATHS` of src/engine/RustCombat.ts. The first four are also the values of `gun_death`.
const EXPLODES: i32 = 3;

/// `PACE.units` of Damage.ts
const PACE_OF_UNITS: f64 = 0.4;
/// So much nearer than its middle a blast finds a unit, for each tile of its `Size`
const BLAST_BODY: f64 = 0.8;
/// Share of a unit's health that makes a hit a severe one
const SEVERE: f64 = 0.2;
/// A blast finds no more than these
const MOST_IN_BLAST: usize = 1024;

/// One bullet meets one body. `strength` is the shooter's bonus.
pub fn hit(w: &mut World, gun: usize, target: i32, by: Culprit, strength: f64) {
    if !lives(w, target) { return; }
    let t = at(target);
    if w.ft_replica[t] != 0 { calls::replica_hit(w, target); return; }
    if w.gun_deviate[gun] != 0 || w.gun_leech[gun] != 0 {
        let is_all = calls::special_hit(w, gun as i32, target, by.eid, by.owner) != 0;
        nearby::changed(w, target); // he may fight for somebody else now
        if is_all { return; }
    }
    let shielded = w.has(target, has::SHIELD) && w.Shield_current[t] > 0.0;
    if w.gun_isLaser[gun] != 0 && shielded {
        // The manual: a laser on a shield destroys "both shielded unit, and the unit that fired"
        calls::blasted(w, w.Position_x[t] as f64, w.Position_z[t] as f64, 4.0);
        take(w, target, f64::INFINITY, by, EXPLODES);
        if by.eid >= 0 { take(w, by.eid, f64::INFINITY, NOBODY, EXPLODES); }
        return;
    }
    let mut amount = w.gun_damage[gun] * strength * share(w, gun, target);
    if shielded && w.gun_ignoresShield[gun] == 0 {
        let kept = min(w.Shield_current[t] as f64, amount);
        w.Shield_current[t] = (w.Shield_current[t] as f64 - kept) as f32;
        amount -= kept;
        calls::shielded(w, target, kept);
        if amount <= 0.0 { blame(w, target, by); }
    }
    take(w, target, amount, by, w.gun_death[gun] as i32);
}

/// A blast hits all that stand on the ground, or all that fly, up to its radius from the edge of their bodies.
pub fn blast(w: &mut World, gun: usize, x: f64, z: f64, in_air: bool, by: Culprit, strength: f64, spare: i32) {
    calls::blasted(w, x, z, w.gun_blast[gun]);
    spread(w, gun, x, z, in_air, by, strength, spare);
}

/// The same without a bang: poison and fallout on the ground
pub fn spread(w: &mut World, gun: usize, x: f64, z: f64, in_air: bool, by: Culprit, strength: f64, spare: i32) {
    let flies = in_air as u8;
    nearby::each(w, x, z, w.gun_blast[gun] + 3.0, MOST_IN_BLAST, |w, eid| if w.ft_flies[at(eid)] == flies { blast_one(w, gun, eid, x, z, by, strength, spare); });
    if in_air { return; }
    nearby::each_building(w, Around::all(w, x, z, w.gun_blast[gun]), |w, eid| blast_one(w, gun, eid, x, z, by, strength, spare));
}

fn blast_one(w: &mut World, gun: usize, eid: i32, x: f64, z: f64, by: Culprit, strength: f64, spare: i32) {
    if eid == spare || !lives(w, eid) { return; }
    let gap = if w.ft_building[at(eid)] != 0 { gap_to(w, x, z, eid) } else { blast_gap(w, x, z, eid) };
    let reach = w.gun_blast[gun];
    if gap >= reach { return; }
    let share = (if w.gun_fadesWithDistance[gun] != 0 { 1.0 - gap / reach } else { 1.0 }) * side_of(w, gun, eid, by);
    if share > 0.0 { hit(w, gun, eid, by, strength * share); }
}

/// From a blast or jet to a unit's body
#[inline(always)]
pub fn blast_gap(w: &World, x: f64, z: f64, unit: i32) -> f64 {
    let e = at(unit);
    max(0.0, hypot(w.Position_x[e] as f64 - x, w.Position_z[e] as f64 - z) - w.lo_size[of(w, unit)] * BLAST_BODY)
}

/// Share of the damage that a blast or jet does to this body, less to the shooter's own side and its friends
pub fn side_of(w: &World, gun: usize, eid: i32, by: Culprit) -> f64 {
    if !is_friend(w, by.owner, eid) { return 1.0; }
    if by.spares_own || !lives(w, eid) { return 0.0; } // the shot before was the end of him
    let lo = of(w, eid);
    if w.gun_death[gun] == 2 && (w.lo_is[lo] != 1 || w.lo_flags[lo] & is::MASKED != 0) { 0.0 } else { w.gun_toFriends[gun] }
}

/// A bomb without a gun: saboteur, reactor, Death Hand
pub fn explode(w: &mut World, bomb: usize, x: f64, z: f64, by: Culprit, in_air: bool, spare: i32) {
    let before = w.dm_bursting[0];
    w.dm_bursting[0] = spare;
    blast(w, bomb, x, z, in_air, by, 1.0, spare);
    w.dm_bursting[0] = before;
}

/// Takes health, armour already counted.
pub fn take(w: &mut World, target: i32, amount: f64, by: Culprit, death: i32) {
    if amount <= 0.0 || amount.is_nan() || !lives(w, target) { return; }
    let t = at(target);
    let lo = of(w, target);
    // A worm is only driven off
    let amount = min(amount, w.Health_current[t] as f64 - if w.lo_flags[lo] & is::WORM != 0 { 1.0 } else { 0.0 });
    w.Health_current[t] = (w.Health_current[t] as f64 - amount) as f32;
    calls::hit(w, target, by.eid, by.owner, amount);

    if w.Health_current[t] <= 0.0 {
        w.Health_current[t] = 0.0;
        let is_by_another = by.eid >= 0 && !is_friend(w, by.owner, target);
        if is_by_another { hurt(w, target, by.eid); }
        if is_by_another && w.ft_building[at(by.eid)] == 0 { earn(w, by.eid, w.lo_points[of(w, target)], false); }
        calls::died(w, target, by.eid, death);
        return;
    }
    blame(w, target, by);
    if w.lo_is[lo] != 1 { return; }
    // The manual: slow "once it has been severely hit"
    if amount >= w.Health_max[t] as f64 * SEVERE * PACE_OF_UNITS { w.ft_slowedFor[t] = to_i32(w.lo_hitSlowDownDuration[lo]) as u16; }
    if w.lo_flags[lo] & is::CAN_BE_SUPPRESSED != 0 && w.ft_crawlsFor[t] == 0 && random(w) < w.rules_suppressionChance[0] {
        w.ft_crawlsFor[t] = to_i32(w.rules_suppressionDelay[0]) as u16;
    }
}

/// It knows who shoots at it, also when its shield has kept the shot off.
fn blame(w: &mut World, target: i32, by: Culprit) {
    if by.eid < 0 { return; }
    w.ft_attacker[at(target)] = by.eid;
    w.ft_attackedAt[at(target)] = w.cb_step[0];
    if by.owner != owner(w, target) { hurt(w, target, by.eid); }
}

/// By an enemy who is still there. Whom it killed has no health left.
fn hurt(w: &mut World, eid: i32, attacker: i32) {
    sight::betray(w, attacker, owner(w, eid), w.cb_step[0]);
    combat::call_or_answer(w, eid, attacker);
}

/// Points towards the next rank. `quietly`: nobody is told of a promotion, for those who come trained.
pub fn earn(w: &mut World, eid: i32, points: f64, quietly: bool) {
    let e = at(eid);
    if w.ft_loadout[e] < 0 || w.ft_building[e] != 0 { return; }
    w.Veterancy_xp[e] = to_i32(w.Veterancy_xp[e] as f64 + points) as u32;
    let (lo, old) = (of(w, eid), rank(w, eid));
    let first = lo * RANKS;
    let last = first + w.lo_ranks[lo] as usize - 1;
    let mut new = old;
    while new < last && w.Veterancy_xp[e] as f64 >= w.lo_score[new + 1] { new += 1; }
    if new == old { return; }
    w.Veterancy_rank[e] = (new - first) as u8;
    let more = w.lo_health[new] - w.lo_health[old];
    if more > 0.0 {
        w.Health_max[e] = (w.Health_max[e] as f64 + more) as f32;
        w.Health_current[e] = (w.Health_current[e] as f64 + more) as f32;
    }
    combat::refresh(w, eid);
    if !quietly { calls::promoted(w, eid, (new - first) as i32); }
}

/// Share of a gun's damage that the target takes: its armour and rank, the rocks it hides in, the pace of battle
pub fn share(w: &World, gun: usize, target: i32) -> f64 {
    let (t, lo) = (at(target), of(w, target));
    let share = w.gun_versus[gun * ARMOURS + w.Armour_type[t] as usize] * if w.gun_full[gun] != 0 { 1.0 } else { w.lo_pace[lo] };
    if w.lo_is[lo] != 1 { return share; }
    let rocks = if w.ft_onRock[t] != 0 && w.lo_armourTerrainBonus[lo] > 0.0 { 1.0 - w.lo_armourTerrainBonus[lo] / 100.0 } else { 1.0 };
    share * w.lo_through[rank(w, target)] * rocks
}

/// Middle of the part of a body that is nearest to a point: where one aims at a wide building
pub fn aim_at(w: &World, target: i32, x: f64, z: f64) -> (f64, f64) {
    let t = at(target);
    let (mx, mz) = (w.Position_x[t] as f64, w.Position_z[t] as f64);
    if w.ft_building[t] == 0 { return (mx, mz); }
    let (hx, hz) = (max(0.0, w.Body_halfX[t] as f64 - 1.0), max(0.0, w.Body_halfZ[t] as f64 - 1.0));
    (mx + min(hx, max(-hx, x - mx)), mz + min(hz, max(-hz, z - mz)))
}
