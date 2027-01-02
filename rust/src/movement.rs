//! Moves everything that moves: finds the way, keeps units apart, and lets those who stand make room.
//! src/simulation/MovementSystem.ts in Rust, with the same numbers to the last digit.
use crate::between::{arrived, attacks, flees, is_attack_move, is_in_a_fight, is_rooted, made_room, may_step_aside, pad_height, speed_factor, target_of, trade_places};
use crate::fighters::{height_at, is_led, owner, relation, DESERT, FOE};
use crate::math::{atan2, cos, hypot, max, min, sin, sin_cos, step_angle, to_i32};
use crate::places::{places_around, Place};
use crate::simd::{D2, F4, GRAIN};
use crate::ways::{or, Common, Ways, HOVERER, INFANTRY, OPEN, TILE, VEHICLE, WALL};
use crate::world::{at, has, World, GROUPS, MAX};
use core::ops::{Index, IndexMut};

const STEP: f64 = 1.0 / 25.0;
/// Tiles of new ways per step
const NAVIGATION_BUDGET: i32 = 20000;
/// So near to its landing pad an aircraft no longer flies in curves.
const STRAIGHT_DOWN: f64 = 9.0;

/// A unit looks for its way every so many steps, and for the others around it a little more often.
const LOOK_EVERY: u8 = 6;
const STEER_EVERY: i32 = 2;
/// Steps without getting on after which a man or a vehicle squeezes past friends, and for how long
const JAMMED_MAN: u16 = 125;
const JAMMED_VEHICLE: u16 = 200;
const SQUEEZE: u8 = 75;
/// Steps after which a harvester among enemy men drives over them
const HEMMED_IN: u16 = 100;
/// Seconds that a unit thinks ahead to avoid others
const FORESIGHT: f64 = 1.1;
const MOST_NEIGHBOURS: usize = 20;

// What a unit is
const FLIES: u16 = 1;
const MAN: u16 = 2;
const SLIDES: u16 = 4;
const CRUSHES: u16 = 8;
const CRUSHABLE: u16 = 16;
const HOVERS: u16 = 32;
const CIRCLES: u16 = 64;
/// Hangs on a carryall, which moves it
const CARRIED: u16 = 128;
/// Has no gun, such as a harvester: drives round enemy men, and over them only where they shut it in
const PEACEFUL: u16 = 256;

/// Directions a unit may take to get past others: straight on first, then ever farther to both sides
const TURNS: [f64; 11] = [0.0, 0.3, -0.3, 0.65, -0.65, 1.1, -1.1, 1.65, -1.65, 2.3, -2.3];
/// Reluctance to change the mind, to turn the nose of a vehicle, and to run into somebody
const KEEP_ON: f64 = 0.05;
const NOSE: f64 = 0.3;
const HIT: f64 = 1.6;
/// How far ahead one looks for a whirlwind or a worm, and the reluctance to drive into it
const PERIL_AHEAD: f64 = 10.0;
const PERIL: f64 = 3.0;
/// So much farther from a whirlwind everybody turns away from it: within its haze a man is slower than it
const SHY: f64 = 4.0;
/// Seconds before a collision at which a unit slows down
const CLOSE: f64 = 0.35;

/// Who is ahead waits for the others, but not for those who need more seconds than these to come up to the first third of the group, or who
/// have more than so many times as far to go as that.
const LEFT_BEHIND: f64 = 25.0;
const FARTHER: f64 = 2.0;
/// He does not wait either when somebody of the group fights before him, or no farther behind him than this, in world units.
const BESIDE: f64 = 20.0;
/// Steps without getting on after which nobody waits for somebody
const STUCK: u16 = 75;
/// Share of his speed that is left to who is far ahead. He lingers only for some who come after him on an attack order, and only when he is
/// farther ahead than a column of them is long, so much for each.
const SAUNTER: f64 = 0.35;
const LINGER: f64 = 0.1;
const COLUMN: f64 = 1.0;

/// This near to the group's goal a unit takes the foremost place that is left.
const CHOOSE_PLACE: f64 = 40.0;

const CELL: f64 = 4.0;

/// Of HarvesterState in src/simulation/HarvestSystem.ts
const HARVESTING: u8 = 2;
const UNLOADING: u8 = 4;
/// Bit of `ground`
pub const SAND: u8 = 16;

/// What a body needs beside it to pass a wall, less than its radius: men brush along, vehicles' corners hang over.
fn wall_room(radius: f64) -> f64 { if radius > 1.5 { 0.95 } else { 0.5 } }
/// Seconds before it reaches him that a man notices a tank; the slowest are caught.
fn notice_of(eid: i32) -> f64 { 0.05 + ((eid as f64 * 0.618) % 1.0) * 0.6 }

pub fn mover_of(w: &World, ways: &Ways, eid: i32) -> usize {
    let kind = w.mv_kind[at(eid)];
    if kind & MAN != 0 { INFANTRY } else if kind & HOVERS != 0 && ways.has_dunes { HOVERER } else { VEHICLE }
}
pub fn radius_of(w: &World, eid: i32) -> f64 { or(w.Body_radius[at(eid)] as f64, 1.0) }

/// Does this side run over the units of that one? All others it drives around.
#[inline(always)]
fn is_foe(w: &World, side: u8, other: u8) -> bool { relation(w, side as i32, other as i32) == FOE }

/// Is it busy where it stands?
fn anchored(w: &World, eid: i32) -> bool {
    is_rooted(w, eid) || (w.has(eid, has::HARVESTER) && matches!(w.Harvester_state[at(eid)], HARVESTING | UNLOADING))
}

/// On its way to its place in the group; otherwise it goes somewhere on its own account, after an enemy or to work.
fn goes_to_place(w: &World, e: usize) -> bool { w.MoveTarget_active[e] == 1 && w.MoveTarget_x[e] == w.mv_placeX[e] && w.MoveTarget_z[e] == w.mv_placeZ[e] }

/// A number for each place in a list of units. There are never more than MAX, so no index needs a check.
struct List<T>(Box<[T; MAX]>);
impl<T: Copy + Default> Default for List<T> { fn default() -> List<T> { List(vec![T::default(); MAX].into_boxed_slice().try_into().ok().unwrap()) } }
impl<T> Index<usize> for List<T> { type Output = T; #[inline(always)] fn index(&self, i: usize) -> &T { &self.0[i & (MAX - 1)] } }
impl<T> IndexMut<usize> for List<T> { #[inline(always)] fn index_mut(&mut self, i: usize) -> &mut T { &mut self.0[i & (MAX - 1)] } }

/// This step's list of units on the ground (or in the air), by place in it
#[derive(Default)]
pub struct Movement {
    count: usize,
    ids: List<i32>,
    x: List<f64>,
    z: List<f64>,
    new_x: List<f64>,
    new_z: List<f64>,
    radius: List<f64>,
    vx: List<f64>,
    vz: List<f64>,
    push_x: List<f64>,
    push_z: List<f64>,
    cell_x: List<i32>,
    cell_z: List<i32>,
    flyers: Vec<i32>,
    /// The largest radius of all, and the farthest that anybody goes in this step
    widest: f64,
    farthest: f64,
    /// The whirlwind among the perils
    storm: Option<usize>,

    cells_x: i32,
    cells_z: i32,
    /// Where each cell begins in the rows, and one more at the end
    first: Vec<u32>,
    rows: Rows,

    /// Who belongs to a group, by place in the list + 1; made when somebody wants to know it
    is_grouped: bool,
    group_first: Vec<u32>,
    group_next: Vec<u32>,

    /// Whom the unit that steers sees around it; here only so that it need not be made anew each time
    near: Option<Box<Near>>,
    turn_sin: [f64; 11],
    turn_cos: [f64; 11],
    /// Reluctance to turn off, with a little more to the left, so that two who meet pass each other
    turn_cost: [f64; 11],
}

/// The units cell by cell, so that all who are near lie side by side. Within a cell the last of the list comes first: who is
/// asked first decides over the last digits. Four more at the end, since four are read at once.
#[derive(Default)]
struct Rows {
    x: Vec<f32>,
    z: Vec<f32>,
    radius: Vec<f32>,
    vx: Vec<f32>,
    vz: Vec<f32>,
    eid: Vec<i32>,
    /// What it is (`mv_kind`), and whose
    kind: Vec<u16>,
    owner: Vec<u8>,
    /// Its place in the list
    place: Vec<u32>,
    /// Where it goes in this step
    new_x: Vec<f64>,
    new_z: Vec<f64>,
}

/// The cells in one direction that are at most `span` away and within `reach` of a place
#[inline(always)]
fn cells_near(cell: i32, span: i32, count: i32, v: f64, reach: f64) -> (i32, i32) {
    (((v - reach) / CELL).floor().max((cell - span).max(0) as f64) as i32, ((v + reach) / CELL).min((cell + span).min(count - 1) as f64) as i32)
}

/// Goes through the places in the rows of all whose cell is at most `span` cells away, who can be within `reach` of a place, and for
/// whom `may` has a bit: it looks at four at once.
macro_rules! around {
    ($me:ident, $i:expr, $span:expr, $x:expr, $z:expr, $reach:expr, |$rx:ident, $rz:ident, $rr:ident| $may:expr, $k:ident, $body:block) => {
        let (span, reach) = ($span, $reach + 0.01);
        let (left, right) = cells_near($me.cell_x[$i], span, $me.cells_x, $x, reach);
        let (top, bottom) = cells_near($me.cell_z[$i], span, $me.cells_z, $z, reach);
        for row in top..=bottom {
            let (mut at, end) = ($me.first[(row * $me.cells_x + left) as usize] as usize, $me.first[(row * $me.cells_x + right) as usize + 1] as usize);
            while at < end {
                let ($rx, $rz, $rr) = (F4::from(&$me.rows.x, at), F4::from(&$me.rows.z, at), F4::from(&$me.rows.radius, at));
                let mut hits: u32 = $may;
                if end - at < 4 { hits &= (1 << (end - at)) - 1; }
                while hits != 0 {
                    let $k = at + hits.trailing_zeros() as usize;
                    hits &= hits - 1;
                    $body
                }
                at += 4;
            }
        }
    };
}

/// Send the first `count` of `listed` to a point as a group: each gets its own place there.
pub fn order_move(w: &mut World, ways: &mut Ways, count: usize, x: f64, z: f64) {
    ways.refresh(w);
    let (mut walkers, mut flyers) = (vec![], vec![]);
    for &eid in &w.listed[..count] {
        if w.Speed_max[at(eid)] > 0.0 { (if w.mv_kind[at(eid)] & FLIES != 0 { &mut flyers } else { &mut walkers }).push(eid); }
    }
    let mut places = if walkers.is_empty() { vec![] } else { places_around(w, ways, &walkers, x, z) };
    for (i, &eid) in flyers.iter().enumerate() {
        let (ring, turn) = ((i as f64).sqrt() * (2.0 * or(w.Body_radius[at(eid)] as f64, 2.0) + 2.0), i as f64 * 2.4);
        places.push(Place { eid, x: x + cos(turn) * ring, z: z + sin(turn) * ring, lane: 0.0, rank: -1 });
    }
    let (group, many) = (next_group(w), places.len() > 1);
    let (mut from_x, mut from_z) = (0.0, 0.0);
    for place in &places {
        from_x += w.Position_x[at(place.eid)] as f64 / places.len() as f64;
        from_z += w.Position_z[at(place.eid)] as f64 / places.len() as f64;
    }
    ways.group_roads.resize(GROUPS, None);
    ways.group_roads[group as usize] = if !walkers.is_empty() && is_led(w, walkers[0]) { road_for(w, ways, &walkers, x, z) } else { None };
    let (face, turns) = (atan2(x - from_x, z - from_z), many && hypot(x - from_x, z - from_z) > 3.0);
    for place in &places {
        let e = at(place.eid);
        (w.mv_placeX[e], w.mv_placeZ[e]) = (place.x as f32, place.z as f32);
        (w.MoveTarget_x[e], w.MoveTarget_z[e]) = (place.x as f32, place.z as f32);
        w.MoveTarget_active[e] = 1;
        w.AttackTarget_active[e] = 0;
        (w.mv_anchorX[e], w.mv_anchorZ[e]) = (x as f32, z as f32);
        w.mv_group[e] = if many { group } else { 0 };
        w.mv_lane[e] = place.lane as f32;
        w.mv_face[e] = face as f32;
        w.mv_facing[e] = if turns { 60 } else { 0 };
        w.mv_returns[e] = many as u8;
        w.mv_toGo[e] = hypot(place.x - w.Position_x[e] as f64, place.z - w.Position_z[e] as f64) as f32;
        w.mv_rank[e] = place.rank;
        w.mv_underway[e] = 0;
    }
}

fn next_group(w: &mut World) -> i32 { w.mv_lastGroup[0] = w.mv_lastGroup[0] % (GROUPS as i32 - 1) + 1; w.mv_lastGroup[0] }

/// Those who were sent at a target go there each by himself: this way they take one road and wait for the slower.
pub fn march_together(w: &mut World, ways: &mut Ways, count: usize, x: f64, z: f64) {
    let walkers: Vec<i32> = w.listed[..count].iter().copied().filter(|&eid| w.mv_kind[at(eid)] & (FLIES | CARRIED) == 0 && w.Speed_max[at(eid)] > 0.0).collect();
    if walkers.len() < 2 || !is_led(w, walkers[0]) { return; }
    ways.refresh(w);
    let group = next_group(w);
    ways.group_roads.resize(GROUPS, None);
    ways.group_roads[group as usize] = road_for(w, ways, &walkers, x, z);
    for (i, &eid) in walkers.iter().enumerate() {
        let e = at(eid);
        w.mv_group[e] = group;
        (w.mv_placeX[e], w.mv_anchorX[e]) = (x as f32, x as f32);
        (w.mv_placeZ[e], w.mv_anchorZ[e]) = (z as f32, z as f32);
        w.mv_lane[e] = (((i as f64 * 0.618) % 1.0) * 1.4 - 0.7) as f32;
        w.mv_rank[e] = -1;
        (w.mv_returns[e], w.mv_facing[e], w.mv_underway[e]) = (0, 0, 0);
        w.mv_toGo[e] = hypot(x - w.Position_x[e] as f64, z - w.Position_z[e] as f64) as f32;
    }
}

/// One way for men and tanks: from the one in the middle, where vehicles can go if there are any
fn road_for(w: &World, ways: &mut Ways, eids: &[i32], x: f64, z: f64) -> Common {
    if eids.len() < 2 { return None; }
    let first = mover_of(w, ways, eids[0]);
    let is_mixed = eids.iter().any(|&eid| mover_of(w, ways, eid) != first);
    let (mover, those) = if is_mixed { (VEHICLE, eids.iter().copied().filter(|&eid| mover_of(w, ways, eid) != INFANTRY).collect()) } else { (first, eids.to_vec()) };
    let at_of = |eid: i32| (w.Position_x[at(eid)] as f64, w.Position_z[at(eid)] as f64);
    let (sum_x, sum_z) = those.iter().fold((0.0, 0.0), |(sum_x, sum_z), &eid| { let (x, z) = at_of(eid); (sum_x + x, sum_z + z) });
    let (mid_x, mid_z) = (sum_x / those.len() as f64, sum_z / those.len() as f64);
    let off = |eid: i32| { let (x, z) = at_of(eid); hypot(x - mid_x, z - mid_z) };
    let (mut middle, mut least) = (those[0], off(those[0]));
    for &eid in &those[1..] { let far = off(eid); if far < least { (middle, least) = (eid, far); } }
    let (from_x, from_z) = at_of(middle);
    ways.road_to(w, mover, from_x, from_z, x, z)
}

/// Those in `listed` halt where they are.
pub fn order_stop(w: &mut World, count: usize) {
    for i in 0..count {
        let e = at(w.listed[i]);
        (w.mv_returns[e], w.mv_facing[e]) = (0, 0);
        w.MoveTarget_active[e] = 0;
        w.AttackTarget_active[e] = 0;
    }
}

impl Movement {
    pub fn new() -> Movement {
        Movement {
            group_first: vec![0; GROUPS], group_next: vec![0; MAX],
            rows: Rows {
                x: vec![0.0; MAX + 4], z: vec![0.0; MAX + 4], radius: vec![0.0; MAX + 4], vx: vec![0.0; MAX + 4], vz: vec![0.0; MAX + 4], eid: vec![0; MAX + 4],
                kind: vec![0; MAX + 4], owner: vec![0; MAX + 4], place: vec![0; MAX + 4], new_x: vec![0.0; MAX + 4], new_z: vec![0.0; MAX + 4],
            },
            turn_sin: TURNS.map(sin), turn_cos: TURNS.map(cos), turn_cost: TURNS.map(|turn| 0.55 * (1.0 - cos(turn)) + if turn < 0.0 { 0.04 } else { 0.0 }),
            ..Movement::default()
        }
    }

    // --- The step ---

    pub fn update(&mut self, w: &mut World, ways: &mut Ways) {
        w.mv_tick[0] += 1;
        ways.refresh(w);
        ways.work(NAVIGATION_BUDGET);
        self.storm = (0..w.peril_count[0] as usize).find(|&peril| w.peril_isWorm[peril] == 0);
        w.held_count[0] = 0;
        if self.storm.is_none() { w.mv_stormHolds.fill(0); }
        self.collect(w);
        if w.mv_tick[0] % 10 == 0 { self.measure_groups(w); }
        for i in 0..self.count {
            let eid = self.ids[i];
            if w.MoveTarget_active[at(eid)] == 1 { self.march(w, ways, i, eid); } else { self.stand(w, ways, i, eid); }
        }
        self.separate(w);
        self.settle(w, ways);
        self.collect_flyers(w);
        for i in 0..self.count { self.fly(w, ways, i, self.ids[i]); }
        self.separate_flyers(w);
    }

    /// List those who are on the ground, and sort them into cells.
    fn collect(&mut self, w: &mut World) {
        let (most_x, most_z) = (w.mv_mapMaxX[0], w.mv_mapMaxZ[0]);
        (self.cells_x, self.cells_z) = ((most_x / CELL).ceil() as i32 + 1, (most_z / CELL).ceil() as i32 + 1);
        self.count = 0;
        self.is_grouped = false;
        (self.widest, self.farthest) = (0.0, 0.0);
        self.flyers.clear();
        for k in 0..w.movable_count[0] as usize {
            let eid = w.movable[k];
            let e = at(eid);
            if w.Health_current[e] <= 0.0 && w.has(eid, has::HEALTH) { continue; }
            let (px, pz, kind) = (w.Position_x[e] as f64, w.Position_z[e] as f64, w.mv_kind[e]);
            if kind & CARRIED != 0 || w.has(eid, has::BUILDING_TYPE) { continue; }
            // Passengers wait outside the map.
            if px < 0.0 || pz < 0.0 || px > most_x || pz > most_z { continue; }
            if kind & FLIES != 0 { self.flyers.push(eid); continue; }
            if w.MoveTarget_active[e] != 1 {
                let ground = height_at(w, px, pz) + 0.1;
                // Still coming down from a carryall or on the back of something
                if w.Position_y[e] as f64 > ground + 1.3 { continue; }
                if (w.Position_y[e] as f64) < ground { w.Position_y[e] = ground as f32; }
            }
            self.list(w, eid);
        }
        self.sort(w);
    }

    fn collect_flyers(&mut self, w: &World) {
        self.count = 0;
        if self.flyers.is_empty() { return; }
        for k in 0..self.flyers.len() { self.list(w, self.flyers[k]); }
        self.sort(w);
    }

    fn list(&mut self, w: &World, eid: i32) {
        let (i, e) = (self.count, at(eid));
        let (px, pz) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
        self.count += 1;
        self.ids[i] = eid;
        (self.x[i], self.new_x[i]) = (px, px);
        (self.z[i], self.new_z[i]) = (pz, pz);
        self.radius[i] = radius_of(w, eid);
        if self.radius[i] > self.widest { self.widest = self.radius[i]; }
        (self.vx[i], self.vz[i]) = (w.Velocity_x[e] as f64, w.Velocity_z[e] as f64);
        (self.push_x[i], self.push_z[i]) = (0.0, 0.0);
        (self.cell_x[i], self.cell_z[i]) = ((px / CELL) as i32, (pz / CELL) as i32);
    }

    fn sort(&mut self, w: &World) {
        let cells = (self.cells_x * self.cells_z) as usize;
        self.first.clear();
        self.first.resize(cells + 1, 0);
        let cell_of = |me: &Movement, i: usize| (me.cell_z[i] * me.cells_x + me.cell_x[i]) as usize;
        for i in 0..self.count { let cell = cell_of(self, i); self.first[cell] += 1; }
        // Each entry becomes the end of its cell, and filling from the end makes it the beginning.
        let mut sum = 0;
        for first in &mut self.first { sum += *first; *first = sum; }
        for i in 0..self.count {
            let cell = cell_of(self, i);
            self.first[cell] -= 1;
            let k = self.first[cell] as usize;
            (self.rows.x[k], self.rows.z[k], self.rows.radius[k]) = (self.x[i] as f32, self.z[i] as f32, self.radius[i] as f32);
            (self.rows.vx[k], self.rows.vz[k], self.rows.eid[k], self.rows.place[k]) = (self.vx[i] as f32, self.vz[i] as f32, self.ids[i], i as u32);
            (self.rows.kind[k], self.rows.owner[k]) = (w.mv_kind[at(self.ids[i])], w.Owner_playerId[at(self.ids[i])]);
        }
    }

    /// How far does each group still have to go? Those who have stopped to fight count as well.
    fn measure_groups(&mut self, w: &mut World) {
        w.mv_groupCount.fill(0);
        w.mv_groupFight.fill(f32::INFINITY);
        self.list_groups(w);
        // Of all in a group how far they have to go; and by speed of those for whom somebody may wait
        let (mut all, mut kinds): (Vec<f32>, Vec<Kind>) = (vec![], vec![]);
        let mut place = 0;
        for group in 1..GROUPS {
            let mut next = self.group_first[group];
            if next == 0 { continue; }
            all.clear();
            kinds.clear();
            let mut attack = false;
            while next != 0 {
                let i = next as usize - 1;
                next = self.group_next[i];
                let eid = self.ids[i];
                let (e, is_attacking) = (at(eid), attacks(w, eid));
                let comes = goes_to_place(w, e) && w.mv_underway[e] == 2;
                if comes { w.mv_toGo[e] = w.mv_remaining[e]; } else if !is_attacking { continue; }
                let (speed, to_go) = (w.Speed_max[e], w.mv_toGo[e]);
                all.push(to_go);
                attack |= is_attacking;
                if flees(w, eid) { w.mv_groupFight[group] = -1.0; }
                else if is_attacking && is_in_a_fight(w, eid) { w.mv_groupFight[group] = w.mv_groupFight[group].min(to_go); }
                if is_attacking && comes && w.mv_stall[e] > STUCK { continue; }
                let kind = match kinds.iter().position(|kind| kind.speed == speed) { Some(known) => known, None => { kinds.push(Kind { speed, ways: vec![], fighting: 0, comes: false }); kinds.len() - 1 } };
                kinds[kind].ways.push(to_go);
                if !comes { kinds[kind].fighting += 1; }
            }
            if all.is_empty() { continue; }
            let third = all.len().div_ceil(3);
            if third < all.len() { all.select_nth_unstable_by(third, f32::total_cmp); }
            all[..third].sort_unstable_by(f32::total_cmp);
            let front = mean(all[..third].iter());
            kinds.sort_unstable_by(|a, b| a.speed.total_cmp(&b.speed));
            for kind in &mut kinds {
                let limit = min(front * FARTHER, front + LEFT_BEHIND * kind.speed as f64);
                kind.comes = kind.fighting * 2 <= kind.ways.len();
                kind.ways.retain(|&way| way as f64 <= limit);
            }
            (w.mv_groupCount[group], w.mv_groupFirst[group], w.mv_groupKinds[group]) = (all.len() as i32, place as i32, kinds.len() as i32);
            let (mut last, mut they_come) = (mean(kinds.iter().flat_map(|kind| &kind.ways)), false);
            for kind in &kinds {
                let way = mean(kind.ways.iter());
                if attack && way > last { (last, they_come) = (way, kind.comes); }
                (w.mv_kindSpeed[place], w.mv_kindToGo[place], w.mv_kindCome[place]) = (kind.speed, last, they_come as u8);
                place += 1;
            }
        }
    }

    // --- Those who go ---

    fn march(&mut self, w: &mut World, ways: &mut Ways, i: usize, eid: i32) {
        let e = at(eid);
        if is_rooted(w, eid) { brake(w, e); return; } // packs its gun first
        let (tx, tz) = (w.MoveTarget_x[e], w.MoveTarget_z[e]);
        let moved = (tx as f64 - w.mv_goalX[e] as f64).abs() + (tz as f64 - w.mv_goalZ[e] as f64).abs();
        if w.mv_underway[e] == 0 || moved > 4.0 {
            w.mv_underway[e] = 1;
            w.mv_aside[e] = 0;
            w.mv_lookIn[e] = 0;
            w.mv_stall[e] = 0;
            w.mv_best[e] = f32::INFINITY;
            w.mv_turn[e] = 0;
            w.mv_pace[e] = -1.0;
            if !goes_to_place(w, e) { (w.mv_facing[e], w.mv_returns[e]) = (0, 0); }
        } else if moved > 0.0 && w.mv_wayIsGoal[e] != 0 {
            (w.mv_wayX[e], w.mv_wayZ[e]) = (tx, tz);
        }
        (w.mv_goalX[e], w.mv_goalZ[e]) = (tx, tz);

        let (px, pz, r) = (self.x[i], self.z[i], self.radius[i]);
        if w.mv_lookIn[e] == 0 {
            w.mv_lookIn[e] = LOOK_EVERY + (eid & 1) as u8;
            if !self.look_for_way(w, ways, i, eid) { self.halt(w, ways, i, eid); return; }
        } else { w.mv_lookIn[e] -= 1; }

        let (mut wx, mut wz) = (w.mv_wayX[e] as f64 - px, w.mv_wayZ[e] as f64 - pz);
        let far = (wx * wx + wz * wz).sqrt();
        let (kind, turn) = (w.mv_kind[e], w.Rotation_y[e] as f64);
        let slides = kind & SLIDES != 0;
        if w.mv_wayIsGoal[e] != 0 {
            w.mv_remaining[e] = far as f32;
            let past = !slides && far < r && wx * sin(turn) + wz * cos(turn) < 0.0;
            if far < (if slides { 0.15 } else { 0.35 }) || past { self.halt(w, ways, i, eid); return; }
        } else if far < 1.5 { w.mv_lookIn[e] = 0; }
        if far < 0.01 { brake(w, e); return; }
        wx /= far;
        wz /= far;

        if let Some(storm) = self.storm.filter(|_| !w.has(eid, has::HARVESTER)) {
            if hypot(px - w.peril_x[storm], pz - w.peril_z[storm]) < w.peril_room[storm] + SHY {
                // Away from it first
                let (away_x, away_z) = way_from(w, storm, px, pz);
                let into = min(0.0, wx * away_x + wz * away_z);
                wx += (1.0 - into) * away_x;
                wz += (1.0 - into) * away_z;
                let length = or(hypot(wx, wz), 1.0);
                wx /= length;
                wz /= length;
            } else if leads_into(w, storm, px, pz, wx, wz) && !leads_round(w, ways, eid, storm, px, pz) {
                brake(w, e);
                tell_of_waiting(w, owner(w, eid), px, pz);
                return;
            }
        }

        let remaining = w.mv_remaining[e] as f64;
        if remaining < w.mv_best[e] as f64 - 0.3 { w.mv_best[e] = w.mv_remaining[e]; w.mv_stall[e] = 0; }
        else if w.mv_stall[e] < 60000 {
            // To turn round before setting out is no delay.
            let turning = w.mv_stall[e] == 0 && w.Speed_current[e] < 1.0 && !slides && wx * sin(turn) + wz * cos(turn) < 0.5;
            if !turning { w.mv_stall[e] += 1; }
        }
        let stall = w.mv_stall[e];
        if w.mv_squeeze[e] > 0 { w.mv_squeeze[e] -= 1; }
        else if stall > 0 && stall % (if kind & MAN != 0 { JAMMED_MAN } else { JAMMED_VEHICLE }) == 0 { w.mv_squeeze[e] = SQUEEZE; }
        // Somebody stands where it wants to go: near is good enough, the longer it tries the more so.
        if stall > 10 && far < 1.0 + r + stall as f64 * 0.03 && w.mv_wayIsGoal[e] != 0 { self.halt(w, ways, i, eid); return; }
        if stall > 10 && stall % 5 == 0 && remaining < 60.0 && self.meets_comrade(w, i, e) { self.halt(w, ways, i, eid); return; }

        let share = group_pace(w, e);
        w.mv_lingers[e] = (share < 0.5 && attacks(w, eid)) as u8;
        let mut speed = w.Speed_max[e] as f64 * share;
        speed *= speed_factor(w, eid);
        let rise = or(w.Speed_acceleration[e] as f64, speed);
        let brake = rise * 2.0;
        if w.mv_wayIsGoal[e] != 0 { speed = min(speed, max(0.6, (2.0 * brake * 25.0 * far).sqrt())); }

        if w.mv_pace[e] < 0.0 || (w.mv_tick[0] + eid) % STEER_EVERY == 0 { self.steer(w, ways, i, eid, wx, wz, speed, far); }
        self.drive(w, i, eid, w.mv_dirX[e] as f64, w.mv_dirZ[e] as f64, min(speed, w.mv_pace[e] as f64), false);
    }

    /// Where to next? False when it is there, or when there is no way.
    fn look_for_way(&mut self, w: &mut World, ways: &mut Ways, i: usize, eid: i32) -> bool {
        let e = at(eid);
        let (mover, px, pz, r) = (mover_of(w, ways, eid), self.x[i], self.z[i], self.radius[i]);
        let in_group = goes_to_place(w, e);
        if in_group && w.mv_rank[e] >= 0 && w.mv_group[e] > 0 && hypot(w.mv_anchorX[e] as f64 - px, w.mv_anchorZ[e] as f64 - pz) < CHOOSE_PLACE
            && self.choose_front_place(w, i, eid) { return self.look_for_way(w, ways, i, eid); }
        let (goal_x, goal_z) = (w.mv_goalX[e] as f64, w.mv_goalZ[e] as f64);
        let (from, far) = (ways.tile_at(px, pz), hypot(goal_x - px, goal_z - pz));
        // At the very edge of the map there is no tile below it.
        let here = if from < 0 { OPEN } else { ways.cell(mover, from) };
        if here == WALL {
            let open = ways.nearest_open(mover, px, pz, -1);
            if open < 0 { return false; }
            (w.mv_wayX[e], w.mv_wayZ[e]) = (ways.x_of(open) as f32, ways.z_of(open) as f32);
            w.mv_wayIsGoal[e] = 0;
            w.mv_lookIn[e] = 2;
            w.mv_remaining[e] = far as f32;
            return true;
        }
        let (wide, room) = (here.min(if r > 1.5 { OPEN + 1 } else { OPEN }), wall_room(r) - 0.2);
        if far < 48.0 && from >= 0 {
            let cell = ways.cell_at(mover, goal_x, goal_z);
            if cell >= OPEN && ways.clear_for(mover, px, pz, goal_x, goal_z, wide.min(cell), room) { return head_for(w, e, goal_x, goal_z, far); }
        }

        // Together with the group until the own place is closer than the group's
        let together = in_group && hypot(w.mv_anchorX[e] as f64 - goal_x, w.mv_anchorZ[e] as f64 - goal_z) < far * 0.6;
        // From then on it goes its own way: who could change back might go to and fro between two roads.
        if in_group && !together { (w.mv_anchorX[e], w.mv_anchorZ[e]) = (w.mv_goalX[e], w.mv_goalZ[e]); }
        let (mut aim_x, mut aim_z) = if together { (w.mv_anchorX[e] as f64, w.mv_anchorZ[e] as f64) } else { (goal_x, goal_z) };
        if far > 48.0 && ways.cell_at(mover, aim_x, aim_z) < OPEN {
            let open = ways.nearest_open(mover, aim_x, aim_z, ways.land_of(mover, from));
            if open < 0 { return false; }
            (aim_x, aim_z) = (ways.x_of(open), ways.z_of(open));
        }
        let common = if together { ways.group_roads.get(w.mv_group[e] as usize).cloned().flatten() } else { None };
        let known = ways.known_field(w.mv_field[e] - 1, w.mv_fieldSerial[e]).filter(|&field| ways.goes_by(field, &common) && leads_to(ways, field, mover, from, aim_x, aim_z, far));
        let field = match known {
            Some(field) => field,
            None => {
                let reach = if w.mv_underway[e] == 1 { max(8.0, far * 0.15) } else { 8.0 };
                let Some(field) = ways.field_to(w, mover, aim_x, aim_z, from, w.mv_tick[0], reach, &common) else { w.mv_field[e] = 0; return false };
                remember(w, ways, e, field);
                field
            }
        };
        ways.use_field(field, w.mv_tick[0]);
        if !ways.ask(field, from) {
            // Not worked out yet; it will be in a step or two.
            w.mv_lookIn[e] = 1;
            if w.mv_wayIsGoal[e] != 0 || w.mv_underway[e] == 1 { (w.mv_wayX[e], w.mv_wayZ[e]) = (px as f32, pz as f32); w.mv_wayIsGoal[e] = 0; }
            w.mv_remaining[e] = far as f32;
            return true;
        }
        w.mv_underway[e] = 2;
        let mut road = [0i32; 14];
        let length = ways.road(field, from, &mut road);
        // Straight to the farthest tile of the road that it can see
        let mut way = if length > 0 { road[0] } else { from };
        let mut narrowest = here.min(ways.cell(mover, way)).min(wide);
        let mut n = length;
        while n > 1 {
            let narrow = road[..n].iter().fold(wide, |narrow, &tile| narrow.min(ways.cell(mover, tile)));
            let last = road[n - 1];
            if ways.clear_for(mover, px, pz, ways.x_of(last), ways.z_of(last), narrow, room) { way = last; narrowest = narrow; break; }
            n = (n as f64 * 0.7).floor() as usize;
        }
        if way == from {
            if together { (w.mv_anchorX[e], w.mv_anchorZ[e]) = (w.mv_goalX[e], w.mv_goalZ[e]); }
            // The end of the way that it shared with others: now its own.
            if let Some(own) = ways.field_to(w, mover, goal_x, goal_z, from, w.mv_tick[0], 0.0, &common) {
                if own != field {
                    remember(w, ways, e, own);
                    w.mv_lookIn[e] = 0;
                    return true;
                }
            }
            let (x, z) = (ways.x_of(from), ways.z_of(from));
            return head_for(w, e, x, z, hypot(x - px, z - pz));
        }
        let (mut wx, mut wz) = (ways.x_of(way), ways.z_of(way));
        // Where the road is wide, everybody keeps to his side of it.
        let (dx, dz) = (wx - px, wz - pz);
        let d = or((dx * dx + dz * dz).sqrt(), 1.0);
        let off = max(0.0, (ways.cell(mover, way) as f64 - OPEN as f64 + 0.5) * TILE - r) * if in_group { w.mv_lane[e] as f64 } else { ((eid as f64 * 0.618) % 1.0) * 1.4 - 0.7 };
        let (side_x, side_z) = (wx - dz / d * off, wz + dx / d * off);
        if d > 4.0 && ways.clear_for(mover, px, pz, side_x, side_z, narrowest, room) { (wx, wz) = (side_x, side_z); }
        (w.mv_wayX[e], w.mv_wayZ[e]) = (wx as f32, wz as f32);
        w.mv_wayIsGoal[e] = 0;
        w.mv_remaining[e] = (ways.cost(field, from) as f64 * TILE / 10.0) as f32;
        true
    }

    /// The first to come go to the front, so that nobody has to pass through those who stand already.
    fn choose_front_place(&mut self, w: &mut World, i: usize, eid: i32) -> bool {
        let e = at(eid);
        let (face_x, face_z) = (sin(w.mv_face[e] as f64), cos(w.mv_face[e] as f64));
        let (to_x, to_z) = (w.mv_anchorX[e] as f64 - self.x[i], w.mv_anchorZ[e] as f64 - self.z[i]);
        // Who comes from the side or from the front is not in anybody's way.
        if to_x * face_x + to_z * face_z < 0.7 * (to_x * to_x + to_z * to_z).sqrt() { w.mv_rank[e] = -1; return false; }
        let (mut best, mut front) = (-1, w.mv_placeX[e] as f64 * face_x + w.mv_placeZ[e] as f64 * face_z + 1.0);
        self.list_groups(w);
        let mut next = self.group_first[w.mv_group[e] as usize];
        while next != 0 {
            let j = next as usize - 1;
            next = self.group_next[j];
            let other = self.ids[j];
            let o = at(other);
            if w.mv_rank[o] != w.mv_rank[e] || self.radius[j] != self.radius[i] || j == i { continue; }
            let ahead = w.mv_placeX[o] as f64 * face_x + w.mv_placeZ[o] as f64 * face_z;
            if ahead > front && goes_to_place(w, o) { best = other; front = ahead; }
        }
        w.mv_rank[e] = -1;
        if best < 0 { return false; }
        w.mv_placeX.swap(e, at(best));
        w.mv_placeZ.swap(e, at(best));
        for u in [e, at(best)] {
            (w.MoveTarget_x[u], w.mv_goalX[u]) = (w.mv_placeX[u], w.mv_placeX[u]);
            (w.MoveTarget_z[u], w.mv_goalZ[u]) = (w.mv_placeZ[u], w.mv_placeZ[u]);
            w.mv_lookIn[u] = 0;
        }
        trade_places(w, eid, best);
        true
    }

    fn list_groups(&mut self, w: &World) {
        if self.is_grouped { return; }
        self.is_grouped = true;
        self.group_first.fill(0);
        for j in (0..self.count).rev() {
            let group = w.mv_group[at(self.ids[j])] as usize;
            self.group_next[j] = core::mem::replace(&mut self.group_first[group], j as u32 + 1);
        }
    }

    /// Does it touch somebody who already stands at the same goal? Then it has arrived too.
    fn meets_comrade(&self, w: &World, i: usize, e: usize) -> bool {
        let (px, pz, r) = (self.x[i], self.z[i], self.radius[i]);
        let (at_x, at_z, room) = (F4::all(px as f32), F4::all(pz as f32), F4::all(r as f32 + 1.0));
        let may = |x: F4, z: F4, radius: F4| { let (dx, dz, reach) = (x - at_x, z - at_z, radius + room); (dx * dx + dz * dz).up_to(reach.widened()) };
        around!(self, i, 2, px, pz, r + self.widest + 1.0, |x, z, radius| may(x, z, radius), k, {
            let (other, o) = (self.rows.eid[k], at(self.rows.eid[k]));
            // Who is on an attack-move still has only stopped to fight
            if o == e || w.MoveTarget_active[o] == 1 || is_attack_move(w, other) { continue; }
            if (w.mv_goalX[o] as f64 - w.mv_goalX[e] as f64).abs() + (w.mv_goalZ[o] as f64 - w.mv_goalZ[e] as f64).abs() > 2.0 { continue; }
            let (dx, dz, reach) = (self.rows.x[k] as f64 - px, self.rows.z[k] as f64 - pz, r + self.rows.radius[k] as f64 + 1.0);
            if dx * dx + dz * dz < reach * reach { return true; }
        });
        false
    }

    /// Choose a direction near the wanted one that hits nobody soon, and a pace that hits nobody at all.
    fn steer(&mut self, w: &mut World, ways: &Ways, i: usize, eid: i32, wx: f64, wz: f64, speed: f64, far: f64) {
        let e = at(eid);
        let (px, pz, r, kind, owner) = (self.x[i], self.z[i], self.radius[i], w.mv_kind[e], w.Owner_playerId[e]);
        let reach = min(min(speed * FORESIGHT, 10.0), far + r + 1.0);
        let span = ((r + 3.0 + reach) / CELL).ceil() as i32;
        let mut near = self.near.take().unwrap_or_default();
        (near.count, near.standing) = (0, 0);
        let (at_x, at_z, to_x, to_z) = (F4::all(px as f32), F4::all(pz as f32), F4::all(wx as f32), F4::all(wz as f32));
        let (share, mine, far_off, back) = (F4::all(0.97), F4::all(r as f32 * 0.97), F4::all(reach as f32), F4::all(-0.3));
        // Near enough, and not behind it unless they touch
        let may = |x: F4, z: F4, radius: F4| {
            let (qx, qz, room) = (x - at_x, z - at_z, radius * share + mine);
            let d2 = qx * qx + qz * qz;
            d2.up_to((room + far_off).widened()) & ((room * back - F4::all(GRAIN)).up_to(qx * to_x + qz * to_z) | d2.up_to(room.widened()))
        };
        around!(self, i, span, px, pz, (r + self.widest) * 0.97 + reach, |x, z, radius| may(x, z, radius), k, {
            let other = self.rows.eid[k];
            if other == eid { continue; }
            let (qx, qz, rj) = (self.rows.x[k] as f64 - px, self.rows.z[k] as f64 - pz, self.rows.radius[k] as f64);
            let room = (r + rj) * 0.97;
            let (d2, most) = (qx * qx + qz * qz, room + reach);
            if d2 > most * most { continue; }
            let ahead = qx * wx + qz * wz;
            if ahead < -0.3 * room && d2 > room * room { continue; }
            let o = at(other);
            let (friend, goes) = (!is_foe(w, owner, self.rows.owner[k]), w.MoveTarget_active[o] == 1);
            if friend && (w.mv_squeeze[e] > 0 || w.mv_squeeze[o] > 0) { continue; }
            if !friend && kind & CRUSHES != 0 && self.rows.kind[k] & CRUSHABLE != 0 {
                if !goes && ahead < speed * notice_of(other) + room { self.dodge(w, ways, self.rows.place[k] as usize, other, e, qx, qz, room); }
                if kind & PEACEFUL == 0 || w.mv_squeeze[e] > 0 { continue; }
                if w.mv_stall[e] > HEMMED_IN { w.mv_squeeze[e] = SQUEEZE; continue; }
            }
            let mut weight = 1.0;
            if friend {
                if !goes { weight = if anchored(w, other) { 1.0 } else { 0.45 }; }
                else {
                    // The right of way: the heavier before the lighter, then the one in front.
                    if r > rj * 1.5 { weight = 0.5; }
                    if ahead < 0.0 { weight *= 0.35; }
                }
            }
            near.add(k, qx, qz, room, if goes { (self.rows.vx[k] as f64, self.rows.vz[k] as f64) } else { (0.0, 0.0) }, weight, d2, friend && !goes);
        });
        near.part();
        let (mover, known) = (mover_of(w, ways, eid), ways.width > 0);
        let (slides, (nose_x, nose_z)) = (kind & SLIDES != 0, sin_cos(w.Rotation_y[e] as f64));
        let (last, choices) = (w.mv_turn[e] as usize, if w.mv_stall[e] > 30 { TURNS.len() } else { TURNS.len() - 2 });
        let (feel, side) = (r + 0.6, wall_room(r) * 0.9);
        let on = side + 0.4;
        // So far there is no wall in any direction: a tile knows how wide the ground around it is.
        let open = if known { ways.open_around(mover, px, pz) } else { f64::INFINITY };
        let (near_walls, far_walls) = (open < max(feel, on + side), open < feel * 2.0);
        let perils = if w.peril_count[0] == 0 { vec![] } else { perils_near(w, eid, px, pz) };
        let (mut best, mut best_cost, mut best_time, mut dir_x, mut dir_z) = (0, f64::INFINITY, FORESIGHT, wx, wz);
        // The direction of last time first: mostly it is the best again, and then the others are soon seen to be worse.
        let first = if last < choices { last } else { 0 };
        for k in core::iter::once(first).chain((0..choices).filter(|&k| k != first)) {
            let base = self.turn_cost[k] + if k == last { 0.0 } else { KEEP_ON };
            let (ux, uz) = (wx * self.turn_cos[k] + wz * self.turn_sin[k], wz * self.turn_cos[k] - wx * self.turn_sin[k]);
            let free = base + if slides { 0.0 } else { NOSE * (1.0 - ux * nose_x - uz * nose_z) };
            // Of two that are equally good the one farther in front in `TURNS`
            let is_better = |cost: f64| cost < best_cost || (cost == best_cost && k < best);
            let mut cost = free;
            if !is_better(cost) { continue; }
            if near_walls && ((k > 0 && ways.cell_at(mover, px + ux * feel, pz + uz * feel) < OPEN)
                || ways.cell_at(mover, px + ux * on - uz * side, pz + uz * on + ux * side) == WALL
                || ways.cell_at(mover, px + ux * on + uz * side, pz + uz * on - ux * side) == WALL) { cost += 1.2; }
            else if far_walls && k > 0 && ways.cell_at(mover, px + ux * feel * 2.0, pz + uz * feel * 2.0) < OPEN { cost += 0.4; }
            if perils.iter().any(|&peril| leads_into(w, peril, px, pz, ux, uz)) { cost += PERIL; }
            if !is_better(cost) { continue; }
            let (cost, time) = near.meet(ux * speed, uz * speed, free, cost);
            if is_better(cost) { (best, best_cost, best_time, dir_x, dir_z) = (k, cost, time, ux, uz); }
        }
        w.mv_turn[e] = best as u8;
        (w.mv_dirX[e], w.mv_dirZ[e]) = (dir_x as f32, dir_z as f32);
        w.mv_pace[e] = if best_time < CLOSE { speed * max(0.12, best_time / CLOSE) } else { speed } as f32;
        // Friends who stand in the way are asked to step aside.
        let mut standing = near.standing;
        while standing != 0 {
            let m = standing.trailing_zeros() as usize;
            standing &= standing - 1;
            let other = self.rows.eid[near.k[m]];
            if w.mv_aside[at(other)] > 0 { continue; }
            let (ahead, side) = (near.x[m] * dir_x + near.z[m] * dir_z, near.x[m] * dir_z - near.z[m] * dir_x);
            if ahead < 0.0 || side.abs() > near.room[m] || near.gap[m] > speed || anchored(w, other) { continue; }
            self.ask_aside(w, ways, self.rows.place[near.k[m]] as usize, other, dir_x, dir_z, side, near.room[m]);
        }
        self.near = Some(near);
    }

    /// A man who stands and sees a hostile crusher come for him jumps out of its way. He goes on shooting.
    fn dodge(&self, w: &mut World, ways: &Ways, j: usize, man: i32, crusher: usize, qx: f64, qz: f64, room: f64) {
        if w.mv_aside[at(man)] > 0 || anchored(w, man) { return; }
        let (nose_x, nose_z) = (sin(w.Rotation_y[crusher] as f64), cos(w.Rotation_y[crusher] as f64));
        let side = qx * nose_z - qz * nose_x;
        if qx * nose_x + qz * nose_z > 0.0 && side.abs() < room { self.ask_aside(w, ways, j, man, nose_x, nose_z, side, room); }
    }

    /// Leave the road of somebody who comes along (dir_x, dir_z): over the shorter side, unless a wall stands there.
    fn ask_aside(&self, w: &mut World, ways: &Ways, j: usize, eid: i32, dir_x: f64, dir_z: f64, side: f64, room: f64) {
        let e = at(eid);
        let speed = w.Speed_max[e] as f64 * 0.8;
        if speed <= 0.0 { return; }
        let (mover, r) = (mover_of(w, ways, eid), self.radius[j]);
        (w.mv_asideX[e], w.mv_asideZ[e]) = (dir_x as f32, dir_z as f32);
        w.mv_aside[e] = 12;
        for sign in if side >= 0.0 { [1.0, -1.0] } else { [-1.0, 1.0] } {
            let (go, ux, uz) = (room - side * sign + 0.4, dir_z * sign, -dir_x * sign);
            let feel = go + r * 0.7;
            if ways.width > 0 && ways.cell_at(mover, self.x[j] + ux * feel, self.z[j] + uz * feel) < OPEN { continue; }
            (w.mv_asideX[e], w.mv_asideZ[e]) = (ux as f32, uz as f32);
            w.mv_aside[e] = to_i32(min(60.0, (go / (speed * STEP)).ceil() + if w.mv_kind[e] & SLIDES != 0 { 2.0 } else { 10.0 })) as u8;
            return;
        }
    }

    /// Turn and go: whoever cannot slide goes where the nose points.
    fn drive(&mut self, w: &mut World, i: usize, eid: i32, dir_x: f64, dir_z: f64, mut speed: f64, may_reverse: bool) {
        let e = at(eid);
        let (rise, kind) = (w.Speed_acceleration[e] as f64, w.mv_kind[e]);
        let slides = kind & SLIDES != 0;
        let (mut heading, mut forward) = (w.Rotation_y[e] as f64, 1.0);
        if may_reverse && !slides { let (sin, cos) = sin_cos(heading); if dir_x * sin + dir_z * cos < 0.0 { forward = -1.0; } }
        heading = step_angle(heading, atan2(dir_x * forward, dir_z * forward), or(w.Speed_turnRate[e] as f64, 0.2));
        if !may_reverse || !slides { w.Rotation_y[e] = heading as f32; }
        let (mut go_x, mut go_z) = (dir_x, dir_z);
        if !slides {
            let (sin, cos) = sin_cos(heading);
            (go_x, go_z) = (sin * forward, cos * forward);
            let along = go_x * dir_x + go_z * dir_z;
            speed *= max(0.0, min(1.0, (along - 0.15) * 1.6));
        }
        let now = w.Speed_current[e] as f64;
        if rise > 0.0 { speed = if speed > now { min(speed, now + rise) } else { max(speed, now - rise * 2.0) }; }
        // Whoever is touched blocks the way there, except those who will be run over.
        let (px, pz, r, owner) = (self.x[i], self.z[i], self.radius[i], w.Owner_playerId[e]);
        let mut share = 1.0;
        let (at_x, at_z, mine, to_x, to_z) = (F4::all(px as f32), F4::all(pz as f32), F4::all(r as f32), F4::all(go_x as f32), F4::all(go_z as f32));
        let may = |x: F4, z: F4, radius: F4| {
            let (dx, dz) = (x - at_x, z - at_z);
            (dx * dx + dz * dz).up_to((radius + mine).widened()) & F4::all(-GRAIN).up_to(dx * to_x + dz * to_z)
        };
        around!(self, i, if r > 1.5 { 2 } else { 1 }, px, pz, r + self.widest, |x, z, radius| may(x, z, radius), k, {
            let other = self.rows.eid[k];
            if other == eid { continue; }
            let (qx, qz, rj) = (self.rows.x[k] as f64 - px, self.rows.z[k] as f64 - pz, self.rows.radius[k] as f64);
            let (room, d2) = (r + rj, qx * qx + qz * qz);
            if d2 >= room * room || d2 < 1e-6 { continue; }
            let (o, friend) = (at(other), !is_foe(w, owner, self.rows.owner[k]));
            if if friend { w.mv_squeeze[e] > 0 || w.mv_squeeze[o] > 0 } else { kind & CRUSHES != 0 && self.rows.kind[k] & CRUSHABLE != 0 } { continue; }
            let d = d2.sqrt();
            let into = (qx * go_x + qz * go_z) / d;
            if into <= 0.0 { continue; }
            let deep = (room - d) / min(r, rj);
            let yields = if friend && r > rj * 1.5 { 0.55 } else if friend && w.MoveTarget_active[o] != 1 && !anchored(w, other) { 0.35 } else { 0.0 };
            let free = 1.0 - into * into * min(1.0, deep * 6.0) * (1.0 - yields);
            if free < share { share = free; }
        });
        w.Speed_current[e] = speed as f32;
        speed *= share;
        // A little more than that, since the direction is not exactly 1 long
        self.farthest = self.farthest.max(speed.abs() * STEP * 1.01);
        self.new_x[i] = px + go_x * speed * STEP;
        self.new_z[i] = pz + go_z * speed * STEP;
    }

    fn halt(&mut self, w: &mut World, ways: &mut Ways, i: usize, eid: i32) {
        let e = at(eid);
        w.MoveTarget_active[e] = 0;
        arrived(w, eid);
        w.mv_underway[e] = 0;
        w.mv_field[e] = 0;
        self.stand(w, ways, i, eid);
    }

    // --- Those who stand ---

    fn stand(&mut self, w: &mut World, ways: &mut Ways, i: usize, eid: i32) {
        let e = at(eid);
        (w.mv_underway[e], w.mv_squeeze[e]) = (0, 0);
        if let Some(storm) = self.storm { self.leave_storm(w, i, eid, storm); }
        if w.mv_aside[e] > 0 {
            w.mv_aside[e] -= 1;
            self.drive(w, i, eid, w.mv_asideX[e] as f64, w.mv_asideZ[e] as f64, w.Speed_max[e] as f64 * 0.8, true);
            return;
        }
        let (x, z, mover) = (self.x[i], self.z[i], mover_of(w, ways, eid));
        let tile = if ways.width > 0 { ways.tile_at(x, z) } else { -1 };
        if tile >= 0 && ways.cell(mover, tile) == WALL && w.Speed_max[e] > 0.0 {
            // Something was built here, or it was set down in a gap: out.
            let open = ways.nearest_open(mover, x, z, -1);
            if open >= 0 {
                let (dx, dz) = (ways.x_of(open) - x, ways.z_of(open) - z);
                let d = or(hypot(dx, dz), 1.0);
                self.drive(w, i, eid, dx / d, dz / d, w.Speed_max[e] as f64, true);
                return;
            }
        }
        if w.mv_returns[e] > 0 && (w.mv_tick[0] + eid) % 50 == 0 && target_of(w, eid) < 0 && (w.mv_placeX[e] as f64 - x).abs() + (w.mv_placeZ[e] as f64 - z).abs() > 3.0 {
            w.mv_returns[e] -= 1;
            w.mv_facing[e] = 60;
            (w.MoveTarget_x[e], w.MoveTarget_z[e]) = (w.mv_placeX[e], w.mv_placeZ[e]);
            w.MoveTarget_active[e] = 1;
            return;
        }
        if w.mv_facing[e] > 0 {
            w.mv_facing[e] = if w.AttackTarget_active[e] == 1 { 0 } else { w.mv_facing[e] - 1 };
            w.Rotation_y[e] = step_angle(w.Rotation_y[e] as f64, w.mv_face[e] as f64, w.Speed_turnRate[e] as f64 * 0.5) as f32;
        }
        brake(w, e);
    }

    /// Who stands and may leave his place makes way for a whirlwind.
    fn leave_storm(&self, w: &mut World, i: usize, eid: i32, storm: usize) {
        let (e, x, z) = (at(eid), self.x[i], self.z[i]);
        if hypot(x - w.peril_x[storm], z - w.peril_z[storm]) > w.peril_room[storm] + SHY || !may_step_aside(w, eid) || anchored(w, eid) { return; }
        let (away_x, away_z) = way_from(w, storm, x, z);
        (w.mv_asideX[e], w.mv_asideZ[e]) = (away_x as f32, away_z as f32);
        w.mv_aside[e] = w.mv_aside[e].max(12);
    }

    // --- Bodies ---

    /// Nobody stands in anybody else: push them apart, the lighter and the idle more than the others.
    fn separate(&mut self, w: &World) {
        for k in 0..self.count {
            let i = self.rows.place[k] as usize;
            (self.rows.new_x[k], self.rows.new_z[k]) = (self.new_x[i], self.new_z[i]);
            (self.rows.x[k], self.rows.z[k]) = (self.new_x[i] as f32, self.new_z[i] as f32);
        }
        for i in 0..self.count {
            let (ri, a) = (self.radius[i], self.ids[i]);
            let (ae, owner) = (at(a), w.Owner_playerId[at(a)]);
            let (at_x, at_z, mine, share) = (F4::all(self.new_x[i] as f32), F4::all(self.new_z[i] as f32), F4::all(ri as f32), F4::all(0.95));
            let may = |x: F4, z: F4, radius: F4| {
                let (dx, dz) = (x - at_x, z - at_z);
                (dx * dx + dz * dz).up_to((radius * share + mine).widened()) & radius.up_to(mine)
            };
            around!(self, i, if ri > 1.5 { 2 } else { 1 }, self.new_x[i], self.new_z[i], ri * 1.95 + self.farthest, |x, z, radius| may(x, z, radius), k, {
                let (j, rj) = (self.rows.place[k] as usize, self.rows.radius[k] as f64);
                // Each pair once: by the larger, whose search reaches the smaller.
                if rj > ri || (rj == ri && j <= i) { continue; }
                let (mut dx, mut dz) = (self.rows.new_x[k] - self.new_x[i], self.rows.new_z[k] - self.new_z[i]);
                let (room, d2) = (ri + rj - 0.05 * rj, dx * dx + dz * dz);
                if d2 >= room * room { continue; }
                let b = self.rows.eid[k];
                let (be, kind_a, kind_b, other) = (at(b), w.mv_kind[ae], self.rows.kind[k], self.rows.owner[k]);
                let friend = !is_foe(w, owner, other) && !is_foe(w, other, owner);
                if if friend { w.mv_squeeze[ae] > 0 || w.mv_squeeze[be] > 0 }
                    else { (kind_a & CRUSHES != 0 && kind_b & CRUSHABLE != 0) || (kind_b & CRUSHES != 0 && kind_a & CRUSHABLE != 0) } { continue; }
                let mut d = d2.sqrt();
                if d < 0.01 { let turn = (a as f64 * 7.0 + b as f64 * 13.0) % 6.28; (dx, dz, d) = (sin(turn) * 0.01, cos(turn) * 0.01, 0.01); }
                let (mut mass_a, mut mass_b) = (ri * ri, rj * rj);
                if friend {
                    if w.MoveTarget_active[ae] != 1 { mass_a *= 0.4; }
                    if w.MoveTarget_active[be] != 1 { mass_b *= 0.4; }
                }
                if anchored(w, a) { mass_a *= 50.0; }
                if anchored(w, b) { mass_b *= 50.0; }
                let (push, part_a) = ((room - d) * 0.5 / d, mass_b / (mass_a + mass_b));
                self.push_x[i] -= dx * push * part_a;
                self.push_z[i] -= dz * push * part_a;
                self.push_x[j] += dx * push * (1.0 - part_a);
                self.push_z[j] += dz * push * (1.0 - part_a);
            });
        }
    }

    /// Bring pushes and walls together, and take over the new places.
    fn settle(&mut self, w: &mut World, ways: &Ways) {
        for i in 0..self.count {
            let (eid, x0, z0) = (self.ids[i], self.x[i], self.z[i]);
            let e = at(eid);
            let (mut x, mut z, mut px, mut pz) = (self.new_x[i], self.new_z[i], self.push_x[i], self.push_z[i]);
            if px != 0.0 || pz != 0.0 {
                if w.mv_kind[e] & SLIDES == 0 {
                    let (sin, cos) = sin_cos(w.Rotation_y[e] as f64);
                    let along = max(-0.12, min(0.12, px * sin + pz * cos));
                    let across = max(-0.05, min(0.05, px * cos - pz * sin));
                    px = along * sin + across * cos;
                    pz = along * cos - across * sin;
                } else {
                    let (push, most) = ((px * px + pz * pz).sqrt(), if w.mv_kind[e] & MAN != 0 { 0.2 } else { 0.12 });
                    if push > most { px *= most / push; pz *= most / push; }
                }
                x += px;
                z += pz;
            }
            if x == x0 && z == z0 { (w.Velocity_x[e], w.Velocity_z[e]) = (0.0, 0.0); continue; }
            if w.MoveTarget_active[e] != 1 { made_room(w, eid); }
            x = max(0.5, min(w.mv_mapMaxX[0] - 0.5, x));
            z = max(0.5, min(w.mv_mapMaxZ[0] - 0.5, z));
            if ways.width > 0 {
                let (mover, before, tile) = (mover_of(w, ways, eid), ways.tile_at(x0, z0), ways.tile_at(x, z));
                if before >= 0 && ways.cell(mover, before) != WALL && ways.cell(mover, tile) <= OPEN {
                    let room = wall_room(self.radius[i]);
                    let (tx, tz) = ((x / TILE).floor() as i32, (z / TILE).floor() as i32);
                    for wz in tz - 1..=tz + 1 {
                        for wx in tx - 1..=tx + 1 {
                            if wx >= 0 && wz >= 0 && wx < ways.width && wz < ways.height && ways.cell(mover, wz * ways.width + wx) != WALL { continue; }
                            let (nx, nz) = (max(wx as f64 * TILE, min((wx + 1) as f64 * TILE, x)), max(wz as f64 * TILE, min((wz + 1) as f64 * TILE, z)));
                            let (dx, dz) = (x - nx, z - nz);
                            let d = (dx * dx + dz * dz).sqrt();
                            if d >= room || d == 0.0 { continue; }
                            x += dx / d * (room - d);
                            z += dz / d * (room - d);
                        }
                    }
                    if ways.cell_at(mover, x, z) == WALL { (x, z) = (x0, z0); }
                }
            }
            (w.Position_x[e], w.Position_z[e]) = (x as f32, z as f32);
            (w.Velocity_x[e], w.Velocity_z[e]) = (((x - x0) / STEP) as f32, ((z - z0) / STEP) as f32);
            w.Position_y[e] = (height_at(w, x, z) + 0.1) as f32;
        }
    }

    // --- In the air ---

    fn fly(&mut self, w: &mut World, ways: &Ways, i: usize, eid: i32) {
        let e = at(eid);
        let (px, pz, circles, active) = (self.x[i], self.z[i], w.mv_kind[e] & CIRCLES != 0, w.MoveTarget_active[e] == 1);
        let most = w.Speed_max[e] as f64 * speed_factor(w, eid);
        if active { (w.mv_goalX[e], w.mv_goalZ[e]) = (w.MoveTarget_x[e], w.MoveTarget_z[e]); w.mv_underway[e] = 1; }
        else if w.mv_underway[e] == 0 { w.mv_underway[e] = 1; (w.mv_goalX[e], w.mv_goalZ[e]) = (px as f32, pz as f32); }
        let (goal_x, goal_z) = (w.mv_goalX[e] as f64, w.mv_goalZ[e] as f64);
        let (mut wx, mut wz, mut speed) = (goal_x - px, goal_z - pz, most);
        let (far, rise) = ((wx * wx + wz * wz).sqrt(), or(w.Speed_acceleration[e] as f64, most));
        if active && far < (if circles { 3.0 } else { 0.8 }) { w.MoveTarget_active[e] = 0; arrived(w, eid); }
        else if !active { made_room(w, eid); }
        let mut level = w.mv_altitude[e] as f64;
        let attacks = circles && target_of(w, eid) >= 0;
        // Close to its pad it goes straight for it: in a curve it would fly round it for ever
        let lands = circles && if active { far < STRAIGHT_DOWN && !attacks && pad_height(w, goal_x, goal_z) > 0.0 } else { ways.is_deck(w, goal_x, goal_z) || pad_height(w, goal_x, goal_z) > 0.0 };
        // It stands in the air while it fires
        let hovers = lands || (!active && attacks);
        if lands {
            if far < 4.0 { level = or(pad_height(w, goal_x, goal_z), 0.6); }
            speed = if far < 0.5 { 0.0 } else { min(speed * 0.4, max(1.0, (2.0 * rise * 5.0 * far).sqrt())) };
        } else if !active && circles && !hovers {
            // Around the place, with the nose along the circle
            speed = max(4.0, most * 0.3);
            let d = or(far, 1.0);
            let (out, ax, az) = ((far - 7.0) / 7.0, -wz / d, wx / d);
            (wx, wz) = (ax + wx / d * out, az + wz / d * out);
        } else if !active || far < 0.8 { speed = 0.0; }
        else if !circles { speed = min(speed, max(1.0, (2.0 * rise * 5.0 * far).sqrt())); }
        let d = or((wx * wx + wz * wz).sqrt(), 1.0);
        let (mut vx, mut vz);
        if circles && !hovers && speed > 0.0 {
            // As in the original: in the air it turns twice as fast as `TurnRate` says, and nearer to its goal than its turning
            // circle it slows down until it looks there. Otherwise a fast one flies round it for ever.
            let (looks, want, turn) = (w.Rotation_y[e] as f64, atan2(wx, wz), or(w.Speed_turnRate[e] as f64, 0.05));
            let (along, circle) = (cos(want - looks), most * STEP / turn);
            let heading = step_angle(looks, want, turn * 2.0);
            if active && far < circle && heading != want { speed *= far / circle; }
            w.Rotation_y[e] = heading as f32;
            speed = max(min(speed, 4.0), speed * (0.35 + 0.65 * max(0.0, along)));
            let now = w.Speed_current[e] as f64;
            speed = if speed > now { min(speed, now + rise * 0.25) } else { max(speed, now - rise * 0.25) };
            w.Speed_current[e] = speed as f32;
            (vx, vz) = (sin(heading) * speed, cos(heading) * speed);
        } else {
            // Hoverers drift: their speed changes little by little.
            let change = rise * 0.4;
            (vx, vz) = (self.vx[i], self.vz[i]);
            let (mut dx, mut dz) = (wx / d * speed - vx, wz / d * speed - vz);
            let jump = (dx * dx + dz * dz).sqrt();
            if jump > change { dx *= change / jump; dz *= change / jump; }
            vx += dx;
            vz += dz;
            w.Speed_current[e] = (vx * vx + vz * vz).sqrt() as f32;
            if active && far > 2.0 { w.Rotation_y[e] = step_angle(w.Rotation_y[e] as f64, atan2(wx, wz), or(w.Speed_turnRate[e] as f64, 0.1)) as f32; }
        }
        self.new_x[i] = px + vx * STEP;
        self.new_z[i] = pz + vz * STEP;
        let (ahead, below) = (height_at(w, px + vx, pz + vz), height_at(w, px, pz));
        let (want, y) = (max(below, if level > 1.0 { ahead } else { below }) + level, w.Position_y[e] as f64);
        w.Position_y[e] = (y + max(-0.2, min(0.35, want - y))) as f32;
    }

    fn separate_flyers(&mut self, w: &mut World) {
        for i in 0..self.count {
            around!(self, i, 2, self.x[i], self.z[i], f64::INFINITY, |_x, _z, _radius| 15, k, {
                let j = self.rows.place[k] as usize;
                if j <= i { continue; }
                let (mut dx, mut dz) = (self.new_x[j] - self.new_x[i], self.new_z[j] - self.new_z[i]);
                let (mut d, room) = ((dx * dx + dz * dz).sqrt(), self.radius[i] + self.radius[j] + 1.5);
                if d >= room { continue; }
                if d < 0.01 { (dx, dz, d) = (sin(i as f64 * 2.4) * 0.01, cos(i as f64 * 2.4) * 0.01, 0.01); }
                let push = min(0.3, (room - d) * 0.15) / d;
                self.push_x[i] -= dx * push;
                self.push_z[i] -= dz * push;
                self.push_x[j] += dx * push;
                self.push_z[j] += dz * push;
            });
        }
        let (most_x, most_z) = (w.mv_mapMaxX[0], w.mv_mapMaxZ[0]);
        for i in 0..self.count {
            let e = at(self.ids[i]);
            w.Velocity_x[e] = ((self.new_x[i] - self.x[i]) / STEP) as f32;
            w.Velocity_z[e] = ((self.new_z[i] - self.z[i]) / STEP) as f32;
            w.Position_x[e] = max(0.0, min(most_x, self.new_x[i] + self.push_x[i])) as f32;
            w.Position_z[e] = max(0.0, min(most_z, self.new_z[i] + self.push_z[i])) as f32;
        }
    }
}

/// Those of one speed in a group: how far each still has to go for whom somebody may wait, how many have stopped to fight, and whether most are on their way
struct Kind { speed: f32, ways: Vec<f32>, fighting: usize, comes: bool }

/// The nearest of those around a unit
#[derive(Default)]
struct Near {
    count: usize,
    /// Places in the rows
    k: [usize; MOST_NEIGHBOURS],
    x: [f64; MOST_NEIGHBOURS],
    z: [f64; MOST_NEIGHBOURS],
    room: [f64; MOST_NEIGHBOURS],
    vx: [f64; MOST_NEIGHBOURS],
    vz: [f64; MOST_NEIGHBOURS],
    /// How bad it is to run into this one
    harm: [f64; MOST_NEIGHBOURS],
    /// Square of the distance, and the distance without the room that both need
    far: [f64; MOST_NEIGHBOURS],
    gap: [f64; MOST_NEIGHBOURS],
    /// A bit for each friend who stands
    standing: u32,
    /// Whose gap is the widest, when there is no place left
    farthest: usize,
    apart: Row,
    touching: Row,
}

/// What of them each direction asks for. Those who fill up the last pair are nowhere and harm nobody.
#[derive(Default)]
struct Row { count: usize, x: [f64; MOST_NEIGHBOURS], z: [f64; MOST_NEIGHBOURS], vx: [f64; MOST_NEIGHBOURS], vz: [f64; MOST_NEIGHBOURS], harm: [f64; MOST_NEIGHBOURS], far: [f64; MOST_NEIGHBOURS] }

impl Row {
    #[inline(always)]
    fn put(&mut self, to: usize, [x, z, vx, vz, harm, far]: [f64; 6]) { (self.x[to], self.z[to], self.vx[to], self.vz[to], self.harm[to], self.far[to]) = (x, z, vx, vz, harm, far); }
}

impl Near {
    /// Takes the place of the farthest when there are too many.
    #[inline(always)]
    fn add(&mut self, k: usize, x: f64, z: f64, room: f64, (vx, vz): (f64, f64), weight: f64, d2: f64, stands: bool) {
        let (mut to, gap) = (self.count, d2.sqrt() - room);
        if to == MOST_NEIGHBOURS {
            to = self.farthest;
            if self.gap[to] <= gap { return; }
        } else { self.count += 1; }
        (self.k[to], self.x[to], self.z[to], self.room[to], self.vx[to], self.vz[to], self.harm[to]) = (k, x, z, room, vx, vz, weight * HIT);
        (self.far[to], self.gap[to]) = (d2, gap);
        self.standing = self.standing & !(1 << to) | (stands as u32) << to;
        if self.count == MOST_NEIGHBOURS {
            self.farthest = 0;
            for k in 1..MOST_NEIGHBOURS { if self.gap[k] > self.gap[self.farthest] { self.farthest = k; } }
        }
    }

    /// Those who touch it and the others are asked differently. The latter by the square of the distance without the room that both need.
    #[inline(always)]
    fn part(&mut self) {
        (self.apart.count, self.touching.count) = (0, 0);
        for m in 0..self.count {
            let free = self.far[m] - self.room[m] * self.room[m];
            let (row, far) = if free > 0.0 { (&mut self.apart, free) } else { (&mut self.touching, self.far[m]) };
            row.put(row.count, [self.x[m], self.z[m], self.vx[m], self.vz[m], self.harm[m], far]);
            row.count += 1;
        }
        for row in [&mut self.apart, &mut self.touching] { if row.count % 2 == 1 { row.put(row.count, [0.0; 6]); } }
    }

    /// What it costs to go so fast in this direction, and how soon that hits somebody: the worst of all
    #[inline(always)]
    fn meet(&self, go_x: f64, go_z: f64, free: f64, cost: f64) -> (f64, f64) {
        let (foresight, none, one, never) = (D2::all(FORESIGHT), D2::all(0.0), D2::all(1.0), D2::all(f64::NEG_INFINITY));
        let (go_x, go_z, free) = (D2::all(go_x), D2::all(go_z), D2::all(free));
        let (mut cost, mut time) = (D2::all(cost), foresight);
        let row = &self.apart;
        for m in (0..row.count).step_by(2) {
            let (x, z, vx, vz) = (D2::from(&row.x, m), D2::from(&row.z, m), go_x - D2::from(&row.vx, m), go_z - D2::from(&row.vz, m));
            let (along, a) = (x * vx + z * vz, vx * vx + vz * vz);
            let meets = along * along - a * D2::from(&row.far, m);
            let t = (along - meets.sqrt()) / a;
            let hits = along.over(none).and(meets.over(none)).and(foresight.over(t));
            let hit = hits.pick(free + D2::from(&row.harm, m) * (one - t / foresight), never);
            cost = cost.or_more(hit);
            time = time.or_less(hits.pick(t, foresight));
        }
        let row = &self.touching;
        for m in (0..row.count).step_by(2) {
            let (x, z, vx, vz) = (D2::from(&row.x, m), D2::from(&row.z, m), go_x - D2::from(&row.vx, m), go_z - D2::from(&row.vz, m));
            let (along, a) = (x * vx + z * vz, vx * vx + vz * vz);
            // Along each other's side is fine, into each other is not.
            let into = along / (a * D2::from(&row.far, m) + D2::all(1e-9)).sqrt();
            let (hits, t) = (along.over(none), D2::all(0.5).over(into).pick(D2::all(CLOSE), none));
            let hit = hits.pick(free + D2::from(&row.harm, m) * into * (one - t / foresight), never);
            cost = cost.or_more(hit);
            time = time.or_less(hits.pick(t, foresight));
        }
        let (a, b, s, t) = (cost.get(0), cost.get(1), time.get(0), time.get(1));
        (if b > a { b } else { a }, if t < s { t } else { s })
    }
}

/// Those ahead of the others wait for them, so that a group arrives together. Under fire each runs as fast as he can.
fn group_pace(w: &World, e: usize) -> f64 {
    let (group, remaining) = (w.mv_group[e] as usize, w.mv_remaining[e] as f64);
    if group == 0 || remaining < 24.0 || !goes_to_place(w, e) || w.mv_groupCount[group] < 2 || w.mv_groupFight[group] as f64 <= remaining + BESIDE { return 1.0; }
    let (first, own, many) = (w.mv_groupFirst[group] as usize, w.Speed_max[e] as f64, w.mv_groupCount[group] as f64);
    let Some(slower) = (first..first + w.mv_groupKinds[group] as usize).rev().find(|&kind| w.mv_kindSpeed[kind] as f64 <= own) else { return 1.0 };
    // A large crowd takes more room, a very large one goes in a long column
    let before = w.mv_kindToGo[slower] - remaining;
    let ahead = before - max(max(6.0, 1.2 * many.sqrt()), 0.15 * many);
    if ahead < 0.0 { return 1.0; }
    let least = if w.mv_kindCome[slower] != 0 && before > many * COLUMN { LINGER } else { min(SAUNTER, 0.8 * w.mv_kindSpeed[first] as f64 / own) };
    max(least, 1.0 - ahead * 0.05)
}

/// The same as the mean of a list in TypeScript: 0 of none
fn mean<'a>(ways: impl Iterator<Item = &'a f32>) -> f64 {
    let (mut sum, mut count) = (0.0, 0.0);
    for &way in ways { sum += way as f64; count += 1.0; }
    sum / max(1.0, count)
}

/// Away from a whirlwind, and where it comes straight at somebody, out of its path: it is as fast as a tank.
fn way_from(w: &World, storm: usize, x: f64, z: f64) -> (f64, f64) {
    let (off_x, off_z, to_x, to_z) = (x - w.peril_x[storm], z - w.peril_z[storm], w.peril_toX[storm], w.peril_toZ[storm]);
    let off = or(hypot(off_x, off_z), 1.0);
    if off_x * to_x + off_z * to_z <= 0.0 { return (off_x / off, off_z / off); }
    let side = if off_x * to_z - off_z * to_x >= 0.0 { 1.0 } else { -1.0 };
    let (way_x, way_z) = (to_z * side + off_x / off * 0.5, -to_x * side + off_z / off * 0.5);
    let way = or(hypot(way_x, way_z), 1.0);
    (way_x / way, way_z / way)
}

/// Is there open ground on one side of the whirlwind? If not, it stands in a gap, and they wait until it has gone on.
fn leads_round(w: &World, ways: &Ways, eid: i32, storm: usize, x: f64, z: f64) -> bool {
    let (mover, storm_x, storm_z) = (mover_of(w, ways, eid), w.peril_x[storm], w.peril_z[storm]);
    let (to_x, to_z, wide) = (storm_x - x, storm_z - z, w.peril_room[storm] + SHY);
    let far = or(hypot(to_x, to_z), 1.0);
    [1.0, -1.0].iter().any(|side| {
        let (beside_x, beside_z) = (storm_x + to_z / far * wide * side, storm_z - to_x / far * wide * side);
        ways.cell_at(mover, beside_x, beside_z) >= OPEN && ways.clear(mover, x, z, beside_x, beside_z, OPEN)
    })
}

/// Once for each whirlwind. src/engine/RustMovement.ts passes it on when the step is over.
fn tell_of_waiting(w: &mut World, side: i32, x: f64, z: f64) {
    if w.mv_stormHolds[side as usize] != 0 { return; }
    w.mv_stormHolds[side as usize] = 1;
    let i = w.held_count[0] as usize;
    (w.held_owner[i], w.held_x[i], w.held_z[i]) = (side, x, z);
    w.held_count[0] += 1;
}

/// The whirlwinds and worms that somebody minds here and could drive into
fn perils_near(w: &World, eid: i32, x: f64, z: f64) -> Vec<usize> {
    let is_near = |&peril: &usize| {
        let (to_x, to_z, room) = (w.peril_x[peril] - x, w.peril_z[peril] - z, w.peril_room[peril]);
        to_x * to_x + to_z * to_z <= (room + PERIL_AHEAD) * (room + PERIL_AHEAD) + room * room + 1.0
    };
    (0..w.peril_count[0] as usize).filter(is_near).filter(|&peril| w.peril_isWorm[peril] == 0 || minds_worms(w, eid, x, z)).collect()
}

/// Who fights somebody else does not leave him for it.
fn minds_worms(w: &World, eid: i32, x: f64, z: f64) -> bool {
    let target = target_of(w, eid);
    (target < 0 || owner(w, target) == DESERT) && is_sand(w, (x / TILE).floor(), (z / TILE).floor())
}

fn is_sand(w: &World, tx: f64, tz: f64) -> bool {
    let (wide, high) = (w.map_width[0], w.map_height[0]);
    tx >= 0.0 && tz >= 0.0 && tx < wide as f64 && tz < high as f64 && w.ground[tz as usize * wide as usize + tx as usize] & SAND != 0
}

fn leads_into(w: &World, peril: usize, x: f64, z: f64, dir_x: f64, dir_z: f64) -> bool {
    let (to_x, to_z, room) = (w.peril_x[peril] - x, w.peril_z[peril] - z, w.peril_room[peril]);
    let along = to_x * dir_x + to_z * dir_z;
    along > 0.0 && along < room + PERIL_AHEAD && to_x * to_x + to_z * to_z - along * along < room * room
}

fn head_for(w: &mut World, e: usize, x: f64, z: f64, far: f64) -> bool {
    (w.mv_wayX[e], w.mv_wayZ[e]) = (x as f32, z as f32);
    w.mv_wayIsGoal[e] = 1;
    w.mv_remaining[e] = far as f32;
    w.mv_underway[e] = 2;
    true
}

fn remember(w: &mut World, ways: &Ways, e: usize, field: usize) { (w.mv_field[e], w.mv_fieldSerial[e]) = (field as i32 + 1, ways.field(field).serial); }

/// Is a known field still good for a goal that may have moved a little?
fn leads_to(ways: &Ways, field: usize, mover: usize, from: i32, x: f64, z: f64, far: f64) -> bool {
    let field = ways.field(field);
    if field.mover != mover || field.land != ways.land_of(mover, from) { return false; }
    let (goal_x, goal_z) = (ways.x_of(field.goal), ways.z_of(field.goal));
    let off = hypot(goal_x - x, goal_z - z);
    off < 2.0 * TILE || (off < far * 0.2 && ways.clear(mover, goal_x, goal_z, x, z, OPEN))
}

fn brake(w: &mut World, e: usize) {
    let now = w.Speed_current[e] as f64;
    w.Speed_current[e] = max(0.0, now - or(w.Speed_acceleration[e] as f64 * 2.0, now)) as f32;
}
