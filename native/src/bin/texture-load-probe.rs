//! CPU-only probe of the ordinary decoded texture path; never opens a window.
//! Opt-in Orbit lossless PNG QA export: `AIR_NATIVE_ORBIT_TEXTURE_PNG_EXPORT=<existing-dir>`.
//! Unset/`0`/`1` keep the historical decode+fingerprint-only behavior.
#![allow(dead_code)]
#[cfg(all(target_os = "windows", feature = "openxr-frame"))]
use air_native::presentation;
#[path = "../platform/mod.rs"]
mod platform;
#[path = "../world/mod.rs"]
mod world;
#[path = "../gfx/textures.rs"]
mod textures;

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use textures::orbit_world_texture_derivative::{
    ORBIT_WORLD_GROUND_SOURCE, ORBIT_WORLD_NIGHT_SOURCE, ORBIT_WORLD_TEXTURE_CAP,
    PACKAGED_DERIVATIVE_REL,
};
use textures::{DecodedImage, DecodedSceneTextures};

const EXPORT_ENV: &str = "AIR_NATIVE_ORBIT_TEXTURE_PNG_EXPORT";
const MANIFEST_PURPOSE: &str = "orbit-native-world-texture-qa-prebake";
const MANIFEST_FILE: &str = "manifest.json";

fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    let scene = std::env::args().nth(1).unwrap_or_else(|| "world".into());
    assert!(matches!(scene.as_str(), "world" | "lab"));
    let start = std::time::Instant::now();
    let root = textures::resource_root().expect("native resource mount");
    println!("Resource root: {}", root.display());
    let decoded = DecodedSceneTextures::load_for_scene(
        &root,
        ORBIT_WORLD_TEXTURE_CAP,
        if scene == "world" {
            textures::SceneTextureRequirements::WORLD
        } else {
            textures::SceneTextureRequirements::LAB
        },
    )
    .expect("decode actual scene textures");
    let images = [
        &decoded.ground,
        &decoded.night,
        &decoded.lab_floor,
        &decoded.lab_wall,
        &decoded.lab_ceiling,
        &decoded.char_color,
        &decoded.char_normal,
        &decoded.char_metallic,
        &decoded.char_roughness,
    ];
    let bytes: usize = images.iter().map(|i| i.pixels.len()).sum();
    let milliseconds = start.elapsed().as_secs_f64() * 1000.0;
    use std::hash::{Hash, Hasher};
    let mut fingerprint = std::collections::hash_map::DefaultHasher::new();
    for image in images {
        image.width.hash(&mut fingerprint);
        image.height.hash(&mut fingerprint);
        image.pixels.hash(&mut fingerprint);
    }
    println!(
        "Texture CPU probe scene={scene} total_ms={milliseconds:.1} rgba_bytes={bytes} fingerprint={:016x}",
        fingerprint.finish()
    );
    if let Some(export_dir) = export_dir_from_env() {
        export_orbit_lossless_png(&root, &scene, &decoded, &export_dir)
            .unwrap_or_else(|err| panic!("orbit PNG export failed: {err}"));
    }
}

fn export_dir_from_env() -> Option<PathBuf> {
    let raw = std::env::var(EXPORT_ENV).ok()?;
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "0" || trimmed == "1" {
        return None;
    }
    Some(PathBuf::from(trimmed))
}

fn export_orbit_lossless_png(
    root: &Path,
    scene: &str,
    decoded: &DecodedSceneTextures,
    export_dir: &Path,
) -> Result<(), String> {
    if scene != "world" {
        return Err(format!(
            "{EXPORT_ENV} requires scene=world (got {scene}); lab placeholders are not Orbit sources"
        ));
    }
    if !export_dir.is_dir() {
        return Err(format!(
            "{EXPORT_ENV} {:?} is not an existing directory (refusing to create)",
            export_dir
        ));
    }
    let slots = [
        ("ground", ORBIT_WORLD_GROUND_SOURCE, &decoded.ground),
        ("night", ORBIT_WORLD_NIGHT_SOURCE, &decoded.night),
    ];
    let expected_outputs: Vec<PathBuf> = slots
        .iter()
        .flat_map(|(slot, _, _)| {
            [
                export_dir.join(format!("{slot}.rgba.bin")),
                export_dir.join(format!("{slot}.prebaked.png")),
            ]
        })
        .chain(std::iter::once(export_dir.join(MANIFEST_FILE)))
        .collect();
    for path in &expected_outputs {
        if path.exists() {
            return Err(format!(
                "refusing existing output {} (delete or choose an empty directory)",
                path.display()
            ));
        }
    }

    let mut texture_rows = Vec::with_capacity(slots.len());
    for (slot, source_rel, prepared) in slots {
        let row = write_slot_derivative(root, export_dir, slot, source_rel, prepared)?;
        texture_rows.push(row);
    }

    let manifest = serde_json::json!({
        "schema": 1,
        "purpose": MANIFEST_PURPOSE,
        "defaultIntegration": false,
        "noJpegReencode": true,
        "textures": texture_rows,
    });
    let manifest_body = serde_json::to_vec_pretty(&manifest)
        .map_err(|err| format!("manifest encode: {err}"))?;
    std::fs::write(export_dir.join(MANIFEST_FILE), manifest_body)
        .map_err(|err| format!("manifest write: {err}"))?;

    compare_packaged_manifest_if_present(root, &manifest)?;
    println!(
        "Orbit PNG export ok dir={} slots=ground,night cap={ORBIT_WORLD_TEXTURE_CAP} purpose={MANIFEST_PURPOSE}",
        export_dir.display()
    );
    Ok(())
}

fn write_slot_derivative(
    root: &Path,
    export_dir: &Path,
    slot: &str,
    source_rel: &str,
    prepared: &DecodedImage,
) -> Result<serde_json::Value, String> {
    if prepared.width <= 1 || prepared.height <= 1 {
        return Err(format!("{slot}: runtime-prepared RGBA is placeholder-sized"));
    }
    let expected_len = (prepared.width as usize)
        .checked_mul(prepared.height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| format!("{slot}: rgba length overflow"))?;
    if prepared.pixels.len() != expected_len {
        return Err(format!(
            "{slot}: rgba len {} != {}x{}x4",
            prepared.pixels.len(),
            prepared.width,
            prepared.height
        ));
    }

    let source_path = root.join(source_rel);
    let source_bytes = std::fs::metadata(&source_path)
        .map_err(|err| format!("{source_rel} metadata: {err}"))?
        .len();
    let source_sha256 = file_sha256(&source_path)?;

    let rgba_file = format!("{slot}.rgba.bin");
    let png_file = format!("{slot}.prebaked.png");
    let rgba_path = export_dir.join(&rgba_file);
    let png_path = export_dir.join(&png_file);

    let jpeg_decode_resize_rgba_ms = 0.0; // prepared by shared load_for_scene above
    std::fs::write(&rgba_path, &prepared.pixels)
        .map_err(|err| format!("{rgba_file} write: {err}"))?;

    let png_write_start = std::time::Instant::now();
    image::RgbaImage::from_raw(prepared.width, prepared.height, prepared.pixels.clone())
        .ok_or_else(|| format!("{slot}: RgbaImage::from_raw rejected prepared pixels"))?
        .save(&png_path)
        .map_err(|err| format!("{png_file} write: {err}"))?;
    let png_write_ms = png_write_start.elapsed().as_secs_f64() * 1000.0;

    let png_decode_start = std::time::Instant::now();
    let roundtrip = textures::decode_image_path(&png_path, ORBIT_WORLD_TEXTURE_CAP, [0, 0, 0, 255])
        .map_err(|err| format!("{slot} png round-trip decode: {err}"))?;
    let png_decode_ms = png_decode_start.elapsed().as_secs_f64() * 1000.0;
    if roundtrip.width != prepared.width || roundtrip.height != prepared.height {
        return Err(format!(
            "{slot}: png decode {}x{} != prepared {}x{}",
            roundtrip.width, roundtrip.height, prepared.width, prepared.height
        ));
    }
    if roundtrip.pixels != prepared.pixels {
        return Err(format!(
            "{slot}: lossless png pixels differ from runtime-prepared RGBA"
        ));
    }

    let pixel = pixel_sha256(prepared.width, prepared.height, &prepared.pixels);
    Ok(serde_json::json!({
        "slot": slot,
        "source": source_rel,
        "sourceBytes": source_bytes,
        "sourceSha256": source_sha256,
        "cap": ORBIT_WORLD_TEXTURE_CAP,
        "filter": "Triangle",
        "width": prepared.width,
        "height": prepared.height,
        "pixelSha256": pixel,
        "rgbaBytes": prepared.pixels.len(),
        "rgbaFile": rgba_file,
        "pngFile": png_file,
        "rgbaSha256": file_sha256(&rgba_path)?,
        "pngSha256": file_sha256(&png_path)?,
        "timingMs": {
            "jpegDecodeResizeRgba": jpeg_decode_resize_rgba_ms,
            "pngWrite": png_write_ms,
            "pngDecodeRgba": png_decode_ms,
        },
    }))
}

/// When a packaged `png-only` (or QA) manifest is already staged under the resource root,
/// compare export pins so packaging can reuse the same identity.
fn compare_packaged_manifest_if_present(
    root: &Path,
    export_manifest: &serde_json::Value,
) -> Result<(), String> {
    let packaged_path = root.join(PACKAGED_DERIVATIVE_REL).join(MANIFEST_FILE);
    if !packaged_path.is_file() {
        log::info!(
            "no packaged manifest at {}; skipped package pin comparison",
            packaged_path.display()
        );
        return Ok(());
    }
    let packaged: serde_json::Value = serde_json::from_slice(
        &std::fs::read(&packaged_path).map_err(|err| format!("read packaged manifest: {err}"))?,
    )
    .map_err(|err| format!("packaged manifest json: {err}"))?;
    if packaged.get("schema").and_then(|v| v.as_u64()) != Some(1) {
        return Err("packaged manifest schema != 1".into());
    }
    if packaged.get("purpose").and_then(|v| v.as_str()) != Some(MANIFEST_PURPOSE) {
        return Err(format!(
            "packaged manifest purpose mismatch (expected {MANIFEST_PURPOSE})"
        ));
    }
    let export_textures = export_manifest["textures"]
        .as_array()
        .ok_or("export manifest missing textures")?;
    let packaged_textures = packaged["textures"]
        .as_array()
        .ok_or("packaged manifest missing textures")?;
    for slot in ["ground", "night"] {
        let exported = export_textures
            .iter()
            .find(|row| row.get("slot").and_then(|v| v.as_str()) == Some(slot))
            .ok_or_else(|| format!("export missing slot {slot}"))?;
        let pinned = packaged_textures
            .iter()
            .find(|row| row.get("slot").and_then(|v| v.as_str()) == Some(slot))
            .ok_or_else(|| format!("packaged manifest missing slot {slot}"))?;
        // Compare identity pins only; PNG file digests may differ across encoders.
        for key in [
            "source",
            "sourceBytes",
            "sourceSha256",
            "cap",
            "width",
            "height",
            "pixelSha256",
            "rgbaBytes",
            "pngFile",
        ] {
            if exported.get(key) != pinned.get(key) {
                return Err(format!(
                    "packaged manifest {slot}.{key} mismatch: export={:?} packaged={:?}",
                    exported.get(key),
                    pinned.get(key)
                ));
            }
        }
    }
    println!(
        "Orbit PNG export matches packaged manifest pins at {}",
        packaged_path.display()
    );
    Ok(())
}

fn file_sha256(path: &Path) -> Result<String, String> {
    let bytes =
        std::fs::read(path).map_err(|err| format!("read {}: {err}", path.display()))?;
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
