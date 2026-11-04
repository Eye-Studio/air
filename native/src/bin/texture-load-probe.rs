//! CPU-only probe of the ordinary decoded texture path; never opens a window.
#![allow(dead_code)]
#[path = "../platform/mod.rs"]
mod platform;
#[path = "../gfx/textures.rs"]
mod textures;

fn main() {
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    let scene = std::env::args().nth(1).unwrap_or_else(|| "world".into());
    assert!(matches!(scene.as_str(), "world" | "lab"));
    let start = std::time::Instant::now();
    let root = textures::resource_root().expect("native resource mount");
    println!("Resource root: {}", root.display());
    let decoded = textures::DecodedSceneTextures::load_for_scene(
        &root,
        4096,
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
    println!("Texture CPU probe scene={scene} total_ms={milliseconds:.1} rgba_bytes={bytes} fingerprint={:016x}",fingerprint.finish());
}
