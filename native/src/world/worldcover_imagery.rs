//! CPU-only WorldCover annual-v3 offline tile admission and bounded 1024² atlas prep.
//! Matches `tools/world-detail-store.mjs`, `tools/prepare-worldcover-detail.mjs`, and
//! `engine/world/planet-imagery-grid.mjs`. No renderer hookup.
//!
//! Cooked PNG ABI (see `tools/cook-worldcover-tile.mjs` and `shaders/webgpu/ray-scene.js`):
//! RGB is IEC sRGB of unpremultiplied linear reflectance; A is linear coverage in 0..255.
//! Nodata is all-zero RGB with A=0. Decode workers build a full linear-premultiplied
//! `Rgba8Unorm` mip chain matching browser `sampleGroundTexture` (`earth_spawn_imagery.rs`).

use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use image::GenericImageView;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use super::earth_spawn_imagery::{
    build_terrain_imagery_gpu_mips, CpuRgbaAtlas, TerrainImageryGpuChain,
    TerrainImagerySourceLayout, TERRAIN_IMAGERY_MIP_LEVELS,
};

pub const ANNUAL_V3_RECIPE: &str =
    "worldcover2021-2020-erp-rgbnir-overview-linear-srgb-alpha-png-v3";
/// Cook root under the native resource mount; matches `tools/prepare-worldcover-detail.mjs`.
pub const PACKAGED_ANNUAL_V3_REL: &str = "assets/world/imagery/esa-worldcover-2021/annual-v3";
pub const WORLDCOVER_MIN_ZOOM: u32 = 8;
pub const WORLDCOVER_MAX_ZOOM: u32 = 14;
pub const WORLDCOVER_TILE_EDGE: u32 = 512;
pub const WORLDCOVER_ATLAS_EDGE: u32 = 1024;
pub const WORLDCOVER_TILE_BYTE_LIMIT: usize = 2 * 1024 * 1024;
pub const WORLDCOVER_RECEIPT_BYTE_LIMIT: usize = 65_536;
pub const WORLDCOVER_ATLAS_TILE_BUDGET: usize = 8;
/// Nominal source posting from `WORLDCOVER_SOURCE.sourceResolutionMeters`; atlas texels are resampled.
pub const WORLDCOVER_SOURCE_RESOLUTION_METERS: f32 = 10.0;

const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const ACCEPTED_STATUSES: &[&str] = &["complete-tile", "migrated-tile"];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PlanetImageryBounds {
    pub lat_min: f64,
    pub lat_max: f64,
    pub lon_min: f64,
    pub lon_max: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PlanetImageryTile {
    pub key: String,
    pub zoom: u32,
    pub x: u32,
    pub y: u32,
    pub bounds: PlanetImageryBounds,
}

/// Decoded-RGBA alpha histogram after PNG quantization.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WorldcoverAlphaStatistics {
    /// Pixels with quantized linear coverage exactly zero (`A == 0`).
    pub zero_alpha_pixels: u32,
    /// Pixels with `0 < A < 255` (linear coverage strictly below 1 after quantization).
    pub partial_coverage_pixels: u32,
}

impl WorldcoverAlphaStatistics {
    /// Quantized PNG pixels that are not full coverage (`A == 0` or `0 < A < 255`).
    pub fn quantized_nonopaque_pixels(self) -> u32 {
        self.zero_alpha_pixels + self.partial_coverage_pixels
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct WorldcoverPreparedTile {
    pub pixels: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub tile: PlanetImageryTile,
    /// Receipt `nodataPixels` (cooker linear coverage `< 1 - 1e-10` before quantization).
    pub receipt_nodata_pixels: Option<u32>,
    pub zero_alpha_pixels: u32,
    pub partial_coverage_pixels: u32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct WorldcoverOfflineAtlas {
    pub rgba: CpuRgbaAtlas,
    pub gpu_mips: TerrainImageryGpuChain,
    pub terrain_tile: [f32; 4],
    pub bounds: PlanetImageryBounds,
    pub tile_keys: Vec<String>,
}

/// Honest native host limits for cooked WorldCover pixels (no fake mips or sRGB views).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WorldcoverHostImageryAbi {
    pub gpu_format: &'static str,
    pub mip_levels: u32,
    pub premultiplied_mips_required: bool,
    pub srgb_view_required: bool,
}

pub const HOST_IMAGERY_ABI: WorldcoverHostImageryAbi = WorldcoverHostImageryAbi {
    gpu_format: "wgpu::TextureFormat::Rgba8Unorm",
    mip_levels: TERRAIN_IMAGERY_MIP_LEVELS,
    premultiplied_mips_required: true,
    srgb_view_required: true,
};

#[derive(Deserialize)]
struct ReceiptBounds {
    #[serde(rename = "latMin")]
    lat_min: f64,
    #[serde(rename = "latMax")]
    lat_max: f64,
    #[serde(rename = "lonMin")]
    lon_min: f64,
    #[serde(rename = "lonMax")]
    lon_max: f64,
}

#[derive(Deserialize)]
struct ReceiptEmbeddedTile {
    key: String,
    zoom: u32,
    x: u32,
    y: u32,
    bounds: ReceiptBounds,
}

#[derive(Deserialize)]
struct TileReceipt {
    version: u32,
    recipe: String,
    status: String,
    file: String,
    bytes: u64,
    sha256: String,
    #[serde(rename = "rgbaSha256")]
    rgba_sha256: String,
    #[serde(rename = "nodataPixels", default)]
    nodata_pixels: Option<u32>,
    #[serde(default)]
    latitude: Option<f64>,
    #[serde(default)]
    longitude: Option<f64>,
    #[serde(default)]
    zoom: Option<u32>,
    #[serde(default)]
    key: Option<String>,
    #[serde(default)]
    tile: Option<ReceiptEmbeddedTile>,
}

fn is_lower_hex_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn sha256_hex(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn canonical_rel_path(rel: &str) -> Result<&str, String> {
    if rel.is_empty()
        || rel.starts_with('/')
        || rel.contains('\\')
        || rel.contains("..")
        || rel.contains(':')
    {
        return Err("worldcover non-canonical relative path".into());
    }
    for component in Path::new(rel).components() {
        if !matches!(component, Component::Normal(_)) {
            return Err("worldcover non-canonical relative path".into());
        }
    }
    Ok(rel)
}

#[derive(Deserialize)]
struct PreparationMarker {
    recipe: String,
}

/// One-shot packaged discovery marker; does not walk tile trees.
pub fn packaged_annual_v3_pack_admits(pack_root: &Path) -> bool {
    let path = pack_root.join("preparation.json");
    let Ok(bytes) = read_bounded(&path, WORLDCOVER_RECEIPT_BYTE_LIMIT) else {
        return false;
    };
    let Ok(marker) = serde_json::from_slice::<PreparationMarker>(&bytes) else {
        return false;
    };
    marker.recipe == ANNUAL_V3_RECIPE
}

fn read_bounded(path: &Path, limit: usize) -> Result<Vec<u8>, String> {
    let mut file = File::open(path).map_err(|e| format!("worldcover missing {path:?}: {e}"))?;
    let mut bytes = Vec::new();
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| format!("worldcover read {path:?}: {e}"))?;
    if bytes.is_empty() || bytes.len() > limit {
        return Err(format!("worldcover byte budget: {}", path.display()));
    }
    Ok(bytes)
}

fn verified_contained_path(pack_root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = canonical_rel_path(rel)?;
    let pack_root = pack_root
        .canonicalize()
        .map_err(|e| format!("worldcover pack root {pack_root:?}: {e}"))?;
    let candidate = pack_root.join(rel);
    let resolved = candidate
        .canonicalize()
        .map_err(|e| format!("worldcover missing {candidate:?}: {e}"))?;
    if !resolved.starts_with(&pack_root) {
        return Err("worldcover path escape".into());
    }
    Ok(resolved)
}

fn wrap_longitude(lon: f64) -> f64 {
    let mut x = lon % 360.0;
    if x < -180.0 {
        x += 360.0;
    }
    if x >= 180.0 {
        x -= 360.0;
    }
    x
}

/// Matches `planetImageryTileAt` in `engine/world/planet-imagery-grid.mjs`.
pub fn planet_imagery_tile_at(
    latitude: f64,
    longitude: f64,
    zoom: u32,
) -> Result<PlanetImageryTile, String> {
    if !latitude.is_finite() || !longitude.is_finite() {
        return Err("worldcover tile coordinates".into());
    }
    if latitude < -90.0 || latitude > 90.0 {
        return Err("worldcover latitude".into());
    }
    if zoom < WORLDCOVER_MIN_ZOOM || zoom > WORLDCOVER_MAX_ZOOM {
        return Err("worldcover zoom".into());
    }
    let rows = 1u32 << zoom;
    let step = 180.0 / f64::from(rows);
    let lon = wrap_longitude(longitude);
    let x = ((lon + 180.0) / step)
        .floor()
        .clamp(0.0, f64::from(rows * 2 - 1)) as u32;
    let y = ((90.0 - latitude) / step)
        .floor()
        .clamp(0.0, f64::from(rows - 1)) as u32;
    let bounds = PlanetImageryBounds {
        lat_min: 90.0 - f64::from(y + 1) * step,
        lat_max: 90.0 - f64::from(y) * step,
        lon_min: -180.0 + f64::from(x) * step,
        lon_max: -180.0 + f64::from(x + 1) * step,
    };
    Ok(PlanetImageryTile {
        key: format!("imagery/{zoom}/{x}/{y}"),
        zoom,
        x,
        y,
        bounds,
    })
}

/// Typed address check; matches `detailTileAddress` zoom/x/y ranges.
pub fn detail_tile_address(zoom: u32, x: u32, y: u32) -> Result<PlanetImageryTile, String> {
    if zoom < WORLDCOVER_MIN_ZOOM || zoom > WORLDCOVER_MAX_ZOOM {
        return Err("worldcover zoom".into());
    }
    let rows = 1u32 << zoom;
    let max_x = rows * 2;
    if x >= max_x || y >= rows {
        return Err("worldcover imagery index coordinates".into());
    }
    let step = 180.0 / f64::from(rows);
    let lat = 90.0 - (f64::from(y) + 0.5) * step;
    let lon = -180.0 + (f64::from(x) + 0.5) * step;
    planet_imagery_tile_at(lat, lon, zoom)
}

pub fn terrain_tile_from_bounds(bounds: PlanetImageryBounds) -> [f32; 4] {
    [
        bounds.lat_max as f32,
        bounds.lon_min as f32,
        bounds.lon_max as f32,
        bounds.lat_min as f32,
    ]
}

fn expected_png_rel(tile: &PlanetImageryTile) -> String {
    format!("tiles/{}/{}/{}.png", tile.zoom, tile.x, tile.y)
}

fn tile_from_receipt(receipt: &TileReceipt) -> Result<PlanetImageryTile, String> {
    if let Some(tile) = &receipt.tile {
        if receipt.key.as_ref().is_some_and(|key| key != &tile.key) {
            return Err("worldcover receipt tile/key mismatch".into());
        }
        let derived = detail_tile_address(tile.zoom, tile.x, tile.y)?;
        if tile.key != derived.key {
            return Err("worldcover receipt malformed key".into());
        }
        return Ok(PlanetImageryTile {
            key: tile.key.clone(),
            zoom: tile.zoom,
            x: tile.x,
            y: tile.y,
            bounds: PlanetImageryBounds {
                lat_min: tile.bounds.lat_min,
                lat_max: tile.bounds.lat_max,
                lon_min: tile.bounds.lon_min,
                lon_max: tile.bounds.lon_max,
            },
        });
    }
    let latitude = receipt
        .latitude
        .ok_or_else(|| "worldcover receipt missing latitude".to_string())?;
    let longitude = receipt
        .longitude
        .ok_or_else(|| "worldcover receipt missing longitude".to_string())?;
    let zoom = receipt
        .zoom
        .ok_or_else(|| "worldcover receipt missing zoom".to_string())?;
    let derived = planet_imagery_tile_at(latitude, longitude, zoom)?;
    if receipt
        .key
        .as_ref()
        .is_some_and(|key| key != &derived.key)
    {
        return Err("worldcover receipt key mismatch".into());
    }
    Ok(derived)
}

pub fn validate_tile_receipt(bytes: &[u8], receipt: &TileReceipt) -> Result<PlanetImageryTile, String> {
    if bytes.len() > WORLDCOVER_RECEIPT_BYTE_LIMIT {
        return Err("worldcover receipt budget".into());
    }
    if receipt.version != 1 || receipt.recipe != ANNUAL_V3_RECIPE {
        return Err("worldcover receipt contract".into());
    }
    if !ACCEPTED_STATUSES.contains(&receipt.status.as_str()) {
        return Err("worldcover receipt status".into());
    }
    if receipt.bytes == 0
        || receipt.bytes > WORLDCOVER_TILE_BYTE_LIMIT as u64
        || !is_lower_hex_sha256(&receipt.sha256)
        || !is_lower_hex_sha256(&receipt.rgba_sha256)
    {
        return Err("worldcover receipt integrity fields".into());
    }
    if let Some(nodata) = receipt.nodata_pixels {
        let max_pixels = WORLDCOVER_TILE_EDGE * WORLDCOVER_TILE_EDGE;
        if nodata > max_pixels {
            return Err("worldcover nodata tally mismatch".into());
        }
    }
    let tile = tile_from_receipt(receipt)?;
    let expected_file = expected_png_rel(&tile);
    canonical_rel_path(&receipt.file)?;
    if receipt.file != expected_file {
        return Err("worldcover receipt file path contract".into());
    }
    Ok(tile)
}

pub fn validate_worldcover_png_ihdr(png_bytes: &[u8]) -> Result<(), String> {
    if png_bytes.len() < 33 || png_bytes.get(..8) != Some(PNG_SIGNATURE.as_slice()) {
        return Err("worldcover tile not png".into());
    }
    if png_bytes.get(12..16) != Some(b"IHDR") {
        return Err("worldcover png ihdr".into());
    }
    let width = u32::from_be_bytes(png_bytes[16..20].try_into().expect("IHDR width"));
    let height = u32::from_be_bytes(png_bytes[20..24].try_into().expect("IHDR height"));
    if width != WORLDCOVER_TILE_EDGE || height != WORLDCOVER_TILE_EDGE {
        return Err("worldcover tile dimensions".into());
    }
    Ok(())
}

pub fn compute_alpha_statistics(
    pixels: &[u8],
    width: u32,
    height: u32,
) -> Result<WorldcoverAlphaStatistics, String> {
    if width != WORLDCOVER_TILE_EDGE || height != WORLDCOVER_TILE_EDGE {
        return Err("worldcover tile dimensions".into());
    }
    let expected = (width * height * 4) as usize;
    if pixels.len() != expected {
        return Err("worldcover tile byte length".into());
    }
    let mut zero_alpha_pixels = 0u32;
    let mut partial_coverage_pixels = 0u32;
    for chunk in pixels.chunks_exact(4) {
        let a = chunk[3];
        if a == 0 {
            zero_alpha_pixels += 1;
        } else if a < 255 {
            partial_coverage_pixels += 1;
        }
    }
    Ok(WorldcoverAlphaStatistics {
        zero_alpha_pixels,
        partial_coverage_pixels,
    })
}

pub fn validate_cooked_tile_abi(
    pixels: &[u8],
    width: u32,
    height: u32,
) -> Result<WorldcoverAlphaStatistics, String> {
    compute_alpha_statistics(pixels, width, height)
}

fn decode_verified_png(png_bytes: &[u8], expected_rgba_sha: &str) -> Result<Vec<u8>, String> {
    validate_worldcover_png_ihdr(png_bytes)?;
    let decoded = image::load_from_memory(png_bytes)
        .map_err(|e| format!("worldcover png decode: {e}"))?;
    if decoded.width() != WORLDCOVER_TILE_EDGE || decoded.height() != WORLDCOVER_TILE_EDGE {
        return Err("worldcover tile dimensions".into());
    }
    let rgba = decoded.to_rgba8().into_raw();
    if sha256_hex(&rgba) != expected_rgba_sha {
        return Err("worldcover decoded pixel integrity".into());
    }
    validate_cooked_tile_abi(&rgba, WORLDCOVER_TILE_EDGE, WORLDCOVER_TILE_EDGE)?;
    Ok(rgba)
}

pub fn admit_prepared_tile(
    pack_root: &Path,
    receipt_rel: &str,
) -> Result<WorldcoverPreparedTile, String> {
    let receipt_path = verified_contained_path(pack_root, receipt_rel)?;
    let receipt_bytes = read_bounded(&receipt_path, WORLDCOVER_RECEIPT_BYTE_LIMIT)?;
    let receipt: TileReceipt = serde_json::from_slice(&receipt_bytes)
        .map_err(|e| format!("worldcover receipt schema: {e}"))?;
    let tile = validate_tile_receipt(&receipt_bytes, &receipt)?;
    let png_path = verified_contained_path(pack_root, &receipt.file)?;
    let png_bytes = read_bounded(&png_path, WORLDCOVER_TILE_BYTE_LIMIT)?;
    if png_bytes.len() as u64 != receipt.bytes {
        return Err("worldcover permanent asset size".into());
    }
    if sha256_hex(&png_bytes) != receipt.sha256 {
        return Err("worldcover permanent asset integrity".into());
    }
    let pixels = decode_verified_png(&png_bytes, &receipt.rgba_sha256)?;
    let stats = validate_cooked_tile_abi(&pixels, WORLDCOVER_TILE_EDGE, WORLDCOVER_TILE_EDGE)?;
    Ok(WorldcoverPreparedTile {
        pixels,
        width: WORLDCOVER_TILE_EDGE,
        height: WORLDCOVER_TILE_EDGE,
        tile,
        receipt_nodata_pixels: receipt.nodata_pixels,
        zero_alpha_pixels: stats.zero_alpha_pixels,
        partial_coverage_pixels: stats.partial_coverage_pixels,
    })
}

fn pixel_at(pixels: &[u8], width: u32, x: u32, y: u32) -> [u8; 4] {
    let idx = ((y * width + x) * 4) as usize;
    pixels[idx..idx + 4].try_into().expect("rgba stride")
}

fn bilinear_rgba8(pixels: &[u8], width: u32, height: u32, u: f64, v: f64) -> [u8; 4] {
    let max_x = (width - 1) as f64;
    let max_y = (height - 1) as f64;
    let u = u.clamp(0.0, max_x);
    let v = v.clamp(0.0, max_y);
    let x0 = u.floor() as u32;
    let y0 = v.floor() as u32;
    let x1 = (x0 + 1).min(width - 1);
    let y1 = (y0 + 1).min(height - 1);
    let tx = u - f64::from(x0);
    let ty = v - f64::from(y0);
    let mut out = [0f64; 4];
    for c in 0..4 {
        let p00 = f64::from(pixel_at(pixels, width, x0, y0)[c]);
        let p10 = f64::from(pixel_at(pixels, width, x1, y0)[c]);
        let p01 = f64::from(pixel_at(pixels, width, x0, y1)[c]);
        let p11 = f64::from(pixel_at(pixels, width, x1, y1)[c]);
        let top = p00 * (1.0 - tx) + p10 * tx;
        let bottom = p01 * (1.0 - tx) + p11 * tx;
        out[c] = top * (1.0 - ty) + bottom * ty;
    }
    [
        out[0].round().clamp(0.0, 255.0) as u8,
        out[1].round().clamp(0.0, 255.0) as u8,
        out[2].round().clamp(0.0, 255.0) as u8,
        out[3].round().clamp(0.0, 255.0) as u8,
    ]
}

fn contains(bounds: PlanetImageryBounds, lat: f64, lon: f64) -> bool {
    lat >= bounds.lat_min
        && lat <= bounds.lat_max
        && lon >= bounds.lon_min
        && lon <= bounds.lon_max
}

fn sample_tile(tile: &WorldcoverPreparedTile, lat: f64, lon: f64) -> [u8; 4] {
    let b = tile.tile.bounds;
    if !contains(b, lat, lon) {
        return [0, 0, 0, 0];
    }
    let lat_span = b.lat_max - b.lat_min;
    let lon_span = b.lon_max - b.lon_min;
    if lat_span <= 0.0 || lon_span <= 0.0 {
        return [0, 0, 0, 0];
    }
    let v = (b.lat_max - lat) / lat_span * f64::from(tile.height - 1);
    let u = (lon - b.lon_min) / lon_span * f64::from(tile.width - 1);
    bilinear_rgba8(&tile.pixels, tile.width, tile.height, u, v)
}

fn validate_atlas_bounds(bounds: PlanetImageryBounds) -> Result<(), String> {
    if !(bounds.lat_min < bounds.lat_max && bounds.lon_min < bounds.lon_max) {
        return Err("worldcover atlas bounds".into());
    }
    if bounds.lat_min < -90.0
        || bounds.lat_max > 90.0
        || bounds.lon_max - bounds.lon_min > 360.0
    {
        return Err("worldcover atlas bounds".into());
    }
    Ok(())
}

/// Geographic bilinear resample of up to eight 512² tiles into one 1024² atlas.
pub fn prepare_bounded_atlas(
    bounds: PlanetImageryBounds,
    tiles: &[WorldcoverPreparedTile],
) -> Result<WorldcoverOfflineAtlas, String> {
    validate_atlas_bounds(bounds)?;
    if tiles.is_empty() || tiles.len() > WORLDCOVER_ATLAS_TILE_BUDGET {
        return Err("worldcover atlas tile budget".into());
    }
    let mut rgba = vec![0u8; (WORLDCOVER_ATLAS_EDGE * WORLDCOVER_ATLAS_EDGE * 4) as usize];
    let lat_step = (bounds.lat_max - bounds.lat_min) / f64::from(WORLDCOVER_ATLAS_EDGE);
    let lon_step = (bounds.lon_max - bounds.lon_min) / f64::from(WORLDCOVER_ATLAS_EDGE);
    for row in 0..WORLDCOVER_ATLAS_EDGE {
        let lat = bounds.lat_max - (f64::from(row) + 0.5) * lat_step;
        for col in 0..WORLDCOVER_ATLAS_EDGE {
            let lon = bounds.lon_min + (f64::from(col) + 0.5) * lon_step;
            let mut accum = [0f64; 4];
            let mut contributors = 0u32;
            for tile in tiles {
                let sample = sample_tile(tile, lat, lon);
                if sample[3] == 0 {
                    continue;
                }
                contributors += 1;
                for c in 0..4 {
                    accum[c] += f64::from(sample[c]);
                }
            }
            let idx = ((row * WORLDCOVER_ATLAS_EDGE + col) * 4) as usize;
            if contributors == 0 {
                rgba[idx..idx + 4].copy_from_slice(&[0, 0, 0, 0]);
                continue;
            }
            let scale = 1.0 / f64::from(contributors);
            rgba[idx] = (accum[0] * scale).round().clamp(0.0, 255.0) as u8;
            rgba[idx + 1] = (accum[1] * scale).round().clamp(0.0, 255.0) as u8;
            rgba[idx + 2] = (accum[2] * scale).round().clamp(0.0, 255.0) as u8;
            rgba[idx + 3] = (accum[3] * scale).round().clamp(0.0, 255.0) as u8;
        }
    }
    let mut tile_keys: Vec<String> = tiles.iter().map(|t| t.tile.key.clone()).collect();
    tile_keys.sort();
    tile_keys.dedup();
    let rgba = CpuRgbaAtlas {
        pixels: rgba,
        width: WORLDCOVER_ATLAS_EDGE,
        height: WORLDCOVER_ATLAS_EDGE,
    };
    let gpu_mips = build_terrain_imagery_gpu_mips(&rgba, TerrainImagerySourceLayout::WorldcoverStraightAlpha)?;
    Ok(WorldcoverOfflineAtlas {
        rgba,
        gpu_mips,
        terrain_tile: terrain_tile_from_bounds(bounds),
        bounds,
        tile_keys,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fill_opaque(pixels: &mut [u8]) {
        for chunk in pixels.chunks_exact_mut(4) {
            chunk[3] = 255;
        }
    }

    #[test]
    fn planet_imagery_tile_identity_matches_shared_grid() {
        let tile = planet_imagery_tile_at(46.5, 9.5, 12).expect("tile");
        assert_eq!(tile.key, "imagery/12/4312/989");
        assert_eq!(tile.x, 4312);
        assert_eq!(tile.y, 989);
        let by_address = detail_tile_address(12, 4312, 989).expect("address");
        assert_eq!(by_address.key, tile.key);
        assert_eq!(expected_png_rel(&tile), "tiles/12/4312/989.png");
    }

    #[test]
    fn terrain_tile_order_is_north_west_east_south() {
        let tile = planet_imagery_tile_at(46.5, 9.5, 12).unwrap();
        let abi = terrain_tile_from_bounds(tile.bounds);
        assert_eq!(abi[0], tile.bounds.lat_max as f32);
        assert_eq!(abi[1], tile.bounds.lon_min as f32);
        assert_eq!(abi[2], tile.bounds.lon_max as f32);
        assert_eq!(abi[3], tile.bounds.lat_min as f32);
    }

    #[test]
    fn cooked_abi_allows_nonzero_rgb_when_alpha_quantized_to_zero() {
        let mut pixels = vec![255u8; (WORLDCOVER_TILE_EDGE * WORLDCOVER_TILE_EDGE * 4) as usize];
        fill_opaque(&mut pixels);
        pixels[0..4].copy_from_slice(&[117, 145, 174, 0]);
        let stats =
            validate_cooked_tile_abi(&pixels, WORLDCOVER_TILE_EDGE, WORLDCOVER_TILE_EDGE).unwrap();
        assert_eq!(stats.zero_alpha_pixels, 1);
    }

    #[test]
    fn partial_coverage_allows_nonzero_rgb_without_zero_alpha_violation() {
        let mut pixels = vec![0u8; (WORLDCOVER_TILE_EDGE * WORLDCOVER_TILE_EDGE * 4) as usize];
        fill_opaque(&mut pixels);
        pixels[0..4].copy_from_slice(&[117, 145, 174, 128]);
        pixels[4..8].copy_from_slice(&[0, 0, 0, 0]);
        let stats = validate_cooked_tile_abi(&pixels, WORLDCOVER_TILE_EDGE, WORLDCOVER_TILE_EDGE).unwrap();
        assert_eq!(stats.zero_alpha_pixels, 1);
        assert_eq!(stats.partial_coverage_pixels, 1);
        assert_eq!(stats.quantized_nonopaque_pixels(), 2);
    }

    #[test]
    fn alpha_statistics_report_quantized_zero_and_partial_independently() {
        let mut pixels = vec![0u8; (WORLDCOVER_TILE_EDGE * WORLDCOVER_TILE_EDGE * 4) as usize];
        fill_opaque(&mut pixels);
        pixels[0..4].copy_from_slice(&[1, 2, 3, 0]);
        pixels[4..8].copy_from_slice(&[9, 8, 7, 64]);
        let stats = compute_alpha_statistics(&pixels, WORLDCOVER_TILE_EDGE, WORLDCOVER_TILE_EDGE).unwrap();
        assert_eq!(stats.zero_alpha_pixels, 1);
        assert_eq!(stats.partial_coverage_pixels, 1);
        assert_eq!(stats.quantized_nonopaque_pixels(), 2);
    }

    #[test]
    fn png_ihdr_rejects_wrong_dimensions_before_decode() {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(PNG_SIGNATURE);
        bytes.extend_from_slice(&(13u32).to_be_bytes());
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&(256u32).to_be_bytes());
        bytes.extend_from_slice(&(512u32).to_be_bytes());
        bytes.extend_from_slice(&[8, 6, 0, 0, 0]);
        bytes.extend_from_slice(&[0u8; 4]);
        assert_eq!(
            validate_worldcover_png_ihdr(&bytes),
            Err("worldcover tile dimensions".into())
        );
    }

    #[test]
    #[ignore = "Requires absolute AIR_NATIVE_WORLDCOVER_DATA_ROOT with annual-v3 Alps tile pack"]
    fn qa_pinned_v3_tile_receipt_and_png_when_present() {
        let root = PathBuf::from(
            std::env::var_os("AIR_NATIVE_WORLDCOVER_DATA_ROOT")
                .expect("explicit WorldCover annual-v3 pack root"),
        );
        assert!(root.is_absolute(), "AIR_NATIVE_WORLDCOVER_DATA_ROOT must be absolute");
        let receipt_rel = "tiles/12/4312/989.json";
        let admitted = admit_prepared_tile(&root, receipt_rel).expect("qa tile");
        assert_eq!(admitted.tile.key, "imagery/12/4312/989");
        assert_eq!(admitted.receipt_nodata_pixels, Some(896));
        assert_eq!(admitted.zero_alpha_pixels, 727);
        assert_eq!(admitted.partial_coverage_pixels, 165);
        let atlas = prepare_bounded_atlas(admitted.tile.bounds, std::slice::from_ref(&admitted))
            .expect("atlas");
        assert_eq!(atlas.rgba.width, WORLDCOVER_ATLAS_EDGE);
        assert_eq!(atlas.tile_keys, vec!["imagery/12/4312/989".to_string()]);
        assert_eq!(atlas.terrain_tile, terrain_tile_from_bounds(admitted.tile.bounds));
    }

    #[test]
    fn host_abi_reports_full_premultiplied_mip_chain() {
        assert!(HOST_IMAGERY_ABI.premultiplied_mips_required);
        assert_eq!(HOST_IMAGERY_ABI.mip_levels, TERRAIN_IMAGERY_MIP_LEVELS);
    }

    #[test]
    fn packaged_marker_rejects_wrong_recipe() {
        let dir = std::env::temp_dir().join(format!(
            "air-worldcover-marker-{}",
            std::process::id()
        ));
        let _ = std::fs::create_dir_all(&dir);
        std::fs::write(
            dir.join("preparation.json"),
            r#"{"recipe":"other-recipe"}"#,
        )
        .unwrap();
        assert!(!packaged_annual_v3_pack_admits(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packaged_marker_accepts_tracked_preparation_when_present() {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
        let pack = repo.join(PACKAGED_ANNUAL_V3_REL);
        if pack.join("preparation.json").is_file() {
            assert!(packaged_annual_v3_pack_admits(&pack));
        }
    }
}