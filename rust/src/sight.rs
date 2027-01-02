//! What each side sees now and what it has seen so far: src/simulation/combat/Sight.ts.
use crate::math::{hypot, max, min};
use crate::world::{at, World, MAX, MOST_BETRAYED, MOST_REVEALED, SIDES, SIGHT_CELLS};

const CELL: f64 = 4.0;
/// Every side looks again after this many steps, two in the same one.
const EVERY: i32 = 8;
const BETRAYED_FOR: i32 = 75;
const SHOOTER_ROOM: f64 = 3.0;
/// Rows of cells on the largest map
const ROWS: usize = 128;

pub fn fit(w: &mut World) {
    let (wide, high) = ((w.map_width[0] as f64 * 2.0 / CELL).ceil() as i32, (w.map_height[0] as f64 * 2.0 / CELL).ceil() as i32);
    if wide == w.st_w[0] && high == w.st_h[0] { return; }
    w.st_w[0] = wide;
    w.st_h[0] = high;
    w.st_seen.fill(0);
    w.st_seenOnRock.fill(0);
    w.st_explored.fill(0);
}

/// `on_rock`: for men on infantry rock, whom others see only from near
#[inline(always)]
pub fn sees(w: &World, player: i32, x: f64, z: f64, on_rock: bool) -> bool {
    if player >= SIDES as i32 || w.st_w[0] == 0 { return true; }
    let (cx, cz) = ((x / CELL).floor(), (z / CELL).floor());
    if cx < 0.0 || cz < 0.0 || cx >= w.st_w[0] as f64 || cz >= w.st_h[0] as f64 { return false; }
    let cell = (cz as usize * w.st_w[0] as usize + cx as usize) & (SIGHT_CELLS - 1);
    (if on_rock { w.st_seenOnRock[cell] } else { w.st_seen[cell] }) & w.eyes[player as usize & (SIDES - 1)] != 0
}

/// Shows `row` the cells of a circle: for each row of them (`z`) the first and the last.
#[inline(always)]
fn circle(wide: i32, high: i32, x: f64, z: f64, range: f64, mut row: impl FnMut(usize, usize, usize)) {
    let r = range / CELL + 0.5;
    let (cx, cz) = (x / CELL - 0.5, z / CELL - 0.5);
    let (z0, z1) = (max(0.0, (cz - r).ceil()) as i32, min(high as f64 - 1.0, (cz + r).floor()) as i32);
    for gz in z0..=z1 {
        let down = gz as f64 - cz;
        let half = max(0.0, r * r - down * down).sqrt();
        let (x0, x1) = (max(0.0, (cx - half).ceil()) as i32, min(wide as f64 - 1.0, (cx + half).floor()) as i32);
        if x0 <= x1 { row(gz as usize, x0 as usize, x1 as usize); }
    }
}

fn mark(cells: &mut [u16; SIGHT_CELLS], wide: i32, high: i32, player: i32, x: f64, z: f64, range: f64) {
    circle(wide, high, x, z, range, |gz, x0, x1| for cell in &mut cells[gz * wide as usize + x0..=gz * wide as usize + x1] { *cell |= 1 << player; });
}

/// Lifts the shroud around a place, or from the whole map.
pub fn explore(w: &mut World, player: i32, x: f64, z: f64, range: f64) {
    let (wide, high) = (w.st_w[0], w.st_h[0]);
    if range < f64::INFINITY { mark(&mut w.st_explored, wide, high, player, x, z, range); } else {
        for cell in &mut w.st_explored[..(wide * high) as usize] { *cell |= 1 << player; }
    }
}

/// And lays it over the place again.
pub fn forget(w: &mut World, player: i32, x: f64, z: f64, range: f64) {
    let wide = w.st_w[0];
    for i in 0..wide * w.st_h[0] {
        if hypot(((i % wide) as f64 + 0.5) * CELL - x, ((i / wide) as f64 + 0.5) * CELL - z) < range { w.st_explored[i as usize] &= !(1 << player); }
    }
}

/// For a building: it does not run away, so whoever has seen it knows it from then on.
#[inline(always)]
pub fn knows_building(w: &World, player: i32, eid: i32) -> bool { player >= SIDES as i32 || w.st_w[0] == 0 || w.st_remembered[at(eid)] & 1 << player != 0 }

fn look_at_buildings(w: &mut World, player: i32) {
    for i in 0..w.buildings_count[0] as usize {
        let eid = w.buildings[i & (MAX - 1)];
        let e = at(eid);
        if w.Owner_playerId[e] as i32 != player && !knows_building(w, player, eid) && sees_part_of(w, player, e) { w.st_remembered[e] |= 1 << player; }
    }
}

fn sees_part_of(w: &World, player: i32, e: usize) -> bool {
    let (x, z) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
    let (half_x, half_z) = (max(0.0, w.Body_halfX[e] as f64 - 0.5), max(0.0, w.Body_halfZ[e] as f64 - 0.5));
    let mut gz = ((z - half_z) / CELL).floor();
    while gz * CELL <= z + half_z {
        let mut gx = ((x - half_x) / CELL).floor();
        while gx * CELL <= x + half_x {
            if sees(w, player, gx * CELL, gz * CELL, false) { return true; }
            gx += 1.0;
        }
        gz += 1.0;
    }
    false
}

/// Somebody hit something of this player.
pub fn betray(w: &mut World, eid: i32, player: i32, step: i32) {
    if player >= SIDES as i32 || w.st_w[0] == 0 { return; }
    let key = at(eid) * SIDES + player as usize;
    let count = w.st_betrayedCount[0] as usize;
    // A number that is left over from somebody who is no longer in the list leads to another one there
    let mut place = w.st_betrayedAt[key] as usize;
    if place >= count || w.st_betrayers[place] != key as i32 {
        mark_shooter(w, player, eid);
        if count == MOST_BETRAYED { return; }
        place = count;
        w.st_betrayers[place] = key as i32;
        w.st_betrayedAt[key] = place as u16;
        w.st_betrayedCount[0] += 1;
    }
    w.st_betrayedUntil[place] = step + BETRAYED_FOR;
}

/// The player sees this place for so many steps, with nobody there.
pub fn reveal(w: &mut World, player: i32, x: f64, z: f64, range: f64, steps: i32) {
    if player >= SIDES as i32 || w.st_w[0] == 0 { return; }
    let i = w.st_revealedCount[0] as usize;
    if i < MOST_REVEALED {
        w.st_revealedTo[i] = player; w.st_revealedX[i] = x; w.st_revealedZ[i] = z; w.st_revealedRange[i] = range; w.st_revealedUntil[i] = w.cb_step[0] + steps;
        w.st_revealedCount[0] += 1;
    }
    mark_place(w, player, x, z, range);
}

fn mark_place(w: &mut World, player: i32, x: f64, z: f64, range: f64) {
    let (wide, high) = (w.st_w[0], w.st_h[0]);
    mark(&mut w.st_seen, wide, high, player, x, z, range);
    mark(&mut w.st_seenOnRock, wide, high, player, x, z, range);
}

fn mark_shooter(w: &mut World, player: i32, eid: i32) { mark_place(w, player, w.Position_x[at(eid)] as f64, w.Position_z[at(eid)] as f64, SHOOTER_ROOM); }

/// What one side sees in this step: a bit for each cell, two words for each row, of which a circle fills as much as it needs at once
struct Plane { rows: [[u64; 2]; ROWS] }

impl Plane {
    const EMPTY: Plane = Plane { rows: [[0; 2]; ROWS] };

    fn mark(&mut self, wide: i32, high: i32, x: f64, z: f64, range: f64) {
        circle(wide, high, x, z, range, |gz, x0, x1| {
            let (row, from, to) = (&mut self.rows[gz & (ROWS - 1)], !0u64 << (x0 & 63), !0u64 >> (63 - (x1 & 63)));
            if x1 < 64 { row[0] |= from & to; } else if x0 >= 64 { row[1] |= from & to; } else { row[0] |= from; row[1] |= to; }
        });
    }

    fn lay(&self, cells: &mut [u16; SIGHT_CELLS], wide: i32, player: i32) {
        let (wide, bit) = (wide as usize, 1u16 << player);
        for (gz, row) in self.rows.iter().enumerate() {
            if *row == [0; 2] { continue; }
            for (bits, cells) in row.iter().zip(cells[gz * wide..(gz + 1) * wide].chunks_mut(64)) {
                for (i, cell) in cells.iter_mut().enumerate() { *cell |= if bits >> i & 1 != 0 { bit } else { 0 }; }
            }
        }
    }
}

pub fn update(w: &mut World) {
    let step = w.cb_step[0];
    let (first, second) = (step % EVERY, step % EVERY + EVERY);
    let (wide, high) = (w.st_w[0], w.st_h[0]);
    let (cells, keep) = ((wide * high) as usize, !(1u16 << first | 1 << second));
    for cell in &mut w.st_seen[..cells] { *cell &= keep; }
    for cell in &mut w.st_seenOnRock[..cells] { *cell &= keep; }
    let mut planes = [(Plane::EMPTY, Plane::EMPTY), (Plane::EMPTY, Plane::EMPTY)];
    let units = w.units_count[0] as usize;
    for i in 0..units + w.buildings_count[0] as usize {
        let e = at(if i < units { w.units[i & (MAX - 1)] } else { w.buildings[(i - units) & (MAX - 1)] });
        let player = w.Owner_playerId[e] as i32;
        if (player != first && player != second) || w.Health_current[e] <= 0.0 { continue; }
        let (seen, seen_on_rock) = &mut planes[(player == second) as usize];
        let (x, z) = (w.Position_x[e] as f64, w.Position_z[e] as f64);
        seen.mark(wide, high, x, z, w.ViewRange_range[e] as f64);
        seen_on_rock.mark(wide, high, x, z, w.ft_rangeIntoRock[e] as f64);
    }
    for (player, (seen, seen_on_rock)) in [first, second].into_iter().zip(&planes) {
        seen.lay(&mut w.st_seen, wide, player);
        seen.lay(&mut w.st_explored, wide, player);
        seen_on_rock.lay(&mut w.st_seenOnRock, wide, player);
    }

    let mut kept = 0;
    for i in 0..w.st_betrayedCount[0] as usize {
        let (key, until) = (w.st_betrayers[i], w.st_betrayedUntil[i]);
        let (eid, player) = (key / SIDES as i32, key % SIDES as i32);
        if until <= step || w.Health_current[at(eid)] <= 0.0 { continue; }
        if player == first || player == second { mark_shooter(w, player, eid); }
        w.st_betrayers[kept] = key;
        w.st_betrayedUntil[kept] = until;
        // Also where nobody has moved up: a battle that was loaded does not know these places yet
        w.st_betrayedAt[key as usize] = kept as u16;
        kept += 1;
    }
    w.st_betrayedCount[0] = kept as i32;

    let mut kept = 0;
    for i in 0..w.st_revealedCount[0] as usize {
        if w.st_revealedUntil[i] <= step { continue; }
        w.st_revealedTo[kept] = w.st_revealedTo[i]; w.st_revealedX[kept] = w.st_revealedX[i]; w.st_revealedZ[kept] = w.st_revealedZ[i];
        w.st_revealedRange[kept] = w.st_revealedRange[i]; w.st_revealedUntil[kept] = w.st_revealedUntil[i];
        let player = w.st_revealedTo[kept];
        if player == first || player == second { mark_place(w, player, w.st_revealedX[kept], w.st_revealedZ[kept], w.st_revealedRange[kept]); }
        kept += 1;
    }
    w.st_revealedCount[0] = kept as i32;
    for player in [first, second] { look_at_buildings(w, player); }
}
