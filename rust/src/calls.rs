//! What combat asks of TypeScript while it runs and what it tells there; src/engine/RustCombat.ts answers, by the second of
//! the two names. Each call is made at once and in its turn: whoever hears of a shot or a death may change what comes next.
//! What was read before such a call has to be read again after it.
use crate::world::World;

macro_rules! calls {
    ($($(#[$note:meta])* $name:ident, $there:ident($($arg:ident: $t:ty),*) $(-> $back:ty)?, $else:expr;)*) => {
        #[cfg(target_arch = "wasm32")]
        mod outside {
            use super::World;
            #[link(wasm_import_module = "env")]
            extern "C" { $(pub fn $there(w: *mut World $(, $arg: $t)*) $(-> $back)?;)* }
        }
        /// Without a page nobody answers.
        #[cfg(not(target_arch = "wasm32"))]
        #[allow(non_snake_case)]
        mod outside {
            use super::World;
            $(pub unsafe fn $there(_: *mut World $(, _: $t)*) $(-> $back)? { $else })*
        }
        $($(#[$note])* #[inline(always)] pub fn $name(w: &mut World $(, $arg: $t)*) $(-> $back)? { unsafe { outside::$there(w $(, $arg)*) } })*
    };
}
calls! {
    /// A shot at a body, or at a place (`target` -1)
    fired, combat_fired(gun: i32, shooter: i32, target: i32, x: f64, z: f64), ();
    landed, combat_landed(gun: i32, x: f64, y: f64, z: f64, owner: i32), ();
    blasted, combat_blasted(x: f64, z: f64, radius: f64), ();
    shielded, combat_shielded(eid: i32, kept: f64), ();
    hit, combat_hit(target: i32, by: i32, side: i32, amount: f64), ();
    died, combat_died(target: i32, by: i32, death: i32), ();
    promoted, combat_promoted(eid: i32, rank: i32), ();
    /// What a hit does beyond damage (gas of a Deviator, larva, Contaminator); not 0: it does nothing else
    special_hit, combat_specialHit(gun: i32, target: i32, by: i32, side: i32) -> i32, 0;
    replica_hit, combat_replicaHit(eid: i32), ();
    /// He gives up following somebody who is too fast, and goes back.
    gave_up, combat_gaveUp(eid: i32, target: i32), ();
    /// Sends him out of the reach of that one, if there is a place (simulation/Footing.ts).
    step_back, combat_stepBack(eid: i32, shooter: i32), ();
    /// Somebody hidden has fired: now he is seen.
    shown, combat_shown(eid: i32, target: i32), ();
    /// Does this gun look for a place of its own to set itself up? Not 0: it does
    looks_for_place, combat_looksForPlace(eid: i32) -> i32, 1;
    /// Is there no poison at this place that he minds? Not 0: none
    is_clean, combat_isClean(eid: i32, x: f64, z: f64) -> i32, 1;
    /// How much a special weapon is worth against a target
    worth, combat_worth(eid: i32, target: i32) -> f64, 1.0;
}

/// Sends them somewhere, each to a place of his own: an order like any other, and movement is in Rust too.
pub fn march(w: &mut World, eids: &[i32], x: f64, z: f64) {
    w.listed[..eids.len()].copy_from_slice(eids);
    #[cfg(target_arch = "wasm32")]
    crate::door::send_off(w, eids.len(), x, z);
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (x, z);
}

/// Is the way from one to another longer than that?
pub fn is_farther_than(w: &mut World, eid: i32, target: i32, most: f64) -> bool {
    #[cfg(target_arch = "wasm32")]
    return crate::door::is_farther_than(w, eid, target, most);
    #[cfg(not(target_arch = "wasm32"))]
    return { let _ = (w, eid, target, most); false };
}

/// Length of the way from where somebody stands to a place, infinite when it is closed to him or farther than `most`
pub fn way_if_open(w: &mut World, eid: i32, x: f64, z: f64, most: f64) -> f64 {
    #[cfg(target_arch = "wasm32")]
    return crate::door::way_if_open(w, eid, x, z, most);
    #[cfg(not(target_arch = "wasm32"))]
    return { let _ = (w, eid, x, z, most); 0.0 };
}
