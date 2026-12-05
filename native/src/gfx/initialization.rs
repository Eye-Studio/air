//! Native imagery data roots and one-time gfx bootstrap helpers.

use std::path::PathBuf;

/// Packaged repo / mount root for the tracked spawn overview quartet (not external BMNG installs).
pub fn native_packaged_imagery_root() -> PathBuf {
    #[cfg(test)]
    {
        return PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    }
    #[cfg(not(test))]
    {
        crate::gfx::textures::project_root()
    }
}

/// Read-only indexed BMNG pyramid root (`tiles-lod`); external QA via `AIR_NATIVE_BMNG_DATA_ROOT`.
///
/// Falls back to [`native_packaged_imagery_root`] when the env var is unset or not absolute.
/// Never embeds machine-specific install paths in renderer code.
pub fn native_bmng_data_root() -> PathBuf {
    if let Ok(root) = std::env::var("AIR_NATIVE_BMNG_DATA_ROOT") {
        let path = PathBuf::from(root);
        if path.is_absolute() {
            return path;
        }
    }
    native_packaged_imagery_root()
}

/// Same as [`native_bmng_data_root`]; kept for call sites that only need pyramid IO.
pub fn native_imagery_project_root() -> PathBuf {
    native_bmng_data_root()
}