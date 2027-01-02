//! Memory for what has no fixed size. The memory of WebAssembly must not grow while a battle runs: every typed array over it
//! would be cut off. So there is one arena from the beginning. Nobody has touched most of it, and then it costs nothing.
//! Pieces are powers of two, and whoever gives one back leaves it for the next who wants one of that size. Only the image of a save is
//! larger than `LARGE`, and each time a little larger than the last one: it lies at the other end of the arena, and leaves nothing behind.
use core::alloc::{GlobalAlloc, Layout};
use core::cell::UnsafeCell;
use core::ptr::null_mut;

/// Each goal that somebody walks to takes 7 KB and more, and in a fight nearly everybody has one of his own: 50 MB for 5,000 units. A save
/// writes them all down once more, in one piece.
const ROOM: usize = 160 << 20;
const LARGE: usize = 1 << 20;
const SMALLEST: u32 = 4;
const SIZES: usize = 28;

#[repr(align(65536))]
struct Arena(UnsafeCell<[u8; ROOM]>);
/// `large`: how much of the end is taken by large pieces, and how many of them there are
struct Heap { used: UnsafeCell<usize>, large: UnsafeCell<(usize, usize)>, free: UnsafeCell<[*mut u8; SIZES]> }
// One thread runs the rules
unsafe impl Sync for Arena {}
unsafe impl Sync for Heap {}

static ARENA: Arena = Arena(UnsafeCell::new([0; ROOM]));
#[global_allocator]
static HEAP: Heap = Heap { used: UnsafeCell::new(0), large: UnsafeCell::new((0, 0)), free: UnsafeCell::new([null_mut(); SIZES]) };

fn size_class(layout: Layout) -> u32 { layout.size().max(layout.align()).max(1 << SMALLEST).next_power_of_two().trailing_zeros() }

/// How much of the arena was ever in use for small pieces, in bytes
#[no_mangle]
pub extern "C" fn heap_used() -> usize { unsafe { *HEAP.used.get() } }

unsafe impl GlobalAlloc for Heap {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let (used, (taken, count)) = (&mut *self.used.get(), &mut *self.large.get());
        if layout.size() > LARGE {
            let size = (layout.size() + 4095) & !4095;
            if *used + *taken + size > ROOM { return null_mut(); }
            *taken += size;
            *count += 1;
            return (ARENA.0.get() as *mut u8).add(ROOM - *taken);
        }
        let class = size_class(layout);
        let first = &mut (&mut *self.free.get())[(class - SMALLEST) as usize];
        if !first.is_null() {
            let piece = *first;
            *first = *(piece as *mut *mut u8);
            return piece;
        }
        let size = 1usize << class;
        let start = (*used + size - 1) & !(size - 1);
        if start + size + *taken > ROOM { return null_mut(); }
        *used = start + size;
        (ARENA.0.get() as *mut u8).add(start)
    }
    unsafe fn dealloc(&self, piece: *mut u8, layout: Layout) {
        if layout.size() > LARGE {
            let (taken, count) = &mut *self.large.get();
            *count -= 1;
            // There are never more than two or three, for a moment
            if *count == 0 { *taken = 0; }
            return;
        }
        let first = &mut (&mut *self.free.get())[(size_class(layout) - SMALLEST) as usize];
        *(piece as *mut *mut u8) = *first;
        *first = piece;
    }
}
