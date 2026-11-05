//! Materialize signed-package assets once; consumers retain the shared filesystem API.
use std::{ffi::CString, io::Read};
use winit::platform::android::activity::AndroidApp;

pub fn prepare(app: &AndroidApp) -> Result<(), String> {
    let manager = app.asset_manager();
    let open = |relative: &str| -> Result<Box<dyn Read>, String> {
        let name = CString::new(format!("air-runtime/{relative}"))
            .map_err(|_| "Invalid packaged asset name")?;
        let asset = manager.open(&name)
            .ok_or_else(|| format!("Packaged asset missing: {relative}"))?;
        Ok(Box::new(asset))
    };
    let mut manifest = Vec::new();
    open("manifest.json")?.take(1024 * 1024 + 1).read_to_end(&mut manifest)
        .map_err(|error| format!("Packaged asset manifest: {error}"))?;
    let data = app.internal_data_path().ok_or("Android internal data directory unavailable")?;
    let data = std::fs::canonicalize(data).map_err(|error| format!("Android internal directory: {error}"))?;
    let root = super::packaged_assets::materialize(&data.join("air-runtime"), &manifest, open)?;
    super::assets::install_packaged_root(root)
}
