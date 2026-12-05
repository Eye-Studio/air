//! Optional fixed NASA spawn satellite atlas (z7 2×2); coarse parent fallback on any miss.
use std::fs;
use std::path::Path;

use image::GenericImageView;
use serde::Deserialize;
use sha2::{Digest, Sha256};

mod bmng_atlas_layout {
    include!(concat!(env!("CARGO_MANIFEST_DIR"), "/src/bmng_atlas_layout.rs"));
}
use bmng_atlas_layout::{terrain_atlas_rgba8_len, TERRAIN_ATLAS_SIZE, TILE_SIZE};

const PACK_ROOT: &str = "assets/world/imagery/nasa-blue-marble";
const MANIFEST_REL: &str = "assets/world/imagery/nasa-blue-marble/manifest.json";
/// Stable alias for residency/gpu tests (`TERRAIN_ATLAS_SIZE` from indexed BMNG contract).
pub const SPAWN_ATLAS_SIZE: u32 = TERRAIN_ATLAS_SIZE;

/// Matches `imageryWindowAt(23, 0, 7)` tile order and atlas offsets (browser host).
const SPAWN_TILES: [(&str, u32, u32); 4] = [
    ("imagery/7/127/47", 0, 0),
    ("imagery/7/128/47", TILE_SIZE, 0),
    ("imagery/7/127/48", 0, TILE_SIZE),
    ("imagery/7/128/48", TILE_SIZE, TILE_SIZE),
];

/// Shared `terrain_tile` contract: latMax, lonMin, lonMax, latMin.
pub const SPAWN_TERRAIN_TILE: [f32; 4] = [23.90625, -1.40625, 1.40625, 21.09375];

/// Owned CPU RGBA8 atlas; gfx upload adapts this without widening `textures` visibility.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CpuRgbaAtlas {
    pub pixels: Vec<u8>,
    pub width: u32,
    pub height: u32,
}

pub struct SpawnImageryAtlas {
    pub rgba: CpuRgbaAtlas,
    pub terrain_tile: [f32; 4],
}

impl std::fmt::Debug for SpawnImageryAtlas {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SpawnImageryAtlas")
            .field(
                "rgba",
                &format_args!(
                    "CpuRgbaAtlas {{ {}x{}, {} bytes }}",
                    self.rgba.width,
                    self.rgba.height,
                    self.rgba.pixels.len()
                ),
            )
            .field("terrain_tile", &self.terrain_tile)
            .finish()
    }
}

#[derive(Deserialize)]
struct ManifestSource {
    id: String,
}

#[derive(Deserialize)]
struct ManifestTile {
    file: String,
    bytes: u64,
    sha256: String,
    #[serde(default)]
    derivation: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct Manifest {
    version: u32,
    source: ManifestSource,
    tiles: std::collections::BTreeMap<String, ManifestTile>,
}

fn is_lower_hex_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn jpeg_rel_from_tile_key(key: &str) -> Result<String, String> {
    const PREFIX: &str = "imagery/";
    if !key.starts_with(PREFIX) {
        return Err(format!("spawn imagery invalid tile key: {key}"));
    }
    let rest = &key[PREFIX.len()..];
    let (z, x, y) = match rest.split('/').collect::<Vec<_>>().as_slice() {
        [z, x, y] => (*z, *x, *y),
        _ => return Err(format!("spawn imagery invalid tile key: {key}")),
    };
    for part in [z, x, y] {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return Err(format!("spawn imagery invalid tile key: {key}"));
        }
    }
    Ok(format!("{z}/{x}/{y}.jpg"))
}

/// Paste one decoded 512² tile into a 1024² RGBA8 buffer at `(offset_x, offset_y)`.
pub fn stitch_tile_rgba8_into_atlas(
    rgba: &mut [u8],
    atlas_width: u32,
    jpeg_bytes: &[u8],
    offset_x: u32,
    offset_y: u32,
    tile_size: u32,
    context: &str,
) -> Result<(), String> {
    let decoded = image::load_from_memory(jpeg_bytes)
        .map_err(|e| format!("{context} jpeg decode: {e}"))?;
    if decoded.width() != tile_size || decoded.height() != tile_size {
        return Err(format!("{context} jpeg dimensions"));
    }
    let tile_rgba = decoded.to_rgba8();
    for ty in 0..tile_size {
        for tx in 0..tile_size {
            let src = tile_rgba.get_pixel(tx, ty);
            let x = offset_x + tx;
            let y = offset_y + ty;
            let idx = ((y * atlas_width + x) * 4) as usize;
            rgba[idx..idx + 4].copy_from_slice(&src.0);
        }
    }
    Ok(())
}

fn load_jpeg_tile(pack: &Path, entry: &ManifestTile, key: &str) -> Result<Vec<u8>, String> {
    if entry.derivation.is_some() {
        return Err(format!("spawn imagery rejects derived tile: {key}"));
    }
    if !is_lower_hex_sha256(&entry.sha256) {
        return Err(format!("spawn imagery invalid sha for {key}"));
    }
    let expected = jpeg_rel_from_tile_key(key)?;
    let rel = entry.file.strip_prefix('/').unwrap_or(&entry.file);
    if rel != expected {
        return Err(format!("spawn imagery file path contract: {key}"));
    }
    let path = pack.join(rel);
    let bytes = fs::read(&path).map_err(|e| format!("spawn imagery missing {path:?}: {e}"))?;
    if bytes.len() as u64 != entry.bytes {
        return Err(format!("spawn imagery size mismatch: {key}"));
    }
    if format!("{:x}", Sha256::digest(&bytes)) != entry.sha256 {
        return Err(format!("spawn imagery sha mismatch: {key}"));
    }
    if bytes.len() < 2 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return Err(format!("spawn imagery not jpeg: {key}"));
    }
    Ok(bytes)
}

/// Load, verify and stitch the permanent spawn window. Errors preserve coarse fallback.
pub fn try_load(project_root: &Path) -> Option<SpawnImageryAtlas> {
    match try_load_inner(project_root) {
        Ok(atlas) => Some(atlas),
        Err(error) => {
            log::info!("native Earth spawn imagery unavailable: {error}");
            None
        }
    }
}

fn try_load_inner(project_root: &Path) -> Result<SpawnImageryAtlas, String> {
    let manifest_path = project_root.join(MANIFEST_REL);
    let manifest_bytes = fs::read(&manifest_path)
        .map_err(|e| format!("spawn manifest {manifest_path:?}: {e}"))?;
    let manifest: Manifest = serde_json::from_slice(&manifest_bytes)
        .map_err(|e| format!("spawn manifest schema: {e}"))?;
    if manifest.version != 1 || manifest.source.id != "nasa-blue-marble" {
        return Err("spawn manifest source contract".into());
    }
    let pack = project_root.join(PACK_ROOT);
    let mut rgba = vec![0u8; terrain_atlas_rgba8_len()];
    for (key, offset_x, offset_y) in SPAWN_TILES {
        let entry = manifest
            .tiles
            .get(key)
            .ok_or_else(|| format!("spawn window missing tile: {key}"))?;
        let jpeg = load_jpeg_tile(&pack, entry, key)?;
        stitch_tile_rgba8_into_atlas(
            &mut rgba,
            TERRAIN_ATLAS_SIZE,
            &jpeg,
            offset_x,
            offset_y,
            TILE_SIZE,
            &format!("spawn {key}"),
        )?;
    }
    Ok(SpawnImageryAtlas {
        rgba: CpuRgbaAtlas {
            pixels: rgba,
            width: TERRAIN_ATLAS_SIZE,
            height: TERRAIN_ATLAS_SIZE,
        },
        terrain_tile: SPAWN_TERRAIN_TILE,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::{Path, PathBuf};

    fn project_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
    }

    fn temp_fixture_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "air-earth-spawn-{label}-{}",
            std::process::id()
        ))
    }

    fn remove_fixture_dir(dir: &Path) {
        let _ = std::fs::remove_dir_all(dir);
    }

    fn copy_installed_spawn_quartet(fixture_root: &Path) {
        let repo = project_root();
        let manifest_dst = fixture_root.join(MANIFEST_REL);
        std::fs::create_dir_all(manifest_dst.parent().unwrap()).unwrap();
        std::fs::copy(repo.join(MANIFEST_REL), &manifest_dst).unwrap();
        for (key, _, _) in SPAWN_TILES {
            let rel = format!("{}.jpg", key.strip_prefix("imagery/").unwrap());
            let src = repo.join(PACK_ROOT).join(&rel);
            let dst = fixture_root.join(PACK_ROOT).join(&rel);
            std::fs::create_dir_all(dst.parent().unwrap()).unwrap();
            std::fs::copy(&src, &dst).unwrap();
        }
    }

    #[test]
    fn spawn_imagery_loads_tracked_quartet_when_installed() {
        let root = project_root();
        let atlas = try_load_inner(&root).expect("installed spawn quartet must verify and stitch");
        assert_eq!(atlas.rgba.width, TERRAIN_ATLAS_SIZE);
        assert_eq!(atlas.rgba.height, TERRAIN_ATLAS_SIZE);
        assert_eq!(atlas.rgba.pixels.len(), terrain_atlas_rgba8_len());
        assert_eq!(atlas.terrain_tile, SPAWN_TERRAIN_TILE);
    }

    #[test]
    fn spawn_imagery_rejects_missing_manifest() {
        let dir = temp_fixture_dir("missing-manifest");
        remove_fixture_dir(&dir);
        let err = try_load_inner(&dir).expect_err("missing manifest must fail");
        assert!(err.contains("manifest"));
        remove_fixture_dir(&dir);
    }

    #[test]
    fn spawn_imagery_rejects_wrong_source_id() {
        let dir = temp_fixture_dir("wrong-source");
        remove_fixture_dir(&dir);
        copy_installed_spawn_quartet(&dir);
        let manifest_path = dir.join(MANIFEST_REL);
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&manifest_path).unwrap()).unwrap();
        manifest["source"]["id"] = serde_json::Value::String("not-nasa-blue-marble".into());
        std::fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        let err = try_load_inner(&dir).expect_err("wrong source id must fail");
        assert!(err.contains("source contract"));
        remove_fixture_dir(&dir);
    }

    #[test]
    fn spawn_imagery_rejects_missing_quartet_tile() {
        let dir = temp_fixture_dir("missing-tile");
        remove_fixture_dir(&dir);
        copy_installed_spawn_quartet(&dir);
        let manifest_path = dir.join(MANIFEST_REL);
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&manifest_path).unwrap()).unwrap();
        manifest["tiles"].as_object_mut().unwrap().remove(SPAWN_TILES[0].0);
        std::fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        let err = try_load_inner(&dir).expect_err("incomplete quartet must fail");
        assert!(err.contains("missing tile"));
        remove_fixture_dir(&dir);
    }

    #[test]
    fn spawn_imagery_rejects_wrong_manifest_file_path() {
        let dir = temp_fixture_dir("wrong-file-path");
        remove_fixture_dir(&dir);
        copy_installed_spawn_quartet(&dir);
        let manifest_path = dir.join(MANIFEST_REL);
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&manifest_path).unwrap()).unwrap();
        manifest["tiles"][SPAWN_TILES[0].0]["file"] =
            serde_json::Value::String("7/134/31.jpg".into());
        std::fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        let err = try_load_inner(&dir).expect_err("wrong manifest file path must fail");
        assert!(err.contains("file path contract"));
        remove_fixture_dir(&dir);
    }

    #[test]
    fn spawn_imagery_rejects_derived_manifest_tile() {
        let dir = temp_fixture_dir("derived-tile");
        remove_fixture_dir(&dir);
        copy_installed_spawn_quartet(&dir);
        let manifest_path = dir.join(MANIFEST_REL);
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&manifest_path).unwrap()).unwrap();
        manifest["tiles"][SPAWN_TILES[0].0]["derivation"] =
            serde_json::json!({ "method": "geographic-WMS-fragment-mosaic" });
        std::fs::write(
            &manifest_path,
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        let err = try_load_inner(&dir).expect_err("derived tile must fail");
        assert!(err.contains("rejects derived tile"));
        remove_fixture_dir(&dir);
    }
}