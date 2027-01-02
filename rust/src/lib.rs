//! Movement, ways and combat of the game, over the same columns that the rest of the rules reads in TypeScript.
//! How it is put together and how it is held against the engine in TypeScript: docs/ENGINE.md.

pub mod aircraft;
pub mod between;
pub mod calls;
pub mod combat;
pub mod damage;
pub mod fighters;
pub mod lists;
pub mod math;
pub mod movement;
pub mod places;
pub mod nearby;
pub mod random;
pub mod shots;
pub mod sight;
pub mod simd;
pub mod toll;
pub mod ways;
pub mod world;

#[cfg(target_arch = "wasm32")]
#[allow(non_snake_case)]
mod combat_door;
#[cfg(target_arch = "wasm32")]
mod door;
#[cfg(target_arch = "wasm32")]
mod heap;
