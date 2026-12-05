//! Bounded local-file port of the ETOPO60s fine-window loader.

use super::{
    fine_relief::{FineReliefWindow, PACK_SHA256, SIZE},
    relief_packet::GlobalReliefPacket,
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, io::Read, path::{Path, PathBuf}, sync::Arc};

const CELLS: usize = 300;
const TILE_SIZE: usize = CELLS + 2;
const TILE_BYTES: usize = 32 + TILE_SIZE * TILE_SIZE * 4;
const MANIFEST_BYTES: usize = 433_973;

pub(crate) const FINE_RELIEF_PACK_REL: &str = "assets/world/terrain/global/tiles-60s";

#[cfg(feature = "native-jolt")]
pub(crate) fn select_site_tiles_root(
    packaged: &Path, external_asset_root: Option<&Path>,
) -> Result<Option<PathBuf>, String> {
    let root = match external_asset_root {
        Some(root) if root.is_absolute() => root.join(FINE_RELIEF_PACK_REL),
        Some(_) => return Err("AIR_NATIVE_ETOPO_DATA_ROOT must be absolute".into()),
        None => packaged.to_path_buf(),
    };
    let manifest = root.join("manifest.json");
    match manifest.try_exists() {
        Ok(true) => Ok(Some(root)),
        Ok(false) if external_asset_root.is_none() => Ok(None),
        Ok(false) => Err(format!("Missing ETOPO manifest: {}", manifest.display())),
        Err(error) => Err(format!("Cannot inspect ETOPO manifest {}: {error}", manifest.display())),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FineWindowKey {
    x: u32,
    y: u32,
}

impl FineWindowKey {
    pub fn at(lat: f64, lon: f64) -> Result<Option<Self>, String> {
        if !lat.is_finite() || lat.abs() > 90. || !lon.is_finite() || lon.abs() > 1e9 {
            return Err("invalid fine relief coordinates".into());
        }
        if lat.abs() >= 84.5 { return Ok(None); }
        let x = (((lon + 180.).rem_euclid(360.) / 5. - 0.5).floor() as i32).rem_euclid(72) as u32;
        let y = ((90. - lat) / 5. - 0.5).floor().clamp(1., 33.) as u32;
        Ok(Some(Self { x, y }))
    }

    fn tile(self, i: usize) -> (u32, u32) {
        ((self.x + (i % 2) as u32) % 72, self.y + (i / 2) as u32)
    }
}

#[derive(Deserialize)]
struct Manifest { tiles: HashMap<String, TileEntry> }

#[derive(Deserialize)]
struct TileEntry { file: String, bytes: usize, sha256: String }

pub struct FineReliefTiles {
    root: PathBuf,
    catalog: Manifest,
}

fn verified_read(path: &Path, size: usize, sha: &str) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take(size as u64 + 1).read_to_end(&mut bytes))
        .map_err(|error| format!("{}: {error}", path.display()))?;
    if bytes.len() != size || format!("{:x}", Sha256::digest(&bytes)) != sha {
        return Err(format!("{}: ETOPO size or SHA256 mismatch", path.display()));
    }
    Ok(bytes)
}

fn decode_tile(bytes: &[u8], x: u32, y: u32) -> Result<Vec<f32>, String> {
    if bytes.len() != TILE_BYTES { return Err("fine relief tile size".into()); }
    let word = |at| u32::from_le_bytes(bytes[at..at+4].try_into().unwrap());
    let valid = |v| (-12_000.0..=10_000.0).contains(&v);
    if &bytes[..8] != b"AIRTILE1" || word(8) != 1 || word(12) != x || word(16) != y
        || word(28) != 0 || !valid(f32::from_bits(word(20))) || !valid(f32::from_bits(word(24)))
    {
        return Err("fine relief tile header or address".into());
    }
    bytes[32..].chunks_exact(4).map(|p| {
        let value = f32::from_le_bytes(p.try_into().unwrap());
        if valid(value) { Ok(value) } else { Err("invalid fine relief tile elevation".into()) }
    }).collect()
}

impl FineReliefTiles {
    pub fn open(root: &Path) -> Result<Self, String> {
        let catalog = verified_read(&root.join("manifest.json"), MANIFEST_BYTES, PACK_SHA256)?;
        let catalog = serde_json::from_slice(&catalog).map_err(|error| format!("fine relief manifest: {error}"))?;
        Ok(Self { root: root.into(), catalog })
    }

    pub fn load(&self, parent: Arc<GlobalReliefPacket>, key: FineWindowKey) -> Result<FineReliefWindow, String> {
        let mut tiles = Vec::with_capacity(4);
        for i in 0..4 {
            let (x, y) = key.tile(i);
            let name = format!("{x}/{y}.airtile");
            let entry = self.catalog.tiles.get(&format!("relief60/{x}/{y}")).ok_or("missing ETOPO tile entry")?;
            if entry.file != name || entry.bytes != TILE_BYTES { return Err("incorrect ETOPO tile entry".into()); }
            tiles.push(decode_tile(&verified_read(&self.root.join(name), TILE_BYTES, &entry.sha256)?, x, y)?);
        }
        let at = |tile: usize, x, y| tiles[tile][y * TILE_SIZE + x];
        for j in 0..TILE_SIZE {
            for h in 0..2 {
                if [(0, 1), (2, 3)].into_iter().any(|(a, b)| at(a, CELLS + h, j) != at(b, h, j)) {
                    return Err("fine relief east halo mismatch".into());
                }
                if [(0, 2), (1, 3)].into_iter().any(|(a, b)| at(a, j, CELLS + h) != at(b, j, h)) {
                    return Err("fine relief south halo mismatch".into());
                }
            }
        }
        let mut samples = Vec::with_capacity(SIZE * SIZE);
        for j in 0..SIZE {
            for i in 0..SIZE {
                let right = usize::from(i > CELLS);
                let bottom = usize::from(j > CELLS);
                samples.push(at(right + 2 * bottom, i - right * CELLS, j - bottom * CELLS));
            }
        }
        Ok(FineReliefWindow::from_verified_tiles(parent, key.x, key.y, samples))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "native-jolt")]
    #[test]
    fn optional_package_falls_back_but_explicit_root_is_strict() {
        let absent = std::env::temp_dir().join(format!("air-etopo-absent-{}", std::process::id()));
        assert_eq!(select_site_tiles_root(&absent, None).unwrap(), None);
        assert!(select_site_tiles_root(&absent, Some(&absent)).unwrap_err().contains("Missing ETOPO manifest"));
        assert!(select_site_tiles_root(&absent, Some(Path::new("relative"))).unwrap_err().contains("must be absolute"));
    }

    #[test]
    fn fine_tiles_plan_wraps_and_defers_poles() {
        let a = FineWindowKey::at(23., 179.999).unwrap().unwrap();
        let b = FineWindowKey::at(23., -179.999).unwrap().unwrap();
        assert_eq!(a, b);
        assert_eq!((a.tile(0), a.tile(3)), ((71, 12), (0, 13)));
        assert_ne!(a, FineWindowKey::at(23., -177.4).unwrap().unwrap());
        assert_eq!(FineWindowKey::at(-84.5, 0.).unwrap(), None);
        assert!(FineWindowKey::at(91., 0.).is_err());
    }

    #[test]
    #[ignore = "requires installed AIR_QA_ETOPO60_ROOT and exported AIR_QA_FINE_WINDOW"]
    fn fine_tiles_match_shared_export_and_load_adjacent_window() {
        let pack = PathBuf::from(std::env::var_os("AIR_QA_ETOPO60_ROOT").unwrap());
        let export = PathBuf::from(std::env::var_os("AIR_QA_FINE_WINDOW").unwrap());
        let parent = crate::world::default_relief::load_default_relief(6_371_000.).unwrap();
        let loader = FineReliefTiles::open(&pack).unwrap();
        let key = FineWindowKey::at(23., 179.999).unwrap().unwrap();
        let expected = FineReliefWindow::decode(parent.clone(),
            &std::fs::read(export.join("window.json")).unwrap(),
            &std::fs::read(export.join("window.bin")).unwrap()).unwrap();
        let window = loader.load(parent.clone(), key).unwrap();
        assert_eq!(expected.trace_words().unwrap(), window.trace_words().unwrap());
        let next = loader.load(parent, FineWindowKey::at(23., -177.4).unwrap().unwrap()).unwrap();
        let here = window.height_at(23., -177.5).unwrap();
        assert_eq!(here, next.height_at(23., -177.5).unwrap());
    }
}
