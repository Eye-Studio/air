//! Local indexed NASA BMNG pyramid (`tiles-lod`) metadata admission for world layer.
//! Matches `env/browser/indexed-imagery-pack.mjs` v3 manifest/level/column contracts.
//! CPU metadata and verified 2x2 window atlas admission; no renderer wiring.

use std::collections::BTreeMap;
use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde::Deserialize;
use sha2::{Digest, Sha256};

use super::earth_spawn_imagery::{stitch_tile_rgba8_into_atlas, CpuRgbaAtlas};

mod contract {
    include!(concat!(env!("OUT_DIR"), "/indexed-bmng-contract.rs"));
}
use contract::{
    BASE_MANIFEST_SHA256, MANIFEST_BYTES, MANIFEST_SHA256, MAX_ZOOM, METADATA_BYTE_LIMIT,
    MIN_ZOOM, PACK_ROOT_REL, RECIPE, SOURCE_SHA256, TILE_BYTE_LIMIT, TILE_SIZE,
    ZOOM_HEIGHT_FLOOR_M, ZOOM_HEIGHT_SCALE_M,
};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IndexedBmngZ7Tile {
    pub tile_key: String,
    pub jpeg_rel: String,
    pub bytes: u64,
    pub sha256: String,
    pub pack_rel: String,
}

/// Default installed `tiles-lod` pack relative to project root (pinned manifest in production).
pub fn indexed_bmng_pack_root_rel() -> &'static str {
    PACK_ROOT_REL
}

/// Camera-snapped z7 2×2 anchor; matches `imageryWindowAt(lat, lon, 7)` in `planet-imagery-window.mjs`.
#[derive(Clone, Debug, PartialEq)]
pub struct IndexedBmngImageryWindowAnchor {
    pub zoom: u32,
    pub x0: u32,
    pub y0: u32,
    pub window_key: String,
    pub bounds: IndexedBmngZ7WindowBounds,
    pub terrain_tile: [f32; 4],
}

/// Geographic bounds for one admitted z7 2×2 window (`imageryWindowAt` grid anchor).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct IndexedBmngZ7WindowBounds {
    pub lat_min: f64,
    pub lat_max: f64,
    pub lon_min: f64,
    pub lon_max: f64,
}

/// Verified CPU RGBA8 atlas plus `terrain_tile` ABI for one indexed BMNG window.
#[derive(Clone, Debug, PartialEq)]
pub struct IndexedBmngZ7WindowAtlas {
    pub rgba: CpuRgbaAtlas,
    pub terrain_tile: [f32; 4],
    pub window_key: String,
    pub bounds: IndexedBmngZ7WindowBounds,
    pub pack_rel: String,
}

#[derive(Clone, Debug)]
struct Z7WindowPlacement {
    tile_key: String,
    jpeg_rel: String,
    offset_x: u32,
    offset_y: u32,
}

#[derive(Clone, Debug)]
struct Z7WindowPlan {
    window_key: String,
    bounds: IndexedBmngZ7WindowBounds,
    terrain_tile: [f32; 4],
    columns: [u32; 2],
    rows: [u32; 2],
    placements: [Z7WindowPlacement; 4],
}

#[derive(Clone, Deserialize)]
struct FileEntry {
    file: String,
    bytes: u64,
    sha256: String,
}

#[derive(Deserialize)]
struct PyramidManifest {
    version: u32,
    status: String,
    recipe: String,
    #[serde(rename = "baseManifestSha256")]
    base_manifest_sha256: String,
    #[serde(rename = "sourceSha256")]
    source_sha256: String,
    #[serde(rename = "minZoom")]
    min_zoom: u32,
    #[serde(rename = "maxZoom")]
    max_zoom: u32,
    #[serde(rename = "tileSize")]
    tile_size: u32,
    levels: BTreeMap<String, FileEntry>,
}

#[derive(Deserialize)]
struct LevelIndex {
    version: u32,
    zoom: u32,
    columns: BTreeMap<String, FileEntry>,
}

#[derive(Deserialize)]
struct ColumnIndex {
    version: u32,
    tiles: BTreeMap<String, FileEntry>,
}

fn is_lower_hex_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn pack_rel_valid(pack_rel: &str) -> bool {
    pack_rel.starts_with("assets/world/")
        && !pack_rel.contains('\\')
        && !pack_rel.contains("..")
        && pack_rel
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_'))
}

fn canonical_rel_path(rel: &str) -> Result<&str, String> {
    if rel.is_empty()
        || rel.starts_with('/')
        || rel.contains('\\')
        || rel.contains("..")
        || rel.contains(':')
    {
        return Err("indexed BMNG non-canonical relative path".into());
    }
    for component in Path::new(rel).components() {
        if !matches!(component, Component::Normal(_)) {
            return Err("indexed BMNG non-canonical relative path".into());
        }
    }
    Ok(rel)
}

fn entry_valid(entry: &FileEntry, expected_file: &str, byte_limit: usize) -> bool {
    entry.file == expected_file
        && entry.bytes > 0
        && entry.bytes <= byte_limit as u64
        && is_lower_hex_sha256(&entry.sha256)
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn read_bounded(
    pack: &Path,
    rel: &str,
    limit: usize,
    expected: Option<&FileEntry>,
) -> Result<Vec<u8>, String> {
    let rel = canonical_rel_path(rel)?;
    let path = pack.join(rel);
    let mut file =
        File::open(&path).map_err(|e| format!("indexed BMNG missing {path:?}: {e}"))?;
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("indexed BMNG read {path:?}: {e}"))?;
    if bytes.is_empty() || bytes.len() > limit {
        return Err(format!("indexed BMNG byte budget: {rel}"));
    }
    if let Some(entry) = expected {
        if bytes.len() as u64 != entry.bytes {
            return Err(format!("indexed BMNG size mismatch: {rel}"));
        }
        if sha256_hex(&bytes) != entry.sha256 {
            return Err(format!("indexed BMNG sha mismatch: {rel}"));
        }
    }
    Ok(bytes)
}

fn validate_level_shell(value: &LevelIndex, zoom: u32) -> Result<(), String> {
    if value.version != 1 || value.zoom != zoom {
        return Err("indexed BMNG invalid imagery level".into());
    }
    Ok(())
}

fn validate_level_columns(value: &LevelIndex, zoom: u32) -> Result<(), String> {
    let count = 1u32 << zoom;
    let expected_columns = (count * 2) as usize;
    validate_level_shell(value, zoom)?;
    if value.columns.len() != expected_columns {
        return Err("indexed BMNG incomplete imagery level".into());
    }
    for x in 0..count * 2 {
        let key = format!("{zoom}/{x}");
        let file = format!("columns/{zoom}/{x}.json");
        let entry = value
            .columns
            .get(&key)
            .ok_or_else(|| "indexed BMNG incomplete imagery level".to_string())?;
        canonical_rel_path(&entry.file)?;
        if !entry_valid(entry, &file, METADATA_BYTE_LIMIT) {
            return Err("indexed BMNG invalid imagery column entry".into());
        }
    }
    Ok(())
}

fn validate_level_column_index(
    level: &LevelIndex,
    zoom: u32,
    x: u32,
) -> Result<&FileEntry, String> {
    let rows = 1u32 << zoom;
    if x >= rows * 2 {
        return Err("indexed BMNG imagery index coordinates".into());
    }
    let key = format!("{zoom}/{x}");
    let file = format!("columns/{zoom}/{x}.json");
    let entry = level
        .columns
        .get(&key)
        .ok_or_else(|| "indexed BMNG missing column".to_string())?;
    canonical_rel_path(&entry.file)?;
    if !entry_valid(entry, &file, METADATA_BYTE_LIMIT) {
        return Err("indexed BMNG invalid imagery column entry".into());
    }
    Ok(entry)
}

fn validate_column_tile_entries(
    column: &ColumnIndex,
    zoom: u32,
    x: u32,
    ys: &[u32],
) -> Result<(), String> {
    if column.version != 1 {
        return Err("indexed BMNG invalid imagery column".into());
    }
    let rows = 1u32 << zoom;
    for &y in ys {
        if y >= rows {
            return Err("indexed BMNG imagery index coordinates".into());
        }
        let key = format!("imagery/{zoom}/{x}/{y}");
        let file = format!("{zoom}/{x}/{y}.jpg");
        let entry = column
            .tiles
            .get(&key)
            .ok_or_else(|| "indexed BMNG tile missing from column".to_string())?;
        if !entry_valid(entry, &file, TILE_BYTE_LIMIT) {
            return Err("indexed BMNG invalid imagery tile entry".into());
        }
        if entry.file != jpeg_rel_from_tile_key(&key)? {
            return Err("indexed BMNG tile file path contract".into());
        }
    }
    Ok(())
}

fn load_level_index(
    pack: &Path,
    manifest: &PyramidManifest,
    zoom: u32,
) -> Result<LevelIndex, String> {
    let level_entry = manifest
        .levels
        .get(&zoom.to_string())
        .ok_or_else(|| format!("indexed BMNG missing level {zoom}"))?;
    let level_bytes =
        read_bounded(pack, &level_entry.file, METADATA_BYTE_LIMIT, Some(level_entry))?;
    let level: LevelIndex = serde_json::from_slice(&level_bytes)
        .map_err(|e| format!("indexed BMNG level schema: {e}"))?;
    Ok(level)
}

fn load_manifest_v3(
    pack: &Path,
    enforce_manifest_identity: bool,
) -> Result<(Vec<u8>, PyramidManifest), String> {
    let manifest_bytes = read_bounded(pack, "manifest.json", METADATA_BYTE_LIMIT, None)?;
    let manifest: PyramidManifest = serde_json::from_slice(&manifest_bytes)
        .map_err(|e| format!("indexed BMNG manifest schema: {e}"))?;
    validate_manifest_v3(&manifest_bytes, &manifest, enforce_manifest_identity)?;
    Ok((manifest_bytes, manifest))
}

pub fn contains_point_in_z7_window(
    bounds: IndexedBmngZ7WindowBounds,
    lat: f64,
    lon: f64,
) -> bool {
    if !(lat >= bounds.lat_min && lat <= bounds.lat_max) {
        return false;
    }
    let center = 0.5 * (bounds.lon_min + bounds.lon_max);
    let mut x = lon - center;
    x = ((x + 180.0) % 360.0 + 360.0) % 360.0 - 180.0;
    let lon_u = center + x;
    lon_u >= bounds.lon_min && lon_u <= bounds.lon_max
}

/// Snap camera geodetic degrees to the canonical z7 2×2 grid anchor.
pub fn imagery_window_at_z7(latitude: f64, longitude: f64) -> Result<IndexedBmngImageryWindowAnchor, String> {
    indexed_bmng_window_at(latitude, longitude, MAX_ZOOM)
}

pub fn indexed_bmng_zoom_for_height(height_m: f64) -> Option<u32> {
    if !height_m.is_finite() { return None; }
    let zoom = (ZOOM_HEIGHT_SCALE_M / height_m.max(ZOOM_HEIGHT_FLOOR_M)).log2().floor();
    Some(zoom.clamp(f64::from(MIN_ZOOM), f64::from(MAX_ZOOM)) as u32)
}

pub fn indexed_bmng_stable_zoom(height_m: f64, previous: Option<u32>) -> Option<u32> {
    let target = indexed_bmng_zoom_for_height(height_m)?;
    let Some(previous) = previous.filter(|z| (MIN_ZOOM..=MAX_ZOOM).contains(z)) else {
        return Some(target);
    };
    const DEADBAND: f64 = 0.05;
    if target < previous {
        let upper = ZOOM_HEIGHT_SCALE_M / f64::from(1u32 << previous);
        if height_m <= upper * (1.0 + DEADBAND) { return Some(previous); }
    } else if target > previous {
        let lower = ZOOM_HEIGHT_SCALE_M / f64::from(1u32 << (previous + 1));
        if height_m >= lower * (1.0 - DEADBAND) { return Some(previous); }
    }
    Some(target)
}

pub fn indexed_bmng_view_anchor(
    camera: crate::math::Vec3, forward: crate::math::Vec3, radius: f64, zoom: u32,
) -> crate::math::Vec3 {
    if zoom >= MAX_ZOOM || !radius.is_finite() || radius <= 0.0 { return camera; }
    let height = camera.length() - radius;
    let forward_length = forward.length();
    if !height.is_finite() || height <= 0.0 || !forward_length.is_finite() || forward_length <= 0.0 {
        return camera;
    }
    let ray = forward.scale(1.0 / forward_length);
    let inward = -camera.dot(ray);
    let radial = height * (2.0 * radius + height);
    let discriminant = inward * inward - radial;
    if inward <= 0.0 || discriminant <= 0.0 || !discriminant.is_finite() { return camera; }
    // The conjugate form keeps the near root accurate when the two terms nearly cancel.
    let distance = radial / (inward + discriminant.sqrt());
    camera.add(ray.scale(distance))
}

pub fn indexed_bmng_window_at(latitude: f64, longitude: f64, zoom: u32) -> Result<IndexedBmngImageryWindowAnchor, String> {
    let rows = imagery_level_rows(zoom)?;
    if !latitude.is_finite() || !longitude.is_finite() {
        return Err("indexed BMNG view coordinates".into());
    }
    if latitude < -90.0 || latitude > 90.0 {
        return Err("indexed BMNG latitude".into());
    }
    let cols = rows * 2;
    let step = 180.0 / rows as f64;
    let wrapped_lon = ((longitude % 360.0) + 540.0) % 360.0 - 180.0;
    let col = (wrapped_lon + 180.0) / step;
    let x0 = (col - 0.5).floor().rem_euclid(f64::from(cols)) as u32;
    let y0 = ((90.0 - latitude) / step - 0.5)
        .floor()
        .clamp(0.0, f64::from(rows - 2)) as u32;
    let plan = window_plan(zoom, x0, y0)?;
    Ok(IndexedBmngImageryWindowAnchor {
        zoom,
        x0,
        y0,
        window_key: plan.window_key,
        bounds: plan.bounds,
        terrain_tile: plan.terrain_tile,
    })
}

fn imagery_level_rows(zoom: u32) -> Result<u32, String> {
    if !(MIN_ZOOM..=MAX_ZOOM).contains(&zoom) {
        return Err("indexed BMNG imagery window zoom".into());
    }
    Ok(1u32 << zoom)
}

fn window_plan(zoom: u32, x0: u32, y0: u32) -> Result<Z7WindowPlan, String> {
    let rows = imagery_level_rows(zoom)?;
    if x0 >= rows * 2 || y0 >= rows - 1 {
        return Err("indexed BMNG imagery window coordinates".into());
    }
    let step = 180.0 / rows as f64;
    let lon_min = -180.0 + x0 as f64 * step;
    let lat_max = 90.0 - y0 as f64 * step;
    let bounds = IndexedBmngZ7WindowBounds {
        lat_min: lat_max - 2.0 * step,
        lat_max,
        lon_min,
        lon_max: lon_min + 2.0 * step,
    };
    let terrain_tile = [
        bounds.lat_max as f32,
        bounds.lon_min as f32,
        bounds.lon_max as f32,
        bounds.lat_min as f32,
    ];
    let columns = [x0, (x0 + 1) % (rows * 2)];
    let tile_rows = [y0, y0 + 1];
    let mut placements = Vec::with_capacity(4);
    for (grid_y, &tile_y) in tile_rows.iter().enumerate() {
        for (grid_x, &column_x) in columns.iter().enumerate() {
            let tile_key = format!("imagery/{zoom}/{column_x}/{tile_y}");
            let jpeg_rel = jpeg_rel_from_tile_key(&tile_key)?;
            placements.push(Z7WindowPlacement {
                tile_key,
                jpeg_rel,
                offset_x: (grid_x as u32) * TILE_SIZE,
                offset_y: (grid_y as u32) * TILE_SIZE,
            });
        }
    }
    Ok(Z7WindowPlan {
        window_key: format!("imagery-window/{zoom}/{x0}/{y0}"),
        bounds,
        terrain_tile,
        columns,
        rows: tile_rows,
        placements: placements
            .try_into()
            .map_err(|_| "indexed BMNG window placement".to_string())?,
    })
}

fn load_verified_column_for_rows(
    pack: &Path,
    level: &LevelIndex,
    zoom: u32,
    x: u32,
    ys: &[u32],
) -> Result<ColumnIndex, String> {
    let column_entry = validate_level_column_index(level, zoom, x)?;
    let column_bytes =
        read_bounded(pack, &column_entry.file, METADATA_BYTE_LIMIT, Some(column_entry))?;
    let column: ColumnIndex = serde_json::from_slice(&column_bytes)
        .map_err(|e| format!("indexed BMNG column schema: {e}"))?;
    validate_column_tile_entries(&column, zoom, x, ys)?;
    Ok(column)
}

fn validate_manifest_v3(
    bytes: &[u8],
    manifest: &PyramidManifest,
    enforce_manifest_identity: bool,
) -> Result<(), String> {
    if enforce_manifest_identity
        && (bytes.len() != MANIFEST_BYTES || sha256_hex(bytes) != MANIFEST_SHA256)
    {
        return Err("indexed BMNG pinned manifest identity".into());
    }
    if manifest.version != 3
        || manifest.status != "complete"
        || manifest.tile_size != TILE_SIZE
        || manifest.recipe != RECIPE
        || manifest.base_manifest_sha256 != BASE_MANIFEST_SHA256
        || manifest.source_sha256 != SOURCE_SHA256
        || manifest.min_zoom != MIN_ZOOM
        || manifest.max_zoom != MAX_ZOOM
        || !is_lower_hex_sha256(&manifest.source_sha256)
    {
        return Err("indexed BMNG incomplete global imagery index".into());
    }
    if manifest.levels.len() != 7 {
        return Err("indexed BMNG incomplete imagery pyramid".into());
    }
    for z in MIN_ZOOM..=MAX_ZOOM {
        let key = z.to_string();
        let file = format!("levels/{z}.json");
        let entry = manifest
            .levels
            .get(&key)
            .ok_or_else(|| "indexed BMNG incomplete imagery pyramid".to_string())?;
        if !entry_valid(entry, &file, METADATA_BYTE_LIMIT) {
            return Err("indexed BMNG invalid imagery level entry".into());
        }
    }
    Ok(())
}

fn z7_tile_key(x: u32, y: u32) -> Result<String, String> {
    const ZOOM: u32 = 7;
    let rows = 1u32 << ZOOM;
    if x >= rows * 2 || y >= rows {
        return Err("indexed BMNG imagery index coordinates".into());
    }
    Ok(format!("imagery/{ZOOM}/{x}/{y}"))
}

fn jpeg_rel_from_tile_key(key: &str) -> Result<String, String> {
    const PREFIX: &str = "imagery/";
    if !key.starts_with(PREFIX) {
        return Err(format!("indexed BMNG invalid tile key: {key}"));
    }
    let rest = &key[PREFIX.len()..];
    let (z, x, y) = match rest.split('/').collect::<Vec<_>>().as_slice() {
        [z, x, y] => (*z, *x, *y),
        _ => return Err(format!("indexed BMNG invalid tile key: {key}")),
    };
    for part in [z, x, y] {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return Err(format!("indexed BMNG invalid tile key: {key}"));
        }
    }
    Ok(format!("{z}/{x}/{y}.jpg"))
}

fn pack_dir(project_root: &Path, pack_rel: &str) -> Result<PathBuf, String> {
    if !pack_rel_valid(pack_rel) {
        return Err("indexed BMNG pack root".into());
    }
    let pack = project_root.join(pack_rel);
    if !pack.is_dir() {
        return Err(format!("indexed BMNG pack not installed: {pack_rel}"));
    }
    Ok(pack)
}

/// One-shot manifest admission for an installed pinned `tiles-lod` tree under a resource root.
/// Reads at most pinned `manifest.json` within the metadata byte budget (no JPEG I/O).
pub fn probe_installed_indexed_bmng_pack(project_root: &Path) -> bool {
    let Ok(pack) = pack_dir(project_root, PACK_ROOT_REL) else {
        return false;
    };
    load_manifest_v3(&pack, true).is_ok()
}

fn resolve_z7_tile_metadata_impl(
    project_root: &Path,
    pack_rel: &str,
    x: u32,
    y: u32,
    enforce_manifest_identity: bool,
) -> Result<IndexedBmngZ7Tile, String> {
    let tile_key = z7_tile_key(x, y)?;
    let jpeg_rel = jpeg_rel_from_tile_key(&tile_key)?;
    let pack = pack_dir(project_root, pack_rel)?;

    let (_, manifest) = load_manifest_v3(&pack, enforce_manifest_identity)?;
    let level = load_level_index(&pack, &manifest, MAX_ZOOM)?;
    validate_level_columns(&level, 7)?;

    let column_key = format!("7/{x}");
    let column_entry = level
        .columns
        .get(&column_key)
        .ok_or_else(|| "indexed BMNG missing column".to_string())?;
    let column_bytes =
        read_bounded(&pack, &column_entry.file, METADATA_BYTE_LIMIT, Some(column_entry))?;
    let column: ColumnIndex = serde_json::from_slice(&column_bytes)
        .map_err(|e| format!("indexed BMNG column schema: {e}"))?;
    if column.version != 1 {
        return Err("indexed BMNG invalid imagery column".into());
    }
    let rows = 1u32 << 7;
    if column.tiles.len() != rows as usize {
        return Err("indexed BMNG invalid imagery column".into());
    }
    for row in 0..rows {
        let key = format!("imagery/7/{x}/{row}");
        let file = format!("7/{x}/{row}.jpg");
        let entry = column
            .tiles
            .get(&key)
            .ok_or_else(|| "indexed BMNG invalid imagery column".to_string())?;
        if !entry_valid(entry, &file, TILE_BYTE_LIMIT) {
            return Err("indexed BMNG invalid imagery tile entry".into());
        }
    }

    let tile_entry = column
        .tiles
        .get(&tile_key)
        .ok_or_else(|| "indexed BMNG tile missing from column".to_string())?;
    if tile_entry.file != jpeg_rel {
        return Err("indexed BMNG tile file path contract".into());
    }

    Ok(IndexedBmngZ7Tile {
        tile_key,
        jpeg_rel,
        bytes: tile_entry.bytes,
        sha256: tile_entry.sha256.clone(),
        pack_rel: pack_rel.to_string(),
    })
}

/// Resolve verified metadata for one z7 tile under an explicitly installed `tiles-lod` root.
/// Reads at most manifest, `levels/7.json`, and `columns/7/{x}.json` (no bulk scan, no JPEG I/O).
/// Root `manifest.json` bytes/SHA are always pinned to the build-exported pyramid identity.
pub fn resolve_z7_tile_metadata(
    project_root: &Path,
    pack_rel: &str,
    x: u32,
    y: u32,
) -> Result<IndexedBmngZ7Tile, String> {
    resolve_z7_tile_metadata_impl(project_root, pack_rel, x, y, true)
}

#[cfg(test)]
pub(crate) fn resolve_z7_tile_metadata_test_seam(
    project_root: &Path,
    pack_rel: &str,
    x: u32,
    y: u32,
    enforce_manifest_identity: bool,
) -> Result<IndexedBmngZ7Tile, String> {
    resolve_z7_tile_metadata_impl(project_root, pack_rel, x, y, enforce_manifest_identity)
}

fn admit_indexed_bmng_window_atlas_impl(
    project_root: &Path,
    pack_rel: &str,
    zoom: u32,
    x0: u32,
    y0: u32,
    enforce_manifest_identity: bool,
) -> Result<IndexedBmngZ7WindowAtlas, String> {
    let plan = window_plan(zoom, x0, y0)?;
    let pack = pack_dir(project_root, pack_rel)?;
    let (_, manifest) = load_manifest_v3(&pack, enforce_manifest_identity)?;
    let level = load_level_index(&pack, &manifest, zoom)?;
    validate_level_shell(&level, zoom)?;

    let mut tile_entries: BTreeMap<String, FileEntry> = BTreeMap::new();
    for &column_x in &plan.columns {
        let column = load_verified_column_for_rows(&pack, &level, zoom, column_x, &plan.rows)?;
        for &tile_y in &plan.rows {
            let key = format!("imagery/{zoom}/{column_x}/{tile_y}");
            let entry = column
                .tiles
                .get(&key)
                .ok_or_else(|| "indexed BMNG tile missing from column".to_string())?
                .clone();
            tile_entries.insert(key, entry);
        }
    }

    let atlas_size = TILE_SIZE * 2;
    let mut rgba = vec![0u8; (atlas_size * atlas_size * 4) as usize];
    for placement in &plan.placements {
        let entry = tile_entries
            .get(&placement.tile_key)
            .ok_or_else(|| format!("indexed BMNG window missing tile: {}", placement.tile_key))?;
        let jpeg = read_bounded(&pack, &placement.jpeg_rel, TILE_BYTE_LIMIT, Some(entry))?;
        if jpeg.len() < 2 || jpeg[0] != 0xff || jpeg[1] != 0xd8 {
            return Err(format!("indexed BMNG not jpeg: {}", placement.tile_key));
        }
        stitch_tile_rgba8_into_atlas(
            &mut rgba,
            atlas_size,
            &jpeg,
            placement.offset_x,
            placement.offset_y,
            TILE_SIZE,
            &format!("indexed BMNG {}", placement.tile_key),
        )?;
    }

    Ok(IndexedBmngZ7WindowAtlas {
        rgba: CpuRgbaAtlas {
            pixels: rgba,
            width: atlas_size,
            height: atlas_size,
        },
        terrain_tile: plan.terrain_tile,
        window_key: plan.window_key,
        bounds: plan.bounds,
        pack_rel: pack_rel.to_string(),
    })
}

/// Load, verify, and stitch one pinned z7 2×2 window from indexed `tiles-lod` members only.
pub fn admit_indexed_bmng_z7_window_atlas(
    project_root: &Path,
    pack_rel: &str,
    x0: u32,
    y0: u32,
) -> Result<IndexedBmngZ7WindowAtlas, String> {
    admit_indexed_bmng_window_atlas(project_root, pack_rel, MAX_ZOOM, x0, y0)
}

pub fn admit_indexed_bmng_window_atlas(
    project_root: &Path, pack_rel: &str, zoom: u32, x0: u32, y0: u32,
) -> Result<IndexedBmngZ7WindowAtlas, String> {
    admit_indexed_bmng_window_atlas_impl(project_root, pack_rel, zoom, x0, y0, true)
}

#[cfg(test)]
pub(crate) fn admit_indexed_bmng_z7_window_atlas_test_seam(
    project_root: &Path,
    pack_rel: &str,
    x0: u32,
    y0: u32,
    enforce_manifest_identity: bool,
) -> Result<IndexedBmngZ7WindowAtlas, String> {
    admit_indexed_bmng_window_atlas_impl(project_root, pack_rel, MAX_ZOOM, x0, y0, enforce_manifest_identity)
}

/// Optional JPEG load after metadata resolution; verifies size, SHA, and JPEG magic.
pub fn load_verified_z7_tile_jpeg(
    project_root: &Path,
    tile: &IndexedBmngZ7Tile,
) -> Result<Vec<u8>, String> {
    let pack = pack_dir(project_root, &tile.pack_rel)?;
    let entry = FileEntry {
        file: tile.jpeg_rel.clone(),
        bytes: tile.bytes,
        sha256: tile.sha256.clone(),
    };
    let bytes = read_bounded(&pack, &tile.jpeg_rel, TILE_BYTE_LIMIT, Some(&entry))?;
    if bytes.len() < 2 || bytes[0] != 0xff || bytes[1] != 0xd8 {
        return Err(format!("indexed BMNG not jpeg: {}", tile.tile_key));
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn project_root() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..")
    }

    fn temp_fixture_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "air-indexed-bmng-{label}-{}",
            std::process::id()
        ))
    }

    fn remove_fixture_dir(dir: &Path) {
        let _ = std::fs::remove_dir_all(dir);
    }

    fn put_json(dir: &Path, rel: &str, value: &serde_json::Value) -> FileEntry {
        let bytes = serde_json::to_vec(value).unwrap();
        assert!(bytes.len() <= METADATA_BYTE_LIMIT, "fixture metadata budget");
        let path = dir.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &bytes).unwrap();
        FileEntry {
            file: rel.to_string(),
            bytes: bytes.len() as u64,
            sha256: sha256_hex(&bytes),
        }
    }

    fn sync_manifest_level_entry(pack: &Path, z: u32, level_entry: &FileEntry) {
        let manifest_path = pack.join("manifest.json");
        if !manifest_path.is_file() {
            return;
        }
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&manifest_path).unwrap()).unwrap();
        manifest["levels"][z.to_string()] = serde_json::json!({
            "file": level_entry.file,
            "bytes": level_entry.bytes,
            "sha256": level_entry.sha256,
        });
        put_json(pack, "manifest.json", &manifest);
    }

    fn sync_level_column_index(pack: &Path, z: u32, x: u32, column_entry: &FileEntry) {
        let level_rel = format!("levels/{z}.json");
        let level_path = pack.join(&level_rel);
        let mut level: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&level_path).unwrap()).unwrap();
        let key = format!("{z}/{x}");
        level["columns"][key] = serde_json::json!({
            "file": column_entry.file,
            "bytes": column_entry.bytes,
            "sha256": column_entry.sha256,
        });
        let level_entry = put_json(pack, &level_rel, &level);
        sync_manifest_level_entry(pack, z, &level_entry);
    }

    fn write_column_with_rows(pack: &Path, z: u32, x: u32, rows: &[u32]) {
        let full_rows = 1usize << z;
        let mut tiles = serde_json::Map::new();
        for y in 0..full_rows {
            let sha = if rows.contains(&(y as u32)) {
                "b".repeat(64)
            } else {
                "c".repeat(64)
            };
            let bytes = if rows.contains(&(y as u32)) { 4 } else { 8 };
            tiles.insert(
                format!("imagery/{z}/{x}/{y}"),
                serde_json::json!({
                    "file": format!("{z}/{x}/{y}.jpg"),
                    "bytes": bytes,
                    "sha256": sha,
                }),
            );
        }
        let column_entry = put_json(
            pack,
            &format!("columns/{z}/{x}.json"),
            &serde_json::json!({ "version": 1, "tiles": tiles }),
        );
        sync_level_column_index(pack, z, x, &column_entry);
    }

    fn write_fixture_jpeg(pack: &Path, rel: &str, bytes: &[u8]) {
        let path = pack.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    /// **Labeled test fixture** — not the installed `tiles-lod` pack; pins match export contract.
    fn write_v3_z7_fixture(pack: &Path, mutate: impl FnOnce(&mut serde_json::Value)) {
        let mut levels = serde_json::Map::new();
        for z in 1..=7 {
            let mut columns = serde_json::Map::new();
            let count = 1usize << z;
            for x in 0..count * 2 {
                columns.insert(
                    format!("{z}/{x}"),
                    serde_json::json!({
                        "file": format!("columns/{z}/{x}.json"),
                        "bytes": 4,
                        "sha256": "a".repeat(64),
                    }),
                );
            }
            let level_entry = put_json(
                pack,
                &format!("levels/{z}.json"),
                &serde_json::json!({ "version": 1, "zoom": z, "columns": columns }),
            );
            levels.insert(z.to_string(), serde_json::json!({
                "file": level_entry.file,
                "bytes": level_entry.bytes,
                "sha256": level_entry.sha256,
            }));
        }

        write_column_with_rows(pack, 7, 0, &[0, 1]);
        let level7_bytes = std::fs::read(pack.join("levels/7.json")).unwrap();
        levels.insert(
            "7".to_string(),
            serde_json::json!({
                "file": "levels/7.json",
                "bytes": level7_bytes.len(),
                "sha256": sha256_hex(&level7_bytes),
            }),
        );

        let mut manifest = serde_json::json!({
            "version": 3,
            "status": "complete",
            "recipe": RECIPE,
            "baseManifestSha256": BASE_MANIFEST_SHA256,
            "sourceSha256": SOURCE_SHA256,
            "minZoom": MIN_ZOOM,
            "maxZoom": MAX_ZOOM,
            "tileSize": TILE_SIZE,
            "levels": levels,
        });
        mutate(&mut manifest);
        put_json(pack, "manifest.json", &manifest);
    }

    fn resolve_fixture_metadata(
        root: &Path,
        pack_rel: &str,
        x: u32,
        y: u32,
    ) -> Result<IndexedBmngZ7Tile, String> {
        resolve_z7_tile_metadata_test_seam(root, pack_rel, x, y, false)
    }

    #[test]
    fn probe_installed_pack_is_false_when_missing_or_invalid() {
        let root = temp_fixture_dir("probe-missing");
        remove_fixture_dir(&root);
        assert!(!probe_installed_indexed_bmng_pack(&root));
        let pack_rel = PACK_ROOT_REL;
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        assert!(!probe_installed_indexed_bmng_pack(&root));
        remove_fixture_dir(&root);
    }

    #[test]
    fn production_entry_rejects_unpinned_synthetic_manifest() {
        let root = temp_fixture_dir("pinned");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        let err = resolve_z7_tile_metadata(&root, pack_rel, 0, 0).expect_err("synthetic manifest");
        assert!(err.contains("pinned manifest identity"));
        remove_fixture_dir(&root);
    }

    #[test]
    fn z7_origin_metadata_matches_browser_index_contract_fixture() {
        let root = temp_fixture_dir("ok");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        let tile = resolve_fixture_metadata(&root, pack_rel, 0, 0).expect("fixture metadata path");
        assert_eq!(tile.tile_key, "imagery/7/0/0");
        assert_eq!(tile.jpeg_rel, "7/0/0.jpg");
        assert_eq!(tile.bytes, 4);
        assert_eq!(tile.sha256, "b".repeat(64));
        remove_fixture_dir(&root);
    }

    #[test]
    fn fixture_jpeg_load_verifies_sha_and_magic() {
        let root = temp_fixture_dir("jpeg");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        let jpeg = [0xff, 0xd8, 0xff, 0xd9];
        write_fixture_jpeg(&pack, "7/0/0.jpg", &jpeg);
        let tile = resolve_fixture_metadata(&root, pack_rel, 0, 0).unwrap();
        let err = load_verified_z7_tile_jpeg(&root, &tile).expect_err("fixture sha still pins placeholder");
        assert!(err.contains("sha"));
        remove_fixture_dir(&root);
    }

    #[test]
    fn rejects_invalid_pack_root_and_coordinates() {
        let root = temp_fixture_dir("reject-root");
        assert!(resolve_z7_tile_metadata(&root, "https://evil", 0, 0).is_err());
        assert!(resolve_z7_tile_metadata(&root, "../outside", 0, 0).is_err());
        assert!(resolve_z7_tile_metadata(&root, PACK_ROOT_REL, 9999, 0).is_err());
        remove_fixture_dir(&root);
    }

    #[test]
    fn rejects_foreign_base_manifest_in_fixture() {
        let root = temp_fixture_dir("foreign-base");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |manifest| {
            manifest["baseManifestSha256"] = serde_json::Value::String("c".repeat(64));
        });
        let err = resolve_fixture_metadata(&root, pack_rel, 0, 0).expect_err("foreign base");
        assert!(err.contains("incomplete"));
        remove_fixture_dir(&root);
    }

    #[test]
    fn rejects_path_traversal_column_entry_without_extra_reads() {
        let root = temp_fixture_dir("traversal");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        let level_path = pack.join("levels/7.json");
        let mut level: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&level_path).unwrap()).unwrap();
        level["columns"]["7/0"]["file"] = serde_json::Value::String("../outside.json".into());
        let level_bytes = serde_json::to_vec(&level).unwrap();
        std::fs::write(&level_path, &level_bytes).unwrap();
        let manifest_path = pack.join("manifest.json");
        let mut manifest: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&manifest_path).unwrap()).unwrap();
        manifest["levels"]["7"]["bytes"] = serde_json::json!(level_bytes.len());
        manifest["levels"]["7"]["sha256"] = serde_json::Value::String(sha256_hex(&level_bytes));
        std::fs::write(manifest_path, serde_json::to_vec(&manifest).unwrap()).unwrap();
        let err = resolve_fixture_metadata(&root, pack_rel, 0, 0).expect_err("traversal");
        assert!(err.contains("canonical"));
        remove_fixture_dir(&root);
    }

    #[test]
    fn read_bounded_rejects_metadata_over_budget_in_one_open() {
        let root = temp_fixture_dir("over-budget");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        std::fs::create_dir_all(&pack).unwrap();
        let oversize = vec![b'x'; METADATA_BYTE_LIMIT + 2];
        std::fs::write(pack.join("manifest.json"), &oversize).unwrap();
        let err = read_bounded(&pack, "manifest.json", METADATA_BYTE_LIMIT, None).expect_err("over budget");
        assert!(err.contains("byte budget"));
        remove_fixture_dir(&root);
    }

    #[test]
    fn pinned_manifest_required_for_non_default_install_rel() {
        let root = temp_fixture_dir("alt-rel");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/alt-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        let err = resolve_z7_tile_metadata(&root, pack_rel, 0, 0).expect_err("alt rel still pins");
        assert!(err.contains("pinned manifest identity"));
        remove_fixture_dir(&root);
    }

    #[test]
    fn z7_window_plan_matches_spawn_terrain_tile_abi() {
        use crate::world::earth_spawn_imagery::SPAWN_TERRAIN_TILE;
        let plan = window_plan(7, 127, 47).expect("spawn window grid");
        assert_eq!(plan.window_key, "imagery-window/7/127/47");
        assert_eq!(plan.terrain_tile, SPAWN_TERRAIN_TILE);
        assert_eq!(plan.placements.len(), 4);
        assert_eq!(plan.placements[0].tile_key, "imagery/7/127/47");
        assert_eq!(plan.placements[3].tile_key, "imagery/7/128/48");
    }

    #[test]
    fn imagery_window_at_z7_matches_spawn_anchor() {
        let anchor = imagery_window_at_z7(23.0, 0.0).expect("spawn geodetic");
        assert_eq!(anchor.window_key, "imagery-window/7/127/47");
        assert_eq!(anchor.x0, 127);
        assert_eq!(anchor.y0, 47);
        assert!(contains_point_in_z7_window(anchor.bounds, 23.0, 0.0));
        assert!(!contains_point_in_z7_window(anchor.bounds, 60.0, 0.0));
    }

    #[test]
    fn indexed_bmng_pyramid_uses_level_correct_bounds_and_keys() {
        for zoom in 1..=7 {
            let rows = 1 << zoom;
            let anchor = indexed_bmng_window_at(-90.0, 180.0, zoom).unwrap();
            assert_eq!((anchor.x0, anchor.y0), (2 * rows - 1, rows - 2));
            let plan = window_plan(zoom, anchor.x0, anchor.y0).unwrap();
            assert_eq!(plan.columns, [2 * rows - 1, 0]);
            assert_eq!(plan.placements[3].jpeg_rel, format!("{zoom}/0/{}.jpg", rows - 1));
            assert_eq!(plan.bounds.lat_min, -90.0);
            assert!(contains_point_in_z7_window(anchor.bounds, -90.0, -180.0));
        }
        assert!(indexed_bmng_window_at(0.0, 0.0, 0).is_err());
        assert!(window_plan(8, 0, 0).is_err());
    }

    #[test]
    #[ignore = "AIR_INDEXED_BMNG_Z6_FIXTURE root with pinned z6 columns 63/64 and rows 23/24"]
    fn indexed_bmng_pyramid_admits_real_z6() {
        let root = PathBuf::from(std::env::var_os("AIR_INDEXED_BMNG_Z6_FIXTURE").expect("explicit z6 fixture"));
        let anchor = indexed_bmng_window_at(23.0, 0.0, 6).unwrap();
        assert_eq!((anchor.x0, anchor.y0), (63, 23));
        let atlas = admit_indexed_bmng_window_atlas(&root, PACK_ROOT_REL, 6, anchor.x0, anchor.y0).unwrap();
        assert_eq!(atlas.window_key, "imagery-window/6/63/23");
        assert_eq!(atlas.terrain_tile, [25.3125, -2.8125, 2.8125, 19.6875]);
        assert_eq!(atlas.rgba.pixels.len(), (TILE_SIZE * TILE_SIZE * 16) as usize);
        assert!(atlas.rgba.pixels.chunks_exact(4).all(|pixel| pixel[3] == 255));
    }

    #[test]
    fn indexed_bmng_z7_wraps_dateline_and_clamps_polar_rows() {
        for (lat, row) in [(90.0, 0), (-90.0, 126)] {
            for lon in [-180.0, 180.0] {
                let anchor = imagery_window_at_z7(lat, lon).unwrap();
                assert_eq!((anchor.x0, anchor.y0), (255, row));
                assert!(contains_point_in_z7_window(anchor.bounds, lat, lon));
                let plan = window_plan(7, anchor.x0, row).unwrap();
                assert_eq!(plan.columns, [255, 0]);
                assert_eq!(plan.placements[1].jpeg_rel, format!("7/0/{row}.jpg"));
                assert_eq!([anchor.bounds.lon_min, anchor.bounds.lon_max], [178.59375, 181.40625]);
            }
        }
        assert!(window_plan(7, 256, 0).is_err());
        assert!(window_plan(7, 0, 127).is_err());
    }

    fn labeled_z7_jpeg_512() -> Vec<u8> {
        let img = image::ImageBuffer::from_fn(512, 512, |x, y| {
            image::Rgba([(x % 256) as u8, (y % 256) as u8, 40, 255])
        });
        let mut jpeg = Vec::new();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85);
        encoder.encode_image(&img).expect("labeled fixture jpeg encode");
        jpeg
    }

    fn patch_column_row_metadata(pack: &Path, z: u32, x: u32, y: u32, bytes: u64, sha256: &str) {
        let column_rel = format!("columns/{z}/{x}.json");
        let mut column: serde_json::Value = serde_json::from_slice(
            &std::fs::read(pack.join(&column_rel)).unwrap(),
        )
        .unwrap();
        let key = format!("imagery/{z}/{x}/{y}");
        column["tiles"][&key]["bytes"] = serde_json::json!(bytes);
        column["tiles"][&key]["sha256"] = serde_json::Value::String(sha256.into());
        let column_entry = put_json(pack, &column_rel, &column);
        sync_level_column_index(pack, z, x, &column_entry);
    }

    #[test]
    fn fixture_window_atlas_stitches_four_jpegs() {
        let root = temp_fixture_dir("window-atlas");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        write_column_with_rows(&pack, 7, 1, &[0, 1]);
        let jpeg = labeled_z7_jpeg_512();
        let digest = sha256_hex(&jpeg);
        for rel in ["7/0/0", "7/1/0", "7/0/1", "7/1/1"] {
            let path = pack.join(format!("{rel}.jpg"));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, &jpeg).unwrap();
            let parts: Vec<_> = rel.split('/').collect();
            patch_column_row_metadata(
                &pack,
                parts[0].parse().unwrap(),
                parts[1].parse().unwrap(),
                parts[2].parse().unwrap(),
                jpeg.len() as u64,
                &digest,
            );
        }
        let atlas =
            admit_indexed_bmng_z7_window_atlas_test_seam(&root, pack_rel, 0, 0, false)
                .expect("window atlas from fixture");
        assert_eq!(atlas.window_key, "imagery-window/7/0/0");
        assert_eq!(atlas.rgba.width, TILE_SIZE * 2);
        assert_eq!(atlas.rgba.height, TILE_SIZE * 2);
        assert_eq!(atlas.rgba.pixels.len(), (TILE_SIZE * 2 * TILE_SIZE * 2 * 4) as usize);
        remove_fixture_dir(&root);
    }

    #[test]
    fn fixture_window_fails_closed_on_missing_quartet_member() {
        let root = temp_fixture_dir("window-missing");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        write_column_with_rows(&pack, 7, 1, &[0, 1]);
        let jpeg = [0xff, 0xd8, 0xff, 0xd9];
        write_fixture_jpeg(&pack, "7/0/0.jpg", &jpeg);
        let err = admit_indexed_bmng_z7_window_atlas_test_seam(&root, pack_rel, 0, 0, false)
            .expect_err("missing jpeg must fail closed");
        assert!(err.contains("missing") || err.contains("mismatch") || err.contains("sha"));
        remove_fixture_dir(&root);
    }

    #[test]
    fn production_window_entry_rejects_unpinned_synthetic_manifest() {
        let root = temp_fixture_dir("window-pinned");
        remove_fixture_dir(&root);
        let pack_rel = "assets/world/imagery/fixture-indexed-bmng-tiles-lod";
        let pack = root.join(pack_rel);
        write_v3_z7_fixture(&pack, |_| {});
        write_column_with_rows(&pack, 7, 1, &[0, 1]);
        let err = admit_indexed_bmng_z7_window_atlas(&root, pack_rel, 0, 0)
            .expect_err("synthetic manifest");
        assert!(err.contains("pinned manifest identity"));
        remove_fixture_dir(&root);
    }

    fn qa_atlas_column_rgba8_equal(
        a: &CpuRgbaAtlas,
        a_x0: u32,
        b: &CpuRgbaAtlas,
        b_x0: u32,
        column_w: u32,
    ) {
        assert_eq!(a.width, b.width);
        assert_eq!(a.height, b.height);
        for y in 0..a.height {
            for x in 0..column_w {
                let ai = ((y * a.width + a_x0 + x) * 4) as usize;
                let bi = ((y * b.width + b_x0 + x) * 4) as usize;
                assert_eq!(
                    &a.pixels[ai..ai + 4],
                    &b.pixels[bi..bi + 4],
                    "QA adjacent-window seam mismatch at row {y} col {x}"
                );
            }
        }
    }

    fn qa_atlas_columns_rgba8_differ(
        a: &CpuRgbaAtlas,
        a_x0: u32,
        b: &CpuRgbaAtlas,
        b_x0: u32,
        column_w: u32,
    ) {
        assert_eq!(a.width, b.width);
        assert_eq!(a.height, b.height);
        for y in 0..a.height {
            for x in 0..column_w {
                let ai = ((y * a.width + a_x0 + x) * 4) as usize;
                let bi = ((y * b.width + b_x0 + x) * 4) as usize;
                if a.pixels[ai..ai + 4] != b.pixels[bi..bi + 4] {
                    return;
                }
            }
        }
        panic!("QA non-overlap halves identical (columns 127 vs 129 must differ)");
    }

    #[test]
    #[ignore = "AIR_INDEXED_BMNG_QA_FIXTURE root with PACK_ROOT_REL staged 11-file adjacent-z7 chain"]
    fn qa_fixture_admits_west_and_east_windows_from_env() {
        use crate::world::earth_spawn_imagery::SPAWN_TERRAIN_TILE;
        let qa_root = std::env::var("AIR_INDEXED_BMNG_QA_FIXTURE").expect("explicit QA fixture root");
        let project_root = PathBuf::from(qa_root);
        let pack_rel = PACK_ROOT_REL;
        assert!(
            project_root.join(pack_rel).join("manifest.json").is_file(),
            "QA root must contain {pack_rel}/manifest.json"
        );
        let west =
            admit_indexed_bmng_z7_window_atlas(&project_root, pack_rel, 127, 47).expect("west QA window");
        assert_eq!(west.window_key, "imagery-window/7/127/47");
        assert_eq!(west.terrain_tile, SPAWN_TERRAIN_TILE);
        assert_eq!(west.rgba.width, TILE_SIZE * 2);
        let east = admit_indexed_bmng_z7_window_atlas(&project_root, pack_rel, 128, 47).expect("east QA window");
        assert_eq!(east.window_key, "imagery-window/7/128/47");
        let step = 180.0 / 128.0;
        assert_eq!(east.bounds.lon_min, 0.0);
        assert!((east.bounds.lon_max - 2.0 * step).abs() < 1e-9);
        assert_ne!(east.bounds.lon_min, west.bounds.lon_min);
        qa_atlas_column_rgba8_equal(&west.rgba, TILE_SIZE, &east.rgba, 0, TILE_SIZE);
        qa_atlas_columns_rgba8_differ(&west.rgba, 0, &east.rgba, TILE_SIZE, TILE_SIZE);
    }

    #[test]
    #[ignore = "AIR_INDEXED_BMNG_DATELINE_FIXTURE root with pinned columns 255/0 and rows 47/48"]
    fn indexed_bmng_dateline_atlas_matches_real_jpeg_quadrants() {
        let root = PathBuf::from(
            std::env::var_os("AIR_INDEXED_BMNG_DATELINE_FIXTURE").expect("explicit dateline fixture"),
        );
        let east = imagery_window_at_z7(23.0, 179.9).unwrap();
        let west = imagery_window_at_z7(23.0, -179.9).unwrap();
        assert_eq!(east.window_key, west.window_key);
        assert_eq!((east.x0, east.y0), (255, 47));
        let atlas = admit_indexed_bmng_z7_window_atlas(&root, PACK_ROOT_REL, east.x0, east.y0)
            .expect("pinned dateline atlas");
        let side = TILE_SIZE as usize;
        assert_eq!(atlas.rgba.width as usize, 2 * side);
        for (dy, y) in [47, 48].into_iter().enumerate() {
            for (dx, x) in [255, 0].into_iter().enumerate() {
                let tile = resolve_z7_tile_metadata(&root, PACK_ROOT_REL, x, y).unwrap();
                let jpeg = load_verified_z7_tile_jpeg(&root, &tile).unwrap();
                let rgba = image::load_from_memory(&jpeg).unwrap().to_rgba8().into_raw();
                for row in 0..side {
                    let start = ((dy * side + row) * 2 * side + dx * side) * 4;
                    assert_eq!(&atlas.rgba.pixels[start..start + side * 4],
                        &rgba[row * side * 4..(row + 1) * side * 4], "tile {x}/{y}, row {row}");
                }
            }
        }
    }

    #[test]
    #[ignore = "Requires AIR_NATIVE_BMNG_DATA_ROOT pointing at an installed BMNG pyramid"]
    fn resolve_from_explicit_installed_pack() {
        let root = std::path::PathBuf::from(
            std::env::var_os("AIR_NATIVE_BMNG_DATA_ROOT").expect("explicit BMNG project root"),
        );
        assert!(root.is_absolute(), "BMNG project root must be absolute");
        let tile = resolve_z7_tile_metadata(&root, PACK_ROOT_REL, 0, 0)
            .expect("installed tiles-lod must verify pinned z7 metadata");
        assert_eq!(tile.jpeg_rel, "7/0/0.jpg");
    }
}
