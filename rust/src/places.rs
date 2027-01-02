//! A place for each unit of a group around a point (src/simulation/Places.ts): a block that faces the way they come, tanks in
//! front, then infantry, then what shoots far or not at all. Only on ground that is connected with the point, and on rock when
//! the point is on rock and there is room: whoever is sent there is out of a worm's way.
use crate::math::{cos, hypot, sin};
use crate::movement::{mover_of, radius_of, SAND};
use crate::ways::{Ways, INFANTRY, OPEN, TILE};
use crate::world::{at, has, World};
use core::cmp::Ordering;
use std::collections::HashMap;

/// Free ground between two units that stand side by side
const GAP_MEN: f64 = 0.5;
const GAP_VEHICLES: f64 = 2.8;
/// From this reach on (world units) a gun stands behind the infantry.
const LONG_REACH: f64 = 21.0;
/// Room that one leaves to others who took their places before him
const ELBOWS: f64 = 0.4;
/// So many times the room that a group needs must be on the rock, or it stands on the sand beside it, too
const ROOMY: f64 = 2.0;

pub struct Place {
    pub eid: i32,
    pub x: f64,
    pub z: f64,
    /// -1 to 1, from one flank of the group to the other
    pub lane: f64,
    /// 0 in front, 2 behind
    pub rank: i8,
}

#[derive(Clone)]
struct Member { eid: i32, mover: usize, land: i32, radius: f64, room: f64, rank: i8, ahead: f64, aside: f64, lane: f64 }

/// Those of one kind who can reach each other, and the tile that they go to
struct Party { mover: usize, land: i32, members: Vec<Member>, anchor: i32 }
struct Block { x: f64, z: f64, members: Vec<Member>, anchors: Vec<(usize, i32)> }

/// `a - b || ...` of a comparator in JavaScript
fn by(a: f64, b: f64) -> Ordering { a.partial_cmp(&b).unwrap_or(Ordering::Equal) }

pub fn places_around(w: &World, ways: &mut Ways, eids: &[i32], x: f64, z: f64) -> Vec<Place> {
    let (mut cx, mut cz) = (0.0, 0.0);
    for &eid in eids { cx += w.Position_x[at(eid)] as f64; cz += w.Position_z[at(eid)] as f64; }
    cx /= eids.len() as f64;
    cz /= eids.len() as f64;
    let (mut face_x, mut face_z) = (x - cx, z - cz);
    let way = hypot(face_x, face_z);
    if way > 3.0 { face_x /= way; face_z /= way; } else {
        let turn = w.Rotation_y[at(eids[0])] as f64;
        (face_x, face_z) = (sin(turn), cos(turn));
    }
    let mut members: Vec<Member> = eids.iter().map(|&eid| {
        let (mover, radius) = (mover_of(w, ways, eid), radius_of(w, eid));
        let (px, pz) = (w.Position_x[at(eid)] as f64, w.Position_z[at(eid)] as f64);
        let reach = if w.has(eid, has::COMBAT) { w.Combat_attackRange[at(eid)] as f64 } else { 0.0 };
        let open = ways.nearest_open(mover, px, pz, -1);
        Member {
            eid, mover, radius,
            land: ways.land_of(mover, open),
            room: 2.0 * radius + if mover == INFANTRY { GAP_MEN } else { GAP_VEHICLES },
            rank: if reach == 0.0 || reach >= LONG_REACH { 2 } else if mover == INFANTRY { 1 } else { 0 },
            ahead: px * face_x + pz * face_z,
            aside: (px - cx) * face_z - (pz - cz) * face_x,
            lane: 0.0,
        }
    }).collect();
    let flank = members.iter().fold(1.0, |most, m| if m.aside.abs() > most { m.aside.abs() } else { most });
    for m in &mut members { m.lane = m.aside / flank; }

    let mut places = Vec::with_capacity(eids.len());
    let mut parties: Vec<Party> = vec![];
    for member in members {
        let party = match parties.iter().position(|party| party.mover == member.mover && party.land == member.land) {
            Some(known) => &mut parties[known],
            None => {
                let anchor = if member.land < 0 { -1 } else { ways.nearest_open_towards(member.mover, x, z, member.land, cx, cz) };
                parties.push(Party { mover: member.mover, land: member.land, members: vec![], anchor });
                parties.last_mut().unwrap()
            }
        };
        if party.anchor < 0 { places.push(Place { eid: member.eid, x: w.Position_x[at(member.eid)] as f64, z: w.Position_z[at(member.eid)] as f64, lane: 0.0, rank: -1 }); }
        else { party.members.push(member); }
    }
    // Those who end up at about the same spot form one block.
    let mut blocks: Vec<Block> = vec![];
    for Party { mover, members, anchor, .. } in parties {
        if members.is_empty() { continue; }
        let (ax, az) = if ways.tile_at(x, z) == anchor { (x, z) } else { (ways.x_of(anchor), ways.z_of(anchor)) };
        match blocks.iter_mut().find(|b| hypot(b.x - ax, b.z - az) < 8.0 && b.anchors.iter().all(|&(other, _)| other != mover)) {
            Some(block) => { block.members.extend(members); block.anchors.push((mover, anchor)); }
            None => blocks.push(Block { x: ax, z: az, members, anchors: vec![(mover, anchor)] }),
        }
    }
    for block in blocks { fill_block(w, ways, block, face_x, face_z, &mut places); }
    places
}

fn fill_block(w: &World, ways: &Ways, block: Block, face_x: f64, face_z: f64, places: &mut Vec<Place>) {
    let Block { mut members, x, z, anchors } = block;
    if members.len() == 1 { places.push(Place { eid: members[0].eid, x, z, lane: 0.0, rank: -1 }); return; }
    let area = members.iter().fold(0.0, |sum, m| sum + m.room * m.room);
    let width = area.sqrt() * 1.3;
    let mut near: [Near; 3] = Default::default();
    for (mover, anchor) in anchors {
        near[mover] = Near::around(ways, mover, anchor, (width * 1.2 / 2.0).ceil() as i32 + 6);
        if !is_sand(w, anchor) { near[mover].keep_to_rock(w, ROOMY * area); }
    }
    let fits = |m: &Member, px: f64, pz: f64| {
        let tile = ways.tile_at(px, pz);
        tile >= 0 && near[m.mover].has[tile as usize] && (m.radius < 1.5 || ways.cell(m.mover, tile) > OPEN)
    };

    members.sort_by(|a, b| a.rank.cmp(&b.rank).then(by(b.radius, a.radius)).then(by(b.ahead, a.ahead)).then(a.eid.cmp(&b.eid)));
    let mut rows: Vec<Vec<Member>> = vec![];
    let mut used = 0.0;
    for m in members {
        match rows.last_mut() {
            Some(row) if used + m.room <= width && m.rank == row[0].rank => { used += m.room; row.push(m); }
            _ => { used = m.room; rows.push(vec![m]); }
        }
    }
    // Barrels and tails stick out, so vehicles need a little more room before and behind them.
    let depths: Vec<f64> = rows.iter().map(|row| row.iter().fold(f64::NEG_INFINITY, |most, m| {
        let deep = m.room + if m.mover == INFANTRY { 0.0 } else { 0.6 };
        if deep > most { deep } else { most }
    })).collect();
    let mut taken = Taken::default();
    let mut left = vec![];
    let mut ahead = depths.iter().fold(0.0, |sum, deep| sum + deep) / 2.0;
    for (mut row, deep) in rows.into_iter().zip(depths) {
        ahead -= deep / 2.0;
        row.sort_by(|a, b| by(a.aside, b.aside).then(a.eid.cmp(&b.eid)));
        let mut aside = -row.iter().fold(0.0, |sum, m| sum + m.room) / 2.0;
        for m in row {
            aside += m.room / 2.0;
            let (px, pz) = (x + face_x * ahead + face_z * aside, z + face_z * ahead - face_x * aside);
            aside += m.room / 2.0;
            if fits(&m, px, pz) { taken.add(px, pz, m.radius); places.push(Place { eid: m.eid, x: px, z: pz, lane: m.lane, rank: m.rank }); } else { left.push(m); }
        }
        ahead -= deep / 2.0;
    }

    // The others take the free ground nearest to the point.
    left.sort_by(|a, b| by(b.radius, a.radius).then(a.eid.cmp(&b.eid)));
    let (mut from, mut radius, mut mover) = (0, 0.0, usize::MAX);
    for m in left {
        let tiles = &near[m.mover].tiles;
        if m.radius != radius || m.mover != mover { (from, radius, mover) = (0, m.radius, m.mover); }
        let (mut px, mut pz) = (x, z);
        while from < tiles.len() {
            let tile = tiles[from];
            from += 1;
            let (tx, tz) = (ways.x_of(tile), ways.z_of(tile));
            if (m.radius >= 1.5 && ways.cell(m.mover, tile) <= OPEN) || taken.is_near(tx, tz, m.radius) { continue; }
            (px, pz) = (tx, tz);
            taken.add(px, pz, m.radius);
            break;
        }
        places.push(Place { eid: m.eid, x: px, z: pz, lane: m.lane, rank: m.rank });
    }
}

/// Tiles that can be reached from an anchor without leaving its surroundings, nearest first
#[derive(Default)]
struct Near { tiles: Vec<i32>, has: Vec<bool> }

/// A tile of the map, as `isSand` of TerrainRenderer.ts has it
fn is_sand(w: &World, tile: i32) -> bool { w.ground[tile as usize] & SAND != 0 }

impl Near {
    /// Only what is no sand, if that has more room than `area`
    fn keep_to_rock(&mut self, w: &World, area: f64) {
        let on_rock = self.tiles.iter().filter(|&&tile| !is_sand(w, tile)).count();
        if on_rock as f64 * TILE * TILE <= area { return; }
        for &tile in &self.tiles { if is_sand(w, tile) { self.has[tile as usize] = false; } }
        self.tiles.retain(|&tile| !is_sand(w, tile));
    }

    fn around(ways: &Ways, mover: usize, anchor: i32, reach: i32) -> Near {
        let (w, h) = (ways.width, ways.height);
        let (x0, z0) = (anchor % w, anchor / w);
        let (left, right, top, bottom) = ((x0 - reach).max(0), (x0 + reach).min(w - 1), (z0 - reach).max(0), (z0 + reach).min(h - 1));
        let mut near = Near { tiles: Vec::with_capacity(((right - left + 1) * (bottom - top + 1)) as usize), has: vec![false; (w * h) as usize] };
        near.tiles.push(anchor);
        near.has[anchor as usize] = true;
        let mut head = 0;
        while head < near.tiles.len() {
            let tile = near.tiles[head];
            head += 1;
            let (x, z, open) = (tile % w, tile / w, ways.passes(mover, tile));
            for (goes, next) in [(open & 2 != 0 && x < right, tile + 1), (open & 1 != 0 && x > left, tile - 1), (open & 8 != 0 && z < bottom, tile + w), (open & 4 != 0 && z > top, tile - w)] {
                if !goes || near.has[next as usize] { continue; }
                near.has[next as usize] = true;
                near.tiles.push(next);
            }
        }
        near
    }
}

/// The places given so far, by squares as wide as two of the largest bodies can come near to each other
#[derive(Default)]
struct Taken { squares: HashMap<(i32, i32), Vec<(f64, f64, f64)>>, widest: f64 }

impl Taken {
    const SQUARE: f64 = 8.0;
    fn square(v: f64) -> i32 { (v / Taken::SQUARE).floor() as i32 }

    fn add(&mut self, x: f64, z: f64, radius: f64) {
        if radius > self.widest { self.widest = radius; }
        self.squares.entry((Taken::square(x), Taken::square(z))).or_default().push((x, z, radius));
    }

    fn is_near(&self, x: f64, z: f64, radius: f64) -> bool {
        let reach = self.widest + radius + ELBOWS + 0.01;
        for sz in Taken::square(z - reach)..=Taken::square(z + reach) {
            for sx in Taken::square(x - reach)..=Taken::square(x + reach) {
                let Some(square) = self.squares.get(&(sx, sz)) else { continue };
                if square.iter().any(|&(tx, tz, other)| hypot(tx - x, tz - z) < other + radius + ELBOWS) { return true; }
            }
        }
        false
    }
}
