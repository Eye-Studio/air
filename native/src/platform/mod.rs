//! Host services; no gameplay, physics or rendering policy.
pub mod assets;
#[cfg(any(target_os = "android", test))]
pub mod packaged_assets;
