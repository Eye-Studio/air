//! Headless acceptance of the same extractor Android uses; no renderer or device.
#[path = "../platform/packaged_assets.rs"]
mod packaged_assets;

fn main() -> Result<(), String> {
    use std::{cell::Cell, fs, io::Read, path::PathBuf};
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() != 2 {
        return Err("Usage: asset-package-probe <staged-air-runtime-directory> <private-cache-root>".into());
    }
    let source = fs::canonicalize(&args[0]).map_err(|e| e.to_string())?;
    let cache = PathBuf::from(&args[1]);
    let mut manifest = Vec::new();
    fs::File::open(source.join("manifest.json")).map_err(|e| e.to_string())?
        .take(1024 * 1024 + 1).read_to_end(&mut manifest).map_err(|e| e.to_string())?;
    let reads = Cell::new(0);
    let first = packaged_assets::materialize(&cache, &manifest, |id| {
        reads.set(reads.get() + 1);
        let file = fs::File::open(source.join(id)).map_err(|e| e.to_string())?;
        Ok(Box::new(file) as Box<dyn Read>)
    })?;
    let second = packaged_assets::materialize(&cache, &manifest, |_| {
        Err("Verified cache must not reopen archive inputs".into())
    })?;
    if first != second { return Err("Cache root changed between identical manifests".into()); }
    println!("{}", serde_json::json!({"operation":"asset-package-probe", "archiveReads":reads.get(),
        "verifiedCacheReuse":true,"root":first,"gpuDispatches":0,"apkInstalled":false}));
    Ok(())
}
