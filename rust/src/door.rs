//! What TypeScript can call. Whatever calls back into TypeScript gets the world as a pointer and gives it along, since
//! what runs there may come in again by another function of this file (a shot kills, and the wreck blows up its neighbours).
use crate::movement::{self, Movement};
use crate::ways::{Ways, WALL};
use crate::world::{at, World, COLUMNS};
use core::cell::UnsafeCell;
use core::mem::MaybeUninit;

struct Only(UnsafeCell<MaybeUninit<World>>);
// One thread runs the rules
unsafe impl Sync for Only {}
static WORLD: Only = Only(UnsafeCell::new(MaybeUninit::zeroed()));

#[no_mangle]
pub extern "C" fn world() -> *mut World { WORLD.0.get() as *mut World }

/// The list of columns, for src/engine/Engine.ts: lines of `name kind offset length`, and a zero at the end.
#[no_mangle]
pub extern "C" fn columns() -> *const u8 {
    let mut list: String = COLUMNS.iter().map(|c| format!("{} {} {} {}\n", c.name, c.kind, c.offset, c.len)).collect();
    list.push('\0');
    Box::leak(list.into_boxed_str()).as_ptr()
}

// --- Movement and ways: nothing here calls back into TypeScript, so nobody else has them while one of these runs ---

struct Mover(UnsafeCell<Option<(Movement, Ways)>>);
unsafe impl Sync for Mover {}
static MOVER: Mover = Mover(UnsafeCell::new(None));

#[allow(clippy::mut_from_ref)]
fn mover() -> (&'static mut World, &'static mut Movement, &'static mut Ways) {
    unsafe {
        let (movement, ways) = (*MOVER.0.get()).get_or_insert_with(|| (Movement::new(), Ways::new()));
        (&mut *world(), movement, ways)
    }
}

#[no_mangle]
pub extern "C" fn move_step() { let (w, movement, ways) = mover(); movement.update(w, ways); }
#[no_mangle]
pub extern "C" fn order_move(count: usize, x: f64, z: f64) { let (w, _, ways) = mover(); movement::order_move(w, ways, count, x, z); }
/// The same for combat, in the middle of its step
pub fn send_off(w: &mut World, count: usize, x: f64, z: f64) { movement::order_move(w, mover().2, count, x, z); }
pub fn is_farther_than(w: &mut World, eid: i32, target: i32, most: f64) -> bool {
    let ((e, t), ways) = ((at(eid), at(target)), mover().2);
    ways.refresh(w);
    let kind = movement::mover_of(w, ways, eid);
    ways.travel_distance(w, kind, w.Position_x[e] as f64, w.Position_z[e] as f64, w.Position_x[t] as f64, w.Position_z[t] as f64, most) > most
}
pub fn way_if_open(w: &mut World, eid: i32, x: f64, z: f64, most: f64) -> f64 {
    let (e, ways) = (at(eid), mover().2);
    ways.refresh(w);
    let kind = movement::mover_of(w, ways, eid);
    if ways.cell_at(kind, x, z) == WALL { return f64::INFINITY; }
    ways.travel_distance(w, kind, w.Position_x[e] as f64, w.Position_z[e] as f64, x, z, most)
}
/// Those in `listed` were sent at something there: they take one road and wait for the slower.
#[no_mangle]
pub extern "C" fn march_together(count: usize, x: f64, z: f64) { let (w, _, ways) = mover(); movement::march_together(w, ways, count, x, z); }
#[no_mangle]
pub extern "C" fn order_stop(count: usize) { movement::order_stop(mover().0, count); }

#[no_mangle]
pub extern "C" fn ways_open() { let (w, _, ways) = mover(); ways.open(w); }
#[no_mangle]
pub extern "C" fn ways_refresh() { let (w, _, ways) = mover(); ways.refresh(w); }
#[no_mangle]
pub extern "C" fn ways_map_out() { let (w, _, ways) = mover(); ways.map_out(w); }
#[no_mangle]
pub extern "C" fn ways_cells(mover_kind: usize) -> *const u8 { mover().2.cells(mover_kind) }
#[no_mangle]
pub extern "C" fn ways_version() -> i32 { mover().2.version }
#[no_mangle]
pub extern "C" fn ways_have_dunes() -> i32 { mover().2.has_dunes as i32 }
#[no_mangle]
pub extern "C" fn ways_have_job() -> i32 { mover().2.has_job() as i32 }
#[no_mangle]
pub extern "C" fn land_of(kind: usize, tile: i32) -> i32 { mover().2.land_of(kind, tile) }
#[no_mangle]
pub extern "C" fn nearest_open(kind: usize, x: f64, z: f64, land: i32, from_x: f64, from_z: f64) -> i32 { mover().2.nearest_open_towards(kind, x, z, land, from_x, from_z) }
#[no_mangle]
pub extern "C" fn can_reach(kind: usize, x0: f64, z0: f64, x1: f64, z1: f64) -> i32 { let (w, _, ways) = mover(); ways.can_reach(w, kind, x0, z0, x1, z1) as i32 }
#[no_mangle]
pub extern "C" fn travel_distance(kind: usize, x0: f64, z0: f64, x1: f64, z1: f64, most: f64) -> f64 { let (w, _, ways) = mover(); ways.travel_distance(w, kind, x0, z0, x1, z1, most) }

#[no_mangle]
pub extern "C" fn ways_write_image() -> *const u8 { let (w, _, ways) = mover(); ways.write_image(w).as_ptr() }
#[no_mangle]
pub extern "C" fn ways_image_length() -> usize { mover().2.image_length() }
#[no_mangle]
pub extern "C" fn ways_room_for_image(length: usize) -> *mut u8 { mover().2.room_for_image(length).as_mut_ptr() }
#[no_mangle]
pub extern "C" fn ways_read_image() { let (w, _, ways) = mover(); ways.read_image(w); }
#[no_mangle]
pub extern "C" fn ways_drop_image() { mover().2.drop_image(); }
