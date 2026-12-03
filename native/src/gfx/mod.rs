mod frame_targets;
mod dxc_discovery;
mod instance;
mod character_pass;
mod rigid_pass;
mod native_character;
mod native_rigid;
mod local_fog;
mod rocket_plume;
mod pipelines;
mod ray_init;
mod renderer;
#[cfg(feature = "openxr-vulkan")]
mod openxr_gameplay_host;
mod frame_profile;
mod scene_buffers;
mod global_relief;
mod global_relief_transaction;
mod earth_spawn_imagery_residency_host;
mod indexed_bmng_imagery_residency_host;
#[cfg(target_os = "windows")]
mod earth_descent_capture;
#[cfg(test)]
mod global_relief_gpu_tests;
#[cfg(test)]
mod point_fine_domain_gpu_tests;
#[cfg(test)]
mod orbit_relief_gpu_tests;
#[cfg(test)]
mod earth_spawn_imagery_gpu_tests;
mod textures;
mod uniforms;
mod pro_trace;
mod pro_transport;
mod pro_resources;
mod pro_image_pass;
mod shader_progress;
mod pro_frame;
mod shader_profile;
#[cfg(all(test, target_os = "windows"))]
mod hlsl_profile_tests;
mod transport_tile_plan;

#[cfg(test)]
mod scene_abi_tests;
#[cfg(test)]
mod atmosphere_gpu_tests;
#[cfg(test)]
mod glass_storage_gpu_tests;
#[cfg(test)]
mod glass_compact_gpu_tests;
#[cfg(test)]
mod orbital_rib_gpu_tests;
#[cfg(test)]
mod character_line_gpu_tests;
#[cfg(test)]
#[path = "indexed_shadow_owner_tests.rs"]
mod indexed_shadow_owner_tests;

pub use renderer::GpuRenderer;
#[cfg(feature = "openxr-vulkan")]
pub use openxr_gameplay_host::{
    run_openxr_gameplay_after_instance, OpenXrPlatformPoll, OpenXrVrCounters,
};
#[cfg(all(feature = "openxr-vulkan", target_os = "windows"))]
pub use openxr_gameplay_host::{
    admit_trusted_openxr_loader_path, run_vr_launch, ENV_OPENXR_LOADER_PATH,
};
pub use ray_init::SceneActors;
pub use shader_progress::ShaderLine;
