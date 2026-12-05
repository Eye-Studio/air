// BMNG 2x2 imagery-window atlas extent (binding-5 and CPU RGBA8).
// Shared by gfx and world via the build-time indexed BMNG contract.

mod tile_contract {
    include!(concat!(env!("OUT_DIR"), "/indexed-bmng-contract.rs"));
}

pub use tile_contract::{TERRAIN_ATLAS_SIZE, TILE_SIZE, WINDOW_TILES_PER_AXIS};

/// RGBA8 byte length for one admitted 2x2 window atlas.
pub const fn terrain_atlas_rgba8_len() -> usize {
    (TERRAIN_ATLAS_SIZE as usize) * (TERRAIN_ATLAS_SIZE as usize) * 4
}
