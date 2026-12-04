//! Opt-in Orbit native world JPEG derivatives (`AIR_NATIVE_ORBIT_TEXTURE_DERIVATIVE=<dir>`).
//! Packaged Windows demos may ship pinned lossless PNGs under a fixed `assets/` subdir.
//! QA manifest pins must match; valid hits load pinned `rgba.bin` or verified PNG decode.

use super::DecodedImage;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const ORBIT_WORLD_TEXTURE_CAP: u32 = 4096;
pub const ORBIT_WORLD_GROUND_SOURCE: &str = "assets/earth_bmng_august_16384.jpg";
pub const ORBIT_WORLD_NIGHT_SOURCE: &str = "assets/earth_black_marble_8192.jpg";
pub const PACKAGED_DERIVATIVE_REL: &str = "assets/orbit-world-texture-derivatives";
/// Durable native packaging pins (same bytes staged into [`PACKAGED_DERIVATIVE_REL`]).
/// Not consulted by ordinary runtime resolve; opt-in GPU QA may point here explicitly.
pub const PINNED_RELEASE_DERIVATIVE_REL: &str =
    "native/release-assets/orbit-world-texture-derivatives";
const MANIFEST_FILE: &str = "manifest.json";
const MANIFEST_PURPOSE: &str = "orbit-native-world-texture-qa-prebake";
const PACKAGE_DELIVERY_PNG_ONLY: &str = "png-only";

/// Native ray-warmup profile ids that may reuse pinned 4096 day/night derivatives
/// when [`crate::gfx::textures::SceneTextureRequirements::world`] is true.
pub const WARMUP_DERIVATIVE_PROFILE_IDS: &[&str] = &[
    "world-dry",
    "world-dry-relief",
    "world-dry-fine-relief",
];

pub fn warmup_derivative_eligible(profile_id: &str, world_textures_requested: bool) -> bool {
    world_textures_requested
        && WARMUP_DERIVATIVE_PROFILE_IDS
            .iter()
            .any(|id| *id == profile_id)
}

#[derive(Debug, Deserialize)]
struct ManifestTexture {
    slot: String,
    source: String,
    #[serde(rename = "sourceBytes")]
    source_bytes: u64,
    #[serde(rename = "sourceSha256")]
    source_sha256: String,
    cap: u32,
    width: u32,
    height: u32,
    #[serde(rename = "rgbaBytes")]
    rgba_bytes: usize,
    #[serde(rename = "rgbaFile")]
    rgba_file: String,
    #[serde(rename = "pngFile")]
    png_file: String,
    #[serde(rename = "rgbaSha256")]
    rgba_sha256: String,
    #[serde(rename = "pngSha256")]
    png_sha256: String,
    #[serde(rename = "pixelSha256")]
    pixel_sha256: String,
}

#[derive(Debug, Deserialize)]
struct Manifest {
    schema: u32,
    purpose: String,
    #[serde(rename = "packageDelivery", default)]
    package_delivery: Option<String>,
    textures: Vec<ManifestTexture>,
}

pub fn derivative_dir_from_env() -> Option<PathBuf> {
    let raw = std::env::var("AIR_NATIVE_ORBIT_TEXTURE_DERIVATIVE").ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "0" || trimmed == "1" {
        return None;
    }
    let path = PathBuf::from(trimmed);
    if path.is_dir() {
        Some(path)
    } else {
        log::warn!(
            "AIR_NATIVE_ORBIT_TEXTURE_DERIVATIVE {:?} is not a directory; using authored JPEGs",
            path
        );
        None
    }
}

pub fn derivative_dir_from_packaged(project_root: &Path) -> Option<PathBuf> {
    let dir = project_root.join(PACKAGED_DERIVATIVE_REL);
    if dir.is_dir() && dir.join(MANIFEST_FILE).is_file() {
        Some(dir)
    } else {
        None
    }
}

/// QA env directory wins over the fixed packaged subdir when both are present.
pub fn resolve_derivative_dir(project_root: &Path) -> Option<PathBuf> {
    derivative_dir_from_env().or_else(|| derivative_dir_from_packaged(project_root))
}

fn file_sha256(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path)
        .map_err(|err| format!("read {}: {err}", path.display()))?;
    let mut hash = Sha256::new();
    hash.update(&bytes);
    Ok(format!("{:x}", hash.finalize()))
}

fn pixel_sha256(width: u32, height: u32, pixels: &[u8]) -> String {
    let mut hash = Sha256::new();
    hash.update(width.to_le_bytes());
    hash.update(height.to_le_bytes());
    hash.update(pixels);
    format!("{:x}", hash.finalize())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DerivativeHitKind {
    QaRgbaBin,
    PackagePng,
}

pub enum DerivativeLoadOutcome {
    Hit {
        image: DecodedImage,
        kind: DerivativeHitKind,
    },
    Miss(String),
}

/// Verifies manifest pins; QA hits use pinned rgba, package hits decode verified PNG.
pub fn try_load_slot_from_derivative(
    derivative_dir: &Path,
    project_root: &Path,
    slot: &str,
    expected_source: &str,
    max_texture_dim: u32,
) -> DerivativeLoadOutcome {
    if max_texture_dim != ORBIT_WORLD_TEXTURE_CAP {
        return DerivativeLoadOutcome::Miss(format!(
            "device cap {max_texture_dim} != pinned cap {ORBIT_WORLD_TEXTURE_CAP}"
        ));
    }
    let manifest_path = derivative_dir.join(MANIFEST_FILE);
    let manifest_bytes = match std::fs::read(&manifest_path) {
        Ok(bytes) => bytes,
        Err(err) => {
            return DerivativeLoadOutcome::Miss(format!("manifest: {err}"));
        }
    };
    let manifest: Manifest = match serde_json::from_slice(&manifest_bytes) {
        Ok(value) => value,
        Err(err) => return DerivativeLoadOutcome::Miss(format!("manifest json: {err}")),
    };
    if manifest.schema != 1 {
        return DerivativeLoadOutcome::Miss(format!(
            "manifest schema {} != 1",
            manifest.schema
        ));
    }
    if manifest.purpose != MANIFEST_PURPOSE {
        return DerivativeLoadOutcome::Miss(format!(
            "manifest purpose {:?} != {MANIFEST_PURPOSE}",
            manifest.purpose
        ));
    }
    let entry = match manifest.textures.iter().find(|row| row.slot == slot) {
        Some(row) => row,
        None => return DerivativeLoadOutcome::Miss(format!("manifest missing slot {slot}")),
    };
    if entry.cap != ORBIT_WORLD_TEXTURE_CAP {
        return DerivativeLoadOutcome::Miss(format!(
            "{} cap {} != {ORBIT_WORLD_TEXTURE_CAP}",
            slot, entry.cap
        ));
    }
    if entry.source != expected_source {
        return DerivativeLoadOutcome::Miss(format!(
            "{} source {:?} != {expected_source}",
            slot, entry.source
        ));
    }
    let source_path = project_root.join(&entry.source);
    let source_meta = match std::fs::metadata(&source_path) {
        Ok(meta) => meta,
        Err(err) => {
            return DerivativeLoadOutcome::Miss(format!("{expected_source} metadata: {err}"));
        }
    };
    if source_meta.len() != entry.source_bytes {
        return DerivativeLoadOutcome::Miss(format!(
            "{} sourceBytes {} != {}",
            slot,
            entry.source_bytes,
            source_meta.len()
        ));
    }
    let source_sha = match file_sha256(&source_path) {
        Ok(digest) => digest,
        Err(message) => return DerivativeLoadOutcome::Miss(message),
    };
    if source_sha != entry.source_sha256 {
        return DerivativeLoadOutcome::Miss(format!("{slot} sourceSha256 mismatch"));
    }
    let rgba_path = derivative_dir.join(&entry.rgba_file);
    let png_path = derivative_dir.join(&entry.png_file);
    if rgba_path.is_file() {
        let rgba_digest = match file_sha256(&rgba_path) {
            Ok(digest) => digest,
            Err(message) => return DerivativeLoadOutcome::Miss(message),
        };
        if rgba_digest != entry.rgba_sha256 {
            return DerivativeLoadOutcome::Miss(format!("{slot} rgbaSha256 mismatch"));
        }
        let png_digest = match file_sha256(&png_path) {
            Ok(digest) => digest,
            Err(message) => return DerivativeLoadOutcome::Miss(message),
        };
        if png_digest != entry.png_sha256 {
            return DerivativeLoadOutcome::Miss(format!("{slot} pngSha256 mismatch"));
        }
        let pixels = match std::fs::read(&rgba_path) {
            Ok(bytes) => bytes,
            Err(err) => return DerivativeLoadOutcome::Miss(format!("{slot} rgba read: {err}")),
        };
        let expected_len = (entry.width as usize)
            .checked_mul(entry.height as usize)
            .and_then(|px| px.checked_mul(4));
        if expected_len != Some(pixels.len()) || pixels.len() != entry.rgba_bytes {
            return DerivativeLoadOutcome::Miss(format!(
                "{slot} rgbaBytes {} != {}x{}x4={}",
                pixels.len(),
                entry.width,
                entry.height,
                entry
                    .width
                    .saturating_mul(entry.height)
                    .saturating_mul(4)
            ));
        }
        let digest = pixel_sha256(entry.width, entry.height, &pixels);
        if digest != entry.pixel_sha256 {
            return DerivativeLoadOutcome::Miss(format!("{slot} pixelSha256 mismatch"));
        }
        log::info!(
            "orbit derivative {slot}: manifest hit {}x{} rgba.bin (no image decode)",
            entry.width,
            entry.height
        );
        return DerivativeLoadOutcome::Hit {
            image: DecodedImage {
                width: entry.width,
                height: entry.height,
                pixels,
            },
            kind: DerivativeHitKind::QaRgbaBin,
        };
    }
    if manifest.package_delivery.as_deref() != Some(PACKAGE_DELIVERY_PNG_ONLY)
        && !png_path.is_file()
    {
        return DerivativeLoadOutcome::Miss(format!("{slot} rgba file missing"));
    }
    let png_digest = match file_sha256(&png_path) {
        Ok(digest) => digest,
        Err(message) => return DerivativeLoadOutcome::Miss(message),
    };
    if png_digest != entry.png_sha256 {
        return DerivativeLoadOutcome::Miss(format!("{slot} pngSha256 mismatch"));
    }
    let image = match super::decode_image_path(&png_path, max_texture_dim, [0, 0, 0, 255]) {
        Ok(image) => image,
        Err(message) => return DerivativeLoadOutcome::Miss(format!("{slot} png decode: {message}")),
    };
    if image.width != entry.width || image.height != entry.height {
        return DerivativeLoadOutcome::Miss(format!(
            "{slot} png dimensions {}x{} != manifest {}x{}",
            image.width, image.height, entry.width, entry.height
        ));
    }
    let digest = pixel_sha256(image.width, image.height, &image.pixels);
    if digest != entry.pixel_sha256 {
        return DerivativeLoadOutcome::Miss(format!("{slot} pixelSha256 mismatch"));
    }
    log::info!(
        "orbit derivative {slot}: manifest hit {}x{} png (package decode)",
        entry.width,
        entry.height
    );
    DerivativeLoadOutcome::Hit {
        image,
        kind: DerivativeHitKind::PackagePng,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::{decode_image_path_for_tests, project_root};

    fn write_derivative_fixture(
        dir: &Path,
        slot: &str,
        source_rel: &str,
        reference: &DecodedImage,
        corrupt_rgba: bool,
    ) {
        std::fs::create_dir_all(dir).unwrap();
        let rgba_name = format!("{slot}.rgba.bin");
        let png_name = format!("{slot}.prebaked.png");
        let rgba_path = dir.join(&rgba_name);
        let png_path = dir.join(&png_name);
        std::fs::write(&rgba_path, &reference.pixels).unwrap();
        if corrupt_rgba {
            let mut bad = reference.pixels.clone();
            bad[0] = bad[0].wrapping_add(1);
            std::fs::write(&rgba_path, &bad).unwrap();
        }
        image::RgbaImage::from_raw(reference.width, reference.height, reference.pixels.clone())
            .unwrap()
            .save(&png_path)
            .unwrap();
        let root = project_root();
        let source_path = root.join(source_rel);
        let entry = serde_json::json!({
            "slot": slot,
            "source": source_rel,
            "sourceBytes": std::fs::metadata(&source_path).unwrap().len(),
            "sourceSha256": file_sha256(&source_path).unwrap(),
            "cap": ORBIT_WORLD_TEXTURE_CAP,
            "filter": "Triangle",
            "width": reference.width,
            "height": reference.height,
            "pixelSha256": pixel_sha256(reference.width, reference.height, &reference.pixels),
            "rgbaBytes": reference.pixels.len(),
            "rgbaFile": rgba_name,
            "pngFile": png_name,
            "rgbaSha256": file_sha256(&rgba_path).unwrap(),
            "pngSha256": file_sha256(&png_path).unwrap(),
            "timingMs": { "jpegDecodeResizeRgba": 1.0, "pngWrite": 1.0, "pngDecodeRgba": 1.0 },
        });
        let manifest_path = dir.join(MANIFEST_FILE);
        let mut manifest = if manifest_path.exists() {
            serde_json::from_slice::<serde_json::Value>(&std::fs::read(&manifest_path).unwrap())
                .unwrap()
        } else {
            serde_json::json!({
                "schema": 1,
                "purpose": MANIFEST_PURPOSE,
                "defaultIntegration": false,
                "textures": [],
            })
        };
        let textures = manifest["textures"].as_array_mut().unwrap();
        textures.retain(|row| row["slot"] != slot);
        textures.push(entry);
        std::fs::write(
            manifest_path,
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn manifest_hit_loads_pinned_rgba_without_extra_decode() {
        let root = project_root();
        let reference = decode_image_path_for_tests(
            &root.join(ORBIT_WORLD_GROUND_SOURCE),
            ORBIT_WORLD_TEXTURE_CAP,
            [0, 0, 0, 255],
        )
        .unwrap();
        let dir = std::env::temp_dir().join(format!(
            "air-orbit-derivative-hit-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        write_derivative_fixture(&dir, "ground", ORBIT_WORLD_GROUND_SOURCE, &reference, false);
        match try_load_slot_from_derivative(
            &dir,
            &root,
            "ground",
            ORBIT_WORLD_GROUND_SOURCE,
            ORBIT_WORLD_TEXTURE_CAP,
        ) {
            DerivativeLoadOutcome::Hit { image, kind } => {
                assert_eq!(kind, DerivativeHitKind::QaRgbaBin);
                assert_eq!(
                    (reference.width, reference.height),
                    (image.width, image.height)
                );
                assert_eq!(reference.pixels, image.pixels);
            }
            DerivativeLoadOutcome::Miss(reason) => panic!("expected hit, got miss: {reason}"),
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn packaged_png_only_manifest_decodes_verified_pixels() {
        let root = project_root();
        let reference = decode_image_path_for_tests(
            &root.join(ORBIT_WORLD_GROUND_SOURCE),
            ORBIT_WORLD_TEXTURE_CAP,
            [0, 0, 0, 255],
        )
        .unwrap();
        let dir = std::env::temp_dir().join(format!(
            "air-orbit-derivative-pkg-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let png_name = "ground.prebaked.png";
        let png_path = dir.join(png_name);
        image::RgbaImage::from_raw(reference.width, reference.height, reference.pixels.clone())
            .unwrap()
            .save(&png_path)
            .unwrap();
        let source_path = root.join(ORBIT_WORLD_GROUND_SOURCE);
        let entry = serde_json::json!({
            "slot": "ground",
            "source": ORBIT_WORLD_GROUND_SOURCE,
            "sourceBytes": std::fs::metadata(&source_path).unwrap().len(),
            "sourceSha256": file_sha256(&source_path).unwrap(),
            "cap": ORBIT_WORLD_TEXTURE_CAP,
            "width": reference.width,
            "height": reference.height,
            "pixelSha256": pixel_sha256(reference.width, reference.height, &reference.pixels),
            "rgbaBytes": reference.pixels.len(),
            "rgbaFile": "ground.rgba.bin",
            "pngFile": png_name,
            "rgbaSha256": "00".repeat(32),
            "pngSha256": file_sha256(&png_path).unwrap(),
        });
        let manifest = serde_json::json!({
            "schema": 1,
            "purpose": MANIFEST_PURPOSE,
            "packageDelivery": PACKAGE_DELIVERY_PNG_ONLY,
            "textures": [entry],
        });
        std::fs::write(
            dir.join(MANIFEST_FILE),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        match try_load_slot_from_derivative(
            &dir,
            &root,
            "ground",
            ORBIT_WORLD_GROUND_SOURCE,
            ORBIT_WORLD_TEXTURE_CAP,
        ) {
            DerivativeLoadOutcome::Hit { image, kind } => {
                assert_eq!(kind, DerivativeHitKind::PackagePng);
                assert_eq!(
                    (reference.width, reference.height, reference.pixels),
                    (image.width, image.height, image.pixels)
                );
            }
            DerivativeLoadOutcome::Miss(reason) => panic!("expected package png hit: {reason}"),
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn warmup_derivative_eligibility_matches_world_dry_family_only() {
        for (profile, world, expected) in [
            ("world-dry", true, true),
            ("world-dry-relief", true, true),
            ("world-dry-fine-relief", true, true),
            ("world-dry", false, false),
            ("world-water", true, false),
            ("lab", true, false),
            ("forest", true, false),
            ("full", true, false),
        ] {
            assert_eq!(
                warmup_derivative_eligible(profile, world),
                expected,
                "profile={profile} world={world}"
            );
        }
    }

    #[test]
    fn manifest_rgba_mismatch_falls_back_as_miss() {
        let root = project_root();
        let reference = decode_image_path_for_tests(
            &root.join(ORBIT_WORLD_GROUND_SOURCE),
            ORBIT_WORLD_TEXTURE_CAP,
            [0, 0, 0, 255],
        )
        .unwrap();
        let dir = std::env::temp_dir().join(format!(
            "air-orbit-derivative-miss-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        write_derivative_fixture(&dir, "ground", ORBIT_WORLD_GROUND_SOURCE, &reference, true);
        match try_load_slot_from_derivative(
            &dir,
            &root,
            "ground",
            ORBIT_WORLD_GROUND_SOURCE,
            ORBIT_WORLD_TEXTURE_CAP,
        ) {
            DerivativeLoadOutcome::Miss(_) => {}
            DerivativeLoadOutcome::Hit { .. } => panic!("corrupt rgba must miss"),
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}