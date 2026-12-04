//! CPU view and conservative trace packet for a split fine ETOPO window.

use super::relief_packet::{GlobalReliefPacket, BASE_HEADER_FLOATS};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::sync::Arc;

pub(super) const SIZE: usize = 602;
pub const ENVELOPE_BLOCKS: usize = 20;
const ENVELOPE_CELLS: usize = 30;
const ENVELOPE_DEGREES: f64 = 0.5;

fn local_slope_enabled() -> bool {
    option_env!("AIR_QA_ATMOSPHERE_LOCAL_SLOPE") != Some("0")
        && std::env::var("AIR_QA_ATMOSPHERE_LOCAL_SLOPE_REFERENCE").as_deref() != Ok("1")
}
const BYTES: usize = (BASE_HEADER_FLOATS + SIZE * SIZE) * 4;
pub(super) const PACK_SHA256: &str = "d226a28249f8b763c1b38e84d71b6ed6f641fc99ff79ae040018f1f17da1b844";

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
    pub(super) fn from_verified_tiles(parent: Arc<GlobalReliefPacket>, x: u32, y: u32, samples: Vec<f32>) -> Self {
        let bounds = samples.iter().fold(parent.height_bounds(), |(lo, hi), &sample| {
            let sample = f64::from(sample);
            (lo.min(sample), hi.max(sample))
        });
        Self { parent, x, y, samples, bounds }
    }

    #[cfg(feature = "native-jolt")]
    pub(crate) fn load(parent: Arc<GlobalReliefPacket>, root: &std::path::Path) -> Result<Self, String> {
        use std::io::Read;
        let read = |file: &str, max: usize| -> Result<Vec<u8>, String> {
            let mut bytes = Vec::new();
            std::fs::File::open(root.join(file)).map_err(|e| format!("{file}: {e}"))?
                .take(max as u64 + 1).read_to_end(&mut bytes).map_err(|e| format!("{file}: {e}"))?;
            if bytes.len() > max { return Err(format!("{file}: exceeds byte limit")); }
            Ok(bytes)
        };
        Self::decode(parent, &read("window.json", 4096)?, &read("window.bin", BYTES)?)
    }

    pub(crate) fn parent(&self) -> &Arc<GlobalReliefPacket> {
        &self.parent
    }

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

    /// Recompute a conservative bound from admitted elevations and the
    /// verified overview. Never publish the external header's bound.
    pub(crate) fn trace_words(&self) -> Result<Vec<f32>, String> {
        let base = self.parent.words();
        let (parent_min, parent_max) = self.parent.height_bounds();
        let (mut fine_min, mut fine_max) = (f64::INFINITY, f64::NEG_INFINITY);
        let (mut dx, mut dy) = (0.0_f64, 0.0_f64);
        for (i, &v) in self.samples.iter().enumerate() {
            let v = f64::from(v);
            fine_min = fine_min.min(v);
            fine_max = fine_max.max(v);
            if i % SIZE != 0 {
                dx = dx.max((v - f64::from(self.samples[i - 1])).abs());
            }
            if i >= SIZE {
                dy = dy.max((v - f64::from(self.samples[i - SIZE])).abs());
            }
        }
        let (minimum, maximum) = (parent_min.min(fine_min), parent_max.max(fine_max));
        let radius = self.body_radius();
        let rounded_radius = f64::from(radius as f32);
        let inner = radius.min(rounded_radius) + minimum;
        if !inner.is_finite() || inner <= radius * 0.5 {
            return Err("fine relief radial domain".into());
        }
        let inner = f64::from((inner as f32).next_down());
        let y = f64::from(self.y);
        let max_lat = (90. - 5. * y).abs().max((80. - 5. * y).abs());
        let cosine = max_lat.to_radians().cos();
        let fine_slope = (dx / cosine).hypot(dy) / ((1.0_f64 / 60.).to_radians() * inner);
        let parent_slope = (f64::from(base[6]).powi(2) - 1.).max(0.).sqrt()
            * (radius + parent_min) / inner;
        let difference = self.blend_difference_bound();
        let blend_slope = 1.5 * (1. / cosine).hypot(1.) * difference / (0.5_f64.to_radians() * inner);
        let bound = ((1. + (fine_slope.max(parent_slope) + blend_slope).powi(2)).sqrt() * 1.0002) as f32;
        let bound = bound.next_up();
        if !(1.0..=10_000.0).contains(&bound) {
            return Err("fine relief recomputed trace bound".into());
        }
        let mut words = Vec::with_capacity(base.len() + self.samples.len());
        words.extend_from_slice(base);
        words[4..7].copy_from_slice(&[minimum as f32, maximum as f32, bound]);
        words[9..BASE_HEADER_FLOATS].copy_from_slice(&[
            base.len() as f32, SIZE as f32, self.x as f32, self.y as f32, 0.5, 10_800., 0.,
        ]);
        words.extend_from_slice(&self.samples);
        if local_slope_enabled() {
            words.extend(self.interior_slope_bounds(inner));
        }
        Ok(words)
    }

    fn interior_slope_bounds(&self, inner: f64) -> [f32; ENVELOPE_BLOCKS * ENVELOPE_BLOCKS] {
        std::array::from_fn(|i| {
            let (col, row) = (i % ENVELOPE_BLOCKS, i / ENVELOPE_BLOCKS);
            if col == 0 || row == 0 || col == ENVELOPE_BLOCKS - 1 || row == ENVELOPE_BLOCKS - 1 {
                return -1.0; // No certificate in the blend belt.
            }
            let x0 = col * ENVELOPE_CELLS - 1;
            let y0 = row * ENVELOPE_CELLS - 1;
            let x1 = (col + 1) * ENVELOPE_CELLS + 2;
            let y1 = (row + 1) * ENVELOPE_CELLS + 2;
            let (mut dx, mut dy) = (0.0_f64, 0.0_f64);
            for y in y0..=y1 {
                for x in x0..=x1 {
                    let index = y * SIZE + x;
                    let h = f64::from(self.samples[index]);
                    if x > x0 {
                        dx = dx.max((h - f64::from(self.samples[index - 1])).abs());
                    }
                    if y > y0 {
                        dy = dy.max((h - f64::from(self.samples[index - SIZE])).abs());
                    }
                }
            }
            let north = 90.0 - f64::from(self.y) * 5.0 - row as f64 * ENVELOPE_DEGREES;
            let south = north - ENVELOPE_DEGREES;
            let cosine = north.abs().max(south.abs()).to_radians().cos();
            let slope = (dx / cosine).hypot(dy) / ((1.0_f64 / 60.0).to_radians() * inner);
            ((slope * 1.001 + 0.001) as f32).next_up()
        })
    }

    fn blend_difference_bound(&self) -> f64 {
        let mut difference = 0.0_f64;
        for row in 0..ENVELOPE_BLOCKS {
            for col in 0..ENVELOPE_BLOCKS {
                if row > 0 && row < ENVELOPE_BLOCKS - 1 && col > 0 && col < ENVELOPE_BLOCKS - 1 {
                    continue;
                }
                let ((lo, hi), (parent_lo, parent_hi)) = self.block_support(col, row);
                difference = difference.max((hi - parent_lo).abs().max((lo - parent_hi).abs()));
            }
        }
        difference
    }

    fn block_support(&self, col: usize, row: usize) -> ((f64, f64), (f64, f64)) {
        // Enclose both interpolation stencils with a one-node margin.
        let min_x = (col * ENVELOPE_CELLS).saturating_sub(1);
        let max_x = ((col + 1) * ENVELOPE_CELLS + 2).min(SIZE - 1);
        let min_y = (row * ENVELOPE_CELLS).saturating_sub(1);
        let max_y = ((row + 1) * ENVELOPE_CELLS + 2).min(SIZE - 1);
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        for y in min_y..=max_y {
            for &value in &self.samples[y * SIZE + min_x..=y * SIZE + max_x] {
                lo = lo.min(f64::from(value));
                hi = hi.max(f64::from(value));
            }
        }
        let parent = self.parent.coarse_support_bounds(
            f64::from(self.x) * 5. + col as f64 * ENVELOPE_DEGREES,
            f64::from(self.y) * 5. + row as f64 * ENVELOPE_DEGREES,
            ENVELOPE_DEGREES,
        );
        let pad = 8.0 * f64::from(f32::EPSILON) * lo.abs().max(hi.abs()).max(1.0);
        ((lo - pad, hi + pad), parent)
    }

    /// Row-major bounds of the blended field within each 0.5-degree block.
    /// A caller must separately prove that the segment stays in this block.
    pub fn height_envelope(&self) -> [[f32; 2]; ENVELOPE_BLOCKS * ENVELOPE_BLOCKS] {
        std::array::from_fn(|i| {
            let ((lo, hi), (parent_lo, parent_hi)) =
                self.block_support(i % ENVELOPE_BLOCKS, i / ENVELOPE_BLOCKS);
            // The final height is a convex blend, even at the edge.
            [
                (lo.min(parent_lo) as f32).next_down(),
                (hi.max(parent_hi) as f32).next_up(),
            ]
        })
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
    fn block_envelope_covers_real_window_and_shared_edges() {
        let root = std::path::PathBuf::from(std::env::var_os("AIR_QA_FINE_WINDOW").unwrap());
        let manifest = std::fs::read(root.join("window.json")).unwrap();
        let bytes = std::fs::read(root.join("window.bin")).unwrap();
        let parent = crate::world::default_relief::load_default_relief(6_371_000.).unwrap();
        let window = FineReliefWindow::decode(parent, &manifest, &bytes).unwrap();
        let envelope = window.height_envelope();
        let north = 90.0 - f64::from(window.y) * 5.0;
        let west = f64::from(window.x) * 5.0 - 180.0;
        let mut least_headroom = f64::INFINITY;
        for (i, [lo, hi]) in envelope.into_iter().enumerate() {
            let row = i / ENVELOPE_BLOCKS;
            let col = i % ENVELOPE_BLOCKS;
            for y in 0..=8 {
                for x in 0..=8 {
                    let lat = north - (row as f64 + f64::from(y) / 8.0) * ENVELOPE_DEGREES;
                    let lon = west + (col as f64 + f64::from(x) / 8.0) * ENVELOPE_DEGREES;
                    let h = window.height_at(lat, lon).unwrap();
                    assert!((f64::from(lo)..=f64::from(hi)).contains(&h), "{lat}/{lon}: {h} outside {lo}..{hi}");
                    least_headroom = least_headroom.min(f64::from(hi) - h);
                }
            }
        }
        let maximum = envelope.iter().map(|b| b[1]).fold(f32::NEG_INFINITY, f32::max);
        assert!(f64::from(maximum) < window.parent.height_bounds().1);
        println!("ETOPO envelope: blocks={}, samples={}, maximum={maximum} m, least headroom={least_headroom:.4} m",
            envelope.len(), envelope.len() * 81);
    }

    #[test]
    #[ignore = "requires shared exporter output in AIR_QA_FINE_WINDOW"]
    fn fine_relief_matches_browser_dateline_and_blend_samples() {
        let root = std::path::PathBuf::from(std::env::var_os("AIR_QA_FINE_WINDOW").unwrap());
        let manifest = std::fs::read(root.join("window.json")).unwrap();
        let mut bytes = std::fs::read(root.join("window.bin")).unwrap();
        let parent = crate::world::default_relief::load_default_relief(6_371_000.).unwrap();
        let window = FineReliefWindow::decode(parent.clone(), &manifest, &bytes).unwrap();
        let words = window.trace_words().unwrap();
        let exported_bound = f32::from_le_bytes(bytes[24..28].try_into().unwrap());
        assert!(words[6] >= 1.0 && words[6] <= exported_bound);
        let difference = window.blend_difference_bound();
        let smooth = |edge: f64| {
            let t = (edge * 2.).clamp(0., 1.);
            t * t * (3. - 2. * t)
        };
        for row in 1..160 {
            for col in 1..160 {
                let east = f64::from(col) / 16.;
                let south = f64::from(row) / 16.;
                let weight = smooth(east.min(10. - east)) * smooth(south.min(10. - south));
                if weight >= 1. {
                    continue;
                }
                let lon = 175. + east;
                let lat = 30. - south;
                let coarse = f64::from(parent.coarse_height_at(lat, lon).unwrap());
                let blended = window.height_at(lat, lon).unwrap();
                assert!((blended - coarse).abs() <= weight * difference + 1e-8);
            }
        }
        assert_eq!(&words[16..parent.words().len()], &parent.words()[16..]);
        let end = parent.words().len() + SIZE * SIZE;
        assert_eq!(bytemuck::cast_slice::<f32, u8>(&words[parent.words().len()..end]), &bytes[64..]);
        let slopes = &words[end..];
        if local_slope_enabled() {
            assert_eq!(slopes.len(), ENVELOPE_BLOCKS * ENVELOPE_BLOCKS);
            for (i, &slope) in slopes.iter().enumerate() {
                let edge = |ix| ix == 0 || ix == ENVELOPE_BLOCKS - 1;
                if edge(i % ENVELOPE_BLOCKS) || edge(i / ENVELOPE_BLOCKS) {
                    assert_eq!(slope, -1.0);
                } else {
                    assert!(slope.is_finite() && slope > 0.0);
                }
            }
        } else {
            assert!(slopes.is_empty());
        }
        let mut understated = bytes.clone();
        understated[24..28].copy_from_slice(&1.0_f32.to_le_bytes());
        let mut altered: serde_json::Value = serde_json::from_slice(&manifest).unwrap();
        altered["sha256"] = format!("{:x}", Sha256::digest(&understated)).into();
        let rebuilt = FineReliefWindow::decode(parent.clone(), &serde_json::to_vec(&altered).unwrap(), &understated)
            .unwrap().trace_words().unwrap();
        assert_eq!(rebuilt, words);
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
        bytes[64..68].copy_from_slice(&f32::NAN.to_le_bytes());
        altered["sha256"] = format!("{:x}", Sha256::digest(&bytes)).into();
        assert!(FineReliefWindow::decode(parent, &serde_json::to_vec(&altered).unwrap(), &bytes).is_err());
    }
}
