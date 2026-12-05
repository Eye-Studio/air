//! Bounded admission of the base global relief transfer, without host or GPU I/O.

use serde::Deserialize;
use sha2::{Digest, Sha256};

#[allow(dead_code)]
mod contract {
    include!(concat!(env!("OUT_DIR"), "/global-relief-contract.rs"));
}

pub use contract::HEADER_FLOATS as BASE_HEADER_FLOATS;
pub use contract::MIN_BODY_RADIUS_M;

const MAX_MANIFEST_BYTES: usize = 16 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    schema_version: usize,
    kind: String,
    encoding: String,
    vertical_crs: usize,
    body_radius: f64,
    width: usize,
    height: usize,
    gpu_version: usize,
    source_bytes: usize,
    source_sha256: String,
    payload_bytes: usize,
    payload_sha256: String,
}

/// An owned, validated base packet. Admission does not activate scene relief.
pub struct GlobalReliefPacket {
    words: Vec<f32>,
    body_radius: f64,
    dimensions: (usize, usize),
    source_sha256: String,
    payload_sha256: String,
}

impl GlobalReliefPacket {
    pub fn decode(
        manifest_json: &[u8],
        payload: &[u8],
        expected_radius: f64,
    ) -> Result<Self, String> {
        use contract::*;

        if manifest_json.len() > MAX_MANIFEST_BYTES {
            return Err("relief manifest exceeds 16 KiB".into());
        }
        let manifest: Manifest = serde_json::from_slice(manifest_json)
            .map_err(|err| format!("invalid relief manifest: {err}"))?;
        if manifest.schema_version != TRANSFER_SCHEMA
            || manifest.kind != KIND
            || manifest.encoding != ENCODING
            || manifest.vertical_crs != VERTICAL_CRS
            || manifest.gpu_version != VERSION
        {
            return Err("unsupported relief schema, kind, encoding, datum or GPU version".into());
        }
        if !manifest.body_radius.is_finite()
            || manifest.body_radius < MIN_BODY_RADIUS_M
            || !expected_radius.is_finite()
            || manifest.body_radius != expected_radius
        {
            return Err("relief body radius is invalid or does not match expected radius".into());
        }
        if manifest.height < 2
            || manifest.height > MAX_HEIGHT
            || manifest.width > MAX_WIDTH
            || manifest.height.checked_mul(2) != Some(manifest.width)
        {
            return Err("relief dimensions must be bounded 2:1 with height >= 2".into());
        }
        let samples = manifest
            .width
            .checked_mul(manifest.height)
            .ok_or("relief sample count overflow")?;
        let sample_bytes = samples
            .checked_mul(4)
            .ok_or("relief sample bytes overflow")?;
        let source_bytes = SOURCE_HEADER_BYTES
            .checked_add(sample_bytes)
            .ok_or("relief source bytes overflow")?;
        let word_count = HEADER_FLOATS
            .checked_add(samples)
            .ok_or("relief word count overflow")?;
        let payload_bytes = word_count
            .checked_mul(4)
            .ok_or("relief payload bytes overflow")?;
        if manifest.source_bytes != source_bytes
            || manifest.payload_bytes != payload_bytes
            || payload.len() != payload_bytes
        {
            return Err("relief source or payload byte count mismatch".into());
        }
        if !canonical_sha256(&manifest.source_sha256) || !canonical_sha256(&manifest.payload_sha256)
        {
            return Err("relief SHA256 must be 64 lowercase hexadecimal characters".into());
        }
        // Source provenance is declared, not verified: this API receives only the transfer.
        if format!("{:x}", Sha256::digest(payload)) != manifest.payload_sha256 {
            return Err("relief payload SHA256 mismatch".into());
        }

        let mut words = Vec::new();
        words
            .try_reserve_exact(word_count)
            .map_err(|err| format!("cannot allocate relief words: {err}"))?;
        for bytes in payload.chunks_exact(4) {
            let word = f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
            if !word.is_finite() {
                return Err("relief packet contains a nonfinite word".into());
            }
            words.push(word);
        }
        if words[ENABLED_WORD] != 1.0
            || words[VERSION_WORD] != manifest.gpu_version as f32
            || words[WIDTH_WORD] != manifest.width as f32
            || words[HEIGHT_WORD] != manifest.height as f32
        {
            return Err("relief header enabled, version or dimensions mismatch".into());
        }
        if words[RESERVED_START_WORD..HEADER_FLOATS]
            .iter()
            .any(|&word| word != 0.0)
        {
            return Err("extended relief headers are not supported by base admission".into());
        }
        let minimum = words[MINIMUM_WORD];
        let maximum = words[MAXIMUM_WORD];
        if minimum < MIN_HEIGHT_M || maximum > MAX_HEIGHT_M || minimum > maximum {
            return Err("invalid relief header min/max".into());
        }
        if words[LIPSCHITZ_WORD] < 1.0 || words[LIPSCHITZ_WORD] > MAX_LIPSCHITZ as f32 {
            return Err("relief Lipschitz value must be within the shared shader domain".into());
        }
        if [words[NORTH_POLE_WORD], words[SOUTH_POLE_WORD]]
            .iter()
            .any(|&pole| pole < minimum || pole > maximum)
        {
            return Err("relief pole is outside header min/max".into());
        }
        let mut actual_minimum = f32::INFINITY;
        let mut actual_maximum = f32::NEG_INFINITY;
        for &height in &words[HEADER_FLOATS..] {
            if height < MIN_HEIGHT_M
                || height > MAX_HEIGHT_M
                || height < minimum
                || height > maximum
            {
                return Err("relief sample is outside allowed or header min/max".into());
            }
            actual_minimum = actual_minimum.min(height);
            actual_maximum = actual_maximum.max(height);
        }
        if minimum != actual_minimum || maximum != actual_maximum {
            return Err("relief header min/max do not equal sample extrema".into());
        }
        Ok(Self {
            words,
            body_radius: manifest.body_radius,
            dimensions: (manifest.width, manifest.height),
            source_sha256: manifest.source_sha256,
            payload_sha256: manifest.payload_sha256,
        })
    }

    pub fn words(&self) -> &[f32] {
        &self.words
    }

    pub fn body_radius(&self) -> f64 {
        self.body_radius
    }

    pub fn dimensions(&self) -> (usize, usize) {
        self.dimensions
    }

    /// Declared provenance; callers must authenticate it through their source authority.
    pub fn source_sha256(&self) -> &str {
        &self.source_sha256
    }

    pub fn payload_sha256(&self) -> &str {
        &self.payload_sha256
    }

    pub fn height_bounds(&self) -> (f64, f64) {
        (
            f64::from(self.words[contract::MINIMUM_WORD]),
            f64::from(self.words[contract::MAXIMUM_WORD]),
        )
    }

    /// Bounds the coarse samples used by the regional blend, including its
    /// bilinear stencil, antimeridian wrap, and a one-cell precision margin.
    pub(super) fn coarse_support_bounds(
        &self, east_from_dateline: f64, south_from_pole: f64, span_degrees: f64,
    ) -> (f64, f64) {
        let (width, height) = self.dimensions;
        let gx = east_from_dateline.rem_euclid(360.0) * width as f64 / 360.0 - 0.5;
        let gy = south_from_pole * height as f64 / 180.0 - 0.5;
        let first = gx.floor() as i32 - 1;
        let last = (gx + span_degrees * width as f64 / 360.0).floor() as i32 + 2;
        let top = (gy.floor() as i32 - 1).clamp(0, height as i32 - 1);
        let bottom = ((gy + span_degrees * height as f64 / 180.0).floor() as i32 + 2)
            .clamp(0, height as i32 - 1);
        if (last - first + 1) * (bottom - top + 1) > 4096 {
            return self.height_bounds();
        }
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        let mut include = |v: f32| {
            lo = lo.min(f64::from(v));
            hi = hi.max(f64::from(v));
        };
        for row in top..=bottom {
            for col in first..=last {
                include(texel(&self.words, col, row, width as i32, height as i32, BASE_HEADER_FLOATS));
            }
        }
        if top == 0 {
            include(self.words[contract::NORTH_POLE_WORD]);
        }
        if bottom == height as i32 - 1 {
            include(self.words[contract::SOUTH_POLE_WORD]);
        }
        let pad = 8.0 * f64::from(f32::EPSILON) * lo.abs().max(hi.abs()).max(1.0);
        (lo - pad, hi + pad)
    }

    /// Shared v1 coarse height in metres (EGM2008). Not wired to Jolt or scene profiles.
    pub fn coarse_height_at(&self, lat: f64, lon: f64) -> Result<f32, &'static str> {
        if !lat.is_finite() || !lon.is_finite() {
            return Err("latitude/longitude must be finite");
        }
        if lat.abs() > 90.0 {
            return Err("latitude must be within [-90, 90]");
        }
        if lon.abs() > 1e9 {
            return Err("longitude must be within declared planetary bounds");
        }
        Ok(coarse_height_from_words(&self.words, lat, lon))
    }
}

/// Matches WGSL `globalReliefWrapX` for longitude seam reads.
fn wrap_x(cx: i32, width: i32) -> i32 {
    if width > 0 {
        if cx >= 0 {
            if cx < width {
                return cx;
            }
            let next = cx - width;
            if next < width {
                return next;
            }
        } else if cx >= -width {
            return cx + width;
        }
    }
    if cx < 0 {
        return width - 1 - ((-1 - cx) % width);
    }
    cx % width
}

fn texel(words: &[f32], cx: i32, cy: i32, width: i32, height: i32, header: usize) -> f32 {
    let yy = cy.clamp(0, height - 1);
    let x = wrap_x(cx, width) as usize;
    words[header + yy as usize * width as usize + x]
}

/// Production coarse sampler: f64 lat/lon ingress, v1 header words, f32 grid math like WGSL.
fn coarse_height_from_words(words: &[f32], lat: f64, lon: f64) -> f32 {
    use contract::*;

    let w = words[WIDTH_WORD];
    let h = words[HEIGHT_WORD];
    let north_pole = words[NORTH_POLE_WORD];
    let south_pole = words[SOUTH_POLE_WORD];
    let width = w as i32;
    let height = h as i32;
    let header = HEADER_FLOATS;

    let mut lon_n = lon + 180.0;
    lon_n -= 360.0 * (lon_n / 360.0).floor();
    if lon_n < 0.0 {
        lon_n += 360.0;
    }
    let x = lon_n / 360.0 * f64::from(w) - 0.5;
    let raw_y = (90.0 - lat) / 180.0 * f64::from(h) - 0.5;
    let y = raw_y.clamp(0.0, f64::from(h) - 1.0);
    let ix = x.floor() as i32;
    let iy = y.floor() as i32;
    let fx = (x - f64::from(ix)) as f32;
    let fy = (y - f64::from(iy)) as f32;

    let row = |cy: i32| -> f32 {
        let a = texel(words, ix, cy, width, height, header);
        let b = texel(words, ix + 1, cy, width, height, header);
        a * (1.0 - fx) + b * fx
    };

    if raw_y < 0.0 {
        let row0 = row(0);
        return north_pole + (row0 - north_pole) * ((raw_y + 0.5) * 2.0) as f32;
    }
    if raw_y > f64::from(h) - 1.0 {
        let row_s = row(height - 1);
        return south_pole
            + (row_s - south_pole) * ((f64::from(h) - 0.5 - raw_y) * 2.0) as f32;
    }
    let row_a = row(iy);
    let row_b = row((iy + 1).min(height - 1));
    row_a * (1.0 - fy) + row_b * fy
}

fn canonical_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

#[test]
fn regional_coarse_support_covers_bilinear_samples_across_dateline() {
    let packet = super::default_relief::load_default_relief(6_371_000.).unwrap();
    let (lo, hi) = packet.coarse_support_bounds(355., 60., 10.);
    let (global_lo, global_hi) = packet.height_bounds();
    assert!(lo > global_lo && hi < global_hi, "regional support fell back to global extrema");
    for row in 0..=96 {
        for col in 0..=96 {
            let latitude = 30. - f64::from(row) * (10. / 96.);
            let longitude = 175. + f64::from(col) * (10. / 96.);
            let height = f64::from(packet.coarse_height_at(latitude, longitude).unwrap());
            assert!((lo..=hi).contains(&height), "unbounded sample at {latitude},{longitude}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use contract::*;
    use serde_json::{json, Value};

    const RADIUS: f64 = 6_371_000.25;

    fn fixture() -> (Value, Vec<f32>) {
        let mut words = vec![0.0; HEADER_FLOATS];
        words[ENABLED_WORD] = 1.0;
        words[VERSION_WORD] = VERSION as f32;
        words[WIDTH_WORD] = 4.0;
        words[HEIGHT_WORD] = 2.0;
        words[MINIMUM_WORD] = -100.0;
        words[MAXIMUM_WORD] = 200.0;
        words[LIPSCHITZ_WORD] = 1.0;
        words[NORTH_POLE_WORD] = -50.0;
        words[SOUTH_POLE_WORD] = 50.0;
        words.extend([-100.0, -0.0, f32::from_bits(1), 1.25, 200.0, 3.0, 4.0, 5.0]);
        let mut manifest = json!({
            "schemaVersion": TRANSFER_SCHEMA,
            "kind": KIND,
            "encoding": ENCODING,
            "verticalCrs": VERTICAL_CRS,
            "bodyRadius": RADIUS,
            "width": 4,
            "height": 2,
            "gpuVersion": VERSION,
            "sourceBytes": SOURCE_HEADER_BYTES + 8 * 4,
            "sourceSha256": "0123456789abcdef".repeat(4),
            "payloadBytes": words.len() * 4,
            "payloadSha256": ""
        });
        refresh_hash(&mut manifest, &encode(&words));
        (manifest, words)
    }

    fn encode(words: &[f32]) -> Vec<u8> {
        words.iter().flat_map(|word| word.to_le_bytes()).collect()
    }

    fn refresh_hash(manifest: &mut Value, payload: &[u8]) {
        manifest["payloadSha256"] = json!(format!("{:x}", Sha256::digest(payload)));
    }

    fn decode(manifest: &Value, payload: &[u8], radius: f64) -> Result<GlobalReliefPacket, String> {
        GlobalReliefPacket::decode(&serde_json::to_vec(manifest).unwrap(), payload, radius)
    }

    fn rejects_word(index: usize, value: f32, expected: &str) {
        let (mut manifest, mut words) = fixture();
        words[index] = value;
        let payload = encode(&words);
        refresh_hash(&mut manifest, &payload);
        let error = decode(&manifest, &payload, RADIUS)
            .err()
            .expect("must reject invalid word");
        assert!(error.contains(expected), "word {index}: {error}");
    }

    #[test]
    fn valid_little_endian_packet_preserves_bits_and_owns_words() {
        let (manifest, words) = fixture();
        let mut payload = encode(&words);
        let packet = decode(&manifest, &payload, RADIUS).unwrap();
        payload.fill(0);
        assert_eq!(packet.body_radius(), RADIUS);
        assert_eq!(packet.dimensions(), (4, 2));
        assert_eq!(
            packet.source_sha256(),
            manifest["sourceSha256"].as_str().unwrap()
        );
        assert_eq!(
            packet.payload_sha256(),
            manifest["payloadSha256"].as_str().unwrap()
        );
        assert_eq!(packet.words().len(), words.len());
        for (actual, expected) in packet.words().iter().zip(words) {
            assert_eq!(actual.to_bits(), expected.to_bits());
        }
    }

    #[test]
    fn rejects_big_endian_words_even_with_matching_payload_hash() {
        let (mut manifest, words) = fixture();
        let payload: Vec<u8> = words.iter().flat_map(|word| word.to_be_bytes()).collect();
        refresh_hash(&mut manifest, &payload);
        let error = decode(&manifest, &payload, RADIUS).err().unwrap();
        assert!(error.contains("mismatch"), "{error}");
    }

    #[test]
    fn rejects_bad_schema_metadata_and_unknown_or_missing_fields() {
        let (manifest, words) = fixture();
        let payload = encode(&words);
        for (key, value) in [
            ("schemaVersion", json!(2)),
            ("kind", json!("other")),
            ("encoding", json!("float32-be")),
            ("verticalCrs", json!(4326)),
            ("gpuVersion", json!(2)),
            ("extension", json!(true)),
            ("width", json!(4.5)),
            ("height", json!(-1)),
        ] {
            let mut bad = manifest.clone();
            bad[key] = value;
            assert!(decode(&bad, &payload, RADIUS).is_err(), "{key}");
        }
        for key in manifest.as_object().unwrap().keys() {
            let mut bad = manifest.clone();
            bad.as_object_mut().unwrap().remove(key);
            assert!(decode(&bad, &payload, RADIUS).is_err(), "missing {key}");
        }
    }

    #[test]
    fn rejects_malformed_duplicate_trailing_and_oversized_json() {
        let (manifest, words) = fixture();
        let payload = encode(&words);
        for raw in [
            b"".as_slice(),
            b"{",
            b"[]",
            b"null",
            b"{\"width\":4,\"width\":4}",
        ] {
            assert!(GlobalReliefPacket::decode(raw, &payload, RADIUS).is_err());
        }
        let json = serde_json::to_string(&manifest).unwrap();
        let duplicate = json.replacen('{', "{\"width\":4,", 1);
        let trailing = format!("{json} true");
        for raw in [&duplicate, &trailing] {
            assert!(GlobalReliefPacket::decode(raw.as_bytes(), &payload, RADIUS).is_err());
        }
        let mut budget = json.into_bytes();
        budget.resize(MAX_MANIFEST_BYTES, b' ');
        assert!(GlobalReliefPacket::decode(&budget, &payload, RADIUS).is_ok());
        budget.push(b' ');
        assert!(GlobalReliefPacket::decode(&budget, &payload, RADIUS).is_err());
    }

    #[test]
    fn rejects_unbounded_or_non_two_to_one_shapes() {
        let (manifest, words) = fixture();
        let payload = encode(&words);
        for (width, height) in [
            (0, 0),
            (2, 1),
            (3, 2),
            (5, 2),
            (MAX_WIDTH + 2, MAX_HEIGHT + 1),
            (usize::MAX, usize::MAX),
            (MAX_WIDTH + 1, 2),
            (4, MAX_HEIGHT + 1),
        ] {
            let mut bad = manifest.clone();
            bad["width"] = json!(width);
            bad["height"] = json!(height);
            assert!(decode(&bad, &payload, RADIUS).is_err(), "{width}x{height}");
        }
    }

    #[test]
    fn rejects_wrong_byte_counts_truncation_and_extra_payload() {
        let (manifest, words) = fixture();
        let payload = encode(&words);
        for key in ["sourceBytes", "payloadBytes"] {
            for value in [
                0,
                manifest[key].as_u64().unwrap() - 1,
                manifest[key].as_u64().unwrap() + 4,
                u64::MAX,
            ] {
                let mut bad = manifest.clone();
                bad[key] = json!(value);
                assert!(decode(&bad, &payload, RADIUS).is_err(), "{key}={value}");
            }
        }
        for len in [
            0,
            1,
            payload.len() - 4,
            payload.len() - 1,
            payload.len() + 1,
            payload.len() + 4,
        ] {
            let mut bytes = payload.clone();
            bytes.resize(len, 0);
            let mut bad = manifest.clone();
            refresh_hash(&mut bad, &bytes);
            assert!(decode(&bad, &bytes, RADIUS).is_err(), "length {len}");
            bad["payloadBytes"] = json!(len);
            assert!(
                decode(&bad, &bytes, RADIUS).is_err(),
                "declared length {len}"
            );
        }
    }

    #[test]
    fn rejects_noncanonical_hashes_and_actual_payload_mismatch() {
        let (manifest, words) = fixture();
        let payload = encode(&words);
        for key in ["sourceSha256", "payloadSha256"] {
            for value in [
                "".into(),
                "a".repeat(63),
                "a".repeat(65),
                "A".repeat(64),
                "g".repeat(64),
                format!("{} ", "a".repeat(63)),
                "\u{e9}".repeat(32),
            ] {
                let mut bad = manifest.clone();
                bad[key] = json!(value);
                assert!(decode(&bad, &payload, RADIUS).is_err(), "{key}: {value}");
            }
        }
        let mut corrupt = payload.clone();
        corrupt[HEADER_FLOATS * 4] ^= 1;
        assert!(decode(&manifest, &corrupt, RADIUS)
            .err()
            .unwrap()
            .contains("SHA256 mismatch"));
        let mut bad = manifest;
        bad["payloadSha256"] = json!("0".repeat(64));
        assert!(decode(&bad, &payload, RADIUS).is_err());
    }

    #[test]
    fn requires_finite_minimum_and_exact_body_radius() {
        let (manifest, words) = fixture();
        let payload = encode(&words);
        for radius in [
            f64::NAN,
            f64::INFINITY,
            f64::NEG_INFINITY,
            0.0,
            RADIUS + 0.000001,
        ] {
            assert!(decode(&manifest, &payload, radius).is_err());
        }
        for radius in [0.0, -1.0, MIN_BODY_RADIUS_M - 1.0, RADIUS + 0.000001] {
            let mut bad = manifest.clone();
            bad["bodyRadius"] = json!(radius);
            assert!(decode(&bad, &payload, RADIUS).is_err());
            if radius < MIN_BODY_RADIUS_M {
                assert!(decode(&bad, &payload, radius).is_err());
            }
        }
        let mut boundary = manifest.clone();
        boundary["bodyRadius"] = json!(MIN_BODY_RADIUS_M);
        assert!(decode(&boundary, &payload, MIN_BODY_RADIUS_M).is_ok());
        let raw = serde_json::to_string(&manifest)
            .unwrap()
            .replace(&RADIUS.to_string(), "1e400");
        assert!(GlobalReliefPacket::decode(raw.as_bytes(), &payload, RADIUS).is_err());
    }

    #[test]
    fn rejects_header_metadata_mismatches_and_every_reserved_extension() {
        for (index, value) in [
            (ENABLED_WORD, 0.0),
            (ENABLED_WORD, 2.0),
            (VERSION_WORD, 0.0),
            (VERSION_WORD, 2.0),
            (WIDTH_WORD, 3.0),
            (WIDTH_WORD, 4.5),
            (HEIGHT_WORD, 3.0),
        ] {
            rejects_word(index, value, "mismatch");
        }
        for index in RESERVED_START_WORD..HEADER_FLOATS {
            rejects_word(index, f32::from_bits(1), "extended");
        }
    }

    #[test]
    fn rejects_nonfinite_words_everywhere_even_with_valid_hash() {
        let (_, words) = fixture();
        for index in 0..words.len() {
            for value in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
                rejects_word(index, value, "nonfinite");
            }
        }
    }

    #[test]
    fn rejects_invalid_poles_lipschitz_and_header_or_sample_extrema() {
        for index in [NORTH_POLE_WORD, SOUTH_POLE_WORD] {
            rejects_word(index, -101.0, "pole");
            rejects_word(index, 201.0, "pole");
        }
        for value in [
            -1.0,
            0.0,
            f32::from_bits(1.0f32.to_bits() - 1),
            f32::from_bits((MAX_LIPSCHITZ as f32).to_bits() + 1),
            f32::MAX,
        ] {
            rejects_word(LIPSCHITZ_WORD, value, "Lipschitz");
        }
        rejects_word(MINIMUM_WORD, MIN_HEIGHT_M - 1.0, "min/max");
        rejects_word(MAXIMUM_WORD, MAX_HEIGHT_M + 1.0, "min/max");
        rejects_word(MINIMUM_WORD, 201.0, "min/max");
        rejects_word(MINIMUM_WORD, -101.0, "extrema");
        rejects_word(MAXIMUM_WORD, 201.0, "extrema");
        rejects_word(MINIMUM_WORD, -99.0, "sample");
        rejects_word(MAXIMUM_WORD, 199.0, "sample");
        for value in [MIN_HEIGHT_M - 1.0, MAX_HEIGHT_M + 1.0, -101.0, 201.0] {
            rejects_word(HEADER_FLOATS + 3, value, "sample");
        }
    }

    #[test]
    fn coarse_height_rejects_nonfinite_out_of_band_and_accepts_boundary_latitudes() {
        let (manifest, words) = fixture();
        let packet = decode(&manifest, &encode(&words), RADIUS).unwrap();
        for (lat, lon) in [
            (f64::NAN, 0.0),
            (0.0, f64::INFINITY),
            (90.1, 0.0),
            (-90.1, 0.0),
            (0.0, 1e9 + 1.0),
        ] {
            assert!(packet.coarse_height_at(lat, lon).is_err(), "{lat},{lon}");
        }
        assert!(packet.coarse_height_at(90.0, 0.0).is_ok());
        assert!(packet.coarse_height_at(-90.0, 0.0).is_ok());
    }

    #[test]
    fn coarse_height_matches_synthetic_cell_centers_and_bilinear_blend() {
        let (manifest, words) = fixture();
        let packet = decode(&manifest, &encode(&words), RADIUS).unwrap();
        let width = 4usize;
        let height = 2usize;
        let header = HEADER_FLOATS;
        let elev = |x: usize, y: usize| words[header + y * width + x];
        for y in 0..height {
            for x in 0..width {
                let lat = 90.0 - (y as f64 + 0.5) * 180.0 / height as f64;
                let lon = (x as f64 + 0.5) * 360.0 / width as f64 - 180.0;
                assert_eq!(packet.coarse_height_at(lat, lon).unwrap(), elev(x, y));
            }
        }
        let lat = 22.5;
        let lon = -112.5;
        let fx = 0.25f32;
        let fy = 0.25f32;
        let row0 = elev(0, 0) * (1.0 - fx) + elev(1, 0) * fx;
        let row1 = elev(0, 1) * (1.0 - fx) + elev(1, 1) * fx;
        let expected = row0 * (1.0 - fy) + row1 * fy;
        assert_eq!(packet.coarse_height_at(lat, lon).unwrap(), expected);
    }

    #[test]
    fn coarse_height_wraps_opposite_dateline_sides_and_collapses_poles() {
        let (manifest, words) = fixture();
        let packet = decode(&manifest, &encode(&words), RADIUS).unwrap();
        let lon_pairs = [(-180.0, 180.0), (540.0, -180.0), (-900.0, 180.0)];
        let lat = 45.0;
        for (a, b) in lon_pairs {
            let ha = packet.coarse_height_at(lat, a).unwrap();
            let hb = packet.coarse_height_at(lat, b).unwrap();
            assert_eq!(ha, hb, "dateline wrap {a}/{b}");
        }
        for lat in [89.999, -89.999] {
            let sample = packet.coarse_height_at(lat, 37.5).unwrap();
            assert!(sample.is_finite());
            assert!(sample >= words[MINIMUM_WORD] && sample <= words[MAXIMUM_WORD]);
        }
        assert_eq!(packet.coarse_height_at(90.0, 0.0).unwrap(), words[NORTH_POLE_WORD]);
        assert_eq!(packet.coarse_height_at(-90.0, 0.0).unwrap(), words[SOUTH_POLE_WORD]);
    }

    #[test]
    fn accepts_height_and_pole_boundaries_and_constant_fields() {
        let (mut manifest, mut words) = fixture();
        words[MINIMUM_WORD] = MIN_HEIGHT_M;
        words[MAXIMUM_WORD] = MAX_HEIGHT_M;
        words[NORTH_POLE_WORD] = MIN_HEIGHT_M;
        words[SOUTH_POLE_WORD] = MAX_HEIGHT_M;
        words[HEADER_FLOATS] = MIN_HEIGHT_M;
        words[HEADER_FLOATS + 1] = MAX_HEIGHT_M;
        words[LIPSCHITZ_WORD] = MAX_LIPSCHITZ as f32;
        let payload = encode(&words);
        refresh_hash(&mut manifest, &payload);
        assert!(decode(&manifest, &payload, RADIUS).is_ok());
        for index in [MINIMUM_WORD, MAXIMUM_WORD, NORTH_POLE_WORD, SOUTH_POLE_WORD] {
            words[index] = 7.0;
        }
        words[HEADER_FLOATS..].fill(7.0);
        let payload = encode(&words);
        refresh_hash(&mut manifest, &payload);
        assert!(decode(&manifest, &payload, RADIUS).is_ok());
    }
}
