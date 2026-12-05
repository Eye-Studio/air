//! Optional fixed NASA spawn satellite atlas (z7 2×2); coarse parent fallback on any miss.
use std::fs;
use std::path::Path;

use image::GenericImageView;
use serde::Deserialize;
use sha2::{Digest, Sha256};

const PACK_ROOT: &str = "assets/world/imagery/nasa-blue-marble";
const MANIFEST_REL: &str = "assets/world/imagery/nasa-blue-marble/manifest.json";
const TILE_SIZE: u32 = 512;
pub const SPAWN_ATLAS_SIZE: u32 = 1024;
/// Browser `createTerrainTexture` / `updateSurfaceImagery` full chain for 1024² layer 0.
pub const TERRAIN_IMAGERY_MIP_LEVELS: u32 = 11;
const ATLAS_SIZE: u32 = SPAWN_ATLAS_SIZE;

/// CPU atlas representation before GPU publication (straight alpha; never premultiplied here).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TerrainImagerySourceLayout {
    /// BMNG / spawn JPEG tiles: IEC sRGB RGB, `A = 255` (opaque straight).
    BmngOpaqueStraight,
    /// WorldCover annual-v3 PNG: sRGB unpremul RGB, linear coverage in A.
    WorldcoverStraightAlpha,
}

/// Linear-light premultiplied coverage chain stored in `Rgba8Unorm` (no sRGB view).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TerrainImageryGpuChain {
    pub width: u32,
    pub height: u32,
    pub levels: Vec<Vec<u8>>,
}

fn srgb_decode(byte: u8) -> f64 {
    let s = byte as f64 / 255.0;
    if s <= 0.04045 {
        s / 12.92
    } else {
        ((s + 0.055) / 1.055).powf(2.4)
    }
}

fn quantize_linear_channel(linear: f64) -> u8 {
    linear.mul_add(255.0, 0.0).round().clamp(0.0, 255.0) as u8
}

fn terrain_mip_level_count(width: u32, height: u32) -> Result<u32, String> {
    if width == 0 || height == 0 {
        return Err("Mipmap dimensions must be nonzero".into());
    }
    Ok(u32::BITS - width.max(height).leading_zeros())
}

fn bilinear_downsample_rgba8(source: &[u8], sw: u32, sh: u32) -> Vec<u8> {
    let (dw, dh) = ((sw / 2).max(1), (sh / 2).max(1));
    let mut result = Vec::with_capacity((dw * dh * 4) as usize);
    for y in 0..dh {
        for x in 0..dw {
            let sx = (x as f64 + 0.5) * sw as f64 / dw as f64 - 0.5;
            let sy = (y as f64 + 0.5) * sh as f64 / dh as f64 - 0.5;
            let (fx, fy) = (sx - sx.floor(), sy - sy.floor());
            let texel = |dx: i64, dy: i64, c: u32| {
                let ix = (sx.floor() as i64 + dx).clamp(0, sw as i64 - 1) as u32;
                let iy = (sy.floor() as i64 + dy).clamp(0, sh as i64 - 1) as u32;
                source[((iy * sw + ix) * 4 + c) as usize] as f64
            };
            for c in 0..4 {
                let top = texel(0, 0, c) * (1.0 - fx) + texel(1, 0, c) * fx;
                let bottom = texel(0, 1, c) * (1.0 - fx) + texel(1, 1, c) * fx;
                result.push((top * (1.0 - fy) + bottom * fy).round().clamp(0.0, 255.0) as u8);
            }
        }
    }
    result
}

/// One straight-alpha texel → GPU storage mip0 (linear premultiplied, single premul step).
fn straight_texel_to_premul_storage(rgba: [u8; 4], layout: TerrainImagerySourceLayout) -> [u8; 4] {
    let coverage = rgba[3] as f64 / 255.0;
    match layout {
        TerrainImagerySourceLayout::BmngOpaqueStraight => {
            let linear = [
                srgb_decode(rgba[0]),
                srgb_decode(rgba[1]),
                srgb_decode(rgba[2]),
            ];
            [
                quantize_linear_channel(linear[0]),
                quantize_linear_channel(linear[1]),
                quantize_linear_channel(linear[2]),
                255,
            ]
        }
        TerrainImagerySourceLayout::WorldcoverStraightAlpha => {
            if coverage <= 0.0 {
                return [0, 0, 0, 0];
            }
            let linear = [
                srgb_decode(rgba[0]) * coverage,
                srgb_decode(rgba[1]) * coverage,
                srgb_decode(rgba[2]) * coverage,
            ];
            [
                quantize_linear_channel(linear[0]),
                quantize_linear_channel(linear[1]),
                quantize_linear_channel(linear[2]),
                quantize_linear_channel(coverage),
            ]
        }
    }
}

/// Coverage-correct mip publication matching shared `sampleGroundTexture` (premul mips, unpremul in shader).
pub fn build_terrain_imagery_gpu_mips(
    straight: &CpuRgbaAtlas,
    layout: TerrainImagerySourceLayout,
) -> Result<TerrainImageryGpuChain, String> {
    if straight.width != SPAWN_ATLAS_SIZE || straight.height != SPAWN_ATLAS_SIZE {
        return Err("terrain imagery atlas size".into());
    }
    let expected = (straight.width * straight.height * 4) as usize;
    if straight.pixels.len() != expected {
        return Err("terrain imagery atlas bytes".into());
    }
    if matches!(layout, TerrainImagerySourceLayout::BmngOpaqueStraight) {
        for chunk in straight.pixels.chunks_exact(4) {
            if chunk[3] != 255 {
                return Err("bmng straight imagery must be opaque".into());
            }
        }
    }
    let levels_count = terrain_mip_level_count(straight.width, straight.height)?;
    if levels_count != TERRAIN_IMAGERY_MIP_LEVELS {
        return Err("terrain imagery mip level count".into());
    }
    let mut levels = Vec::with_capacity(levels_count as usize);
    let mut level0 = vec![0u8; expected];
    for (dst, src) in level0
        .chunks_exact_mut(4)
        .zip(straight.pixels.chunks_exact(4))
    {
        dst.copy_from_slice(&straight_texel_to_premul_storage(
            src.try_into().unwrap(),
            layout,
        ));
    }
    levels.push(level0);
    let mut w = straight.width;
    let mut h = straight.height;
    while levels.len() < levels_count as usize {
        let next = bilinear_downsample_rgba8(levels.last().expect("mips"), w, h);
        w = (w / 2).max(1);
        h = (h / 2).max(1);
        levels.push(next);
    }
    Ok(TerrainImageryGpuChain {
        width: straight.width,
        height: straight.height,
        levels,
    })
}

/// Matches `imageryWindowAt(23, 0, 7)` tile order and atlas offsets (browser host).
const SPAWN_TILES: [(&str, u32, u32); 4] = [
    ("imagery/7/127/47", 0, 0),
    ("imagery/7/128/47", 512, 0),
    ("imagery/7/127/48", 0, 512),
    ("imagery/7/128/48", 512, 512),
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
    pub gpu_mips: TerrainImageryGpuChain,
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
    let mut rgba = vec![0u8; (ATLAS_SIZE * ATLAS_SIZE * 4) as usize];
    for (key, offset_x, offset_y) in SPAWN_TILES {
        let entry = manifest
            .tiles
            .get(key)
            .ok_or_else(|| format!("spawn window missing tile: {key}"))?;
        let jpeg = load_jpeg_tile(&pack, entry, key)?;
        stitch_tile_rgba8_into_atlas(
            &mut rgba,
            ATLAS_SIZE,
            &jpeg,
            offset_x,
            offset_y,
            TILE_SIZE,
            &format!("spawn {key}"),
        )?;
    }
    let rgba = CpuRgbaAtlas {
        pixels: rgba,
        width: ATLAS_SIZE,
        height: ATLAS_SIZE,
    };
    let gpu_mips = build_terrain_imagery_gpu_mips(&rgba, TerrainImagerySourceLayout::BmngOpaqueStraight)?;
    Ok(SpawnImageryAtlas {
        rgba,
        gpu_mips,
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
        assert_eq!(atlas.rgba.width, ATLAS_SIZE);
        assert_eq!(atlas.rgba.height, ATLAS_SIZE);
        assert_eq!(
            atlas.rgba.pixels.len(),
            (ATLAS_SIZE * ATLAS_SIZE * 4) as usize
        );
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

    fn fixture_1024_straight(mip0_pixel: Option<[u8; 4]>) -> CpuRgbaAtlas {
        let mut pixels = vec![0u8; (ATLAS_SIZE * ATLAS_SIZE * 4) as usize];
        if let Some(pixel) = mip0_pixel {
            for chunk in pixels.chunks_exact_mut(4) {
                chunk.copy_from_slice(&pixel);
            }
        } else {
            for y in 0..ATLAS_SIZE {
                for x in 0..ATLAS_SIZE {
                    let left = x <= ATLAS_SIZE / 2;
                    let i = ((y * ATLAS_SIZE + x) * 4) as usize;
                    if left {
                        pixels[i..i + 4].copy_from_slice(&[200, 40, 40, 255]);
                    } else {
                        pixels[i..i + 4].copy_from_slice(&[0, 0, 0, 0]);
                    }
                }
            }
        }
        CpuRgbaAtlas {
            pixels,
            width: ATLAS_SIZE,
            height: ATLAS_SIZE,
        }
    }

    #[test]
    fn terrain_gpu_mips_worldcover_transparent_edge_averages_coverage() {
        let straight = fixture_1024_straight(None);
        let chain = build_terrain_imagery_gpu_mips(
            &straight,
            TerrainImagerySourceLayout::WorldcoverStraightAlpha,
        )
        .expect("worldcover chain");
        assert_eq!(chain.levels.len(), TERRAIN_IMAGERY_MIP_LEVELS as usize);
        let mip1 = &chain.levels[1];
        // The source edge splits the 2x2 block backing this level-1 texel.
        let mid = (ATLAS_SIZE / 4 * 4) as usize;
        assert!(
            mip1[mid + 3] > 0 && mip1[mid + 3] < 255,
            "edge mip must retain partial coverage, got a={}",
            mip1[mid + 3]
        );
        let r = mip1[mid] as f64;
        let g = mip1[mid + 1] as f64;
        let b = mip1[mid + 2] as f64;
        let a = mip1[mid + 3] as f64;
        assert!(
            r <= a + 1.0 && g <= a + 1.0 && b <= a + 1.0,
            "premul rgb must not exceed alpha on edge: {r},{g},{b} a={a}"
        );
    }

    #[test]
    fn terrain_gpu_mips_bmng_opaque_mip0_is_linear_not_double_premul() {
        let straight = fixture_1024_straight(Some([128, 64, 32, 255]));
        let chain = build_terrain_imagery_gpu_mips(
            &straight,
            TerrainImagerySourceLayout::BmngOpaqueStraight,
        )
        .expect("bmng chain");
        let p = &chain.levels[0][..4];
        assert_eq!(p[3], 255);
        let linear = srgb_decode(128);
        assert_eq!(p[0], quantize_linear_channel(linear));
    }

    #[test]
    fn spawn_overview_prepares_full_gpu_chain_once() {
        let root = project_root();
        let atlas = try_load_inner(&root).expect("spawn quartet");
        assert_eq!(atlas.gpu_mips.levels.len(), TERRAIN_IMAGERY_MIP_LEVELS as usize);
        assert_eq!(atlas.gpu_mips.width, ATLAS_SIZE);
    }
}
