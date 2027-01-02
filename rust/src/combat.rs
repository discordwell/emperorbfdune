//! Who shoots at whom, and what a unit does to get there: src/simulation/CombatSystem.ts.
use crate::aircraft;
use crate::calls;
use crate::between::{is_rooted, target_of};
use crate::fighters::{gap_to, gun, gun_count, height_at, is_foe, is_friend, is_led, is_unled, lives, of, owner, power_against, rank, rest, shown_to, DESERT, HOSTILE};
use crate::lists::{at_the_door, attack_moves, escorts, forced, shellers, strayed_at};
use crate::math::{angle_between, atan2, hypot, max, min, round, sin_cos, step_angle, to_i32, wrap, PI};
use crate::nearby::{self, Around};
use crate::shots::{self, stream_width, ARC, STREAM};
use crate::simd::F4;
use crate::sight::{self, knows_building, sees};
use crate::toll;
use crate::world::{at, has, is, World, ARMOURS, MAX, SIDES};

const TILE: f64 = 2.0;
/// Steps between two searches of a unit without and with a target
const SEARCH: i32 = 10;
const LOOK_AGAIN: i32 = 25;
/// After so many looks nobody waits for the others any more
const PATIENT: u8 = 6;
/// Heights of the maps' plateaus: one level of `HeightRangeBonus`
const LEVEL: f64 = 8.0;
/// Steps after which a unit thinks again about the way to its target
const REPATH: i32 = 15;
/// How long somebody who was hit goes on looking for the one who did it
const GRUDGE: i32 = 75;
const TURN_BACK: f64 = 0.05;
/// So long after its last target a big gun that set itself up on the way waits for another one before it packs
const PATIENCE: i32 = 50;
/// From how far idle fighters come to help a building or harvester, how far from it they follow whoever shoots at it, and for how long
const AID_FROM: f64 = 32.0 * TILE;
const AID_TO: f64 = 24.0 * TILE;
const AID_FOR: i32 = 250;
/// From how far comrades help a soldier whom somebody shoots from afar, and how far from his place they go before their guns must reach
const ANSWER_FROM: f64 = 20.0 * TILE;
const ANSWER_TO: f64 = 12.0 * TILE;
/// Steps between two calls for help by the same building
const AID_AGAIN: i32 = 25;
/// So far from an enemy whoever has no gun stops when nobody covers him
const KEEP_OFF: f64 = 13.0 * TILE;
/// From how far he takes cover behind a friend, and the free ground between the two
const COVER_FROM: f64 = 12.0 * TILE;
const COVER_GAP: f64 = 2.0;
/// Around himself somebody on an attack-move looks for others of his group who fight. When he is farther ahead of them than `LEAD` he
/// helps them or waits. When they shoot much farther than he does, he goes for armed enemies as far as they reach, and for nothing else.
const COMPANY: f64 = 20.0 * TILE;
const LONGER: f64 = 3.0 * TILE;
const LEAD: f64 = 2.0 * TILE;
/// Whoever fights enemies of a smaller share of his own cost does not need the others, and nobody stops for that
const TRIFLE: f64 = 0.25;
/// On an attack-move nobody stops for a windtrap or a pad when he knows something better so little farther off than his guns reach. What counts more than
/// `LESSER` is that
const AHEAD: f64 = 14.0 * TILE;
const LESSER: f64 = 2.0;
/// A big gun is set up so much nearer than it reaches. From `CLOSE_BY` its reach on it goes to a place of its own: it looks for one so many times to each
/// side, and of so many free ones it takes that with the shortest way
const SPARE: f64 = 1.0;
const CLOSE_BY: f64 = 8.0 * TILE;
const PLACES: i32 = 16;
const TO_CHOOSE: i32 = 8;
/// A way to a place close by may be so many times as long as it is far, and this much longer (simulation/Footing.ts)
const WAYS_ROUND: f64 = 4.0;
const AROUND_A_CORNER: f64 = 8.0 * TILE;
/// An attack order ends when the target has got so far away since the last hit, and no nearer: nobody catches it
const TOO_FAST: f64 = 25.0 * TILE;
/// Whoever stands so near to an attacker belongs to him
const ARMY_ROUND: f64 = 14.0 * TILE;
/// So long after his last hit a group on an attack-move goes on after somebody who shells it from far off
const SHELLED: i32 = 250;
/// So many men of a group stand in one blast
const CROWD: f64 = 3.0;
/// He goes round so many times as far as it is in a straight line, and no farther
const DETOUR: f64 = 2.5;
/// Whoever does a smaller share of his best damage to something does not run after it: a sniper after a tank
const IN_VAIN: f64 = 0.12;
/// An engineer or saboteur costs a whole building, so he counts as much as a turret and everybody goes for him
const INTRUDER: f64 = 80.0;
/// Close to a building of one's own he comes before everybody else
const AT_THE_DOOR: f64 = 1e5;
/// Radius of an ordinary body, a little wider than a man
const BODY: f64 = 1.0;
/// So many units are looked at around a place.
const MOST_AROUND: usize = 2048;

/// `Waits` of CombatSystem.ts: somebody on an attack-move without a target of his own, while others of his group fight
mod waits { pub const NO: u8 = 0; pub const STANDS: u8 = 1; pub const JOINS_IN: u8 = 2; }
/// `Stand` of combat/Arsenal.ts
mod stand { pub const ANY: u8 = 0; pub const DEPLOYED: u8 = 1; pub const UNDEPLOYED: u8 = 2; }
/// Bits of `mv_kind` for who is in the air: flies, or hangs on a carryall
const IN_THE_AIR: u16 = 1 | 128;

// --- The step, in three parts: between them TypeScript looks who has come meanwhile ---

/// Before this `units`, `buildings` and `nb_wild` are filled.
pub fn begin(w: &mut World) {
    w.cb_step[0] += 1;
    nearby::fit(w);
    sight::fit(w);
    nearby::rebuild(w);
    // A battle that was loaded does not know their places yet
    shellers::sift(w, |_, _, _| true);
}

pub fn shots_and_followers(w: &mut World) {
    sight::update(w);
    recover(w);
    shots::update(w);
    let step = w.cb_step[0];
    at_the_door::sift(w, step);
    shellers::sift(w, |w, attacker, last| step - last <= SHELLED && lives(w, attacker));
    escort(w);
    hold_back_the_unarmed(w);
}

/// Before this `armed` is filled anew. Who comes while it runs is added to it.
pub fn fight(w: &mut World) {
    let mut i = 0;
    while i < w.armed_count[0] as usize {
        let eid = w.armed[i & (MAX - 1)];
        if lives(w, eid) { think(w, eid); }
        i += 1;
    }
    go_on_without_target(w);
}

/// Slow-downs wear off, and who stands on infantry rock is looked up now and then.
fn recover(w: &mut World) {
    let step = w.cb_step[0];
    for i in 0..w.units_count[0] as usize {
        let eid = w.units[i & (MAX - 1)];
        let e = at(eid);
        if w.ft_loadout[e] < 0 { continue; }
        w.ft_flies[e] = (w.mv_kind[e] & IN_THE_AIR != 0) as u8;
        w.ft_slowedFor[e] = w.ft_slowedFor[e].saturating_sub(1);
        w.ft_crawlsFor[e] = w.ft_crawlsFor[e].saturating_sub(1);
        w.ft_berserkFor[e] = w.ft_berserkFor[e].saturating_sub(1);
        if w.ft_infantry[e] != 0 && (eid + step) % 8 == 0 { w.ft_onRock[e] = is_infantry_rock(w, w.Position_x[e] as f64, w.Position_z[e] as f64) as u8; }
    }
}

fn is_infantry_rock(w: &World, x: f64, z: f64) -> bool {
    let (tx, tz) = ((x / TILE).floor(), (z / TILE).floor());
    if tx < 0.0 || tz < 0.0 || tx >= w.map_width[0] as f64 || tz >= w.map_height[0] as f64 { return false; }
    w.ground[tz as usize * w.map_width[0] as usize + tx as usize] & 1 != 0
}

// --- Who follows others ---

fn escort(w: &mut World) {
    let mut next = escorts::first(w);
    while let Some(eid) = next {
        next = escorts::after(w, eid);
        let (e, whom) = (at(eid), w.escorts_whom[at(eid)]);
        let him = at(whom);
        if w.Health_current[him] > 0.0 && w.Position_x[him] < 0.0 { continue; } // he sits in a transport: they wait until he comes out
        let is_armed = w.has(eid, has::COMBAT);
        if !lives(w, whom) || is_foe(w, owner(w, eid), whom) {
            let other = if is_armed { None } else { armed_friends(w, eid).into_iter().find(|&friend| friend != whom) };
            if let Some(friend) = other { w.escorts_whom[e] = friend; } else { escorts::remove(w, eid); w.cb_hasPost[e] = 0; }
            continue;
        }
        if is_armed || !take_cover(w, eid, &[whom]) {
            let (x, z) = (w.Position_x[him] as f64 + ((eid % 5 - 2) * 2) as f64, w.Position_z[him] as f64 + ((eid % 3 - 1) * 2) as f64);
            set_guard_position(w, eid, x, z);
        }
        // Who has no gun does not think for himself
        if !is_armed { go_to_post(w, eid); }
    }
}

/// On an attack-move whoever has no gun stays behind the vehicles that fight beside him, and alone he stops before an enemy.
fn hold_back_the_unarmed(w: &mut World) {
    let step = w.cb_step[0];
    let mut next = attack_moves::first(w);
    while let Some(eid) = next {
        next = attack_moves::after(w, eid);
        if (eid + step) % SEARCH != 0 || w.has(eid, has::COMBAT) || !lives(w, eid) || is_stepping_aside(w, eid) { continue; }
        let e = at(eid);
        let mut friends = armed_friends(w, eid);
        friends.retain(|&friend| attack_moves::has(w, friend));
        if take_cover(w, eid, &friends) { go_to_post(w, eid); }
        // He does not run ahead of slow guns
        else if sees_a_foe(w, eid) || is_ahead(w, eid, &friends) { halt(w, eid); }
        else if w.MoveTarget_active[e] == 0 || w.cb_pursues[e] != 0 {
            w.cb_pursues[e] = 0;
            w.cb_hasPost[e] = 0;
            go_to_goal(w, eid);
        }
    }
}

/// All of them have a longer way to his goal than he.
fn is_ahead(w: &World, eid: i32, friends: &[i32]) -> bool {
    let e = at(eid);
    let (x, z) = (w.attackMoves_x[e], w.attackMoves_z[e]);
    let own = away(w, eid, x, z);
    !friends.is_empty() && friends.iter().all(|&friend| away(w, friend, x, z) > own)
}

fn go_to_goal(w: &mut World, eid: i32) {
    let e = at(eid);
    w.MoveTarget_x[e] = w.attackMoves_x[e] as f32;
    w.MoveTarget_z[e] = w.attackMoves_z[e] as f32;
    w.MoveTarget_active[e] = 1;
}

/// The vehicles with a gun around somebody, or the men when there are none; the nearest first
fn armed_friends(w: &mut World, eid: i32) -> Vec<i32> {
    let e = at(eid);
    let (x, z, me) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.Owner_playerId[e]);
    let (mut men, mut vehicles) = (Vec::new(), Vec::new());
    nearby::each(w, x, z, COVER_FROM, MOST_AROUND, |w, other| {
        let o = at(other);
        if other == eid || w.Owner_playerId[o] != me || !lives(w, other) || w.ft_flies[o] != 0 || gun_count(w, of(w, other)) == 0 { return; }
        let far = away(w, other, x, z);
        if w.ft_infantry[o] == 0 { vehicles.push((far, other)); } else { men.push((far, other)); }
    });
    let mut friends = if vehicles.is_empty() { men } else { vehicles };
    friends.sort_unstable_by(nearest_first);
    friends.into_iter().map(|(_, other)| other).collect()
}

fn nearest_first(a: &(f64, i32), b: &(f64, i32)) -> core::cmp::Ordering { a.0.partial_cmp(&b.0).unwrap_or(core::cmp::Ordering::Equal).then(a.1.cmp(&b.1)) }

/// His post is behind the hindmost of them, as seen from whom they fight. False when they fight nobody.
fn take_cover(w: &mut World, eid: i32, friends: &[i32]) -> bool {
    let Some(&fighting) = friends.iter().find(|&&friend| target_of(w, friend) >= 0) else { return false };
    let foe = at(target_of(w, fighting));
    let (x, z) = (w.Position_x[foe] as f64, w.Position_z[foe] as f64);
    let mut last = friends[0];
    for &friend in &friends[1..] { if away(w, friend, x, z) > away(w, last, x, z) { last = friend; } }
    let mut far = away(w, last, x, z);
    if far == 0.0 { far = 1.0; }
    let l = at(last);
    let (lx, lz) = (w.Position_x[l] as f64, w.Position_z[l] as f64);
    let (back_x, back_z) = ((lx - x) / far, (lz - z) / far);
    let back = w.Body_radius[l] as f64 + w.Body_radius[at(eid)] as f64 + COVER_GAP;
    let aside = ((eid as f64 * 0.618) % 1.0 - 0.5) * 8.0;
    set_guard_position(w, eid, lx + back_x * back - back_z * aside, lz + back_z * back + back_x * aside);
    true
}

fn go_to_post(w: &mut World, eid: i32) {
    let e = at(eid);
    let (x, z) = (w.cb_postX[e] as f64, w.cb_postZ[e] as f64);
    if away(w, eid, x, z) > 4.0 { pursue(w, eid, x, z); } else if w.cb_pursues[e] != 0 || attack_moves::has(w, eid) { halt(w, eid); }
}

fn set_guard_position(w: &mut World, eid: i32, x: f64, z: f64) {
    let e = at(eid);
    w.cb_hasPost[e] = 1;
    w.cb_postX[e] = x as f32;
    w.cb_postZ[e] = z as f32;
}

fn sees_a_foe(w: &mut World, eid: i32) -> bool {
    let e = at(eid);
    let (me, x, z) = (owner(w, eid), w.Position_x[e] as f64, w.Position_z[e] as f64);
    let is_seen_foe = |w: &World, other: i32| {
        is_foe(w, me, other) && owner(w, other) != DESERT && lives(w, other) && shown_to(w, other, me) && gun_count(w, of(w, other)) > 0
            && gap_to(w, x, z, other) < KEEP_OFF && knows(w, me, other)
    };
    let mut found = false;
    nearby::each(w, x, z, KEEP_OFF, MOST_AROUND, |w, other| found = found || is_seen_foe(w, other));
    nearby::each_building(w, Around::foes(w, me, false, x, z, KEEP_OFF), |w, other| found = found || is_seen_foe(w, other));
    found
}

// --- What a unit does ---

fn think(w: &mut World, eid: i32) {
    let (e, lo, step) = (at(eid), of(w, eid), w.cb_step[0]);
    if w.Combat_fireTimer[e] > 0.0 { w.Combat_fireTimer[e] -= 1.0; }
    if w.Combat_fireTimer2[e] > 0.0 { w.Combat_fireTimer2[e] -= 1.0; }
    if w.ft_idle[e] != 0 || w.withoutPower[e] != 0 { release(w, eid); return; }
    if step - w.cb_errandAt[e] <= 1 { return; } // on his way to a door, not to fight
    if is_stepping_aside(w, eid) {
        let target = target_of(w, eid);
        if target >= 0 && can_target(w, eid, target) && in_reach(w, eid, target, false) { use_guns(w, eid, lo, target, false, false); } else { turn_back(w, eid, lo); }
        return;
    }

    let is_building = w.ft_building[e] == 1;
    if w.forced_has[e] == 1 && w.AttackTarget_active[e] == 0 { fire_at_place(w, eid, lo, w.forced_x[e], w.forced_z[e]); return; }

    let (mut ordered, mut target) = (false, -1);
    if w.AttackTarget_active[e] == 1 && w.ft_berserkFor[e] == 0 {
        target = w.AttackTarget_entityId[e] as i32;
        ordered = can_target(w, eid, target) && target != eid && (forced::has(w, eid) || (is_foe(w, owner(w, eid), target) && !is_carried_off(w, target)));
        if ordered && gets_away(w, eid, target) {
            come_back(w, eid);
            calls::gave_up(w, eid, target);
            return;
        }
        if ordered { w.cb_sentAt[e] = target; w.cb_sentX[e] = w.Position_x[at(target)]; w.cb_sentZ[e] = w.Position_z[at(target)]; }
        else { lose_target(w, eid, target); target = -1; }
    }
    let goal = attack_moves::has(w, eid);
    if w.cb_pursues[e] != 0 && !on_our_way(w, eid) { w.cb_pursues[e] = 0; } // arrived, or somebody gave another order
    let underway = !is_building && w.MoveTarget_active[e] == 1 && w.cb_pursues[e] == 0 && w.ft_berserkFor[e] == 0;
    if goal && underway && !ordered { w.attackMoves_x[e] = w.MoveTarget_x[e] as f64; w.attackMoves_z[e] = w.MoveTarget_z[e] as f64; }

    if ordered {
        w.cb_hasPost[e] = 0;
        let foe = foe_on_the_way(w, eid, lo, target);
        if foe >= 0 && w.ft_building[at(target)] == 0 && w.ft_deployed[e] == 0 {
            pursue(w, eid, w.Position_x[at(target)] as f64, w.Position_z[at(target)] as f64);
            use_guns(w, eid, lo, foe, false, false);
            return;
        }
        if foe >= 0 { target = foe; }
    } else {
        // A unit on its way to somewhere only fires at what it passes
        let passing = underway && !goal;
        if !is_building && !underway && !goal && w.cb_hasPost[e] == 0 { set_guard_position(w, eid, w.Position_x[e] as f64, w.Position_z[e] as f64); }
        if passing && w.lo_turns[lo] == 0 { release(w, eid); } else { target = look_out(w, eid, lo, passing || is_building || w.cb_stance[e] == 2, goal, false); }
    }

    if target < 0 { relax(w, eid, lo, is_building, underway, goal); return; }

    let t = at(target);
    let knife = draws_knife(w, lo, target, eid);
    let (range, gap) = (range_to(w, eid, lo, target, knife), gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target));
    let near = gap <= range;
    let (flags, stays) = (w.lo_flags[lo], w.cb_stance[e] == 2);
    let may_go = ordered || !underway || goal;
    if w.ft_flies[e] != 0 && flags & is::ORNITHOPTER != 0 && may_go && !stays { fly_at(w, eid, lo, target, near); return; }
    // A Buzzsaw cuts men down by driving through them
    let mows = flags & is::PREFERS_CRUSH != 0 && w.ft_infantry[t] == 1 && w.ft_onRock[t] == 0 && !stays;
    if near && w.ft_deployed[e] != 0 { w.cb_repathAt[e] = step + PATIENCE; }
    if near && !(mows && may_go) {
        if ordered || goal || w.cb_pursues[e] != 0 { halt(w, eid); }
    } else if !is_building && w.ft_deployed[e] == 0 && may_go && (ordered || !stays) {
        if goal && !ordered && (is_unarmed(w, target) || runs_from(w, eid, target)) && !strayed_at::has(w, eid) {
            strayed_at::add(w, eid);
            (w.strayedAt_x[e], w.strayedAt_z[e]) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
        }
        close_in(w, eid, lo, target);
    }
    if gap <= range + 6.0 { use_guns(w, eid, lo, target, knife, w.MoveTarget_active[e] == 0); } else { turn_back(w, eid, lo); }
}

/// Leaves poisoned ground (`stepAside` in CombatSystem.ts); what it was at goes on afterwards.
fn is_stepping_aside(w: &mut World, eid: i32) -> bool {
    let e = at(eid);
    if w.cb_aside[e] == 1 && !(w.cb_pursues[e] == 1 && on_our_way(w, eid)) { w.cb_aside[e] = 0; }
    w.cb_aside[e] == 1
}

/// Hangs on a carryall that flies home with it
fn is_carried_off(w: &World, target: i32) -> bool { let lo = of(w, target); w.ft_flies[at(target)] == 1 && w.lo_is[lo] == 1 && w.lo_flags[lo] & is::CAN_FLY == 0 }

/// Has it driven off so far that nobody of them will hit it any more?
fn gets_away(w: &mut World, eid: i32, target: i32) -> bool {
    let (e, t) = (at(eid), at(target));
    if w.ft_building[t] != 0 || w.ft_building[e] != 0 || w.ft_flies[e] != 0 || !is_led(w, eid) { return false; } // a mission's squad does what its script says
    let (px, pz) = (w.Position_x[e], w.Position_z[e]);
    let (x, z, gap) = (w.Position_x[t], w.Position_z[t], gap_to(w, px as f64, pz as f64, target));
    let (is_known, shooter) = (w.hunts_has[e] != 0, w.ft_attacker[t]);
    let was_hit = is_known && w.ft_attackedAt[t] > w.hunts_step[e] && shooter >= 0 && owner(w, shooter) == owner(w, eid);
    if !is_known || w.hunts_target[e] != target || was_hit {
        if !is_known || w.hunts_target[e] != target { (w.hunts_homeX[e], w.hunts_homeZ[e]) = (px, pz); }
        (w.hunts_has[e], w.hunts_target[e], w.hunts_x[e], w.hunts_z[e], w.hunts_gap[e], w.hunts_step[e]) = (1, target, x, z, gap, w.cb_step[0]);
        return false;
    }
    gap > w.hunts_gap[e] && hypot(x as f64 - w.hunts_x[e] as f64, z as f64 - w.hunts_z[e] as f64) > TOO_FAST
}

/// Gives the order up and goes back to where it was given.
fn come_back(w: &mut World, eid: i32) {
    let e = at(eid);
    w.AttackTarget_active[e] = 0;
    w.cb_sentAt[e] = -1;
    w.hunts_has[e] = 0;
    forced::remove(w, eid);
    halt(w, eid);
    set_guard_position(w, eid, w.hunts_homeX[e] as f64, w.hunts_homeZ[e] as f64);
}

/// The target of its order is dead, carried off or hidden.
fn lose_target(w: &mut World, eid: i32, target: i32) {
    let e = at(eid);
    let known = w.cb_sentAt[e] == target;
    w.AttackTarget_active[e] = 0;
    w.cb_sentAt[e] = -1;
    w.hunts_has[e] = 0;
    forced::remove(w, eid);
    halt(w, eid);
    if !known || w.ft_building[e] != 0 || w.ft_flies[e] != 0 || w.ft_deployed[e] != 0 || w.cb_stance[e] == 2 { return; }
    let i = at(w.lost_count[0]);
    w.lost[i] = eid;
    w.lost_key[i] = target * SIDES as i32 + owner(w, eid);
    w.lost_count[0] += 1;
}

/// A group whose target got away goes on to where it was last. If it is dead, those who were not there yet come as near as they can shoot.
fn go_on_without_target(w: &mut World) {
    let all = w.lost_count[0] as usize;
    if all == 0 { return; }
    w.lost_count[0] = 0;
    // Those with the same target, and the groups in the order in which their first ones lost it
    let mut lost: Vec<(i32, usize)> = (0..all).map(|i| (w.lost_key[i], i)).collect();
    lost.sort_unstable();
    let mut groups: Vec<&[(i32, usize)]> = lost.chunk_by(|a, b| a.0 == b.0).collect();
    groups.sort_unstable_by_key(|group| group[0].1);
    for group in groups {
        let (key, mut sent) = (group[0].0, group.iter().map(|&(_, i)| w.lost[i]).collect::<Vec<i32>>());
        let (target, first) = (key >> 4, at(sent[0]));
        let (x, z) = (w.cb_sentX[first] as f64, w.cb_sentZ[first] as f64);
        let is_over = !lives(w, target) || !is_foe(w, owner(w, sent[0]), target);
        let reach = |w: &World, eid: i32| w.Combat_attackRange[at(eid)] as f64 + w.Body_radius[at(target)] as f64;
        if is_over { sent.retain(|&eid| away(w, eid, x, z) > reach(w, eid)); }
        if sent.is_empty() { continue; }
        let count = sent.len() as f64;
        let from_x = sent.iter().fold(0.0, |sum, &eid| sum + w.Position_x[at(eid)] as f64) / count - x;
        let from_z = sent.iter().fold(0.0, |sum, &eid| sum + w.Position_z[at(eid)] as f64) / count - z;
        let short = if is_over { min(1.0, sent.iter().fold(f64::INFINITY, |least, &eid| min(least, reach(w, eid))) / hypot(from_x, from_z)) } else { 0.0 };
        calls::march(w, &sent, x + from_x * short, z + from_z * short);
        for &eid in &sent {
            let e = at(eid);
            if w.MoveTarget_active[e] != 1 { continue; }
            attack_moves::add(w, eid);
            w.attackMoves_x[e] = w.MoveTarget_x[e] as f64;
            w.attackMoves_z[e] = w.MoveTarget_z[e] as f64;
            strayed_at::remove(w, eid);
            w.cb_pursues[e] = 0;
        }
    }
}

/// An armed enemy in reach whom it shoots at although it was sent at something else: a building that does not shoot can wait,
/// and on the way to any other target a turret fires at what it passes, and a big gun that stands at a turret that bars the way.
fn foe_on_the_way(w: &mut World, eid: i32, lo: usize, target: i32) -> i32 {
    let (e, its, first) = (at(eid), of(w, target), gun(w, lo, 0));
    let turret = if w.ft_deployed[e] == 1 && !in_reach(w, eid, target, false) { turret_on_the_way(w, eid, target) } else { -1 };
    if turret >= 0 { release(w, eid); return turret; }
    // A barrel beside a turret is there to be shot.
    let waits = if w.lo_is[its] == 2 { gun_count(w, its) == 0 && w.lo_flags[its] & is::INCIDENTAL == 0 } else { w.lo_turns[lo] != 0 && w.ft_deployed[e] == 0 && !in_reach(w, eid, target, false) };
    if !waits || forced::has(w, eid) || w.ft_building[e] != 0 || w.ft_flies[e] != 0 || w.gun_deviate[first] != 0 || w.gun_leech[first] != 0 { release(w, eid); return -1; }
    let foe = look_out(w, eid, lo, true, false, true);
    if foe >= 0 && in_reach(w, eid, foe, false) { foe } else { -1 }
}

/// The target that it chooses by itself
fn look_out(w: &mut World, eid: i32, lo: usize, only_in_range: bool, marching: bool, only_armed: bool) -> i32 {
    let (e, step) = (at(eid), w.cb_step[0]);
    let mut target = w.cb_engaged[e];
    if target >= 0 && !may_go_on(w, eid, target, only_in_range) { release(w, eid); target = -1; }
    // In the middle of a salvo it turns to the next one at once
    if (eid + step) % (if target < 0 { SEARCH } else { LOOK_AGAIN }) == 0 || (target < 0 && w.Combat_salvo[e] > 0) {
        target = choose(w, eid, lo, target, Look { only_in_range, marching, only_armed, deployed: w.ft_deployed[e] != 0, is_later: false });
        engage(w, eid, target);
    }
    target
}

fn on_our_way(w: &World, eid: i32) -> bool {
    let e = at(eid);
    w.MoveTarget_active[e] == 1 && (w.MoveTarget_x[e] as f64 - w.cb_wayX[e] as f64).abs() + (w.MoveTarget_z[e] as f64 - w.cb_wayZ[e] as f64).abs() <= 0.5
}

/// Nothing to shoot at: on to the goal, or back to the post.
fn relax(w: &mut World, eid: i32, lo: usize, is_building: bool, underway: bool, goal: bool) {
    let (e, step) = (at(eid), w.cb_step[0]);
    if gun_count(w, lo) > 1 && !is_building { use_guns(w, eid, lo, -1, false, w.MoveTarget_active[e] == 0); } else { turn_back(w, eid, lo); }
    if is_building { return; }
    if goal {
        if (eid + step) % LOOK_AGAIN == 0 {
            // Who has begun to help goes on: as soon as he turned to it he was no longer ahead, and ran to and fro
            let helps = w.cb_waits[e] == waits::JOINS_IN;
            let is_ahead = helps || is_ahead_of_the_fight(w, eid);
            w.cb_stood[e] = if is_ahead { PATIENT.min(w.cb_stood[e] + 1) } else { 0 };
            let help = if is_ahead { foe_of_comrades(w, eid, helps || w.cb_stood[e] >= PATIENT) } else { -1 };
            w.cb_waits[e] = if help >= 0 { waits::JOINS_IN } else if is_ahead && !helps { waits::STANDS } else { waits::NO };
            if help >= 0 { pursue(w, eid, w.Position_x[at(help)] as f64, w.Position_z[at(help)] as f64); }
        }
        if w.cb_waits[e] == waits::STANDS { halt(w, eid); }
        if w.cb_waits[e] != waits::NO { return; }
        if w.MoveTarget_active[e] == 1 && w.cb_pursues[e] == 0 {
            if strayed_at::has(w, eid) && away(w, eid, w.strayedAt_x[e], w.strayedAt_z[e]) > 2.0 * leash(w, eid) { strayed_at::remove(w, eid); }
            return;
        }
        if away(w, eid, w.attackMoves_x[e], w.attackMoves_z[e]) <= 3.0 {
            attack_moves::remove(w, eid);
            w.cb_hasPost[e] = 0;
            return;
        }
        if step < w.cb_repathAt[e] { return; }
        w.cb_pursues[e] = 0;
        w.cb_repathAt[e] = step + REPATH;
        go_to_goal(w, eid);
        return;
    }
    if underway {
        if !escorts::has(w, eid) { w.cb_hasPost[e] = 0; }
        return;
    }
    if w.cb_pursues[e] != 0 && w.cb_wayX[e] == w.cb_postX[e] && w.cb_wayZ[e] == w.cb_postZ[e] { return; }
    let (x, z) = (w.cb_postX[e] as f64, w.cb_postZ[e] as f64);
    if w.ft_deployed[e] == 0 && away(w, eid, x, z) > 4.0 { pursue(w, eid, x, z); }
    else { halt(w, eid); }
}

// --- Choice of target ---

/// Does a player see it, or has he seen this building before?
#[inline(always)]
fn knows(w: &World, player: i32, target: i32) -> bool {
    let t = at(target);
    if w.ft_building[t] == 1 { knows_building(w, player, target) } else { sees(w, player, w.Position_x[t] as f64, w.Position_z[t] as f64, w.ft_onRock[t] == 1) }
}

/// Armed enemies on the ground whom that player sees now, of those in `units`
pub fn soldiers_seen_by(w: &mut World, player: i32) -> usize {
    let mut count = 0;
    for i in 0..w.units_count[0] as usize {
        let eid = w.units[i & (MAX - 1)];
        let e = at(eid);
        if !is_foe(w, player, eid) || owner(w, eid) == DESERT || !lives(w, eid) || w.ft_flies[e] != 0 { continue; }
        let lo = of(w, eid);
        if !(0..gun_count(w, lo)).any(|n| w.gun_hitsGround[gun(w, lo, n)] != 0) || !shown_to(w, eid, player) { continue; }
        if !sees(w, player, w.Position_x[e] as f64, w.Position_z[e] as f64, w.ft_onRock[e] == 1) { continue; }
        w.listed[count] = eid;
        count += 1;
    }
    count
}

fn may_go_on(w: &mut World, eid: i32, target: i32, only_in_range: bool) -> bool {
    let (e, me) = (at(eid), owner(w, eid));
    if !lives(w, target) || !shown_to(w, target, me) || (!is_foe(w, me, target) && w.ft_berserkFor[e] == 0) { return false; }
    if only_in_range || w.cb_stance[e] == 2 { return gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target) <= w.Combat_attackRange[e] as f64 + 3.0 * TILE; }
    if attack_moves::has(w, eid) && leads_astray(w, eid, target) { w.cb_letGo[e] = target; return false; }
    may_follow(w, eid, target)
}

/// Is an enemy where he stands now near enough to what it guards?
fn may_follow(w: &World, eid: i32, target: i32) -> bool {
    let e = at(eid);
    if aids(w, eid) && gap_to(w, w.cb_aidX[e] as f64, w.cb_aidZ[e] as f64, target) <= w.cb_aidReach[e] as f64 { return true; }
    let is_marching = attack_moves::has(w, eid);
    if is_marching || w.cb_stance[e] == 0 {
        return gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target) < leash(w, eid) * 1.5 || shellers::has(w, target, owner(w, eid))
            || (is_marching && (is_worth_the_way(w, eid, target) || is_close_to_reach(w, eid, target, 2.0 * CLOSE_BY)));
    }
    gap_to(w, w.cb_postX[e] as f64, w.cb_postZ[e] as f64, target) <= leash(w, eid) || in_reach(w, eid, target, false)
}

fn is_house_without_guns(w: &World, target: i32) -> bool { let lo = of(w, target); w.lo_is[lo] == 2 && gun_count(w, lo) == 0 }
fn is_lesser(w: &World, target: i32) -> bool { is_house_without_guns(w, target) && w.lo_worth[of(w, target)] <= LESSER }

fn is_worth_the_way(w: &World, eid: i32, target: i32) -> bool {
    let e = at(eid);
    is_house_without_guns(w, target) && w.lo_worth[of(w, target)] > LESSER && gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target) <= longest_reach(w, of(w, eid)) + AHEAD
}

fn longest_reach(w: &World, lo: usize) -> f64 { max(w.lo_reach[lo * 2], w.lo_reach[lo * 2 + 1]) }

/// The nearest building that is worth the way and nearer to the goal than the lesser one, or the one that he is after already; -1 for none
fn better_ahead(w: &mut World, eid: i32, lesser: i32, current: i32) -> i32 {
    let (e, me) = (at(eid), owner(w, eid));
    let (x, z, goal_x, goal_z) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.attackMoves_x[e], w.attackMoves_z[e]);
    let far = gap_to(w, goal_x, goal_z, lesser);
    let (mut chosen, mut near) = (-1, f64::INFINITY);
    for i in 0..w.nb_buildings_count[0] as usize {
        let building = w.nb_buildings[i];
        let gap = gap_to(w, x, z, building);
        if gap >= near || !is_foe(w, me, building) || !can_target(w, eid, building) || !is_worth_the_way(w, eid, building) || !knows(w, me, building) { continue; }
        if gap_to(w, goal_x, goal_z, building) >= far || w.spared[at(building)] != 0 || is_passed_by(w, building, Some(eid), true) { continue; }
        if calls::is_farther_than(w, eid, building, DETOUR * max(gap, TILE)) { continue; }
        if building == current { return building; }
        chosen = building;
        near = gap;
    }
    chosen
}

fn is_unarmed(w: &World, target: i32) -> bool {
    let lo = of(w, target);
    w.lo_is[lo] == 1 && gun_count(w, lo) == 0 && !is_intruder(w, lo)
}

/// A harvester, or somebody who runs away, is worth a short way from the road of an attack-move, and then only as long as the guns reach him.
fn leads_astray(w: &World, eid: i32, target: i32) -> bool {
    let e = at(eid);
    strayed_at::has(w, eid) && (is_unarmed(w, target) || runs_from(w, eid, target)) && !in_reach(w, eid, target, false) && gap_to(w, w.strayedAt_x[e], w.strayedAt_z[e], target) > leash(w, eid) * 1.5
}

fn runs_from(w: &World, eid: i32, target: i32) -> bool {
    let (e, t) = (at(eid), at(target));
    let (x, z) = (w.Position_x[t] as f64, w.Position_z[t] as f64);
    w.ft_building[t] == 0 && w.MoveTarget_active[t] == 1
        && (w.MoveTarget_x[t] as f64 - x) * (x - w.Position_x[e] as f64) + (w.MoveTarget_z[t] as f64 - z) * (z - w.Position_z[e] as f64) > 0.0
}

/// He takes or blows up a whole building.
#[inline(always)]
fn is_intruder(w: &World, lo: usize) -> bool { w.lo_flags[lo] & (is::ENGINEER | is::SABOTEUR) != 0 }

/// How far from a place somebody goes to help: so far, or no farther than `ANSWER_TO` and the range of his own gun
#[derive(Clone, Copy)]
enum Reach { UpTo(f64), OfHisGun }
impl Reach {
    fn of(self, w: &World, helper: i32) -> f64 { match self { Reach::UpTo(far) => far, Reach::OfHisGun => ANSWER_TO + w.Combat_attackRange[at(helper)] as f64 } }
}

/// Somebody was hit or killed by an enemy who is still there: who comes to help, and how far? (`onHurt` in CombatSystem.ts)
pub fn call_or_answer(w: &mut World, eid: i32, attacker: i32) {
    let (e, lo) = (at(eid), of(w, eid));
    let (x, z, fell) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.Health_current[e] <= 0.0);
    if w.lo_is[lo] != 1 || w.lo_flags[lo] & is::HARVESTER != 0 { call_for_aid(w, eid, attacker, AID_FROM, x, z, Reach::UpTo(AID_TO)); }
    // A guard of the map would give up whoever shoots from farther than he may leave his post, and let himself be shot dead
    else if w.garrison[e] != 0 { call_for_aid(w, eid, attacker, ANSWER_FROM, x, z, Reach::UpTo(AID_TO)); }
    else if aids(w, eid) { call_for_aid(w, eid, attacker, ANSWER_FROM, w.cb_aidX[e] as f64, w.cb_aidZ[e] as f64, Reach::UpTo(w.cb_aidReach[e] as f64)); }
    else if fell || !hurts(w, eid, attacker) || gap_to(w, x, z, attacker) > leash(w, eid) { answer_from_afar(w, eid, attacker, fell); }
}

/// Is somebody fit to fight another one, or only scratches him?
fn hurts(w: &World, eid: i32, target: i32) -> bool { power_against(w, eid, target) >= IN_VAIN * w.lo_bestPower[of(w, eid) * 2] }

/// Killed by somebody, or hit by him from farther off than one looks for enemies, or not fit to fight him. On an attack-move the group goes
/// for him. Others go a short way, so that nobody lures them into his base, or, if they are too few for him, step out of his reach.
fn answer_from_afar(w: &mut World, eid: i32, attacker: i32, fell: bool) {
    let (e, me, step) = (at(eid), owner(w, eid), w.cb_step[0]);
    if attack_moves::has(w, eid) { shellers::note(w, attacker, me, w.Position_x[e], w.Position_z[e], step); return; }
    if !is_led(w, eid) || !is_free(w, eid) || (!fell && w.cb_engaged[e] >= 0) || step - w.cb_calledAt[e] < AID_AGAIN || owner(w, attacker) == DESERT || !lives(w, attacker) { return; }
    let (x, z) = if w.cb_hasPost[e] != 0 { (w.cb_postX[e] as f64, w.cb_postZ[e] as f64) } else { (w.Position_x[e] as f64, w.Position_z[e] as f64) };
    let far = gap_to(w, x, z, attacker);
    let (mut near, mut able) = (Vec::new(), Vec::new());
    nearby::each(w, w.Position_x[e] as f64, w.Position_z[e] as f64, ANSWER_FROM, MOST_AROUND, |w, other| {
        if owner(w, other) != me || !is_waiting(w, other) { return; }
        near.push(other);
        let o = at(other);
        if (w.cb_engaged[o] < 0 || w.cb_engaged[o] == attacker) && w.ft_flies[o] == 0 && can_target(w, other, attacker)
            && far <= Reach::OfHisGun.of(w, other) && hurts(w, other, attacker) { able.push(other); }
    });
    if !able.is_empty() && (w.cb_stance[e] == 0 || are_enough(w, &able, attacker)) { call_for_aid(w, eid, attacker, ANSWER_FROM, x, z, Reach::OfHisGun); return; }
    w.cb_calledAt[e] = step;
    for other in near {
        if w.cb_engaged[at(other)] < 0 && w.lo_flags[of(w, other)] & is::HARVESTER == 0 && in_reach(w, attacker, other, false) && hurts(w, attacker, other) { calls::step_back(w, other, attacker); }
    }
}

/// Would these men beat somebody, with those beside him whom they see, before he has killed half of them?
fn are_enough(w: &mut World, men: &[i32], attacker: i32) -> bool {
    let (a, me, side) = (at(attacker), owner(w, men[0]), owner(w, attacker));
    let mut foes = Vec::new();
    nearby::each(w, w.Position_x[a] as f64, w.Position_z[a] as f64, COVER_FROM, MOST_AROUND, |w, foe| {
        let f = at(foe);
        if foe != attacker && owner(w, foe) == side && lives(w, foe) && shown_to(w, foe, me) && sees(w, me, w.Position_x[f] as f64, w.Position_z[f] as f64, false) { foes.push(foe); }
    });
    foes.push(attacker);
    let (mut strikes, mut way, mut last) = (0.0, 0.0, 0.0);
    // What all of them do to a man is the same for all men of his kind
    let mut known: Vec<((usize, u8, u8), f64)> = Vec::new();
    for &man in men {
        let (m, lo) = (at(man), of(w, man));
        let (pace, kind) = (w.lo_pace[lo], (lo, w.ft_flies[m], w.Armour_type[m]));
        strikes += power_against(w, man, attacker) * w.lo_pace[of(w, attacker)];
        way += max(0.0, gap_to(w, w.Position_x[m] as f64, w.Position_z[m] as f64, attacker) - w.Combat_attackRange[m] as f64) / w.Speed_max[m] as f64 * 25.0;
        let harm = match known.iter().find(|(other, _)| *other == kind) {
            Some(&(_, harm)) => harm,
            None => { let harm = foes.iter().fold(0.0, |sum, &foe| sum + power_against(w, foe, man) * pace); known.push((kind, harm)); harm }
        };
        last += w.Health_current[m] as f64 / max(1e-6, harm);
    }
    let many = men.len() as f64;
    let its = of(w, attacker);
    let at_once = if gun_count(w, its) > 0 && w.gun_blast[main_gun(w, its, w.ft_deployed[a] != 0)] > 0.0 { min(CROWD, many) } else { 1.0 };
    way / many + w.Health_current[a] as f64 / strikes < last / at_once / 2.0
}

/// Of those who shell his group from far off, the nearest whom he can hurt and get at; -1 for nobody
fn sheller_of(w: &mut World, eid: i32, lo: usize) -> i32 {
    let (e, me) = (at(eid), owner(w, eid));
    let (x, z) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
    let (mut chosen, mut near) = (-1, f64::INFINITY);
    // In a large battle there are hundreds, and few near him: a first look goes over four at once
    let (at_x, at_z, reach, count) = (F4::all(x as f32), F4::all(z as f32), F4::all(COMPANY as f32).widened(), w.sl_count[0] as usize);
    for from in (0..count).step_by(4) {
        let (dx, dz) = (F4::from(&w.sl_x, from) - at_x, F4::from(&w.sl_z, from) - at_z);
        let mut hits = (dx * dx + dz * dz).up_to(reach);
        while hits != 0 {
            let i = from + hits.trailing_zeros() as usize;
            hits &= hits - 1;
            if i >= count { break; }
            let (attacker, player) = (w.sl_key[i] / SIDES as i32, w.sl_key[i] % SIDES as i32);
            if player != me || away(w, eid, w.sl_x[i] as f64, w.sl_z[i] as f64) > COMPANY || !can_target(w, eid, attacker) || is_carried_off(w, attacker) { continue; }
            let gap = away(w, attacker, x, z);
            if gap >= near || power_against(w, eid, attacker) < IN_VAIN * w.lo_bestPower[lo * 2] || (w.ft_flies[e] == 0 && calls::is_farther_than(w, eid, attacker, DETOUR * gap)) { continue; }
            chosen = attacker;
            near = gap;
        }
    }
    chosen
}

#[inline(always)]
pub fn aids(w: &World, eid: i32) -> bool { w.cb_step[0] < w.cb_aidsUntil[at(eid)] }

/// Idle fighters around go for whoever shoots at somebody, as many as it takes, but no farther from a place than `reach`, and return afterwards.
fn call_for_aid(w: &mut World, eid: i32, attacker: i32, from: f64, x: f64, z: f64, reach: Reach) {
    let (e, a, step) = (at(eid), at(attacker), w.cb_step[0]);
    let far = gap_to(w, x, z, attacker);
    if step - w.cb_calledAt[e] < AID_AGAIN || owner(w, attacker) == DESERT || !lives(w, attacker) { return; }
    w.cb_calledAt[e] = step;
    let near = around(w, eid, from);
    if w.lo_is[of(w, eid)] == 1 && w.lo_flags[of(w, eid)] & is::HARVESTER != 0 && is_army_at(w, attacker, &near) { return; }
    for &(gap, helper) in &near {
        let h = at(helper);
        let side = owner(w, helper);
        if !is_friend(w, side, eid) || !is_foe(w, side, attacker) { continue; }
        if aids(w, helper) && w.cb_engaged[h] >= 0 { w.cb_aidsUntil[h] = step + AID_FOR; continue; }
        if w.ft_claimed[a] > w.Health_current[a] || far > reach.of(w, helper) || !is_idle(w, helper) || !can_target(w, helper, attacker) { continue; }
        // From his place, also while he still goes back to it
        if w.cb_hasPost[h] != 0 && hypot(w.cb_postX[h] as f64 - x, w.cb_postZ[h] as f64 - z) > from { continue; }
        let lo = of(w, helper);
        // A guard of the map has nobody else who could do it better, and for an intruder everybody goes
        let power = w.lo_power[(lo * 4 + w.ft_flies[a] as usize) * ARMOURS + w.Armour_type[a] as usize];
        if w.garrison[h] == 0 && !is_intruder(w, of(w, attacker)) && power < IN_VAIN * w.lo_bestPower[lo * 2] { continue; }
        if gap > ANSWER_FROM && calls::is_farther_than(w, helper, attacker, DETOUR * gap) { continue; }
        send_to_aid(w, helper, attacker, x, z, reach.of(w, helper));
    }
}

/// The units around another one, the nearest first, with how far away they are
fn around(w: &mut World, eid: i32, far: f64) -> Vec<(f64, i32)> {
    let (x, z) = (w.Position_x[at(eid)] as f64, w.Position_z[at(eid)] as f64);
    let mut near: Vec<(f64, i32)> = Vec::new();
    nearby::each(w, x, z, far, MOST_AROUND, |w, other| { let gap = away(w, other, x, z); if gap <= far { near.push((gap, other)); } });
    near.sort_unstable_by(nearest_first);
    near
}

fn send_to_aid(w: &mut World, eid: i32, attacker: i32, x: f64, z: f64, reach: f64) {
    let e = at(eid);
    if w.cb_hasPost[e] == 0 { set_guard_position(w, eid, w.Position_x[e] as f64, w.Position_z[e] as f64); }
    w.cb_aidsUntil[e] = w.cb_step[0] + AID_FOR;
    (w.cb_aidX[e], w.cb_aidZ[e], w.cb_aidReach[e]) = (x as f32, z as f32, reach as f32);
    engage(w, eid, attacker);
}

/// Do more stand round this enemy than those could beat who would come? For one harvester they ran one by one into a whole army.
fn is_army_at(w: &mut World, attacker: i32, near: &[(f64, i32)]) -> bool {
    fn worth(w: &World, eid: i32) -> f64 { if lives(w, eid) && gun_count(w, of(w, eid)) > 0 { w.lo_cost[of(w, eid)] } else { 0.0 } }
    let (side, a) = (owner(w, attacker), at(attacker));
    let (mut help, mut foes) = (0.0, 0.0);
    for &(_, helper) in near {
        if lives(w, helper) && is_foe(w, owner(w, helper), attacker) && (aids(w, helper) || is_idle(w, helper)) { help += worth(w, helper); }
    }
    nearby::each(w, w.Position_x[a] as f64, w.Position_z[a] as f64, ARMY_ROUND, MOST_AROUND, |w, eid| if owner(w, eid) == side { foes += worth(w, eid); });
    foes > help
}

/// An engineer or saboteur is close to a building: who reaches him turns to him at once, and idle fighters around come for him.
pub fn intercept(w: &mut World, intruder: i32, building: i32) {
    let (i, b, me, step) = (at(intruder), at(building), owner(w, building), w.cb_step[0]);
    let (x, z) = (w.Position_x[b] as f64, w.Position_z[b] as f64);
    at_the_door::note(w, intruder, me, step + AID_AGAIN);
    let mut near: Vec<(f64, i32)> = Vec::new();
    // A building may have fallen in this very step
    let mut look = |w: &World, eid: i32| if lives(w, eid) && owner(w, eid) == me && gun_count(w, of(w, eid)) > 0 {
        near.push((gap_to(w, w.Position_x[at(eid)] as f64, w.Position_z[at(eid)] as f64, intruder), eid));
    };
    nearby::each(w, x, z, ANSWER_FROM, MOST_AROUND, |w, eid| look(w, eid));
    for n in 0..w.nb_buildings_count[0] as usize { let eid = w.nb_buildings[n]; if away(w, eid, x, z) < ANSWER_FROM { look(w, eid); } }
    near.sort_unstable_by(nearest_first);
    for (_, eid) in near {
        let e = at(eid);
        if w.cb_engaged[e] == intruder { if aids(w, eid) { w.cb_aidsUntil[e] = step + AID_FOR; } continue; }
        if w.ft_claimed[i] as f64 > w.Health_current[i] as f64 * 2.0 { return; }
        if !can_target(w, eid, intruder) { continue; }
        if !in_reach(w, eid, intruder, false) { if is_idle(w, eid) { send_to_aid(w, eid, intruder, x, z, AID_TO); } }
        else if w.ft_idle[e] == 0 && w.withoutPower[e] == 0 && w.AttackTarget_active[e] != 1 && !forced::has(w, eid) { engage(w, eid, intruder); }
    }
}

/// A fighter without order or enemy who may leave its place
fn is_idle(w: &World, eid: i32) -> bool { is_waiting(w, eid) && gun_count(w, of(w, eid)) > 0 && w.ft_flies[at(eid)] == 0 && w.cb_engaged[at(eid)] < 0 }

/// Without an order, and free to leave its place
pub fn is_waiting(w: &World, eid: i32) -> bool { lives(w, eid) && is_free(w, eid) }

fn is_free(w: &World, eid: i32) -> bool {
    let e = at(eid);
    w.ft_building[e] == 0 && w.ft_idle[e] == 0 && w.ft_deployed[e] == 0 && w.cb_stance[e] != 2
        && w.AttackTarget_active[e] == 0 && (w.MoveTarget_active[e] == 0 || w.cb_pursues[e] == 1)
        && !attack_moves::has(w, eid) && !escorts::has(w, eid) && !forced::has(w, eid) && w.cb_step[0] - w.cb_errandAt[e] > 1
}

#[inline(always)]
fn leash(w: &World, eid: i32) -> f64 { max(w.rules_guardTiles[0] * TILE, w.Combat_attackRange[at(eid)] as f64) }

/// The unit or building that a player's units could attack now
pub fn can_target(w: &World, eid: i32, target: i32) -> bool {
    lives(w, target) && shown_to(w, target, owner(w, eid)) && power_against(w, eid, target) > 0.0
}

/// How it looks around. `deployed`: as if its big gun were set up. `is_later`: after the step of combat, when those who were listed in it
/// may have gone elsewhere or to another side.
#[derive(Clone, Copy)]
struct Look { only_in_range: bool, marching: bool, only_armed: bool, deployed: bool, is_later: bool }

/// One look around for somebody to fight: what it needs to know of every one that it weighs, and the best so far
struct Search {
    eid: i32, me: i32, x: f64, z: f64, reach: f64, radius: f64,
    /// Nearer than this a big gun that is set up does not fire
    too_near: f64,
    /// Place of its power in `lo_power` for somebody on the ground without armour, and the most it has against anybody
    power: usize, best: f64,
    is_wild: bool, is_laser: bool, is_odd: bool, only_armed: bool, only_in_range: bool, marching: bool, is_later: bool,
    /// The first gun that it can use, and how near it stops for a building without guns: NaN as long as nobody has asked
    main: usize, stops: f64,
    /// Whoever hit it a moment ago, or -1; and whom it fights now
    grudge: i32, current: i32,
    /// Where its comrades fight who shoot much farther, and how far they do; `is_guns_known`: whether anybody has looked for them yet
    guns: Option<Middle>, is_guns_known: bool,
    lo: usize, is_deployed: bool,
    chosen: i32, top: f64,
}

impl Search {
    fn weigh(&mut self, w: &mut World, target: i32) {
        let t = at(target);
        if target == self.eid || !lives(w, target) || (!self.is_wild && !is_foe(w, self.me, target)) { return; }
        if !shown_to(w, target, self.me) { return; }
        let power = w.lo_power[self.power + w.ft_flies[t] as usize * ARMOURS + w.Armour_type[t] as usize];
        if power <= 0.0 { return; }
        let (gap, reach) = (gap_to(w, self.x, self.z, target), self.reach);
        if self.is_deployed && (gap < self.too_near || gap > range_to(w, self.eid, self.lo, target, true)) { return; }
        if gap > self.radius || (gap > reach && owner(w, target) == DESERT) { return; } // nobody runs after a worm
        let (effect, its) = (power / self.best, of(w, target));
        let intrudes = is_intruder(w, its);
        if effect < IN_VAIN && gap > reach && !intrudes { return; }
        let grudge = target == self.grudge;
        if gap > reach && if self.marching { (!grudge && w.cb_letGo[at(self.eid)] == target) || leads_astray(w, self.eid, target) } else { !self.only_in_range && !may_follow(w, self.eid, target) } { return; }
        if !grudge && !knows(w, self.me, target) { return; }
        let said = w.lo_said[its];
        if said.is_nan() && is_passed_by(w, target, if self.marching { Some(self.eid) } else { None }, gap > reach) { return; }
        if w.spared[t] != 0 && !grudge { return; }
        let is_armed = gun_count(w, its) > 0;
        if self.only_armed && !is_armed { return; }
        let mut danger = if intrudes && at_the_door::has(w, target, self.me, w.cb_step[0]) { AT_THE_DOOR } else if !said.is_nan() { 10.0 + said } else if intrudes { INTRUDER } else if w.lo_is[its] == 1 { 10.0 + w.lo_aiThreat[its] } else if is_armed { 80.0 } else { w.lo_worth[its] };
        if grudge { danger += 50.0; }
        let mut worth = if self.is_odd { calls::worth(w, self.eid, target) } else { 1.0 };
        if worth <= 0.0 { return; }
        if self.is_laser && w.has(target, has::SHIELD) && w.Shield_current[t] > 0.0 { worth *= 0.3; }
        let health = w.Health_current[t] as f64;
        if target != self.current && w.ft_incoming[t] as f64 + w.ft_claimed[t] as f64 > health * 1.2 { worth *= 0.2; }
        let wounded = 1.0 - health / max(1.0, w.Health_max[t] as f64);
        let score = danger * (0.05 + effect) * worth * (1.0 + 0.5 * wounded) * (if target == self.current { 1.3 } else { 1.0 })
            / ((1.0 + max(0.0, gap - reach) / 6.0) * (1.0 + gap / 40.0));
        if score <= self.top || (gap > reach && !grudge && self.leads_away(w, target)) { return; }
        if !is_armed && w.lo_is[its] == 2 && gap > LEAD && gap > self.stop(w) { return; }
        if gap <= reach && !self.is_wild && toll::is_too_high(w, self.main, self.eid, target) { return; }
        self.top = score;
        self.chosen = target;
    }

    /// On an attack-move he stops for a building without guns only as far off as most of his group reach it. Looked up only when it decides.
    fn stop(&mut self, w: &mut World) -> f64 {
        if self.stops.is_nan() { self.stops = stops_within(w, self.eid, self.is_later); }
        self.stops
    }

    /// From its comrades who shoot much farther. Looked up last and only when it decides: nothing else here costs so much.
    fn leads_away(&mut self, w: &mut World, target: i32) -> bool {
        if !self.is_guns_known {
            self.is_guns_known = true;
            self.guns = middle_of_comrades(w, self.eid, self.reach + LONGER);
        }
        self.guns.as_ref().is_some_and(|guns| gap_to(w, guns.x, guns.z, target) > if gun_count(w, of(w, target)) > 0 { guns.reach } else { self.reach + LEAD })
    }
}

fn choose(w: &mut World, eid: i32, lo: usize, current: i32, look: Look) -> i32 {
    let Look { only_in_range, marching, only_armed, deployed: is_deployed, is_later } = look;
    let (e, me, step) = (at(eid), owner(w, eid), w.cb_step[0]);
    let (x, z, deployed) = (w.Position_x[e] as f64, w.Position_z[e] as f64, is_deployed as usize);
    let main = main_gun(w, lo, is_deployed);
    let reach = reach_as(w, eid, lo, is_deployed) + bonus(w, eid, lo, main, w.Position_y[e] as f64 - LEVEL);
    let leash = leash(w, eid);
    let radius = if only_in_range || is_deployed { reach } else { max(reach, if marching { min(w.ViewRange_range[e] as f64, leash) } else { leash }) };
    let (attacker, is_fresh) = (w.ft_attacker[e], step - w.ft_attackedAt[e] < GRUDGE);
    let first = gun(w, lo, 0);
    let mut search = Search {
        eid, me, x, z, reach, radius, too_near: if is_deployed { w.gun_minRange[main] } else { 0.0 }, power: (lo * 4 + deployed * 2) * ARMOURS, best: w.lo_bestPower[lo * 2 + deployed],
        is_wild: w.ft_berserkFor[e] > 0, is_laser: w.gun_isLaser[first] != 0, is_odd: w.gun_isOdd[first] != 0, only_armed, only_in_range, marching, is_later, main, stops: f64::NAN,
        grudge: if is_fresh { attacker } else { -1 }, current, guns: None, is_guns_known: !marching, lo, is_deployed, chosen: -1, top: 0.0,
    };
    if is_later {
        nearby::each(w, x, z, radius, MOST_AROUND, |w, target| search.weigh(w, target));
        for i in 0..w.nb_buildings_count[0] as usize { search.weigh(w, w.nb_buildings[i]); }
    } else {
        let around = Around::foes(w, me, search.is_wild, x, z, radius);
        nearby::each_within(w, x, z, radius, MOST_AROUND, around, |w, target| search.weigh(w, target));
        nearby::each_building(w, around, |w, target| search.weigh(w, target));
    }
    if marching && !only_in_range && !is_deployed && w.sl_count[0] > 0 && (search.chosen < 0 || gun_count(w, of(w, search.chosen)) == 0) {
        let sheller = sheller_of(w, eid, lo);
        if sheller >= 0 { return sheller; }
    }
    let (mut chosen, looks_on) = (search.chosen, marching && !is_deployed);
    if chosen < 0 && looks_on && !only_in_range {
        if w.cb_waits[e] != waits::NO { chosen = helps_against(w, eid, lo); }
        if chosen < 0 && has_big_gun(w, lo) { chosen = shelled_by_comrades(w, eid); }
    }
    if chosen >= 0 && looks_on && w.ft_building[at(chosen)] == 1 && !is_armed(w, chosen) && is_behind_a_fight(w, eid) { return helps_against(w, eid, lo); }
    if chosen >= 0 && !only_armed && attack_moves::has(w, eid) && w.ft_flies[e] == 0 && is_led(w, eid) && is_lesser(w, chosen) {
        let better = better_ahead(w, eid, chosen, current);
        if better >= 0 { return if is_deployed || longest_reach(w, lo) > search.stop(w) { -1 } else { better }; }
    }
    if chosen >= 0 { return chosen; }
    if current >= 0 && aids(w, eid) { return current; }
    if attacker >= 0 && !only_in_range && is_fresh && lives(w, attacker) && is_foe(w, me, attacker) && can_target(w, eid, attacker) && gap_to(w, x, z, attacker) < leash * 1.3
        && (marching || may_follow(w, eid, attacker)) { return attacker; }
    -1
}

#[inline(always)]
fn has_big_gun(w: &World, lo: usize) -> bool { (0..gun_count(w, lo)).any(|n| w.gun_stand[gun(w, lo, n)] == stand::DEPLOYED) }
fn is_armed(w: &World, target: i32) -> bool { target >= 0 && lives(w, target) && gun_count(w, of(w, target)) > 0 }

/// What its big gun would fire at from here if it stood, on its present order; -1 for nothing. `is_later`: see `Look`
pub fn target_for_big_gun(w: &mut World, eid: i32, is_later: bool) -> i32 {
    let (lo, marching) = (of(w, eid), attack_moves::has(w, eid));
    let target = choose(w, eid, lo, -1, Look { only_in_range: true, marching, only_armed: false, deployed: true, is_later });
    if target >= 0 && is_within(w, eid, target, true, SPARE) && is_better_set_up(w, eid, target) { target } else { -1 }
}

/// On an attack-move: is there something for which it is worth to set up? Not for a scout or a harvester that drives past.
pub fn wants_to_set_up(w: &mut World, eid: i32) -> bool {
    let target = target_for_big_gun(w, eid, true);
    if target < 0 || w.MoveTarget_active[at(target)] != 1 { return target >= 0; }
    let foe = foe_of(w, eid, true);
    !is_trifle(w, &[(eid, foe)])
}

fn is_better_set_up(w: &World, eid: i32, target: i32) -> bool {
    let (lo, t) = (of(w, eid), at(target));
    let [light, big] = [0, 2].map(|stands| w.lo_power[(lo * 4 + stands + w.ft_flies[t] as usize) * ARMOURS + w.Armour_type[t] as usize]);
    big > light || !in_reach(w, eid, target, false)
}

/// What its big gun would fire at from here on its order: the target, or before that a turret that bars the way; -1 for nothing
pub fn ordered_for_big_gun(w: &mut World, eid: i32, spare: f64) -> i32 {
    let target = w.AttackTarget_entityId[at(eid)] as i32;
    if !can_target(w, eid, target) { return -1; }
    if is_within(w, eid, target, true, spare) { target } else { turret_on_the_way(w, eid, target) }
}

/// Should it set up for its order? A target that drives is left to the small gun as long as that reaches it.
pub fn needs_big_gun(w: &mut World, eid: i32) -> bool {
    let target = ordered_for_big_gun(w, eid, SPARE);
    target >= 0 && is_better_set_up(w, eid, target) && (w.ft_building[at(target)] == 1 || w.MoveTarget_active[at(target)] != 1 || !in_reach(w, eid, target, false))
}

/// The nearest enemy turret that his big gun reaches from here, and that would reach him before he can fire at his target
fn turret_on_the_way(w: &World, eid: i32, target: i32) -> i32 {
    if forced::has(w, eid) { return -1; }
    let (e, t, me) = (at(eid), at(target), owner(w, eid));
    let (x, z) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
    let (dx, dz) = (w.Position_x[t] as f64 - x, w.Position_z[t] as f64 - z);
    let mut far = hypot(dx, dz);
    if far == 0.0 { far = 1.0; }
    let way = max(0.0, gap_to(w, x, z, target) - range_to(w, eid, of(w, eid), target, true)) / far;
    let (mut chosen, mut near) = (-1, f64::INFINITY);
    for i in 0..w.nb_buildings_count[0] as usize {
        let turret = w.nb_buildings[i];
        let (tx, tz) = (w.Position_x[at(turret)] as f64 - x, w.Position_z[at(turret)] as f64 - z);
        let gap = hypot(tx, tz);
        if gap >= near || owner(w, turret) == me || !can_target(w, eid, turret) || gun_count(w, of(w, turret)) == 0 || !knows(w, me, turret) || !in_reach(w, eid, turret, true) { continue; }
        let part = max(0.0, min(way, (tx * dx + tz * dz) / (far * far)));
        if hypot(tx - dx * part, tz - dz * part) > range_to(w, turret, of(w, turret), eid, false) + w.Body_radius[e] as f64 + TILE { continue; }
        chosen = turret;
        near = gap;
    }
    chosen
}

/// Nobody fights barrels, wrecks and scenery by himself. Empty houses and walls of the map's own villages, and a mission's tents and
/// windtraps, are fought only where an attack-move leads; nobody leaves his way or his post for a civilian. Why: CombatSystem.ts.
fn is_passed_by(w: &World, target: i32, marcher: Option<i32>, is_out_of_reach: bool) -> bool {
    let (lo, side) = (of(w, target), owner(w, target));
    if gun_count(w, lo) > 0 { return false; }
    let is_far_from_way = |eid: i32| away(w, target, w.attackMoves_x[at(eid)], w.attackMoves_z[at(eid)]) > COMPANY;
    let flags = w.lo_flags[lo];
    if w.lo_is[lo] == 1 {
        let is_harmless = flags & (is::ENGINEER | is::SABOTEUR | is::INFILTRATOR | is::HARVESTER | is::APC | is::CAN_FLY | is::MCV) == 0;
        return is_harmless && is_unled(w, side) && (is_out_of_reach || marcher.is_some_and(is_far_from_way));
    }
    let (is_of_the_map, is_scenery) = (side >= HOSTILE, flags & is::INCIDENTAL != 0);
    if is_scenery && (is_of_the_map || flags & is::SCENERY != 0) { return true; }
    if !is_scenery && !is_of_the_map { return false; }
    match marcher { Some(eid) => is_far_from_way(eid), None => is_of_the_map }
}

/// Those around him on the same attack-move who fight now and shoot at least so far. The side of a mission script is no group: its
/// squads come from different places.
fn each_comrade_in_fight(w: &mut World, eid: i32, reach: f64, mut look: impl FnMut(&mut World, i32)) {
    let (e, me) = (at(eid), owner(w, eid));
    if is_unled(w, me) { return; }
    nearby::each_fighting(w, w.Position_x[e] as f64, w.Position_z[e] as f64, COMPANY, MOST_AROUND, me, reach, |w, other| if is_comrade(w, eid, other, reach) { look(w, other) });
}

fn is_comrade(w: &World, eid: i32, other: i32, reach: f64) -> bool {
    let (e, o, me, target) = (at(eid), at(other), owner(w, eid), target_of(w, other));
    if owner(w, other) != me || (target < 0 && w.ft_idle[o] & rest::SETTING_UP == 0) || other == eid || (w.Combat_attackRange[o] as f64) < reach || !lives(w, other) { return false; }
    if !attack_moves::has(w, other) || hypot(w.attackMoves_x[o] - w.attackMoves_x[e], w.attackMoves_z[o] - w.attackMoves_z[e]) > COMPANY { return false; }
    // Nobody waits for those who are after somebody far off
    !shellers::has(w, target, me) || in_reach(w, other, target, false)
}

/// An enemy whom one of them shoots at now, the nearest whom he can hurt and get at, but no building without guns; -1 for nobody
fn helps_against(w: &mut World, eid: i32, lo: usize) -> i32 {
    let e = at(eid);
    let (x, z) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
    let (me, mut chosen, mut near) = (owner(w, eid), -1, f64::INFINITY);
    if is_unled(w, me) { return -1; }
    nearby::each_fighting(w, x, z, COMPANY, MOST_AROUND, me, 0.0, |w, other| {
        let target = target_of(w, other);
        if target < 0 || target == chosen { return; }
        // Most shoot at somebody farther away than the best so far, and that is soon said
        let gap = gap_to(w, x, z, target);
        if gap >= near || !is_comrade(w, eid, other, 0.0) || !can_target(w, eid, target) || (w.ft_building[at(target)] == 1 && gun_count(w, of(w, target)) == 0)
            || !in_reach(w, other, target, false) || w.ft_claimed[at(target)] > w.Health_current[at(target)] || power_against(w, eid, target) < IN_VAIN * w.lo_bestPower[lo * 2] { return; }
        if w.ft_flies[e] == 0 && calls::is_farther_than(w, eid, target, DETOUR * max(gap, TILE)) { return; }
        chosen = target;
        near = gap;
    });
    chosen
}

/// Where they stand, and how far they shoot: the mean of them
struct Middle { x: f64, z: f64, reach: f64 }
fn middle_of_comrades(w: &mut World, eid: i32, least: f64) -> Option<Middle> {
    let (mut n, mut x, mut z, mut reach) = (0.0, 0.0, 0.0, 0.0);
    each_comrade_in_fight(w, eid, least, |w, other| {
        let o = at(other);
        n += 1.0;
        x += w.Position_x[o] as f64;
        z += w.Position_z[o] as f64;
        reach += w.Combat_attackRange[o] as f64;
    });
    (n > 0.0).then(|| Middle { x: x / n, z: z / n, reach: reach / n })
}

/// Is that a building that his big gun reaches, or nearly?
fn is_close_to_reach(w: &World, eid: i32, target: i32, within: f64) -> bool {
    let (e, lo) = (at(eid), of(w, eid));
    w.ft_building[at(target)] == 1 && has_big_gun(w, lo) && gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target) <= range_to(w, eid, lo, target, true) + within
}

/// A building at which the big guns of his group that are set up fire, so that he takes his place beside them and does not drive on between them; -1 for none
fn shelled_by_comrades(w: &mut World, eid: i32) -> i32 {
    let mut shelled = -1;
    each_comrade_in_fight(w, eid, 0.0, |w, other| {
        let its = w.cb_engaged[at(other)];
        if shelled < 0 && w.ft_deployed[at(other)] == 1 && its >= 0 && is_close_to_reach(w, eid, its, CLOSE_BY) && can_target(w, eid, its) { shelled = its; }
    });
    shelled
}

/// What his comrades shoot at, if it is only a house that does not shoot back: then the others help to bring it down. Against somebody who
/// shoots he waits for the others, but not for long.
fn foe_of_comrades(w: &mut World, eid: i32, has_waited: bool) -> i32 {
    let (e, me) = (at(eid), owner(w, eid));
    let (mx, mz, goal_x, goal_z) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.attackMoves_x[e], w.attackMoves_z[e]);
    let (mut foe, mut best, mut must_wait) = (-1, f64::INFINITY, false);
    nearby::each(w, mx, mz, COMPANY, MOST_AROUND, |w, other| {
        let o = at(other);
        if must_wait || owner(w, other) != me || !attack_moves::has(w, other) || !lives(w, other) { return; }
        let target = target_of(w, other);
        if target < 0 || hypot(w.attackMoves_x[o] - goal_x, w.attackMoves_z[o] - goal_z) > COMPANY || !lives(w, target) { return; }
        if !has_waited && (w.ft_building[at(target)] == 0 || gun_count(w, of(w, target)) > 0) { must_wait = true; return; }
        let gap = gap_to(w, mx, mz, target);
        if gap < best && can_target(w, eid, target) { best = gap; foe = target; }
    });
    if must_wait { -1 } else { foe }
}

/// Is the fight of his comrades behind him? Those who shell a building without guns are no fight unless they are the stronger part of the group: the
/// others go on. Nor is a harvester, or one or two who are nothing against them.
fn is_ahead_of_the_fight(w: &mut World, eid: i32) -> bool {
    let mut comrades = Vec::new();
    each_comrade_in_fight(w, eid, 0.0, |_, other| comrades.push((other, -1)));
    if comrades.is_empty() { return false; }
    for (other, foe) in &mut comrades { *foe = foe_of(w, *other, false); }
    let mut those: Vec<(i32, i32)> = comrades.iter().copied().filter(|&(_, foe)| is_armed(w, foe)).collect();
    if those.is_empty() || is_trifle(w, &those) {
        those = comrades;
        those.retain(|&(_, foe)| foe >= 0 && w.ft_building[at(foe)] == 1);
        if those.is_empty() || those_who_go_cost_more(w, eid, cost_of(w, &those)) { return false; }
    }
    let many = those.len() as f64;
    let mean = |of: &[f32; MAX]| those.iter().fold(0.0, |sum, &(other, _)| sum + of[at(other)] as f64) / many;
    let (goal_x, goal_z) = (w.attackMoves_x[at(eid)], w.attackMoves_z[at(eid)]);
    hypot(mean(&w.Position_x) - goal_x, mean(&w.Position_z) - goal_z) - LEAD > away(w, eid, goal_x, goal_z)
}

/// What he shoots at, or sets his gun up for
fn foe_of(w: &mut World, eid: i32, is_later: bool) -> i32 { let target = target_of(w, eid); if target >= 0 { target } else { target_for_big_gun(w, eid, is_later) } }

/// Do they, each with his foe, only shoot at one or two who are nothing against them? For a scout that drives about nobody holds up a column.
fn is_trifle(w: &mut World, comrades: &[(i32, i32)]) -> bool {
    let (me, enough) = (owner(w, comrades[0].0), TRIFLE * cost_of(w, comrades));
    let (mut foes, mut cost): (Vec<i32>, f64) = (Vec::new(), 0.0);
    if comrades.iter().any(|&(_, target)| target >= 0 && w.ft_building[at(target)] != 0) { return false; }
    for &(_, target) in comrades {
        if target < 0 { continue; }
        nearby::each(w, w.Position_x[at(target)] as f64, w.Position_z[at(target)] as f64, COVER_FROM, MOST_AROUND, |w, foe| {
            // So many are no trifle already
            if cost >= enough || !lives(w, foe) || !is_foe(w, me, foe) || gun_count(w, of(w, foe)) == 0 || !shown_to(w, foe, me) || !knows(w, me, foe) || foes.contains(&foe) { return; }
            foes.push(foe);
            cost += w.lo_cost[of(w, foe)];
        });
        if cost >= enough { return false; }
    }
    cost < enough
}

fn cost_of(w: &World, units: &[(i32, i32)]) -> f64 { units.iter().fold(0.0, |sum, &(eid, _)| sum + w.lo_cost[of(w, eid)]) }

/// Those around him who go the same way and shoot at nobody, himself included: are they worth more than so much?
fn those_who_go_cost_more(w: &mut World, eid: i32, than: f64) -> bool {
    let (e, me) = (at(eid), owner(w, eid));
    let (x, z, goal_x, goal_z, mut cost) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.attackMoves_x[e], w.attackMoves_z[e], 0.0);
    nearby::each_within(w, x, z, COMPANY, MAX, Around::own(me, x, z, COMPANY), |w, other| {
        if cost > than || owner(w, other) != me || !goes_along(w, other, goal_x, goal_z, x, z) || target_of(w, other) >= 0 { return; }
        cost += w.lo_cost[of(w, other)];
    });
    cost > than
}

/// Is he on an attack-move to about there, and near this place?
fn goes_along(w: &World, eid: i32, goal_x: f64, goal_z: f64, x: f64, z: f64) -> bool {
    let e = at(eid);
    attack_moves::has(w, eid) && lives(w, eid) && hypot(w.attackMoves_x[e] - goal_x, w.attackMoves_z[e] - goal_z) <= COMPANY && away(w, eid, x, z) <= COMPANY
}

/// On an attack-move he stops for a building without guns only as far off as most of his group reach it: a few who shoot far would stand alone at
/// something beside the way, and the others wait for them. `is_later`: see `Look`
fn stops_within(w: &mut World, eid: i32, is_later: bool) -> f64 {
    if !attack_moves::has(w, eid) || !is_led(w, eid) { return f64::INFINITY; }
    let (e, me) = (at(eid), owner(w, eid));
    let (x, z, goal_x, goal_z) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.attackMoves_x[e], w.attackMoves_z[e]);
    let mut reaches: Vec<f64> = Vec::new();
    let mut look = |w: &World, other: i32| if owner(w, other) == me && goes_along(w, other, goal_x, goal_z, x, z) && gun_count(w, of(w, other)) > 0 { reaches.push(longest_reach(w, of(w, other))); };
    if is_later {
        let mut next = attack_moves::first(w);
        while let Some(other) = next { next = attack_moves::after(w, other); look(w, other); }
    } else { nearby::each_within(w, x, z, COMPANY, MAX, Around::own(me, x, z, COMPANY), |w, other| look(w, other)); }
    let half = reaches.len() >> 1;
    if reaches.is_empty() { return f64::NAN; }
    *reaches.select_nth_unstable_by(half, f64::total_cmp).1 + LEAD
}

/// Does somebody of his side fight an armed enemy now, much nearer to the goal than he is? Then no building without guns holds him up.
fn is_behind_a_fight(w: &mut World, eid: i32) -> bool {
    let (e, me) = (at(eid), owner(w, eid));
    let (x, z) = (w.attackMoves_x[e], w.attackMoves_z[e]);
    let near = away(w, eid, x, z) - COVER_FROM;
    if near <= 0.0 || !is_led(w, eid) { return false; }
    let mut is_fight = false;
    nearby::each_within(w, x, z, near, MOST_AROUND, Around::own(me, x, z, near), |w, other| {
        if is_fight || owner(w, other) != me || !lives(w, other) || away(w, other, x, z) >= near { return; }
        let foe = target_of(w, other);
        is_fight = is_armed(w, foe) && in_reach(w, other, foe, false);
    });
    is_fight
}

fn engage(w: &mut World, eid: i32, target: i32) {
    let (e, t) = (at(eid), at(target));
    if w.cb_engaged[e] == target { return; }
    release(w, eid);
    if target < 0 { return; }
    w.cb_engaged[e] = target;
    nearby::changed(w, eid);
    let lo = of(w, eid);
    let mut salvo = 0.0;
    for n in 0..gun_count(w, lo) {
        let g = gun(w, lo, n);
        if w.gun_stand[g] != unusable(w, eid) { salvo += per_salvo(w, g) * w.gun_versus[g * ARMOURS + w.Armour_type[t] as usize]; }
    }
    w.cb_claim[e] = (salvo * w.lo_pace[of(w, target)]) as f32;
    w.ft_claimed[t] = (w.ft_claimed[t] as f64 + w.cb_claim[e] as f64) as f32;
}

fn release(w: &mut World, eid: i32) {
    let (e, target) = (at(eid), w.cb_engaged[at(eid)]);
    if target < 0 { return; }
    w.cb_engaged[e] = -1;
    w.ft_claimed[at(target)] = max(0.0, w.ft_claimed[at(target)] as f64 - w.cb_claim[e] as f64) as f32;
}

/// `Stand` of the guns that it cannot use as it stands
#[inline(always)]
fn unusable(w: &World, eid: i32) -> u8 { if w.ft_deployed[at(eid)] != 0 { stand::UNDEPLOYED } else { stand::DEPLOYED } }

/// rules.txt gives streams their damage per step: for so many steps one lies on a body while it passes.
pub fn stream_steps(w: &World, g: usize) -> f64 { 2.0 * (stream_width(w, g) + BODY) / w.gun_speed[g] }

fn per_salvo(w: &World, g: usize) -> f64 {
    let steps = if w.gun_flight[g] == STREAM { stream_steps(w, g) } else { 1.0 };
    w.gun_damage[g] * w.gun_salvo[g] * steps
}

// --- Movement towards a target ---

fn pursue(w: &mut World, eid: i32, x: f64, z: f64) {
    let (e, step) = (at(eid), w.cb_step[0]);
    if w.cb_pursues[e] != 0 && (w.cb_wayX[e] as f64 - x).abs() + (w.cb_wayZ[e] as f64 - z).abs() < 2.0 { return; }
    if step < w.cb_repathAt[e] { return; }
    w.cb_repathAt[e] = step + REPATH;
    w.cb_pursues[e] = 1;
    w.cb_wayX[e] = x as f32; w.MoveTarget_x[e] = x as f32;
    w.cb_wayZ[e] = z as f32; w.MoveTarget_z[e] = z as f32;
    w.MoveTarget_active[e] = 1;
}

fn close_in(w: &mut World, eid: i32, lo: usize, target: i32) {
    let (e, t, step) = (at(eid), at(target), w.cb_step[0]);
    let is_sent = w.AttackTarget_active[e] == 1;
    let sets_up = has_big_gun(w, lo) && (is_sent || attack_moves::has(w, eid));
    // The search is dear: now and then is enough
    if if sets_up { step < w.cb_repathAt[e] } else { is_sent && w.cb_pursues[e] == 1 && (eid + step) % REPATH != 0 } { return; }
    let looks = (sets_up || is_sent) && calls::looks_for_place(w, eid) != 0;
    let is_across = looks && is_sent && is_led(w, eid) && {
        let gap = gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target);
        calls::is_farther_than(w, eid, target, DETOUR * max(TILE, gap))
    };
    let place = if looks && (sets_up || is_across) { firing_place(w, eid, lo, target, sets_up, is_across) } else { None };
    let (x, z) = place.unwrap_or((w.Position_x[t] as f64, w.Position_z[t] as f64));
    pursue(w, eid, x, z);
    if sets_up { w.cb_repathAt[e] = step + REPATH; }
}

/// A spot from which somebody reaches something, and where no other one stands or goes to. For a gun that is to be set up, near by: none far from there.
/// `is_across`: the road to it is long, across a gap or round a cliff, and he shoots from his own side if he can
fn firing_place(w: &mut World, eid: i32, lo: usize, target: i32, sets_up: bool, is_across: bool) -> Option<(f64, f64)> {
    let (e, t, me) = (at(eid), at(target), owner(w, eid));
    let (px, pz, x, z) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.Position_x[t] as f64, w.Position_z[t] as f64);
    let own = w.Body_radius[e] as f64;
    let reach = range_to(w, eid, lo, target, sets_up) - SPARE - own;
    let chosen = (w.cb_wayX[e] as f64, w.cb_wayZ[e] as f64);
    let is_on_the_way = w.cb_pursues[e] == 1 && (gap_to(w, chosen.0, chosen.1, target) - reach).abs() < SPARE;
    if reach <= 0.0 || (!is_on_the_way && !is_across && gap_to(w, px, pz, target) > reach + CLOSE_BY) { return None; }
    let mut others: Vec<(f64, f64, f64)> = Vec::new();
    nearby::each_within(w, px, pz, COMPANY, MOST_AROUND, Around::own(me, px, pz, f64::INFINITY), |w, other| {
        let o = at(other);
        if other == eid || owner(w, other) != me || !lives(w, other) { return; }
        let (is_going, is_standing) = (w.cb_pursues[o] == 1, is_rooted(w, other));
        let is_beside = if has_big_gun(w, of(w, other)) { is_standing || is_going } else { is_across && w.AttackTarget_active[o] == 1 && w.AttackTarget_entityId[o] as i32 == target };
        if !is_beside { return; }
        let (ox, oz) = if !is_going || is_standing { (w.Position_x[o], w.Position_z[o]) } else { (w.cb_wayX[o], w.cb_wayZ[o]) };
        others.push((ox as f64, oz as f64, w.Body_radius[o] as f64));
    });
    let is_free = |place: (f64, f64), room: f64| others.iter().all(|&(ox, oz, radius)| hypot(ox - place.0, oz - place.1) >= radius + own + room);
    // Who changed his mind on the way might go to and fro between two of them
    if is_on_the_way && is_free(chosen, 0.0) && way_to_place(w, eid, chosen) < f64::INFINITY { return Some(chosen); }
    let (from, far) = (atan2(px - x, pz - z), reach + w.Body_radius[t] as f64);
    let step = (2.0 * own + SPARE) / far;
    let (mut best, mut shortest, mut free, mut n) = (None, f64::INFINITY, 0, 0);
    while n <= 2 * PLACES && free < TO_CHOOSE {
        let turn = from + ((n + 1) / 2) as f64 * step * if n % 2 == 0 { 1.0 } else { -1.0 };
        n += 1;
        let (sin, cos) = sin_cos(turn);
        let out = far + reach - gap_to(w, x + sin * far, z + cos * far, target);
        let place = (x + sin * out, z + cos * out);
        if !is_free(place, SPARE) { continue; }
        let way = way_to_place(w, eid, place);
        if way < f64::INFINITY { free += 1; }
        if way < shortest { shortest = way; best = Some(place); }
    }
    best
}

/// Length of the way to a place where a gun would set itself up; infinite when it could not, or when there is no way as short as that (`wayToGoodGround` of
/// simulation/Footing.ts)
fn way_to_place(w: &mut World, eid: i32, (x, z): (f64, f64)) -> f64 {
    let way = calls::way_if_open(w, eid, x, z, WAYS_ROUND * away(w, eid, x, z) + AROUND_A_CORNER);
    if way < f64::INFINITY && calls::is_clean(w, eid, x, z) != 0 { way } else { f64::INFINITY }
}

fn fly_at(w: &mut World, eid: i32, lo: usize, target: i32, is_in_range: bool) {
    let (e, t, g) = (at(eid), at(target), gun(w, lo, 0));
    let size = if w.ft_building[t] != 0 { w.Body_radius[t] as f64 } else { 0.0 };
    let (x, z, shoots) = aircraft::steer(w, eid, target, size, w.gun_maxYaw[g] >= PI, w.gun_reload[g]);
    w.cb_wayX[e] = x as f32; w.MoveTarget_x[e] = x as f32;
    w.cb_wayZ[e] = z as f32; w.MoveTarget_z[e] = z as f32;
    w.cb_pursues[e] = 1; w.MoveTarget_active[e] = 1;
    if !is_in_range || !shoots { return; }
    // It passes too fast for its slow rack, and the missiles find their way by themselves
    let ahead = w.Rotation_y[e] as f64;
    let yaw = wrap(angle_between(w.Position_x[e] as f64, w.Position_z[e] as f64, w.Position_x[t] as f64, w.Position_z[t] as f64) - ahead);
    w.TurretRotation_y[e] = (ahead + max(w.gun_minYaw[g], min(w.gun_maxYaw[g], yaw))) as f32;
    use_guns(w, eid, lo, target, false, false);
}

fn halt(w: &mut World, eid: i32) {
    let e = at(eid);
    w.cb_pursues[e] = 0;
    if w.ft_building[e] == 0 { w.MoveTarget_active[e] = 0; }
}

#[inline(always)]
fn away(w: &World, eid: i32, x: f64, z: f64) -> f64 { hypot(w.Position_x[at(eid)] as f64 - x, w.Position_z[at(eid)] as f64 - z) }

/// Goes to something and says when it is there: engineers, bombers, men who board.
pub fn approach(w: &mut World, eid: i32, target: i32, reach: f64) -> bool {
    let e = at(eid);
    w.cb_errandAt[e] = w.cb_step[0];
    // Where walls leave only a narrow gap the way ends a little before the door
    let is_at_end = w.cb_pursues[e] == 1 && w.MoveTarget_active[e] == 0;
    if gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target) <= if is_at_end { 1.5 * TILE } else { reach } + w.Body_radius[e] as f64 { halt(w, eid); return true; }
    if w.MoveTarget_active[e] == 0 { w.cb_pursues[e] = 0; }
    pursue(w, eid, w.Position_x[at(target)] as f64, w.Position_z[at(target)] as f64);
    false
}

// --- Guns ---

/// Range and rate of fire as others show them, after a promotion or when a big gun is set up
pub fn refresh(w: &mut World, eid: i32) {
    let e = at(eid);
    if w.ft_loadout[e] < 0 { return; }
    let lo = of(w, eid);
    if gun_count(w, lo) == 0 { return; }
    let is_deployed = w.ft_deployed[e] != 0;
    w.Combat_attackRange[e] = reach_as(w, eid, lo, is_deployed) as f32;
    w.Combat_rof[e] = w.gun_reload[main_gun(w, lo, is_deployed)] as f32;
    nearby::changed(w, eid);
}

/// From the middle of its body, without what the ground adds
fn reach_as(w: &World, eid: i32, lo: usize, is_deployed: bool) -> f64 {
    let longer = if w.gun_flight[main_gun(w, lo, is_deployed)] == ARC { 1.0 } else { w.lo_range[rank(w, eid)] };
    w.lo_reach[lo * 2 + is_deployed as usize] * longer
}

/// The first gun that it can use when it stands so
fn main_gun(w: &World, lo: usize, is_deployed: bool) -> usize {
    let not = if is_deployed { stand::UNDEPLOYED } else { stand::DEPLOYED };
    (0..gun_count(w, lo)).map(|n| gun(w, lo, n)).find(|&g| w.gun_stand[g] != not).unwrap_or(gun(w, lo, 0))
}

/// Extra range from high ground and infantry rock; none for lobbed shells, which the powder carries just so far. A building's
/// guns reach as far from its walls as others do towards them.
fn bonus(w: &World, eid: i32, lo: usize, g: usize, target_y: f64) -> f64 {
    let e = at(eid);
    if w.ft_flies[e] != 0 { return 0.0; }
    let walls = if w.ft_building[e] != 0 { w.Body_radius[e] as f64 } else { 0.0 };
    if w.gun_flight[g] == ARC { return walls; }
    let mut tiles = 0.0;
    if w.lo_flags[lo] & is::HEIGHT_ADVANTAGE != 0 { tiles += max(0.0, round((w.Position_y[e] as f64 - target_y) / LEVEL)) * w.rules_heightRangeBonus[0]; }
    if w.ft_onRock[e] != 0 && w.lo_flags[lo] & is::ROCK_RANGE_BONUS != 0 { tiles += w.rules_rockRangeBonus[0]; }
    walls + tiles * TILE
}

/// To the edge of the target's body. Lobbed shells come down on its middle, which must be in range.
fn range_of(w: &World, g: usize, eid: i32, lo: usize, target: i32) -> f64 {
    let t = at(target);
    let range = w.gun_range[g];
    if w.gun_knife[g] != 0 { return range; }
    if w.gun_flight[g] == ARC { return range + bonus(w, eid, lo, g, 0.0) - if w.ft_building[t] != 0 { 0.0 } else { w.Body_radius[t] as f64 }; }
    let target_y = if w.ft_flies[t] != 0 { w.Position_y[at(eid)] } else { w.Position_y[t] } as f64;
    range * w.lo_range[rank(w, eid)] + bonus(w, eid, lo, g, target_y)
}

/// From where the unit fires with its best gun for this target
fn range_to(w: &World, eid: i32, lo: usize, target: i32, knife: bool) -> f64 {
    let mut range = 0.0;
    for n in 0..gun_count(w, lo) { let g = gun(w, lo, n); if works(w, g, eid, target, knife) { range = max(range, range_of(w, g, eid, lo, target)); } }
    range
}

/// Could it hit that from where it stands? `set_up`: if its big gun were set up
#[inline(always)]
pub fn in_reach(w: &World, eid: i32, target: i32, set_up: bool) -> bool { is_within(w, eid, target, set_up, 0.0) }

/// The same, and so much nearer still
pub fn is_within(w: &World, eid: i32, target: i32, set_up: bool, spare: f64) -> bool {
    let e = at(eid);
    gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target) <= range_to(w, eid, of(w, eid), target, set_up) - spare
}

/// The same for the first `count` of `listed`: writes the places of those that it could hit there, and gives back how many.
pub fn reached(w: &mut World, eid: i32, count: usize, set_up: bool) -> usize {
    let (lo, x, z) = (of(w, eid), w.Position_x[at(eid)] as f64, w.Position_z[at(eid)] as f64);
    let lowest = w.listed[..count].iter().fold(f64::INFINITY, |low, &target| min(low, w.Position_y[at(target)] as f64));
    // Farther than this it never hits, and that is soon said of most.
    let most = (0..gun_count(w, lo)).map(|n| gun(w, lo, n)).fold(0.0, |most, g| max(most, w.gun_range[g] * max(1.0, w.lo_range[rank(w, eid)]) + bonus(w, eid, lo, g, lowest)));
    let mut found = 0;
    for i in 0..count {
        let target = w.listed[i];
        if gap_to(w, x, z, target) <= most && in_reach(w, eid, target, set_up) { w.listed[found] = i as i32; found += 1; }
    }
    found
}

fn works(w: &World, g: usize, eid: i32, target: i32, knife: bool) -> bool {
    let t = at(target);
    let not = if knife || w.ft_deployed[at(eid)] == 1 { stand::UNDEPLOYED } else { stand::DEPLOYED };
    if w.gun_stand[g] == not { return false; }
    (if w.ft_flies[t] != 0 { w.gun_hitsAir[g] } else { w.gun_hitsGround[g] }) != 0 && w.gun_versus[g * ARMOURS + w.Armour_type[t] as usize] > 0.0
}

/// The Sardaukar elite goes for men close by with the knife.
fn draws_knife(w: &World, lo: usize, target: i32, eid: i32) -> bool {
    let e = at(eid);
    w.lo_is[lo] == 1 && w.lo_knifeRange[lo] > 0.0 && w.ft_infantry[at(target)] == 1 && gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, target) <= w.lo_knifeRange[lo] * TILE
}

fn use_guns(w: &mut World, eid: i32, lo: usize, target: i32, knife: bool, standing: bool) {
    let e = at(eid);
    for n in 0..gun_count(w, lo).min(2) {
        if !lives(w, eid) { return; } // his first gun was the end of him
        let g = gun(w, lo, n);
        let its = if n == 1 && w.gun_stand[g] == stand::ANY { target_of_second_gun(w, eid, lo, g, target) } else { target };
        if its < 0 || !works(w, g, eid, its, knife) {
            end_salvo(w, eid, n);
            if w.gun_turns[g] != 0 { turn_gun_back(w, eid, n, g); }
            continue;
        }
        let (x, z) = (w.Position_x[at(its)] as f64, w.Position_z[at(its)] as f64);
        let gap = gap_to(w, w.Position_x[e] as f64, w.Position_z[e] as f64, its);
        let aimed = aim(w, eid, n, g, x, z, standing && its == target);
        if gap <= range_of(w, g, eid, lo, its) && gap >= w.gun_minRange[g] { pull(w, eid, n, g, aimed, its, 0.0, 0.0); } else { end_salvo(w, eid, n); }
    }
}

fn end_salvo(w: &mut World, eid: i32, n: usize) { if n == 0 { w.Combat_salvo[at(eid)] = 0; } else { w.Combat_salvo2[at(eid)] = 0; } }

/// A second gun looks for its own target when it cannot help with the first.
fn target_of_second_gun(w: &mut World, eid: i32, lo: usize, g: usize, target: i32) -> i32 {
    let (e, me, step) = (at(eid), owner(w, eid), w.cb_step[0]);
    let (x, z) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
    let fits = |w: &World, t: i32| lives(w, t) && shown_to(w, t, me) && (t == target || is_foe(w, me, t)) && works(w, g, eid, t, false)
        && gap_to(w, x, z, t) <= range_of(w, g, eid, lo, t) && in_arc(w, eid, g, w.Position_x[at(t)] as f64, w.Position_z[at(t)] as f64);
    let mut own = w.cb_second[e];
    if own >= 0 && !fits(w, own) { own = -1; w.cb_second[e] = -1; }
    // The rockets of a Devastator keep off aircraft while its plasma fires at the ground
    if own >= 0 && (w.ft_flies[at(own)] != 0 || target < 0 || !fits(w, target)) { return own; }
    if own < 0 && (eid + step) % 15 == 0 {
        let mut nearest = f64::INFINITY;
        let around = Around::foes(w, me, false, x, z, f64::INFINITY);
        nearby::each_within(w, x, z, w.gun_range[g] + 4.0, MOST_AROUND, around, |w, other| {
            if !is_foe(w, me, other) || !fits(w, other) { return; }
            let o = at(other);
            let gap = gap_to(w, x, z, other) / (0.1 + w.gun_versus[g * ARMOURS + w.Armour_type[o] as usize]) - if w.ft_flies[o] != 0 { 1000.0 } else { 0.0 };
            if gap < nearest && knows(w, me, other) { nearest = gap; own = other; }
        });
        w.cb_second[e] = own;
    }
    if own >= 0 && (w.ft_flies[at(own)] != 0 || target < 0 || !fits(w, target)) { own } else if target >= 0 && fits(w, target) { target } else { own }
}

fn in_arc(w: &World, eid: i32, g: usize, x: f64, z: f64) -> bool {
    if w.gun_turns[g] == 0 { return true; }
    let e = at(eid);
    let yaw = wrap(angle_between(w.Position_x[e] as f64, w.Position_z[e] as f64, x, z) - w.Rotation_y[e] as f64);
    yaw >= w.gun_minYaw[g] - w.gun_aim[g] && yaw <= w.gun_maxYaw[g] + w.gun_aim[g]
}

/// Turns gun, or body when the gun is fixed, and says if it points at the place.
fn aim(w: &mut World, eid: i32, n: usize, g: usize, x: f64, z: f64, standing: bool) -> bool {
    let e = at(eid);
    let wanted = angle_between(w.Position_x[e] as f64, w.Position_z[e] as f64, x, z);
    let is_building = w.ft_building[e] == 1;
    let turn_body = |w: &mut World| w.Rotation_y[e] = step_angle(w.Rotation_y[e] as f64, wanted, w.Speed_turnRate[e] as f64) as f32;
    if w.gun_turns[g] == 0 {
        if is_building { return true; }
        if standing { turn_body(w); }
        return wrap(wanted - w.Rotation_y[e] as f64).abs() <= w.gun_aim[g];
    }
    let yaw = wrap(wanted - w.Rotation_y[e] as f64);
    let held = if is_building { yaw } else { max(w.gun_minYaw[g], min(w.gun_maxYaw[g], yaw)) };
    if standing && (held - yaw).abs() > 0.01 { turn_body(w); }
    let (to, most, good) = (w.Rotation_y[e] as f64 + held, w.gun_turnRate[g], w.gun_aim[g]);
    let angle = angle_of(w, eid, n);
    *angle = step_angle(*angle as f64, to, most) as f32;
    wrap(wanted - *angle as f64).abs() <= good
}

fn angle_of(w: &mut World, eid: i32, n: usize) -> &mut f32 { if n == 0 { &mut w.TurretRotation_y[at(eid)] } else { &mut w.TurretRotation_y2[at(eid)] } }

/// Fires when loaded and aimed; the further shots of a salvo follow by themselves.
fn pull(w: &mut World, eid: i32, n: usize, g: usize, aimed: bool, target: i32, x: f64, z: f64) {
    let e = at(eid);
    let (timer, left) = if n == 0 { (w.Combat_fireTimer[e], w.Combat_salvo[e]) } else { (w.Combat_fireTimer2[e], w.Combat_salvo2[e]) };
    let left = if left > 0 {
        if (w.gun_reload[g] - timer as f64) % w.gun_gap[g] != 0.0 { return; }
        left - 1
    } else {
        if !aimed || timer > 0.0 { return; }
        // Not among his own people, unless he was told to with Ctrl
        if target >= 0 && !forced::has(w, eid) && w.ft_berserkFor[e] == 0 && toll::is_too_high(w, g, eid, target) {
            if w.cb_engaged[e] == target { release(w, eid); }
            return;
        }
        let pause = aircraft::reload(w, eid, w.gun_reload[g]) as f32;
        if n == 0 { w.Combat_fireTimer[e] = pause; } else { w.Combat_fireTimer2[e] = pause; }
        to_i32(w.gun_salvo[g] - 1.0) as u8
    };
    if n == 0 { w.Combat_salvo[e] = left; } else { w.Combat_salvo2[e] = left; }
    if w.ft_hidden[e] != 0 { w.ft_hidden[e] = 0; calls::shown(w, eid, target); }
    let mut strength = w.lo_damage[rank(w, eid)];
    if w.ft_onRock[e] != 0 { strength *= w.rules_rockDamage[0]; }
    shots::fire(w, g, eid, target, x, z, strength);
    if w.gun_arcs[g] > 1.0 && target >= 0 { strike_others(w, g, eid, target, strength); }
    w.rapid[e] = w.cb_step[0];
    w.cb_firedAt[e] = w.cb_step[0];
}

/// The further arcs of a discharge: the nearest other enemies in range
fn strike_others(w: &mut World, g: usize, eid: i32, first: i32, strength: f64) {
    let (e, me) = (at(eid), owner(w, eid));
    let (x, z, range) = (w.Position_x[e] as f64, w.Position_z[e] as f64, range_of(w, g, eid, of(w, eid), first));
    let mut others: Vec<(f64, i32)> = Vec::new();
    nearby::each(w, x, z, range + 3.0, MOST_AROUND, |w, other| {
        if other == first || !is_foe(w, me, other) || !lives(w, other) || !shown_to(w, other, me) || !works(w, g, eid, other, false) { return; }
        let gap = gap_to(w, x, z, other);
        if gap <= range { others.push((gap, other)); }
    });
    others.sort_unstable_by(nearest_first);
    for &(_, other) in others.iter().take(w.gun_arcs[g] as usize - 1) { shots::fire(w, g, eid, other, 0.0, 0.0, strength); }
}

fn fire_at_place(w: &mut World, eid: i32, lo: usize, x: f64, z: f64) {
    let e = at(eid);
    release(w, eid);
    let not = unusable(w, eid);
    let Some(n) = (0..gun_count(w, lo)).find(|&n| { let g = gun(w, lo, n); w.gun_stand[g] != not && w.gun_hitsGround[g] != 0 }) else { forced::remove(w, eid); return; };
    let g = gun(w, lo, n);
    let longer = if w.gun_flight[g] == ARC { 1.0 } else { w.lo_range[rank(w, eid)] };
    let range = w.gun_range[g] * longer + bonus(w, eid, lo, g, height_at(w, x, z));
    if away(w, eid, x, z) > range {
        if w.ft_building[e] == 0 && w.ft_deployed[e] == 0 { pursue(w, eid, x, z); }
        return;
    }
    if w.cb_pursues[e] != 0 { halt(w, eid); }
    else if w.ft_building[e] == 0 && w.MoveTarget_active[e] == 1 { forced::remove(w, eid); return; }
    let aimed = aim(w, eid, n, g, x, z, true);
    pull(w, eid, n, g, aimed, -1, x, z);
}

fn turn_back(w: &mut World, eid: i32, lo: usize) {
    if w.ft_building[at(eid)] != 0 { return; }
    for n in 0..gun_count(w, lo).min(2) {
        end_salvo(w, eid, n);
        let g = gun(w, lo, n);
        if w.gun_turns[g] != 0 { turn_gun_back(w, eid, n, g); }
    }
}

fn turn_gun_back(w: &mut World, eid: i32, n: usize, g: usize) {
    if w.ft_building[at(eid)] != 0 { return; }
    let (ahead, most) = (w.Rotation_y[at(eid)] as f64, max(TURN_BACK, w.gun_turnRate[g]));
    let angle = angle_of(w, eid, n);
    *angle = step_angle(*angle as f64, ahead, most) as f32;
}
