//! CPU view of a split fine ETOPO window. Not a GPU trace certificate.

use super::relief_packet::{GlobalReliefPacket, BASE_HEADER_FLOATS};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::sync::Arc;

const SIZE: usize = 602;
const BYTES: usize = (BASE_HEADER_FLOATS + SIZE * SIZE) * 4;
const PACK_SHA256: &str = "d226a28249f8b763c1b38e84d71b6ed6f641fc99ff79ae040018f1f17da1b844";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    schema_version: u32,
    body_radius: f64,
    x: u32,
    y: u32,
    size: usize,
    parent_words: usize,
    parent_sha256: String,
    tile_pack_manifest_sha256: String,
    bytes: usize,
    sha256: String,
}

pub struct FineReliefWindow {
    parent: Arc<GlobalReliefPacket>,
    x: u32,
    y: u32,
    samples: Vec<f32>,
    bounds: (f64, f64),
}

impl FineReliefWindow {
    pub fn decode(parent: Arc<GlobalReliefPacket>, manifest: &[u8], payload: &[u8]) -> Result<Self, String> {
        if manifest.len() > 4096 || payload.len() != BYTES {
            return Err("fine relief manifest or byte count".into());
        }
        let m: Manifest = serde_json::from_slice(manifest).map_err(|e| format!("fine relief manifest: {e}"))?;
        if m.schema_version != 1 || m.body_radius != parent.body_radius()
            || m.x >= 72 || !(1..=33).contains(&m.y) || m.size != SIZE
            || m.parent_words != parent.words().len() || m.parent_sha256 != parent.payload_sha256()
            || m.tile_pack_manifest_sha256 != PACK_SHA256 || m.bytes != BYTES
        {
            return Err("fine relief metadata or parent mismatch".into());
        }
        if m.sha256 != format!("{:x}", Sha256::digest(payload)) {
            return Err("fine relief payload SHA256 mismatch".into());
        }
        let mut words = payload.chunks_exact(4).map(|p| f32::from_le_bytes(p.try_into().unwrap()));
        let h: [f32; BASE_HEADER_FLOATS] = std::array::from_fn(|_| words.next().unwrap());
        let base = parent.words();
        if h.iter().any(|v| !v.is_finite())
            || h[..4] != base[..4] || h[7..9] != base[7..9]
            || h[9..] != [base.len() as f32, SIZE as f32, m.x as f32, m.y as f32, 0.5, 10_800., 0.]
            || h[4] > base[4] || h[5] < base[5] || !(1.0..=10_000.0).contains(&h[6])
        {
            return Err("fine relief header mismatch".into());
        }
        let mut samples = Vec::with_capacity(SIZE * SIZE);
        for sample in words {
            if !(-12_000.0..=10_000.0).contains(&sample) || sample < h[4] || sample > h[5] {
                return Err("fine relief elevation outside declared bounds".into());
            }
            samples.push(sample);
        }
        Ok(Self { parent, x: m.x, y: m.y, samples, bounds: (h[4].into(), h[5].into()) })
    }

    pub fn body_radius(&self) -> f64 {
        self.parent.body_radius()
    }

    pub fn height_bounds(&self) -> (f64, f64) {
        self.bounds
    }

    pub fn height_at(&self, lat: f64, lon: f64) -> Result<f64, &'static str> {
        let coarse = f64::from(self.parent.coarse_height_at(lat, lon)?);
        let east = (lon + 180. - f64::from(self.x) * 5.).rem_euclid(360.);
        let south = 90. - f64::from(self.y) * 5. - lat;
        if east >= 10. || south <= 0. || south >= 10. {
            return Ok(coarse);
        }
        let smooth = |distance: f64| {
            let t = (distance * 2.).clamp(0., 1.);
            t * t * (3. - 2. * t)
        };
        let weight = smooth(east.min(10. - east)) * smooth(south.min(10. - south));
        if weight == 0. {
            return Ok(coarse);
        }
        let (gx, gy) = (east * 60. + 0.5, south * 60. + 0.5);
        let (ix, iy) = (gx.floor() as usize, gy.floor() as usize);
        let (fx, fy) = (gx.fract(), gy.fract());
        let row = |y: usize| {
            f64::from(self.samples[y * SIZE + ix]) * (1. - fx)
                + f64::from(self.samples[y * SIZE + ix + 1]) * fx
        };
        let fine = row(iy) * (1. - fy) + row(iy + 1) * fy;
        Ok(coarse + (fine - coarse) * weight)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "requires shared exporter output in AIR_QA_FINE_WINDOW"]
    fn fine_relief_matches_browser_dateline_and_blend_samples() {
        let root = std::path::PathBuf::from(std::env::var_os("AIR_QA_FINE_WINDOW").unwrap());
        let manifest = std::fs::read(root.join("window.json")).unwrap();
        let mut bytes = std::fs::read(root.join("window.bin")).unwrap();
        let parent = crate::world::default_relief::load_default_relief(6_371_000.).unwrap();
        let window = FineReliefWindow::decode(parent.clone(), &manifest, &bytes).unwrap();
        for (lat, lon, expected) in [
            (23., 179.999, -5426.402500000011),
            (23., -179.999, -5427.347499999989),
            (25., 180., -5569.671875),
            (29.75, 179.9, -5311.891015625015),
            (23., 175.25, -5234.86328125),
            (23., -175.25, -5245.7293701171875),
            (23., 170., -5917.264404296875),
            (90., 30., -4215.801880334923),
        ] {
            let actual = window.height_at(lat, lon).unwrap();
            assert!((actual - expected).abs() < 0.02, "{lat}/{lon}: {actual} != {expected}");
        }
        assert_eq!(window.height_at(23., 180.), window.height_at(23., -180.));
        assert!(window.height_at(91., 180.).is_err());
        assert!(FineReliefWindow::decode(parent.clone(), &manifest, &bytes[..bytes.len() - 1]).is_err());
        bytes[64] ^= 1;
        assert!(FineReliefWindow::decode(parent.clone(), &manifest, &bytes).is_err());
        let mut altered: serde_json::Value = serde_json::from_slice(&manifest).unwrap();
        bytes[64..68].copy_from_slice(&f32::NAN.to_le_bytes());
        altered["sha256"] = format!("{:x}", Sha256::digest(&bytes)).into();
        assert!(FineReliefWindow::decode(parent, &serde_json::to_vec(&altered).unwrap(), &bytes).is_err());
    }
}
