//! Maps from an entity to something, in the order in which they came: src/engine/lists.ts has the same over the same columns.
//! Numbers of entities are kept one higher in `next`, `prev` and `ends`, so that 0 is nobody.
use crate::world::{at, World, MOST_AT_DOORS, MOST_SHELLERS, SIDES};

macro_rules! list {
    ($name:ident, $has:ident, $next:ident, $prev:ident, $ends:ident) => {
        pub mod $name {
            use super::*;
            #[inline(always)]
            pub fn has(w: &World, eid: i32) -> bool { w.$has[at(eid)] != 0 }
            #[inline(always)]
            pub fn len(w: &World) -> i32 { w.$ends[2] }
            /// Puts it at the end if it is new. What belongs to it has to be written by the caller.
            pub fn add(w: &mut World, eid: i32) {
                let e = at(eid);
                if w.$has[e] == 0 {
                    let last = w.$ends[1];
                    w.$prev[e] = last;
                    w.$next[e] = 0;
                    if last != 0 { w.$next[at(last - 1)] = eid + 1; } else { w.$ends[0] = eid + 1; }
                    w.$ends[1] = eid + 1;
                    w.$ends[2] += 1;
                }
                w.$has[e] = 1;
            }
            pub fn remove(w: &mut World, eid: i32) {
                let e = at(eid);
                if w.$has[e] == 0 { return; }
                let (before, after) = (w.$prev[e], w.$next[e]);
                if before != 0 { w.$next[at(before - 1)] = after; } else { w.$ends[0] = after; }
                if after != 0 { w.$prev[at(after - 1)] = before; } else { w.$ends[1] = before; }
                w.$has[e] = 0;
                w.$ends[2] -= 1;
            }
            pub fn first(w: &World) -> Option<i32> { (w.$ends[0] != 0).then(|| w.$ends[0] - 1) }
            /// Ask before something is done to `eid` that could remove it.
            pub fn after(w: &World, eid: i32) -> Option<i32> { let next = w.$next[at(eid)]; (next != 0).then_some(next - 1) }
        }
    };
}
list!(attack_moves, attackMoves_has, attackMoves_next, attackMoves_prev, attackMoves_ends);
list!(strayed, strayed_has, strayed_next, strayed_prev, strayed_ends);
list!(strayed_at, strayedAt_has, strayedAt_next, strayedAt_prev, strayedAt_ends);
list!(forced, forced_has, forced_next, forced_prev, forced_ends);
list!(escorts, escorts_has, escorts_next, escorts_prev, escorts_ends);

/// Who shells whose groups from far off. There are few, and most questions are whether there is anybody at all.
pub mod shellers {
    use super::*;
    fn place(w: &World, key: i32) -> Option<usize> {
        let i = w.sl_at[key as usize] as usize;
        (i < w.sl_count[0] as usize && w.sl_key[i] == key).then_some(i)
    }
    #[inline(always)]
    pub fn has(w: &World, attacker: i32, player: i32) -> bool { w.sl_count[0] > 0 && attacker >= 0 && player < SIDES as i32 && place(w, attacker * SIDES as i32 + player).is_some() }
    /// This place of the one who was hit, at the end if the attacker is new
    pub fn note(w: &mut World, attacker: i32, player: i32, x: f32, z: f32, step: i32) {
        if player >= SIDES as i32 { return; }
        let key = attacker * SIDES as i32 + player;
        let i = place(w, key).unwrap_or(w.sl_count[0] as usize);
        if i == MOST_SHELLERS { return; }
        if i == w.sl_count[0] as usize { w.sl_count[0] += 1; w.sl_key[i] = key; w.sl_at[key as usize] = i as u16; }
        (w.sl_x[i], w.sl_z[i], w.sl_step[i]) = (x, z, step);
    }
    /// Keeps those of whom `stays` says so, by the attacker and the step of his last hit.
    pub fn sift(w: &mut World, stays: impl Fn(&World, i32, i32) -> bool) {
        let mut kept = 0;
        for i in 0..w.sl_count[0] as usize {
            let key = w.sl_key[i];
            if !stays(w, key / SIDES as i32, w.sl_step[i]) { continue; }
            (w.sl_key[kept], w.sl_x[kept], w.sl_z[kept], w.sl_step[kept]) = (key, w.sl_x[i], w.sl_z[i], w.sl_step[i]);
            w.sl_at[key as usize] = kept as u16;
            kept += 1;
        }
        w.sl_count[0] = kept as i32;
    }
}

/// Engineers and saboteurs close to a building of a player. There are few, and only who weighs one of them asks.
pub mod at_the_door {
    use super::*;
    fn place(w: &World, key: i32) -> Option<usize> { w.door_key[..w.door_count[0] as usize].iter().position(|&known| known == key) }
    pub fn note(w: &mut World, intruder: i32, player: i32, until: i32) {
        let key = intruder * SIDES as i32 + player;
        let i = place(w, key).unwrap_or(w.door_count[0] as usize);
        if i == MOST_AT_DOORS || player >= SIDES as i32 { return; }
        if i == w.door_count[0] as usize { w.door_count[0] += 1; w.door_key[i] = key; }
        w.door_until[i] = until;
    }
    pub fn has(w: &World, intruder: i32, player: i32, step: i32) -> bool {
        player < SIDES as i32 && place(w, intruder * SIDES as i32 + player).is_some_and(|i| w.door_until[i] >= step)
    }
    /// Forgets whoever was last there before this step.
    pub fn sift(w: &mut World, step: i32) {
        let mut kept = 0;
        for i in 0..w.door_count[0] as usize {
            if w.door_until[i] < step { continue; }
            (w.door_key[kept], w.door_until[kept]) = (w.door_key[i], w.door_until[i]);
            kept += 1;
        }
        w.door_count[0] = kept as i32;
    }
}
