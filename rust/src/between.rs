//! What movement asks of combat and tells it: the interface `Fighters` of src/simulation/MovementSystem.ts, as CombatSystem.ts answers it.
use crate::fighters::{self, lives, of, rank, rest};
use crate::lists::attack_moves;
use crate::math::hypot;
use crate::world::{at, is, World};

/// Steps after a hit in which a group on the move does not wait for its slow ones
const FLIGHT: i32 = 125;
/// Steps after a shot or a hit in which one that attacks does not
const IN_A_FIGHT: i32 = 75;
/// How far the sand flies round a whirlwind
const HAZE: f64 = 14.0;
/// So near to his post somebody is there
const AT_POST: f64 = 8.0;

/// As near to where it was sent as it gets
pub fn arrived(w: &mut World, eid: i32) {
    let e = at(eid);
    let to_post = w.cb_wayX[e] == w.cb_postX[e] && w.cb_wayZ[e] == w.cb_postZ[e];
    if w.cb_pursues[e] != 0 && (!to_post || attack_moves::has(w, eid)) { return; }
    attack_moves::remove(w, eid);
    w.cb_pursues[e] = 0;
    w.cb_hasPost[e] = 0;
}

/// It stepped aside for a friend, and its post is where it stands now, unless it is away from it to fight
pub fn made_room(w: &mut World, eid: i32) {
    let e = at(eid);
    if hypot(w.Position_x[e] as f64 - w.cb_postX[e] as f64, w.Position_z[e] as f64 - w.cb_postZ[e] as f64) < AT_POST { w.cb_hasPost[e] = 0; }
}

/// What a unit fights now, by order or by itself; -1 = nothing
#[inline(always)]
pub fn target_of(w: &World, eid: i32) -> i32 {
    let e = at(eid);
    if w.cb_engaged[e] < 0 && w.AttackTarget_active[e] == 1 { w.AttackTarget_entityId[e] as i32 } else { w.cb_engaged[e] }
}

#[inline(always)]
pub fn is_attack_move(w: &World, eid: i32) -> bool { attack_moves::has(w, eid) }

/// On an attack-move, or sent at a target
#[inline(always)]
pub fn attacks(w: &World, eid: i32) -> bool { attack_moves::has(w, eid) || w.AttackTarget_active[at(eid)] == 1 }

/// Has fired or was hit within the last seconds
pub fn is_in_a_fight(w: &World, eid: i32) -> bool { let e = at(eid); w.cb_step[0] - w.cb_firedAt[e].max(w.ft_attackedAt[e]) < IN_A_FIGHT }

/// On a plain move and hit within the last seconds, so the group does not wait for anybody
pub fn flees(w: &World, eid: i32) -> bool { w.cb_step[0] - w.ft_attackedAt[at(eid)] < FLIGHT && !attacks(w, eid) }

pub fn trade_places(w: &mut World, a: i32, b: i32) {
    if !attack_moves::has(w, a) || !attack_moves::has(w, b) { return; }
    w.attackMoves_x.swap(at(a), at(b));
    w.attackMoves_z.swap(at(a), at(b));
}

/// Neither drives nor makes room: a gun set up, a tank asleep
#[inline(always)]
pub fn is_rooted(w: &World, eid: i32) -> bool { let e = at(eid); w.ft_deployed[e] == 1 || w.ft_idle[e] & rest::ROOTED != 0 }

/// Could it leave the spot where it stands? Who was told to stay, or is at work, does not.
pub fn may_step_aside(w: &World, eid: i32) -> bool {
    let e = at(eid);
    lives(w, eid) && w.ft_building[e] == 0 && w.ft_flies[e] == 0 && !is_rooted(w, eid) && w.cb_stance[e] != 2 && w.MoveTarget_active[e] == 0 && w.cb_step[0] - w.cb_errandAt[e] > 1
}

/// What is left of a unit's speed: rank, hits, men under fire, and the sand that flies (the speed modifier of core/SystemInit.ts)
pub fn speed_factor(w: &World, eid: i32) -> f64 {
    let e = at(eid);
    let mut factor = 1.0;
    if w.ft_loadout[e] >= 0 {
        let lo = of(w, eid);
        if w.lo_is[lo] == 1 && w.lo_unitSpeed[lo] > 0.0 {
            if is_rooted(w, eid) { factor = 0.0; } else {
                factor = w.lo_speed[rank(w, eid)] / w.lo_unitSpeed[lo];
                if w.ft_slowedFor[e] > 0 { factor *= 1.0 - w.lo_hitSlowDownAmount[lo] / 100.0; }
                if w.ft_crawlsFor[e] > 0 { factor *= w.rules_crawl[0]; }
            }
        }
    }
    let in_storm = w.storm_is[0] != 0 && hypot(w.storm_x[0] - w.Position_x[e] as f64, w.storm_z[0] - w.Position_z[e] as f64) < HAZE;
    factor * if in_storm { 0.5 } else { 1.0 }
}

/// How high the landing pad at this place is, 0 if there is none (padHeightAt in src/simulation/Aircraft.ts)
pub fn pad_height(w: &World, x: f64, z: f64) -> f64 {
    for i in 0..w.nb_buildings_count[0] as usize {
        let eid = w.nb_buildings[i];
        if !lives(w, eid) { continue; }
        let lo = of(w, eid);
        if w.lo_flags[lo] & is::PAD != 0 && fighters::gap_to(w, x, z, eid) == 0.0 { return w.lo_padHeight[lo]; }
    }
    0.0
}
