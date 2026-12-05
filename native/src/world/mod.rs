//! World data admission is independent of graphics resources and platform I/O.
pub mod default_relief;
pub mod earth_spawn_imagery;
pub mod indexed_bmng_imagery;
pub mod indexed_bmng_imagery_residency;
pub use indexed_bmng_imagery_residency::{
    bmng_cross_level_weight_from_blend, bmng_imagery_bounds_overlap, bmng_inactive_physical_layer,
    bmng_primary_physical_from_blend, indexed_imagery_demand_zoom, pack_bmng_terrain_blend,
    BmngImageryGpuAction, BmngInterestOptics, reversible_cross_level_weight,
};
pub mod relief_packet;