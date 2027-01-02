//! What a blast costs both sides, in credits: src/simulation/combat/Toll.ts.
use crate::combat::stream_steps;
use crate::damage::{blast_gap, share, side_of, Culprit};
use crate::fighters::{gun_count, lives, of, owner};
use crate::math::{hypot, max, min};
use crate::nearby::{self, Around};
use crate::shots::{flight_time, stream_width, STREAM};
use crate::world::{at, World};

/// So much of what he costs counts an enemy without a gun: nobody gives a man for a harvester.
const UNARMED: f64 = 1.0 / 3.0;
/// So many units are looked at around one shot.
const MOST_AROUND: usize = 1024;

/// Would a shot at this unit take more from the shooter's own side than from others?
pub fn is_too_high(w: &mut World, gun: usize, shooter: i32, target: i32) -> bool {
    if w.gun_toFriends[gun] <= 0.0 || w.ft_building[at(target)] != 0 { return false; }
    if w.gun_flight[gun] == STREAM { return is_in_the_way(w, gun, shooter, target); }
    let blast = w.gun_blast[gun];
    if blast <= 0.0 { return false; }
    let (s, t) = (at(shooter), at(target));
    let (x, z) = (w.Position_x[t] as f64, w.Position_z[t] as f64);
    let by = Culprit { eid: shooter, owner: owner(w, shooter), spares_own: false };
    if !has_own(w, by.owner, -1, x, z, blast + 6.0) { return false; }
    let seconds = flight_time(w, gun, hypot(x - w.Position_x[s] as f64, z - w.Position_z[s] as f64)) / 25.0;
    let (flies, mut own, mut others) = (w.ft_flies[t], 0.0, 0.0);
    nearby::each(w, x, z, blast + 6.0, MOST_AROUND, |w, eid| {
        let e = at(eid);
        if w.ft_flies[e] != flies || !lives(w, eid) { return; }
        let is_own = owner(w, eid) == by.owner;
        // His own people will be where they go when it comes down
        let ahead = if is_own { seconds } else { 0.0 };
        let gap = blast_gap(w, x - w.Velocity_x[e] as f64 * ahead, z - w.Velocity_z[e] as f64 * ahead, eid);
        let cost = if gap >= blast { 0.0 } else { loss_of(w, gun, eid, by, if w.gun_fadesWithDistance[gun] != 0 { 1.0 - gap / blast } else { 1.0 }) };
        if is_own { own += cost; } else { others += cost * weight_of(w, eid); }
    });
    own > others
}

/// The same for a jet, which goes through everybody up to the end of its range
fn is_in_the_way(w: &mut World, gun: usize, shooter: i32, target: i32) -> bool {
    let (s, t) = (at(shooter), at(target));
    let by = Culprit { eid: shooter, owner: owner(w, shooter), spares_own: false };
    let (x, z) = (w.Position_x[s] as f64, w.Position_z[s] as f64);
    let (to_x, to_z) = (w.Position_x[t] as f64 - x, w.Position_z[t] as f64 - z);
    let mut far = hypot(to_x, to_z);
    if far == 0.0 { far = 1.0; }
    let (length, dx, dz, width) = (max(w.gun_range[gun], far) + 1.0, to_x / far, to_z / far, stream_width(w, gun));
    let (mid_x, mid_z, reach) = (x + dx * length / 2.0, z + dz * length / 2.0, length / 2.0 + width + 3.0);
    if !has_own(w, by.owner, shooter, mid_x, mid_z, reach) { return false; }
    let (mut own, mut others) = (0.0, 0.0);
    nearby::each(w, mid_x, mid_z, reach, MOST_AROUND, |w, eid| {
        let e = at(eid);
        if eid == shooter || w.ft_flies[e] != 0 || !lives(w, eid) { return; }
        let along = max(0.0, min(length, (w.Position_x[e] as f64 - x) * dx + (w.Position_z[e] as f64 - z) * dz));
        if blast_gap(w, x + dx * along, z + dz * along, eid) >= width { return; }
        let cost = loss_of(w, gun, eid, by, stream_steps(w, gun));
        if owner(w, eid) == by.owner { own += cost; } else { others += cost * weight_of(w, eid); }
    });
    own > others
}

/// Is somebody of this side there at all, besides that one? Mostly nobody is, and then there is nothing to reckon.
fn has_own(w: &mut World, side: i32, besides: i32, x: f64, z: f64, reach: f64) -> bool {
    let mut is_there = false;
    nearby::each_within(w, x, z, reach, MOST_AROUND, Around::own(side, x, z, f64::INFINITY), |w, eid| is_there |= eid != besides && owner(w, eid) == side);
    is_there
}

fn weight_of(w: &World, eid: i32) -> f64 { if gun_count(w, of(w, eid)) > 0 { 1.0 } else { UNARMED } }

/// In credits, when it takes the damage so many times
fn loss_of(w: &World, gun: usize, eid: i32, by: Culprit, times: f64) -> f64 {
    let harm = w.gun_damage[gun] * share(w, gun, eid) * side_of(w, gun, eid, by) * times;
    min(harm, w.Health_current[at(eid)] as f64) / w.Health_max[at(eid)] as f64 * w.lo_cost[of(w, eid)]
}
