//! Steps of movement over a battle that tools/battle/dump.mjs wrote down, without a page: for `perf`, and to see at once
//! whether a faster way still gives the same numbers.
//!   cargo run --release --bin march -- FILE [steps] [times]
use rules::movement::{order_move, Movement};
use rules::ways::Ways;
use rules::world::{new_world, World};
use std::time::Instant;

fn bytes_of(w: &mut World) -> &mut [u8] { unsafe { core::slice::from_raw_parts_mut(w as *mut World as *mut u8, size_of::<World>()) } }

fn hash(bytes: &[u8]) -> u64 { bytes.chunks(8).fold(0xcbf29ce484222325, |sum: u64, piece| piece.iter().fold(sum, |sum, &byte| (sum ^ byte as u64).wrapping_mul(0x100000001b3))) }

fn clock(work: impl FnOnce()) -> f64 {
    let begun = Instant::now();
    work();
    begun.elapsed().as_secs_f64() * 1e3
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let (steps, times) = (args.get(2).map_or(20, |n| n.parse().unwrap()), args.get(3).map_or(5, |n| n.parse().unwrap()));
    let file = std::fs::read(&args[1]).unwrap();
    let (world, image) = file.split_at(size_of::<World>());
    let (mut w, mut ways, mut movement) = (new_world(), Ways::new(), Movement::new());
    let mut best = vec![f64::INFINITY; steps];
    let (mut order, mut building, mut after) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let mut check = (0, 0);
    // Twice: with an order at the end, and with a building. Whoever writes the state down for the check numbers changes what comes next.
    for round in 0..2 * times {
        bytes_of(&mut w).copy_from_slice(world);
        ways.room_for_image(image.len()).copy_from_slice(image);
        ways.read_image(&mut w);
        ways.map_out(&w);
        for time in &mut best { *time = time.min(clock(|| movement.update(&mut w, &mut ways))); }
        if round % 2 == 0 {
            // An order to a thousand of them
            let count = (w.movable_count[0] as usize).min(1000);
            w.listed = w.movable;
            order = order.min(clock(|| order_move(&mut w, &mut ways, count, 240.0, 240.0)));
            check = (hash(bytes_of(&mut w)), hash(ways.write_image(&w)));
        } else {
            // A building of 3 x 3 tiles in the middle
            let (wide, high) = (w.map_width[0] as usize, w.map_height[0] as usize);
            for z in high / 2..high / 2 + 3 { for x in wide / 2..wide / 2 + 3 { (w.grid_cells[z * wide + x], w.grid_ids[z * wide + x]) = (3, 1); } }
            w.grid_version[0] += 1;
            building = building.min(clock(|| ways.refresh(&w)));
            after = after.min(clock(|| movement.update(&mut w, &mut ways)));
        }
    }
    let (mean, longest) = (best.iter().sum::<f64>() / steps as f64, best.iter().fold(0.0, |a, &b| f64::max(a, b)));
    println!("{} units, a step {mean:.2} ms, longest {longest:.2}, an order {order:.2}   (check {:016x} {:016x})   after a new building {building:.2} + {after:.2}", w.movable_count[0], check.0, check.1);
}
