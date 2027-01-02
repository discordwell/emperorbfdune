//! The ground as units see it: what is passable, how wide it is there, what is connected, and the ways to a goal.
//! src/simulation/Navigation.ts in Rust, with the same answers to the last digit. Everything is counted in tiles.
use crate::simd::near_ones;
use crate::world::{World, TILES};
use core::cell::RefCell;
use core::ops::Range;
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;

/// Who drives where: `Terrain` in rules.txt
pub const INFANTRY: usize = 0;
pub const VEHICLE: usize = 1;
pub const HOVERER: usize = 2;
const MOVERS: usize = 3;

/// What a tile is to a mover: from OPEN on, how far it is to the next wall
pub const WALL: u8 = 0;
pub const OPEN: u8 = 1;
const WIDEST: i32 = OPEN as i32 + 3;

pub const TILE: f64 = 2.0;
const NEVER: u16 = 65535;
const CHUNK: i32 = 8;
/// Separate pieces of ground within one chunk
const PIECES: usize = 16;
const NEIGHBOURS: usize = 12;
const BUCKETS: usize = 64;
const GRAIN_BITS: i32 = 5;
const GRAIN: i32 = 1 << GRAIN_BITS;
const MAX_FIELDS: usize = 64;
/// Kept at once, for all movers together
const MAX_ROUTES: usize = 512;
const MAX_ROADS: usize = 32;
/// What a stretch of the group's road costs its members against any other: who stands aside or has another ground joins it, unless
/// that is twice as far.
const TOGETHER: f64 = 0.5;
const NOBODY: u16 = u16::MAX;
/// Tiles of a chunk
const BLOCK: usize = (CHUNK * CHUNK) as usize;
/// Of simulation/BuildingGrid.ts
const DECK: u8 = 2;
const SOLID: u8 = 3;
/// Nobody has asked yet for the open tile nearest to this one
const UNKNOWN: i32 = -2;

/// Cost of a tile per mover and width (straight on; +8 across): vehicles keep away from walls where they can.
const PRICES: [[u16; 16]; MOVERS] = {
    const MEN: [u16; 16] = [0, 12, 10, 10, 10, 0, 0, 0, 0, 17, 14, 14, 14, 0, 0, 0];
    const VEHICLES: [u16; 16] = [0, 19, 12, 10, 10, 0, 0, 0, 0, 27, 17, 14, 14, 0, 0, 0];
    [MEN, VEHICLES, VEHICLES]
};

/// What follows from the ground and its buildings for one kind of mover
struct Chart {
    /// WALL, or OPEN and wider
    cells: Box<[u8; TILES]>,
    node_of: Vec<i32>,
    pieces: Vec<u8>,
    node_x: Vec<f32>,
    node_z: Vec<f32>,
    links: Vec<u16>,
    link_count: Vec<u8>,
    lands: Vec<i32>,
    graph: Rc<Graph>,
    /// Where one can go from a tile, a bit for each of `STEPS`
    passes: Box<[u8; TILES]>,
    /// The open tile nearest to each tile, where somebody has asked already
    nearest: Vec<i32>,
}

/// Left, right, up and down, and across where both tiles beside it are open
const STEPS: [(i32, i32); 8] = [(-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (1, -1), (-1, 1), (1, 1)];

/// The pieces of ground that there are, numbered one after the other, and how far it is from one to the next
#[derive(Default)]
struct Graph { number_of: Vec<u16>, node_of: Vec<u16>, first: Vec<u32>, to: Vec<u16>, far: Vec<f64> }

/// The tiles of a building, the open ones right beside it, and one that stands for the whole building
struct Beside { id: i32, body: Vec<i32>, goal: i32, around: Vec<i32> }

/// The way that a whole group takes, whatever each of them drives on and wherever he stands
pub struct Road {
    /// Two roads are the same when they have the same number.
    number: i32,
    mover: usize,
    goal: i32,
    /// One tile in every chunk on the way
    tiles: Vec<i32>,
    /// The pieces of ground on it for each kind of mover, and the `version` of the ground for which that is right
    pieces: RefCell<[(i32, Rc<Vec<bool>>); MOVERS]>,
}
pub type Common = Option<Rc<Road>>;
fn number_of(road: &Common) -> i32 { road.as_ref().map_or(0, |road| road.number) }
impl Road {
    fn new(number: i32, mover: usize, goal: i32, tiles: Vec<i32>) -> Road { Road { number, mover, goal, tiles, pieces: RefCell::new(core::array::from_fn(|_| (-1, Rc::default()))) } }
}

/// Ways from everywhere (that somebody asked for) to one goal, for one kind of mover
pub struct Field {
    pub mover: usize,
    pub goal: i32,
    /// All who go by it keep to this road where they can.
    road: Common,
    /// The connected ground that the ways lie in
    pub land: i32,
    /// Cost to the goal per tile, 10 for a tile straight on, by chunk: none where nobody asked yet, and that is most of the map.
    cost: Vec<Option<Box<Block>>>,
    /// Pieces of ground from which somebody has asked already, a bit for each
    asked: Vec<u64>,
    /// Those of them whose rough way is not worked out yet, the piece with the goal, and the ground and the pieces of the road as they
    /// were then: that can wait as long as the field does, until its turn in the queue.
    waiting: Vec<(u16, u16, Rc<Graph>, OnRoad)>,
    is_new: bool,
    /// Per chunk: 0 not asked for, 1 asked for, 2 worked out
    band: Vec<u8>,
    sources: Vec<i32>,
    outdated: bool,
    queued: bool,
    pub last_use: i32,
    /// Another goal, another number: whoever remembers a field by its place has to compare it.
    pub serial: i32,
}

type Block = [u16; BLOCK];

/// By the number of a piece of ground in its graph: does the group's road lead over it?
type OnRoad = Option<Rc<Vec<bool>>>;

/// Rough ways to one piece of ground from all others, worked out as far as somebody has asked; on the ground as it was when they were begun
struct Route { graph: Rc<Graph>, on_road: OnRoad, dist: Vec<f32>, next: Vec<u16>, settled: Vec<bool>, heap: Vec<(f32, u16)> }

struct KnownRoute { mover: usize, goal: u16, road: i32, last_use: u32, route: Rc<RefCell<Route>> }

impl Route {
    fn new(graph: &Rc<Graph>, goal: u16, on_road: OnRoad) -> Route {
        let (count, goal) = (graph.node_of.len(), graph.number_of[goal as usize]);
        let mut route = Route { graph: graph.clone(), on_road, dist: vec![f32::INFINITY; count], next: vec![NOBODY; count], settled: vec![false; count], heap: vec![] };
        route.dist[goal as usize] = 0.0;
        push(&mut route.heap, goal, 0.0);
        route
    }

    /// Goes on until the way from this piece is known, and gives back its number.
    fn reach(&mut self, from: u16) -> usize { self.go_on(from, f64::INFINITY) }

    /// Infinite when there is no way, or none as short as `most`: then the search ends there. Whoever asks whether an enemy is worth a detour asks about
    /// another place each time.
    fn length_from(&mut self, from: u16, most: f64) -> f64 {
        let n = self.go_on(from, most);
        if self.settled[n] { self.dist[n] as f64 } else { f64::INFINITY }
    }

    fn go_on(&mut self, from: u16, most: f64) -> usize {
        let Route { graph, on_road, dist, next, settled, heap } = self;
        let Graph { number_of, first, to, far, .. } = &**graph;
        let from = number_of[from as usize] as usize;
        // What is settled does not change any more, so the rest can wait until somebody asks for it.
        while !settled[from] && heap.first().is_some_and(|&(key, _)| key as f64 <= most) {
            let Some((key, node)) = pop(heap) else { break };
            let n = node as usize;
            if key > dist[n] { continue; }
            settled[n] = true;
            for link in first[n] as usize..first[n + 1] as usize {
                let other = to[link];
                let is_common = on_road.as_ref().is_some_and(|on_road| on_road[n] && on_road[other as usize]);
                let there = key as f64 + far[link] * if is_common { TOGETHER } else { 1.0 };
                if there >= dist[other as usize] as f64 - 1e-4 { continue; }
                dist[other as usize] = there as f32;
                next[other as usize] = node;
                push(heap, other, there);
            }
        }
        from
    }
}

pub struct Ways {
    pub width: i32,
    pub height: i32,
    /// Grows whenever ground opens or closes.
    pub version: i32,
    /// Without dust bowls on the map, hoverers go where all vehicles go.
    pub has_dunes: bool,
    seen_buildings: i32,
    chunks_x: i32,
    chunks_z: i32,
    solid: Box<[u8; TILES]>,
    charts: [Chart; MOVERS],
    nearest_on: HashMap<u64, i32>,
    beside: [Vec<Beside>; MOVERS],
    /// `route_of` finds those without a road (+ 1) by the number of their goal.
    routes: Vec<KnownRoute>,
    route_of: [Vec<u16>; MOVERS],
    clock: u32,
    /// The last one that was taken stands at the end.
    roads: Vec<Rc<Road>>,
    road_count: i32,
    /// By the number of a group: the road that it takes
    pub group_roads: Vec<Common>,

    /// All fields that there ever were, by their place; those in use are in `fields`, in the order in which they came.
    slots: Vec<Field>,
    fields: Vec<usize>,
    /// Their goals, in the same order
    goals: Rows,
    spare: Vec<usize>,
    found: Vec<u32>,
    queue: VecDeque<usize>,
    job: Option<usize>,
    /// The job works everything out again, while others still follow the old costs.
    job_is_anew: bool,
    /// The costs of the chunks that the job works on. All others are 0 here, so no way ever leads out of these chunks.
    desk: Vec<u16>,
    desk_chunks: Vec<u16>,
    /// Goals of the job in other chunks
    stray_goals: Vec<i32>,
    serial: i32,
    /// Tiles to go on from by cost modulo BUCKETS, the last one first, as `tile, cost`
    buckets: Vec<Vec<(u16, u16)>>,
    waiting: usize,
    bucket_at: u32,
    /// Starting tiles whose cost lies too far ahead for the buckets, cheapest last, as `cost, tile`
    offered: Vec<(u16, u16)>,

    stack: Vec<i32>,
    /// Steps to other tiles in the order of their distance, and that distance
    rings: Vec<(i32, i32, f32)>,
    image: Vec<u8>,
}

/// Places of something in rows, for `near_ones` of simd.rs
#[derive(Default)]
struct Rows { x: Vec<f32>, z: Vec<f32> }

impl Field {
    fn new(chunks: usize) -> Field {
        Field { mover: INFANTRY, goal: -1, road: None, land: -1, cost: vec![None; chunks], asked: vec![0; chunks * PIECES / 64 + 1], waiting: vec![], is_new: false, band: vec![0; chunks], sources: vec![], outdated: true, queued: false, last_use: 0, serial: 0 }
    }
    /// False when somebody has asked for that chunk already
    fn want(&mut self, chunk: usize) -> bool { let is_new = self.band[chunk] == 0; if is_new { self.band[chunk] = 1; } is_new }
}

#[inline(always)]
fn cost_in(block: &Option<Box<Block>>, x: i32, z: i32) -> u16 { block.as_ref().map_or(NEVER, |block| block[((z & 7) * 8 + (x & 7)) as usize]) }

/// Tells for each row of a chunk where it lies in a map of tiles, and where in a block.
fn each_row(w: i32, h: i32, chunks_x: i32, chunk: usize, mut tell: impl FnMut(Range<usize>, usize)) {
    let (x0, z0) = (chunk as i32 % chunks_x * CHUNK, chunk as i32 / chunks_x * CHUNK);
    for z in z0..h.min(z0 + CHUNK) { tell((z * w + x0) as usize..(z * w + w.min(x0 + CHUNK)) as usize, ((z - z0) * CHUNK) as usize); }
}
fn lay_out(desk: &mut [u16], w: i32, h: i32, chunks_x: i32, chunk: usize, block: Option<&Block>) {
    each_row(w, h, chunks_x, chunk, |row, from| match block {
        Some(block) => { let wide = row.len(); desk[row].copy_from_slice(&block[from..from + wide]); }
        None => desk[row].fill(NEVER),
    });
}
fn take_up(desk: &[u16], w: i32, h: i32, chunks_x: i32, chunk: usize, block: &mut Block) {
    each_row(w, h, chunks_x, chunk, |row, from| block[from..from + row.len()].copy_from_slice(&desk[row]));
}

fn boxed() -> Box<[u8; TILES]> { vec![0u8; TILES].into_boxed_slice().try_into().unwrap() }

#[inline(always)]
fn square(x: f64) -> f64 { x * x }
/// `x || 1`
#[inline(always)]
pub fn or(x: f64, other: f64) -> f64 { if x == 0.0 || x.is_nan() { other } else { x } }

impl Chart {
    fn new() -> Chart {
        Chart { cells: boxed(), node_of: vec![], pieces: vec![], node_x: vec![], node_z: vec![], links: vec![], link_count: vec![], lands: vec![], graph: Rc::default(), passes: boxed(), nearest: vec![] }
    }
    #[inline(always)]
    fn is_open(&self, tile: i32) -> bool { self.cells[tile as usize & (TILES - 1)] >= OPEN }
    #[inline(always)]
    fn land_of(&self, tile: i32) -> i32 {
        let node = if tile < 0 { -1 } else { self.node_of[tile as usize] };
        if node < 0 { -1 } else { self.lands[node as usize] }
    }
}

impl Chart {
    fn count_nodes(&self) -> Graph {
        let nodes: Vec<u16> = self.pieces.iter().enumerate().flat_map(|(chunk, &count)| (0..count as usize).map(move |k| (chunk * PIECES + k) as u16)).collect();
        let mut graph = Graph { number_of: vec![NOBODY; self.lands.len()], first: vec![0], ..Graph::default() };
        for (number, &node) in nodes.iter().enumerate() { graph.number_of[node as usize] = number as u16; }
        for &node in &nodes {
            let n = node as usize;
            for &other in &self.links[n * NEIGHBOURS..n * NEIGHBOURS + self.link_count[n] as usize] {
                let o = other as usize;
                graph.to.push(graph.number_of[o]);
                graph.far.push((square(self.node_x[n] as f64 - self.node_x[o] as f64) + square(self.node_z[n] as f64 - self.node_z[o] as f64)).sqrt());
            }
            graph.first.push(graph.to.len() as u32);
        }
        graph.node_of = nodes;
        graph
    }
}

impl Default for Ways { fn default() -> Ways { Ways::new() } }

impl Ways {
    pub fn new() -> Ways {
        let mut rings = vec![];
        for z in -24i32..=24 { for x in -24i32..=24 { if x * x + z * z <= 24 * 24 { rings.push((x, z, ((x * x + z * z) as f64).sqrt() as f32)); } } }
        rings.sort_by_key(|&(x, z, _)| (x * x + z * z, z, x));
        Ways {
            width: 0, height: 0, version: 0, has_dunes: false, seen_buildings: -1, chunks_x: 0, chunks_z: 0, solid: boxed(),
            charts: [Chart::new(), Chart::new(), Chart::new()], nearest_on: HashMap::new(), beside: [vec![], vec![], vec![]], routes: vec![], route_of: [vec![], vec![], vec![]], clock: 0,
            roads: vec![], road_count: 0, group_roads: vec![],
            slots: vec![], fields: vec![], goals: Rows::default(), spare: vec![], found: vec![], queue: VecDeque::new(), job: None, job_is_anew: false, desk: vec![], desk_chunks: vec![], stray_goals: vec![], serial: 0,
            buckets: vec![vec![]; BUCKETS], waiting: 0, bucket_at: 0, offered: vec![], stack: vec![], rings, image: vec![],
        }
    }

    pub fn cells(&self, mover: usize) -> *const u8 { self.charts[mover].cells.as_ptr() }
    pub fn has_job(&self) -> bool { self.job.is_some() }

    // --- Ground that changes ---

    /// Another map: `map_width`, `map_height`, `ground` and the grid of buildings are in the world already.
    pub fn open(&mut self, w: &World) {
        (self.width, self.height) = (w.map_width[0], w.map_height[0]);
        self.chunks_x = (self.width + CHUNK - 1) / CHUNK;
        self.chunks_z = (self.height + CHUNK - 1) / CHUNK;
        self.slots.clear();
        self.fields.clear();
        self.goals = Rows::default();
        self.spare.clear();
        self.roads.clear();
        self.queue.clear();
        self.job = None;
        self.clear_buckets();
        let n = self.tiles();
        self.desk = vec![0; n];
        self.desk_chunks.clear();
        for i in 0..n { self.solid[i] = (w.grid_cells[i] == SOLID) as u8; }
        self.seen_buildings = w.grid_version[0];
        self.empty_maps();
        self.has_dunes = w.ground[..n].iter().any(|bits| bits >> (1 + HOVERER) & 1 != 0 && bits >> (1 + VEHICLE) & 1 == 0);
        self.rebuild(w, 0, 0, self.width - 1, self.height - 1);
    }

    /// Take over new and lost buildings. Cheap when nothing changed.
    pub fn refresh(&mut self, w: &World) {
        if self.seen_buildings == w.grid_version[0] { return; }
        self.seen_buildings = w.grid_version[0];
        let (mut x0, mut z0, mut x1, mut z1) = (self.width, self.height, -1, -1);
        for i in 0..self.tiles() {
            let solid = (w.grid_cells[i] == SOLID) as u8;
            if solid == self.solid[i] { continue; }
            self.solid[i] = solid;
            let (x, z) = (i as i32 % self.width, i as i32 / self.width);
            x0 = x0.min(x);
            x1 = x1.max(x);
            z0 = z0.min(z);
            z1 = z1.max(z);
        }
        if x1 >= 0 { self.rebuild(w, x0, z0, x1, z1); }
    }

    fn tiles(&self) -> usize { (self.width * self.height) as usize }

    fn empty_maps(&mut self) {
        let (n, chunks) = (self.tiles(), (self.chunks_x * self.chunks_z) as usize);
        let nodes = chunks * PIECES;
        for chart in &mut self.charts {
            chart.cells.fill(WALL);
            chart.node_of = vec![-1; n];
            chart.pieces = vec![0; chunks];
            chart.node_x = vec![0.0; nodes];
            chart.node_z = vec![0.0; nodes];
            chart.links = vec![0; nodes * NEIGHBOURS];
            chart.link_count = vec![0; nodes];
            chart.lands = vec![-1; nodes];
            chart.nearest = vec![UNKNOWN; n];
        }
        self.forget_routes();
        self.nearest_on.clear();
    }

    fn forget_routes(&mut self) {
        self.routes.clear();
        for known in &mut self.route_of { known.clear(); }
    }

    /// After loading: everything that follows from the ground and its buildings
    pub fn map_out(&mut self, w: &World) {
        if self.width == 0 { return; }
        self.empty_maps();
        self.chart(w, 0, 0, self.chunks_x - 1, self.chunks_z - 1);
    }

    /// Work out again what depends on the tiles of a rectangle.
    fn rebuild(&mut self, w: &World, x0: i32, z0: i32, x1: i32, z1: i32) {
        let (cx0, cx1) = (((x0 - WIDEST).div_euclid(CHUNK)).max(0), ((x1 + WIDEST) / CHUNK).min(self.chunks_x - 1));
        let (cz0, cz1) = (((z0 - WIDEST).div_euclid(CHUNK)).max(0), ((z1 + WIDEST) / CHUNK).min(self.chunks_z - 1));
        // Whether the change touches these has to be known. Those that are outdated anyway can go on waiting.
        for k in 0..self.queue.len() { if !self.slots[self.queue[k]].outdated { self.find_waiting(self.queue[k]); } }
        self.version += 1;
        self.forget_routes();
        self.nearest_on.clear();
        for chart in &mut self.charts { chart.nearest.fill(UNKNOWN); }
        for known in &mut self.beside { known.clear(); }
        self.chart(w, cx0, cz0, cx1, cz1);
        for k in 0..self.fields.len() {
            let slot = self.fields[k];
            let field = &self.slots[slot];
            let touched = !self.charts[field.mover].is_open(field.goal) || field.sources[0] != field.goal
                || (cz0..=cz1).any(|cz| (cx0..=cx1).any(|cx| field.band[(cz * self.chunks_x + cx) as usize] != 0));
            let land = self.land_of_sources(w, slot);
            let field = &mut self.slots[slot];
            if land < 0 { field.goal = -1; field.serial = 0; field.waiting.clear(); continue; }
            field.land = land;
            if touched {
                field.outdated = true;
                self.enqueue(slot);
            }
        }
        let Ways { slots, fields, spare, queue, .. } = self;
        queue.retain(|&slot| slots[slot].goal >= 0);
        fields.retain(|&slot| { let stays = slots[slot].goal >= 0; if !stays { spare.push(slot); } stays });
        self.list_goals();
        if self.job.is_some_and(|job| self.slots[job].goal < 0) { self.job = None; self.clear_desk(); self.clear_buckets(); }
    }

    fn list_goals(&mut self) {
        self.goals = Rows::default();
        for k in 0..self.fields.len() { self.note_goal(k); }
    }

    /// Writes the goal of a field into its place in the row, or at the end.
    fn note_goal(&mut self, k: usize) {
        let goal = self.slots[self.fields[k]].goal;
        let (x, z) = ((goal % self.width) as f32, (goal / self.width) as f32);
        if k == self.goals.x.len() { self.goals.x.push(x); self.goals.z.push(z); } else { self.goals.x[k] = x; self.goals.z[k] = z; }
    }

    /// For a rectangle of chunks: how wide the ground is, its pieces, and what is connected
    fn chart(&mut self, w: &World, cx0: i32, cz0: i32, cx1: i32, cz1: i32) {
        for mover in 0..MOVERS {
            self.measure(w, mover, cx0 * CHUNK, cz0 * CHUNK, self.width.min((cx1 + 1) * CHUNK), self.height.min((cz1 + 1) * CHUNK));
            self.find_passes(mover, cx0 * CHUNK - 1, cz0 * CHUNK - 1, (cx1 + 1) * CHUNK + 1, (cz1 + 1) * CHUNK + 1);
            for cz in cz0..=cz1 { for cx in cx0..=cx1 { self.split_chunk(mover, cx, cz); } }
            for cz in (cz0 - 1).max(0)..=(cz1 + 1).min(self.chunks_z - 1) {
                for cx in (cx0 - 1).max(0)..=(cx1 + 1).min(self.chunks_x - 1) { self.link_chunk(mover, cx, cz); }
            }
            self.name_lands(mover);
            self.charts[mover].graph = Rc::new(self.charts[mover].count_nodes());
        }
    }

    fn find_passes(&mut self, mover: usize, x0: i32, z0: i32, x1: i32, z1: i32) {
        let (w, h) = (self.width, self.height);
        let Chart { cells, passes, .. } = &mut self.charts[mover];
        let is_open = |x: i32, z: i32| x >= 0 && z >= 0 && x < w && z < h && cells[(z * w + x) as usize] >= OPEN;
        for z in z0.max(0)..z1.min(h) {
            for x in x0.max(0)..x1.min(w) {
                let bits = STEPS.iter().enumerate().filter(|&(_, &(dx, dz))| is_open(x + dx, z + dz) && is_open(x + dx, z) | (dx == 0) && is_open(x, z + dz) | (dz == 0));
                passes[(z * w + x) as usize] = bits.fold(0, |all, (bit, _)| all | 1 << bit);
            }
        }
    }

    /// How wide is the ground? Chebyshev distance to the next wall, counted up to WIDEST.
    fn measure(&mut self, world: &World, mover: usize, x0: i32, z0: i32, x1: i32, z1: i32) {
        let (w, h, bit) = (self.width, self.height, 1u8 << (1 + mover));
        let (ax, az, bx, bz) = ((x0 - WIDEST).max(0), (z0 - WIDEST).max(0), w.min(x1 + WIDEST), h.min(z1 + WIDEST));
        let mw = bx - ax;
        let Ways { stack: d, solid, charts, .. } = self;
        d.clear();
        d.resize((mw * (bz - az)) as usize, 0);
        let free = |x: i32, z: i32| x >= 0 && z >= 0 && x < w && z < h && { let i = (z * w + x) as usize; world.ground[i] & bit != 0 && solid[i] == 0 };
        let at = |d: &[i32], x: i32, z: i32| if x < 0 || z < 0 || x >= w || z >= h { 0 }
            else if x < ax || z < az || x >= bx || z >= bz { WIDEST } else { d[((z - az) * mw + x - ax) as usize] };
        for z in az..bz {
            for x in ax..bx {
                let wide = if free(x, z) { WIDEST.min(1 + at(d, x - 1, z).min(at(d, x - 1, z - 1)).min(at(d, x, z - 1)).min(at(d, x + 1, z - 1))) } else { 0 };
                d[((z - az) * mw + x - ax) as usize] = wide;
            }
        }
        for z in (az..bz).rev() {
            for x in (ax..bx).rev() {
                let i = ((z - az) * mw + x - ax) as usize;
                if d[i] > 0 { d[i] = d[i].min(1 + at(d, x + 1, z).min(at(d, x + 1, z + 1)).min(at(d, x, z + 1)).min(at(d, x - 1, z + 1))); }
            }
        }
        for z in z0..z1 {
            for x in x0..x1 {
                let mut cell = d[((z - az) * mw + x - ax) as usize] as u8;
                // Gaps of one tile are walls to all but men
                if cell == OPEN && mover != INFANTRY {
                    let (l, r, u, b) = (free(x - 1, z), free(x + 1, z), free(x, z - 1), free(x, z + 1));
                    let roomy = (l && u && free(x - 1, z - 1)) || (r && u && free(x + 1, z - 1)) || (l && b && free(x - 1, z + 1)) || (r && b && free(x + 1, z + 1));
                    if !roomy { cell = WALL; }
                }
                charts[mover].cells[(z * w + x) as usize] = cell;
            }
        }
    }

    fn split_chunk(&mut self, mover: usize, cx: i32, cz: i32) {
        let w = self.width;
        let chunk = (cz * self.chunks_x + cx) as usize;
        let (x0, z0) = (cx * CHUNK, cz * CHUNK);
        let (x1, z1) = (w.min(x0 + CHUNK), self.height.min(z0 + CHUNK));
        let Ways { stack, charts, .. } = self;
        let Chart { cells, node_of, node_x, node_z, pieces, .. } = &mut charts[mover];
        for z in z0..z1 { node_of[(z * w + x0) as usize..(z * w + x1) as usize].fill(-1); }
        let mut count = 0;
        'all: for z in z0..z1 {
            for x in x0..x1 {
                if count >= PIECES { break 'all; }
                let start = z * w + x;
                if cells[start as usize] < OPEN || node_of[start as usize] >= 0 { continue; }
                let node = chunk * PIECES + count;
                count += 1;
                let (mut sum_x, mut sum_z, mut tiles) = (0i32, 0i32, 0i32);
                stack.clear();
                stack.push(start);
                node_of[start as usize] = node as i32;
                while let Some(i) = stack.pop() {
                    let (ix, iz) = (i % w, i / w);
                    sum_x += ix;
                    sum_z += iz;
                    tiles += 1;
                    for (inside, j) in [(ix > x0, i - 1), (ix < x1 - 1, i + 1), (iz > z0, i - w), (iz < z1 - 1, i + w)] {
                        if inside && cells[j as usize] >= OPEN && node_of[j as usize] < 0 { node_of[j as usize] = node as i32; stack.push(j); }
                    }
                }
                node_x[node] = ((sum_x as f64 / tiles as f64 + 0.5) * TILE) as f32;
                node_z[node] = ((sum_z as f64 / tiles as f64 + 0.5) * TILE) as f32;
            }
        }
        pieces[chunk] = count as u8;
    }

    fn link_chunk(&mut self, mover: usize, cx: i32, cz: i32) {
        let (w, h) = (self.width, self.height);
        let Chart { node_of, links, link_count, .. } = &mut self.charts[mover];
        let chunk = (cz * self.chunks_x + cx) as usize;
        link_count[chunk * PIECES..(chunk + 1) * PIECES].fill(0);
        let mut link = |from: i32, to: i32| {
            let (a, b) = (node_of[from as usize], node_of[to as usize]);
            if a < 0 || b < 0 { return; }
            let (a, b) = (a as usize, b as u16);
            let n = link_count[a] as usize;
            if links[a * NEIGHBOURS..a * NEIGHBOURS + n].contains(&b) || n >= NEIGHBOURS { return; }
            links[a * NEIGHBOURS + n] = b;
            link_count[a] = n as u8 + 1;
        };
        let (x0, z0) = (cx * CHUNK, cz * CHUNK);
        let (x1, z1) = (w.min(x0 + CHUNK), h.min(z0 + CHUNK));
        for z in z0..z1 {
            if x0 > 0 { link(z * w + x0, z * w + x0 - 1); }
            if x1 < w { link(z * w + x1 - 1, z * w + x1); }
        }
        for x in x0..x1 {
            if z0 > 0 { link(z0 * w + x, (z0 - 1) * w + x); }
            if z1 < h { link((z1 - 1) * w + x, z1 * w + x); }
        }
    }

    fn name_lands(&mut self, mover: usize) {
        let Ways { stack, charts, .. } = self;
        let Chart { lands, links, link_count, pieces, .. } = &mut charts[mover];
        lands.fill(-1);
        for (chunk, &count) in pieces.iter().enumerate() {
            for start in chunk * PIECES..chunk * PIECES + count as usize {
                if lands[start] >= 0 { continue; }
                stack.clear();
                stack.push(start as i32);
                lands[start] = start as i32;
                while let Some(node) = stack.pop() {
                    let first = node as usize * NEIGHBOURS;
                    for &other in &links[first..first + link_count[node as usize] as usize] {
                        if lands[other as usize] < 0 { lands[other as usize] = start as i32; stack.push(other as i32); }
                    }
                }
            }
        }
    }

    // --- Questions about places ---

    /// -1 outside the map
    #[inline(always)]
    pub fn tile_at(&self, x: f64, z: f64) -> i32 {
        if !(x >= 0.0 && z >= 0.0) { return -1; }
        let (tx, tz) = ((x / TILE) as i32, (z / TILE) as i32);
        if tx >= self.width || tz >= self.height { -1 } else { tz * self.width + tx }
    }

    #[inline(always)]
    pub fn cell(&self, mover: usize, tile: i32) -> u8 { self.charts[mover].cells[tile as usize & (TILES - 1)] }

    /// Where one can go from a tile: a bit each for left, right, up and down, and four more for across
    #[inline(always)]
    pub fn passes(&self, mover: usize, tile: i32) -> u8 { self.charts[mover].passes[tile as usize & (TILES - 1)] }

    #[inline(always)]
    pub fn cell_at(&self, mover: usize, x: f64, z: f64) -> u8 {
        let tile = self.tile_at(x, z);
        if tile < 0 { WALL } else { self.cell(mover, tile) }
    }

    /// How far from a place, in world units, every tile is open. The width of a tile says how far the next wall is, up to
    /// WIDEST; next to walls there are gaps of one tile that are closed to all but men.
    #[inline(always)]
    pub fn open_around(&self, mover: usize, x: f64, z: f64) -> f64 { (self.cell_at(mover, x, z) as f64 - if mover == INFANTRY { 1.0 } else { 2.0 }) * TILE - 0.01 }

    /// A deck or pad of a building, where aircraft land
    pub fn is_deck(&self, w: &World, x: f64, z: f64) -> bool { let tile = self.tile_at(x, z); tile >= 0 && w.grid_cells[tile as usize] == DECK }

    /// The connected ground a tile belongs to, -1 for none
    #[inline(always)]
    pub fn land_of(&self, mover: usize, tile: i32) -> i32 { self.charts[mover].land_of(tile) }

    pub fn x_of(&self, tile: i32) -> f64 { ((tile % self.width) as f64 + 0.5) * TILE }
    pub fn z_of(&self, tile: i32) -> f64 { ((tile / self.width) as f64 + 0.5) * TILE }

    /// The open tile nearest to a place, on one land unless that is -1; -1 if there is none within reach
    pub fn nearest_open(&mut self, mover: usize, x: f64, z: f64, land: i32) -> i32 {
        let (tx, tz) = self.inside(x, z);
        let chart = &self.charts[mover];
        let tile = tz * self.width + tx;
        if chart.is_open(tile) && (land < 0 || chart.land_of(tile) == land) { return tile; }
        if land < 0 {
            if chart.nearest[tile as usize] == UNKNOWN { self.charts[mover].nearest[tile as usize] = self.search(mover, tx, tz, land, None); }
            return self.charts[mover].nearest[tile as usize];
        }
        let key = (tile as u64 * MOVERS as u64 + mover as u64) << 16 | land as u64;
        if let Some(&known) = self.nearest_on.get(&key) { return known; }
        let best = self.search(mover, tx, tz, land, None);
        self.nearest_on.insert(key, best);
        best
    }

    /// The way there counts a little too: rather on this side than behind it.
    pub fn nearest_open_towards(&mut self, mover: usize, x: f64, z: f64, land: i32, from_x: f64, from_z: f64) -> i32 {
        if from_x == x && from_z == z { return self.nearest_open(mover, x, z, land); }
        let (tx, tz) = self.inside(x, z);
        let chart = &self.charts[mover];
        let tile = tz * self.width + tx;
        if chart.is_open(tile) && (land < 0 || chart.land_of(tile) == land) { return tile; }
        self.search(mover, tx, tz, land, Some((from_x / TILE, from_z / TILE)))
    }

    fn inside(&self, x: f64, z: f64) -> (i32, i32) { (((x / TILE).floor() as i32).clamp(0, self.width - 1), ((z / TILE).floor() as i32).clamp(0, self.height - 1)) }

    fn search(&self, mover: usize, tx: i32, tz: i32, land: i32, towards: Option<(f64, f64)>) -> i32 {
        let (w, h, chart) = (self.width, self.height, &self.charts[mover]);
        let good = |tile: i32| chart.is_open(tile) && (land < 0 || chart.land_of(tile) == land);
        let detour = |px: i32, pz: i32| match towards {
            Some((x, z)) => 0.35 * (square(px as f64 + 0.5 - x) + square(pz as f64 + 0.5 - z)).sqrt(),
            None => 0.0,
        };
        let (mut best, mut best_score, mut limit) = (-1, f64::INFINITY, f64::INFINITY);
        for &(dx, dz, far) in &self.rings {
            let far = far as f64;
            if far > limit { break; }
            let (px, pz) = (tx + dx, tz + dz);
            if px < 0 || pz < 0 || px >= w || pz >= h || !good(pz * w + px) { continue; }
            let score = far + detour(px, pz);
            if score >= best_score { continue; }
            if best < 0 { limit = if towards.is_some() { far * 1.5 + 2.0 } else { far }; }
            best = pz * w + px;
            best_score = score;
        }
        if best < 0 && land >= 0 {
            for i in 0..w * h {
                if !good(i) { continue; }
                let (px, pz) = (i % w, i / w);
                let score = (square((px - tx) as f64) + square((pz - tz) as f64)).sqrt() + detour(px, pz);
                if score < best_score { best_score = score; best = i; }
            }
        }
        best
    }

    /// The building that covers a tile, by its place in `beside`
    fn beside_building(&mut self, world: &World, mover: usize, tile: i32) -> usize {
        let (w, h) = (self.width, self.height);
        let Ways { solid, charts, beside, .. } = self;
        let id_at = |i: i32| if solid[i as usize] != 0 { world.grid_ids[i as usize] - 1 } else { -1 };
        let id = id_at(tile);
        let known = beside[mover].iter().position(|building| building.id == id);
        if let Some(known) = known { if beside[mover][known].body.contains(&tile) { return known; } }
        let (mut body, mut around) = (vec![tile], vec![]);
        let mut head = 0;
        while head < body.len() {
            let i = body[head];
            head += 1;
            let (x, z) = (i % w, i / w);
            for (nx, nz) in [(x + 1, z), (x - 1, z), (x, z + 1), (x, z - 1)] {
                if nx < 0 || nz < 0 || nx >= w || nz >= h { continue; }
                let j = nz * w + nx;
                if charts[mover].is_open(j) { if !around.contains(&j) { around.push(j); } }
                else if id_at(j) == id && !body.contains(&j) { body.push(j); }
            }
        }
        // In an order that does not tell from which side somebody asked first
        around.sort_unstable();
        let found = Beside { id, goal: *body.iter().min().unwrap(), body, around };
        match known {
            Some(known) => { beside[mover][known] = found; known }
            None => { beside[mover].push(found); beside[mover].len() - 1 }
        }
    }

    /// Can a unit that stands at one place get to another, or right beside it when a building stands there?
    pub fn can_reach(&mut self, w: &World, mover: usize, x0: f64, z0: f64, x1: f64, z1: f64) -> bool {
        let from = self.nearest_open(mover, x0, z0, -1);
        let (land, to) = (self.land_of(mover, from), self.tile_at(x1, z1));
        if land < 0 || to < 0 { return false; }
        if self.cell(mover, to) >= OPEN { return self.land_of(mover, to) == land; }
        if self.solid[to as usize] == 0 { return false; }
        let building = self.beside_building(w, mover, to);
        self.beside[mover][building].around.iter().any(|&tile| self.land_of(mover, tile) == land)
    }

    /// Length of the way in world units, about; infinite when there is none, or none as short as `most`
    #[allow(clippy::too_many_arguments)]
    pub fn travel_distance(&mut self, w: &World, mover: usize, x0: f64, z0: f64, x1: f64, z1: f64, most: f64) -> f64 {
        let straight = crate::math::hypot(x1 - x0, z1 - z0);
        let from = self.nearest_open(mover, x0, z0, -1);
        let land = self.land_of(mover, from);
        if land < 0 { return f64::INFINITY; }
        let mut to = self.tile_at(x1, z1);
        if to < 0 { return f64::INFINITY; }
        if self.cell(mover, to) < OPEN {
            let building = (self.solid[to as usize] != 0).then(|| self.beside_building(w, mover, to));
            let around = building.map_or(&[][..], |building| &self.beside[mover][building].around);
            to = if around.is_empty() { self.nearest_open(mover, x1, z1, -1) } else { around.iter().copied().find(|&tile| self.land_of(mover, tile) == land).unwrap_or(-1) };
        }
        if self.land_of(mover, to) != land { return f64::INFINITY; }
        if straight < 40.0 && self.clear(mover, x0, z0, self.x_of(to), self.z_of(to), OPEN) { return straight; }
        let (a, b) = (self.charts[mover].node_of[from as usize], self.charts[mover].node_of[to as usize]);
        let route = self.route_to(mover, b as u16, &None);
        let mut route = route.borrow_mut();
        let way = crate::math::max(straight, route.length_from(a as u16, most));
        if way > most { f64::INFINITY } else { way }
    }

    /// Is every tile on the straight line at least this wide?
    pub fn clear(&self, mover: usize, x0: f64, z0: f64, x1: f64, z1: f64, cell: u8) -> bool {
        // In 32nds of a tile
        const SCALE: f64 = GRAIN as f64 / TILE;
        let (ax, az, bx, bz) = (x0 * SCALE, z0 * SCALE, x1 * SCALE, z1 * SCALE);
        let (w, right, bottom) = (self.width, (self.width * GRAIN) as f64, (self.height * GRAIN) as f64);
        if !(ax >= 0.0 && az >= 0.0 && bx >= 0.0 && bz >= 0.0 && ax < right && bx < right && az < bottom && bz < bottom) { return false; }
        let (ax, az, bx, bz) = (ax as i32, az as i32, bx as i32, bz as i32);
        let cells = &self.charts[mover].cells;
        let (sx, sz) = (if bx > ax { 1 } else { -1 }, if bz > az { w } else { -w });
        let (dx, dz) = ((bx - ax).abs(), (bz - az).abs());
        let (step_x, step_z) = (GRAIN * dz, GRAIN * dx);
        let (left, above) = (ax % GRAIN, az % GRAIN);
        let mut next_x = (if sx > 0 { GRAIN - left } else { left + 1 }) * dz;
        let mut next_z = (if sz > 0 { GRAIN - above } else { above + 1 }) * dx;
        let mut tile = (az >> GRAIN_BITS) * w + (ax >> GRAIN_BITS);
        let mut cross_x = ((bx >> GRAIN_BITS) - (ax >> GRAIN_BITS)).abs();
        let mut cross_z = ((bz >> GRAIN_BITS) - (az >> GRAIN_BITS)).abs();
        while cells[tile as usize & (TILES - 1)] >= cell {
            if cross_x == 0 && cross_z == 0 { return true; }
            if cross_z == 0 || (cross_x > 0 && next_x < next_z) { tile += sx; next_x += step_x; cross_x -= 1; }
            else { tile += sz; next_z += step_z; cross_z -= 1; }
        }
        false
    }

    /// The same for a body: no wall within `room` on either side
    pub fn clear_for(&self, mover: usize, x0: f64, z0: f64, x1: f64, z1: f64, cell: u8, room: f64) -> bool {
        if !self.clear(mover, x0, z0, x1, z1, cell) { return false; }
        let (dx, dz) = (x1 - x0, z1 - z0);
        let far = or((dx * dx + dz * dz).sqrt(), 1.0);
        let (sx, sz) = (-dz / far * room, dx / far * room);
        // The first stretch does not count: who stands at a wall can still walk away from it.
        let first = if far < room { far } else { room };
        let (ax, az) = (x0 + dx / far * first, z0 + dz / far * first);
        self.clear(mover, ax + sx, az + sz, x1 + sx, z1 + sz, OPEN) && self.clear(mover, ax - sx, az - sz, x1 - sx, z1 - sz, OPEN)
    }

    // --- Rough ways from chunk to chunk ---

    /// For a group from its middle to a place. The next group that comes along the same way to the same place takes the same road.
    pub fn road_to(&mut self, w: &World, mover: usize, from_x: f64, from_z: f64, x: f64, z: f64) -> Common {
        let from = self.nearest_open(mover, from_x, from_z, -1);
        let land = self.land_of(mover, from);
        if land < 0 { return None; }
        let (goal, sources) = self.goal_of(w, mover, x, z, land)?;
        let wide = self.width;
        let is_near = |a: i32, b: i32, tiles: i32| (a % wide - b % wide).abs() <= tiles && (a / wide - b / wide).abs() <= tiles;
        let known = self.roads.iter().position(|road| road.mover == mover && is_near(road.goal, goal, 2) && road.tiles.iter().any(|&tile| is_near(tile, from, CHUNK)));
        let road = match known {
            Some(known) => self.roads.remove(known),
            None => {
                let (first, last) = (self.charts[mover].node_of[from as usize], self.charts[mover].node_of[sources[0] as usize]);
                let route = self.route_to(mover, last as u16, &None);
                let mut route = route.borrow_mut();
                let (mut at, mut tiles) = (route.reach(first as u16), vec![]);
                loop {
                    let node = route.graph.node_of[at] as usize;
                    tiles.push(self.tile_at(self.charts[mover].node_x[node] as f64, self.charts[mover].node_z[node] as f64));
                    if route.next[at] == NOBODY { break; }
                    at = route.next[at] as usize;
                }
                if self.roads.len() == MAX_ROADS { self.roads.remove(0); }
                self.road_count += 1;
                Rc::new(Road::new(self.road_count, mover, goal, tiles))
            }
        };
        self.roads.push(road.clone());
        Some(road)
    }

    /// The pieces of ground on a road, as this kind of mover sees them now
    fn on_road(&mut self, mover: usize, road: &Common) -> OnRoad {
        let road = road.as_ref()?;
        if road.pieces.borrow()[mover].0 != self.version {
            let mut on_road = vec![false; self.charts[mover].graph.node_of.len()];
            for &tile in &road.tiles {
                let open = self.nearest_open(mover, self.x_of(tile), self.z_of(tile), -1);
                let Chart { node_of, graph, .. } = &self.charts[mover];
                if open >= 0 && node_of[open as usize] >= 0 { on_road[graph.number_of[node_of[open as usize] as usize] as usize] = true; }
            }
            road.pieces.borrow_mut()[mover] = (self.version, Rc::new(on_road));
        }
        Some(road.pieces.borrow()[mover].1.clone())
    }

    fn route_to(&mut self, mover: usize, goal: u16, common: &Common) -> Rc<RefCell<Route>> {
        let (on_road, road) = (self.on_road(mover, common), number_of(common));
        let graph = &self.charts[mover].graph;
        let (route_of, number) = (&mut self.route_of[mover], graph.number_of[goal as usize]);
        self.clock += 1;
        route_of.resize(graph.node_of.len(), 0);
        let known = if road == 0 { (route_of[number as usize] as usize).checked_sub(1) } else { self.routes.iter().position(|route| route.road == road && route.goal == number && route.mover == mover) };
        if let Some(known) = known {
            self.routes[known].last_use = self.clock;
            return self.routes[known].route.clone();
        }
        let route = Rc::new(RefCell::new(Route::new(graph, goal, on_road)));
        let new = KnownRoute { mover, goal: number, road, last_use: self.clock, route: route.clone() };
        let at = if self.routes.len() < MAX_ROUTES { self.routes.push(new); self.routes.len() - 1 } else {
            let oldest = (0..MAX_ROUTES).min_by_key(|&i| self.routes[i].last_use).unwrap();
            let KnownRoute { mover, goal, road, .. } = core::mem::replace(&mut self.routes[oldest], new);
            if road == 0 { self.route_of[mover][goal as usize] = 0; }
            oldest
        };
        if road == 0 { self.route_of[mover][number as usize] = at as u16 + 1; }
        route
    }

    // --- Exact ways, shared by all who go to the same place ---

    pub fn field(&self, slot: usize) -> &Field { &self.slots[slot] }
    pub fn use_field(&mut self, slot: usize, now: i32) { self.slots[slot].last_use = now; }
    /// From one tile to the goal
    #[inline(always)]
    pub fn cost(&self, slot: usize, tile: i32) -> u16 { self.cost_at(&self.slots[slot], self.is_on_desk(slot), tile % self.width, tile / self.width) }

    /// A job that only adds chunks shows at once what it has found.
    #[inline(always)]
    fn is_on_desk(&self, slot: usize) -> bool { !self.job_is_anew && self.job == Some(slot) }

    #[inline(always)]
    fn cost_at(&self, field: &Field, is_on_desk: bool, x: i32, z: i32) -> u16 {
        let chunk = ((z >> 3) * self.chunks_x + (x >> 3)) as usize;
        if is_on_desk && field.band[chunk] == 2 { return self.desk[(z * self.width + x) as usize]; }
        cost_in(&field.cost[chunk], x, z)
    }

    /// The field that somebody remembers by its place and number, if it still is the same one
    pub fn known_field(&self, slot: i32, serial: i32) -> Option<usize> {
        let slot = usize::try_from(slot).ok()?;
        self.slots.get(slot).is_some_and(|field| field.serial == serial).then_some(slot)
    }

    /// The ways to a place for somebody who stands on `from`. Beside a building, all its sides are goals.
    /// Who is still far away may follow others who go somewhere within `reach` and in sight of the place.
    #[allow(clippy::too_many_arguments)]
    pub fn field_to(&mut self, w: &World, mover: usize, x: f64, z: f64, from: i32, now: i32, reach: f64, road: &Common) -> Option<usize> {
        let land = self.land_of(mover, from);
        if land < 0 { return None; }
        let (goal, sources) = self.goal_of(w, mover, x, z, land)?;
        let (gx, gz) = (goal % self.width, goal / self.width);
        let (mut known, mut closest) = (None, if reach / TILE > 1.0 { reach / TILE } else { 1.0 });
        let mut others = core::mem::take(&mut self.found);
        near_ones(&self.goals.x, &self.goals.z, gx as f32, gz as f32, closest as f32, &mut others);
        for &k in &others {
            let slot = self.fields[k as usize];
            let field = &self.slots[slot];
            if field.mover != mover || field.land != land || number_of(&field.road) != number_of(road) { continue; }
            let off = (square((field.goal % self.width - gx) as f64) + square((field.goal / self.width - gz) as f64)).sqrt();
            if off < closest && (off == 0.0 || self.clear(mover, self.x_of(field.goal), self.z_of(field.goal), self.x_of(goal), self.z_of(goal), OPEN)) {
                known = Some(slot);
                closest = off;
            }
        }
        self.found = others;
        if let Some(slot) = known { self.slots[slot].last_use = now; return known; }
        let k = self.free_field(now);
        let slot = self.fields[k];
        self.serial += 1;
        let field = &mut self.slots[slot];
        (field.mover, field.goal, field.road, field.land, field.sources) = (mover, goal, road.clone(), land, sources);
        field.cost.fill(None);
        field.band.fill(0);
        field.asked.fill(0);
        field.is_new = true;
        field.outdated = true;
        field.last_use = now;
        field.serial = self.serial;
        self.note_goal(k);
        Some(slot)
    }

    /// The tiles where somebody on this land has arrived at a place, and one that stands for them
    fn goal_of(&mut self, w: &World, mover: usize, x: f64, z: f64, land: i32) -> Option<(i32, Vec<i32>)> {
        let (tx, tz) = self.inside(x, z);
        let goal = tz * self.width + tx;
        if self.solid[goal as usize] != 0 && self.land_of(mover, goal) != land {
            let building = self.beside_building(w, mover, goal);
            let building = &self.beside[mover][building];
            let sources: Vec<i32> = building.around.iter().copied().filter(|&tile| self.land_of(mover, tile) == land).collect();
            if !sources.is_empty() { return Some((building.goal, sources)); }
        }
        let goal = self.nearest_open(mover, self.x_of(goal), self.z_of(goal), land);
        (goal >= 0).then(|| (goal, vec![goal]))
    }

    /// Do those who go by this field take that road?
    pub fn goes_by(&self, slot: usize, road: &Common) -> bool { number_of(&self.slots[slot].road) == number_of(road) }

    /// By its place in `fields`
    fn free_field(&mut self, now: i32) -> usize {
        if self.fields.len() >= MAX_FIELDS {
            let free = |&k: &usize| { let slot = self.fields[k]; self.job != Some(slot) && !self.slots[slot].queued };
            let oldest = (0..self.fields.len()).filter(free).min_by_key(|&k| self.slots[self.fields[k]].last_use);
            if let Some(oldest) = oldest { if self.slots[self.fields[oldest]].last_use < now { return oldest; } }
        }
        let slot = self.spare.pop().unwrap_or(self.slots.len());
        if slot == self.slots.len() { self.slots.push(Field::new((self.chunks_x * self.chunks_z) as usize)); }
        self.slots[slot].queued = false;
        self.fields.push(slot);
        self.fields.len() - 1
    }

    fn land_of_sources(&mut self, w: &World, slot: usize) -> i32 {
        let (mover, goal, first) = (self.slots[slot].mover, self.slots[slot].goal, self.slots[slot].sources[0]);
        let (solid, open) = (self.solid[goal as usize] != 0, self.cell(mover, goal) >= OPEN);
        if !solid && first == goal { return if open { self.land_of(mover, goal) } else { -1 }; }
        let mut sources = vec![];
        if solid {
            let building = self.beside_building(w, mover, goal);
            sources.extend_from_slice(&self.beside[mover][building].around);
        }
        if sources.is_empty() {
            if !open { return -1; }
            sources.push(goal);
        }
        let land = self.land_of(mover, sources[0]);
        sources.retain(|&tile| self.land_of(mover, tile) == land);
        self.slots[slot].sources = sources;
        land
    }

    /// Does the field know the way from this tile? If not, it will be worked out within the next steps.
    pub fn ask(&mut self, slot: usize, from: i32) -> bool {
        if self.cost(slot, from) != NEVER { return true; }
        let field = &mut self.slots[slot];
        let chart = &self.charts[field.mover];
        let node = chart.node_of[from as usize];
        if node < 0 || chart.lands[node as usize] != field.land { return false; }
        let (word, bit) = (node as usize / 64, 1 << (node % 64));
        if field.asked[word] & bit != 0 { return false; }
        field.asked[word] |= bit;
        let (mover, can_wait, road) = (field.mover, field.queued || field.is_new, field.road.clone());
        field.is_new = false;
        // Every goal lies on the land of the field, and so in one of the pieces.
        let goal = self.charts[mover].node_of[self.slots[slot].sources[0] as usize] as u16;
        let mut asked = false;
        for k in 0..self.slots[slot].sources.len() {
            let node = self.charts[mover].node_of[self.slots[slot].sources[k] as usize];
            if node >= 0 { asked |= self.slots[slot].want(node as usize / PIECES); }
        }
        if can_wait {
            let on_road = self.on_road(mover, &road);
            self.slots[slot].waiting.push((node as u16, goal, self.charts[mover].graph.clone(), on_road));
        } else {
            let route = self.route_to(mover, goal, &road);
            asked |= self.find_band(slot, node as u16, &route);
        }
        if asked { self.enqueue(slot); }
        false
    }

    /// Asks for the chunks on the rough way from a piece of ground to the goal, and those beside them. False when all are asked for already.
    fn find_band(&mut self, slot: usize, from: u16, route: &RefCell<Route>) -> bool {
        let (chunks_x, chunks_z, field, mut route, mut asked) = (self.chunks_x, self.chunks_z, &mut self.slots[slot], route.borrow_mut(), false);
        let mut at = route.reach(from);
        loop {
            let chunk = route.graph.node_of[at] as i32 / PIECES as i32;
            let (cx, cz) = (chunk % chunks_x, chunk / chunks_x);
            for z in (cz - 1).max(0)..=(cz + 1).min(chunks_z - 1) { for x in (cx - 1).max(0)..=(cx + 1).min(chunks_x - 1) { asked |= field.want((z * chunks_x + x) as usize); } }
            if route.next[at] == NOBODY { return asked; }
            at = route.next[at] as usize;
        }
    }

    fn find_waiting(&mut self, slot: usize) {
        let (mover, road) = (self.slots[slot].mover, self.slots[slot].road.clone());
        let mut before: Option<(u16, Rc<RefCell<Route>>)> = None;
        for (from, goal, graph, on_road) in core::mem::take(&mut self.slots[slot].waiting) {
            let route = if Rc::ptr_eq(&graph, &self.charts[mover].graph) { self.route_to(mover, goal, &road) } else {
                match before.take() {
                    Some((known, route)) if known == goal && Rc::ptr_eq(&graph, &route.borrow().graph) => route.clone(),
                    _ => Rc::new(RefCell::new(Route::new(&graph, goal, on_road))),
                }
            };
            self.find_band(slot, from, &route);
            before = Some((goal, route));
        }
    }

    fn enqueue(&mut self, slot: usize) {
        if self.slots[slot].queued { return; }
        self.slots[slot].queued = true;
        self.queue.push_back(slot);
    }

    /// Work on the ways that were asked for, at most so many tiles.
    pub fn work(&mut self, mut budget: i32) {
        while budget > 0 {
            if self.job.is_none() {
                let Some(next) = self.queue.pop_front() else { return };
                self.begin(next);
            }
            let job = self.job.unwrap();
            budget = self.spread(job, budget);
            if self.waiting > 0 { return; }
            self.file(job);
            self.job = None;
        }
    }

    fn begin(&mut self, slot: usize) {
        self.find_waiting(slot);
        self.clear_buckets();
        let (w, h, chunks_x, chunks_z) = (self.width, self.height, self.chunks_x, self.chunks_z);
        let Ways { slots, offered, desk, desk_chunks, stray_goals, .. } = self;
        let field = &mut slots[slot];
        field.queued = false;
        self.job = Some(slot);
        self.job_is_anew = field.outdated;
        stray_goals.clear();
        if field.outdated {
            field.outdated = false;
            field.asked.fill(0);
            offered.extend(field.sources.iter().map(|&source| (0, source as u16)));
            for (chunk, band) in field.band.iter_mut().enumerate() {
                if *band == 0 { continue; }
                *band = 2;
                desk_chunks.push(chunk as u16);
                lay_out(desk, w, h, chunks_x, chunk, None);
            }
            for &source in &field.sources {
                if desk[source as usize] == 0 { stray_goals.push(source); }
                desk[source as usize] = 0;
            }
        } else {
            for cz in 0..chunks_z {
                for cx in 0..chunks_x {
                    let chunk = (cz * chunks_x + cx) as usize;
                    if field.band[chunk] == 0 { continue; }
                    desk_chunks.push(chunk as u16);
                    lay_out(desk, w, h, chunks_x, chunk, field.cost[chunk].as_deref());
                    if field.band[chunk] == 2 { continue; }
                    field.band[chunk] = 2;
                    let (x0, z0) = (cx * CHUNK, cz * CHUNK);
                    let (x1, z1) = (w.min(x0 + CHUNK), h.min(z0 + CHUNK));
                    for z in (z0 - 1).max(0)..=(h - 1).min(z1) {
                        for x in (x0 - 1).max(0)..=(w - 1).min(x1) {
                            if x >= x0 && x < x1 && z >= z0 && z < z1 { continue; }
                            let cost = cost_in(&field.cost[((z >> 3) * chunks_x + (x >> 3)) as usize], x, z);
                            if cost != NEVER { offered.push((cost, (z * w + x) as u16)); }
                        }
                    }
                }
            }
        }
        self.waiting = offered.len();
        offered.sort_unstable_by(|a, b| b.cmp(a));
    }

    /// The job is done: what lies on the desk goes back to its field.
    fn file(&mut self, job: usize) {
        let (w, h, chunks_x) = (self.width, self.height, self.chunks_x);
        let Ways { slots, desk, desk_chunks, stray_goals, .. } = self;
        let costs = &mut slots[job].cost;
        if self.job_is_anew {
            for (chunk, block) in costs.iter_mut().enumerate() { if block.is_some() && desk_chunks.binary_search(&(chunk as u16)).is_err() { *block = None; } }
            for &goal in &*stray_goals {
                let (x, z) = (goal % w, goal / w);
                costs[((z >> 3) * chunks_x + (x >> 3)) as usize].get_or_insert_with(|| Box::new([NEVER; BLOCK]))[((z & 7) * 8 + (x & 7)) as usize] = 0;
            }
        }
        for &chunk in &*desk_chunks { take_up(desk, w, h, chunks_x, chunk as usize, costs[chunk as usize].get_or_insert_with(|| Box::new([NEVER; BLOCK]))); }
        self.clear_desk();
    }

    fn clear_desk(&mut self) {
        let (w, h, chunks_x) = (self.width, self.height, self.chunks_x);
        for chunk in self.desk_chunks.drain(..) { each_row(w, h, chunks_x, chunk as usize, |row, _| self.desk[row].fill(0)); }
    }

    fn clear_buckets(&mut self) {
        for bucket in &mut self.buckets { bucket.clear(); }
        self.offered.clear();
        self.waiting = 0;
        self.bucket_at = 0;
    }

    fn spread(&mut self, job: usize, mut budget: i32) -> i32 {
        let Ways { slots, charts, desk, offered, buckets, waiting, bucket_at, .. } = self;
        let mover = slots[job].mover;
        let (Chart { cells, passes, .. }, prices) = (&charts[mover], &PRICES[mover]);
        let steps = STEPS.map(|(dx, dz)| dz * self.width + dx);
        while *waiting > 0 && budget > 0 {
            if *waiting == offered.len() { *bucket_at = offered[offered.len() - 1].0 as u32; }
            while let Some(&(c, tile)) = offered.last() {
                if c as u32 > *bucket_at { break; }
                offered.pop();
                buckets[c as usize % BUCKETS].push((tile, c));
            }
            let Some((tile, c)) = buckets[*bucket_at as usize % BUCKETS].pop() else { *bucket_at += 1; continue };
            *waiting -= 1;
            if desk[tile as usize] < c { continue; }
            budget -= 1;
            let mut ways = passes[tile as usize];
            while ways != 0 {
                let k = ways.trailing_zeros() as usize;
                ways &= ways - 1;
                let j = (tile as i32 + steps[k]) as usize;
                let far = c as u32 + prices[(cells[j & (TILES - 1)] as usize + (k >> 2) * 8) & 15] as u32;
                if far >= desk[j] as u32 { continue; }
                desk[j] = far as u16;
                buckets[far as usize % BUCKETS].push((j as u16, far as u16));
                *waiting += 1;
            }
        }
        budget
    }

    /// The next tiles on the way, as far as the goal or as many as there is room for. Gives back how many.
    pub fn road(&self, slot: usize, from: i32, road: &mut [i32]) -> usize {
        let (field, is_on_desk) = (&self.slots[slot], self.is_on_desk(slot));
        let (Chart { cells, passes, .. }, prices) = (&self.charts[field.mover], &PRICES[field.mover]);
        let (mut x, mut z) = (from % self.width, from / self.width);
        let mut here = self.cost_at(field, is_on_desk, x, z) as u32;
        // The tile across may have been built over, and the field does not know it yet.
        const BESIDE: [u8; 8] = [1, 2, 4, 8, 1 | 4, 2 | 4, 1 | 8, 2 | 8];
        for length in 0..road.len() {
            let tile = (z * self.width + x) as usize & (TILES - 1);
            let (open, cell) = (passes[tile], cells[tile] as usize & 7);
            let price = [if prices[cell] == 0 { 10 } else { prices[cell] as u32 }, if prices[cell + 8] == 0 { 14 } else { prices[cell + 8] as u32 }];
            // Mostly all tiles around lie in the same chunk.
            let (inner, k) = (!is_on_desk && (x - 1) >> 3 == (x + 1) >> 3 && (z - 1) >> 3 == (z + 1) >> 3, ((z & 7) * 8 + (x & 7)) as usize);
            let block = if inner { field.cost[((z >> 3) * self.chunks_x + (x >> 3)) as usize].as_deref() } else { None };
            let (mut best, mut best_cost) = (None, u32::MAX);
            for (way, (dx, dz)) in STEPS.into_iter().enumerate() {
                if open & BESIDE[way] != BESIDE[way] { continue; }
                let there = match block { Some(block) => block[(k as i32 + dz * 8 + dx) as usize & (BLOCK - 1)], None => self.cost_at(field, is_on_desk, x + dx, z + dz) } as u32;
                if there < here && there + price[way >> 2] < best_cost { best = Some((dx, dz, there)); best_cost = there + price[way >> 2]; }
            }
            let Some((dx, dz, there)) = best else { return length };
            (x, z, here) = (x + dx, z + dz, there);
            road[length] = z * self.width + x;
        }
        road.len()
    }

    // --- Saving: all that changes and does not follow from the ground, as whole numbers of 32 bits and lists that begin with their length ---

    pub fn write_image(&mut self, w: &World) -> &[u8] {
        for k in 0..self.queue.len() { self.find_waiting(self.queue[k]); }
        let mut out = Writer(core::mem::take(&mut self.image));
        out.0.clear();
        let (n, chunks) = (self.tiles(), self.chunks_x * self.chunks_z);
        let blocks: usize = self.fields.iter().map(|&slot| self.slots[slot].cost.iter().flatten().count()).sum::<usize>() + 2 * self.desk_chunks.len();
        out.0.reserve_exact(65536 + n * 2 + self.fields.len() * (chunks as usize * 3 + 512) + blocks * (BLOCK * 2 + 4) + self.waiting * 8);
        for number in [self.width, self.height, self.version, self.seen_buildings, self.has_dunes as i32, self.serial] { out.number(number); }
        out.bytes(&w.ground[..n]);
        out.bytes(&self.solid[..n]);
        // What lies beside each building is worked out again when somebody asks, and who asks differs from screen to screen. Saves of version 12 have it here
        for _ in 0..MOVERS { out.number(0); }
        // Each road that somebody knows, and then who knows which
        out.number(self.road_count);
        let mut roads: Vec<&Rc<Road>> = self.roads.iter().chain(self.group_roads.iter().flatten()).chain(self.fields.iter().filter_map(|&slot| self.slots[slot].road.as_ref())).collect();
        roads.sort_by_key(|road| road.number);
        roads.dedup_by_key(|road| road.number);
        out.number(roads.len() as i32);
        for road in roads { out.number(road.number); out.number(road.mover as i32); out.number(road.goal); out.list(&road.tiles); }
        out.list(&self.roads.iter().map(|road| road.number).collect::<Vec<_>>());
        out.list(&self.group_roads.iter().map(number_of).collect::<Vec<_>>());
        out.number(self.slots.len() as i32);
        out.list(&self.fields.iter().map(|&slot| slot as i32).collect::<Vec<_>>());
        for &slot in &self.fields {
            let f = &self.slots[slot];
            for number in [f.mover as i32, f.goal, f.land, f.outdated as i32, f.queued as i32, f.last_use, f.serial, number_of(&f.road)] { out.number(number); }
            out.list(&f.sources);
            out.list(&f.asked.iter().flat_map(|&bits| [bits as i32, (bits >> 32) as i32]).collect::<Vec<_>>());
            out.bytes(&f.band);
            let is_on_desk = self.is_on_desk(slot);
            out.blocks((0..chunks as usize).filter_map(|chunk| if is_on_desk && f.band[chunk] == 2 { Some((chunk, self.on_desk(chunk))) } else { Some((chunk, *f.cost[chunk].as_deref()?)) }));
        }
        out.list(&self.queue.iter().map(|&slot| slot as i32).collect::<Vec<_>>());
        out.number(self.job.map_or(-1, |job| job as i32));
        if self.job.is_some() {
            out.number(self.job_is_anew as i32);
            out.list(&self.stray_goals);
            out.blocks(self.desk_chunks.iter().map(|&chunk| (chunk as usize, self.on_desk(chunk as usize))));
            out.number(self.bucket_at as i32);
            out.list(&self.offered.iter().flat_map(|&(c, tile)| [c as i32, tile as i32]).collect::<Vec<_>>());
            for bucket in &self.buckets { out.list(&bucket.iter().rev().flat_map(|&(tile, c)| [tile as i32, c as i32]).collect::<Vec<_>>()); }
        }
        self.image = out.0;
        &self.image
    }

    fn on_desk(&self, chunk: usize) -> Block {
        let mut block = [NEVER; BLOCK];
        take_up(&self.desk, self.width, self.height, self.chunks_x, chunk, &mut block);
        block
    }

    /// Room for an image that will be read
    pub fn room_for_image(&mut self, len: usize) -> &mut [u8] {
        self.image.clear();
        self.image.reserve_exact(len);
        self.image.resize(len, 0);
        &mut self.image
    }
    pub fn image_length(&self) -> usize { self.image.len() }
    pub fn drop_image(&mut self) { self.image = vec![]; }

    /// `map_out` has to follow when everything else has been loaded as well.
    pub fn read_image(&mut self, w: &mut World) {
        let image = core::mem::take(&mut self.image);
        let mut from = Reader { bytes: &image, at: 0 };
        (self.width, self.height, self.version) = (from.number(), from.number(), from.number());
        (self.seen_buildings, self.has_dunes, self.serial) = (from.number(), from.number() != 0, from.number());
        self.chunks_x = (self.width + CHUNK - 1) / CHUNK;
        self.chunks_z = (self.height + CHUNK - 1) / CHUNK;
        let ground = from.bytes();
        w.ground[..ground.len()].copy_from_slice(ground);
        let solid = from.bytes();
        self.solid[..solid.len()].copy_from_slice(solid);
        for known in &mut self.beside {
            *known = (0..from.number()).map(|_| Beside { id: from.number(), body: from.list(), goal: from.number(), around: from.list() }).collect();
        }
        self.road_count = from.number();
        let roads: HashMap<i32, Rc<Road>> = (0..from.number()).map(|_| { let number = from.number(); (number, Rc::new(Road::new(number, from.number() as usize, from.number(), from.list()))) }).collect();
        self.roads = from.list().iter().map(|number| roads[number].clone()).collect();
        self.group_roads = from.list().iter().map(|number| roads.get(number).cloned()).collect();
        let chunks = (self.chunks_x * self.chunks_z) as usize;
        self.slots = (0..from.number()).map(|_| Field::new(chunks)).collect();
        self.fields = from.list().into_iter().map(|slot| slot as usize).collect();
        for &slot in &self.fields {
            let f = &mut self.slots[slot];
            (f.mover, f.goal, f.land) = (from.number() as usize, from.number(), from.number());
            (f.outdated, f.queued, f.last_use, f.serial) = (from.number() != 0, from.number() != 0, from.number(), from.number());
            f.road = roads.get(&from.number()).cloned();
            f.sources = from.list();
            f.asked = from.list().chunks(2).map(|pair| pair[0] as u32 as u64 | (pair[1] as u32 as u64) << 32).collect();
            f.band = from.bytes().to_vec();
            from.blocks(|chunk, block| f.cost[chunk] = Some(Box::new(block)));
        }
        self.spare = (0..self.slots.len()).filter(|slot| !self.fields.contains(slot)).collect();
        self.list_goals();
        self.queue = from.list().into_iter().map(|slot| slot as usize).collect();
        self.desk = vec![0; (self.width * self.height) as usize];
        self.desk_chunks.clear();
        self.clear_buckets();
        self.job = usize::try_from(from.number()).ok();
        if self.job.is_some() {
            self.job_is_anew = from.number() != 0;
            self.stray_goals = from.list();
            let (w, h, chunks_x) = (self.width, self.height, self.chunks_x);
            from.blocks(|chunk, block| { self.desk_chunks.push(chunk as u16); lay_out(&mut self.desk, w, h, chunks_x, chunk, Some(&block)); });
            self.bucket_at = from.number() as u32;
            self.offered = from.list().chunks(2).map(|pair| (pair[0] as u16, pair[1] as u16)).collect();
            self.waiting = self.offered.len();
            for bucket in &mut self.buckets {
                *bucket = from.list().chunks(2).rev().map(|pair| (pair[0] as u16, pair[1] as u16)).collect();
                self.waiting += bucket.len();
            }
        }
    }
}

/// The heap of Navigation.ts: which of two equal ones comes first decides over the way.
fn push(heap: &mut Vec<(f32, u16)>, node: u16, key: f64) {
    let mut i = heap.len();
    heap.push((0.0, 0));
    while i > 0 {
        let up = (i - 1) >> 1;
        if heap[up].0 as f64 <= key { break; }
        heap[i] = heap[up];
        i = up;
    }
    heap[i] = (key as f32, node);
}

fn pop(heap: &mut Vec<(f32, u16)>) -> Option<(f32, u16)> {
    let first = *heap.first()?;
    let moved = heap.pop()?;
    let last = heap.len();
    if last == 0 { return Some(first); }
    let mut i = 0;
    loop {
        let mut down = 2 * i + 1;
        if down >= last { break; }
        if down + 1 < last && heap[down + 1].0 < heap[down].0 { down += 1; }
        if heap[down].0 >= moved.0 { break; }
        heap[i] = heap[down];
        i = down;
    }
    heap[i] = moved;
    Some(first)
}

struct Writer(Vec<u8>);
impl Writer {
    fn number(&mut self, n: i32) { self.0.extend_from_slice(&n.to_le_bytes()); }
    fn list(&mut self, list: &[i32]) { self.number(list.len() as i32); for &n in list { self.number(n); } }
    fn bytes(&mut self, bytes: &[u8]) {
        self.number(bytes.len() as i32);
        self.0.extend_from_slice(bytes);
        self.0.resize(self.0.len().next_multiple_of(4), 0);
    }
    /// The costs of some chunks: how many, then each with its number
    fn blocks(&mut self, blocks: impl Iterator<Item = (usize, Block)>) {
        let at = self.0.len();
        self.number(0);
        let mut count = 0i32;
        for (chunk, block) in blocks {
            count += 1;
            self.number(chunk as i32);
            self.0.extend(block.iter().flat_map(|cost| cost.to_le_bytes()));
        }
        self.0[at..at + 4].copy_from_slice(&count.to_le_bytes());
    }
}

struct Reader<'a> { bytes: &'a [u8], at: usize }
impl<'a> Reader<'a> {
    fn take(&mut self, len: usize) -> &'a [u8] {
        let piece = &self.bytes[self.at..self.at + len];
        self.at += len.next_multiple_of(4);
        piece
    }
    fn number(&mut self) -> i32 { i32::from_le_bytes(self.take(4).try_into().unwrap()) }
    fn list(&mut self) -> Vec<i32> { (0..self.number()).map(|_| self.number()).collect() }
    fn bytes(&mut self) -> &'a [u8] { let len = self.number() as usize; self.take(len) }
    fn blocks(&mut self, mut tell: impl FnMut(usize, Block)) {
        for _ in 0..self.number() {
            let (chunk, bytes) = (self.number() as usize, self.take(BLOCK * 2));
            tell(chunk, core::array::from_fn(|i| u16::from_le_bytes([bytes[2 * i], bytes[2 * i + 1]])));
        }
    }
}
