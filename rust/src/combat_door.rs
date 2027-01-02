//! What TypeScript can call of combat (src/engine/RustCombat.ts). `w` is what `world` of door.rs gives.
use crate::damage::{self, Culprit};
use crate::world::World;
use crate::{combat, nearby, shots, sight};

/// Only shots are meant for a building or a worm, and those fly in Rust.
fn culprit(eid: i32, owner: i32) -> Culprit { Culprit { eid, owner, spares_own: false } }

macro_rules! door {
    ($($(#[$note:meta])* $name:ident($w:ident $(, $arg:ident: $t:ty)*) $(-> $back:ty)? $body:block)*) => {
        $($(#[$note])* #[no_mangle] pub unsafe extern "C" fn $name(w: *mut World $(, $arg: $t)*) $(-> $back)? { let $w = &mut *w; $body })*
    };
}
door! {
    combat_begin(w) { combat::begin(w) }
    combat_shots(w) { combat::shots_and_followers(w) }
    combat_fight(w) { combat::fight(w) }

    combat_refresh(w, eid: i32) { combat::refresh(w, eid) }
    combat_approach(w, eid: i32, target: i32, reach: f64) -> i32 { combat::approach(w, eid, target, reach) as i32 }
    combat_inReach(w, eid: i32, target: i32, set_up: i32, spare: f64) -> i32 { combat::is_within(w, eid, target, set_up != 0, spare) as i32 }
    /// Of the first `count` of `listed`. Writes their places there, and says how many they are.
    combat_reached(w, eid: i32, count: i32, set_up: i32) -> i32 { combat::reached(w, eid, count as usize, set_up != 0) as i32 }
    /// Writes them into `listed`, and says how many they are.
    combat_soldiersSeenBy(w, player: i32) -> i32 { combat::soldiers_seen_by(w, player) as i32 }
    combat_canTarget(w, eid: i32, target: i32) -> i32 { combat::can_target(w, eid, target) as i32 }
    combat_targetForBigGun(w, eid: i32) -> i32 { combat::target_for_big_gun(w, eid, true) }
    combat_orderedForBigGun(w, eid: i32, spare: f64) -> i32 { combat::ordered_for_big_gun(w, eid, spare) }
    combat_needsBigGun(w, eid: i32) -> i32 { combat::needs_big_gun(w, eid) as i32 }
    combat_wantsToSetUp(w, eid: i32) -> i32 { combat::wants_to_set_up(w, eid) as i32 }
    combat_intercept(w, intruder: i32, building: i32) { combat::intercept(w, intruder, building) }
    combat_isWaiting(w, eid: i32) -> i32 { combat::is_waiting(w, eid) as i32 }

    /// Writes them into `nb_found`
    nearby_units(w, x: f64, z: f64, radius: f64, most: i32) -> i32 { nearby::list(w, x, z, radius, most as usize) as i32 }

    sight_explore(w, player: i32, x: f64, z: f64, range: f64) { sight::explore(w, player, x, z, range) }
    sight_forget(w, player: i32, x: f64, z: f64, range: f64) { sight::forget(w, player, x, z, range) }
    sight_betray(w, eid: i32, player: i32, step: i32) { sight::betray(w, eid, player, step) }
    sight_reveal(w, player: i32, x: f64, z: f64, range: f64, steps: i32) { sight::reveal(w, player, x, z, range, steps) }

    shots_fire(w, gun: i32, shooter: i32, target: i32, x: f64, z: f64, strength: f64) { shots::fire(w, gun as usize, shooter, target, x, z, strength) }

    damage_hit(w, gun: i32, target: i32, by: i32, side: i32, strength: f64) { damage::hit(w, gun as usize, target, culprit(by, side), strength) }
    damage_blast(w, gun: i32, x: f64, z: f64, in_air: i32, by: i32, side: i32, strength: f64, spare: i32) { damage::blast(w, gun as usize, x, z, in_air != 0, culprit(by, side), strength, spare) }
    damage_spread(w, gun: i32, x: f64, z: f64, in_air: i32, by: i32, side: i32, strength: f64, spare: i32) { damage::spread(w, gun as usize, x, z, in_air != 0, culprit(by, side), strength, spare) }
    damage_explode(w, gun: i32, x: f64, z: f64, by: i32, side: i32, in_air: i32, spare: i32) { damage::explode(w, gun as usize, x, z, culprit(by, side), in_air != 0, spare) }
    damage_take(w, target: i32, amount: f64, by: i32, side: i32, death: i32) { damage::take(w, target, amount, culprit(by, side), death) }
    damage_earn(w, eid: i32, points: f64, quietly: i32) { damage::earn(w, eid, points, quietly != 0) }
}
