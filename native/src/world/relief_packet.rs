//! Bounded admission of the base global relief transfer, without host or GPU I/O.

use serde::Deserialize;
use sha2::{Digest, Sha256};

#[allow(dead_code)]
mod contract {
    include!(concat!(env!("OUT_DIR"), "/global-relief-contract.rs"));
}

pub use contract::HEADER_FLOATS as BASE_HEADER_FLOATS;
pub use contract::MIN_BODY_RADIUS_M;

pub(crate) const MAX_MANIFEST_BYTES: usize = 16 * 1024;
const FINE_GRID_SAMPLES: usize = FINE_GRID_SIZE * FINE_GRID_SIZE;
const REGIONAL_FINE_RELIEF_KIND: &str = "air-regional-relief-fine-transfer";
const FINE_GRID_SIZE: usize = 602;
const FINE_BLEND_DEGREES: f32 = 0.5;
const FINE_RESIDENCY_SECONDS: f32 = 10800.0;
const REGIONAL_RESERVED_WORD: usize = 15;
const FINE_OFFSET_WORD: usize = 9;
const FINE_SIZE_WORD: usize = 10;
const FINE_TILE_X_WORD: usize = 11;
const FINE_TILE_Y_WORD: usize = 12;
const FINE_BLEND_WORD: usize = 13;
const FINE_SECONDS_WORD: usize = 14;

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
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RegionalManifest {
    schema_version: usize,
    kind: String,
    encoding: String,
    vertical_crs: usize,
    body_radius: f64,
    width: usize,
    height: usize,
    gpu_version: usize,
    region_tile_x: usize,
    region_tile_y: usize,
    region_south: f64,
    region_north: f64,
    region_west: f64,
    region_east: f64,
    source_bytes: usize,
    source_sha256: String,
    payload_bytes: usize,
    payload_sha256: String,
}

/// Owned regional-v1 packet with mandatory primary fine602; not overview or point admission.
pub struct RegionalFineReliefPacket {
    words: Vec<f32>,
    body_radius: f64,
    dimensions: (usize, usize),
    region_tiles: (usize, usize),
    source_sha256: String,
    payload_sha256: String,
}

/// Upper bound for bounded local QA reads; matches strict `RegionalFineReliefPacket` admission.
pub fn max_regional_transfer_payload_bytes() -> usize {
    use contract::*;
    let coarse_samples = MAX_WIDTH
        .checked_mul(MAX_HEIGHT)
        .expect("contract dimensions");
    let word_count = HEADER_FLOATS
        .checked_add(coarse_samples)
        .and_then(|count| count.checked_add(FINE_GRID_SAMPLES))
        .expect("contract word count");
    word_count
        .checked_mul(4)
        .expect("contract payload bytes")
}

impl RegionalFineReliefPacket {
    pub fn decode(
        manifest_json: &[u8],
        payload: &[u8],
        expected_radius: f64,
    ) -> Result<Self, String> {
        use contract::*;

        if manifest_json.len() > MAX_MANIFEST_BYTES {
            return Err("relief manifest exceeds 16 KiB".into());
        }
        let manifest: RegionalManifest = serde_json::from_slice(manifest_json)
            .map_err(|err| format!("invalid relief manifest: {err}"))?;
        if manifest.schema_version != TRANSFER_SCHEMA
            || manifest.kind != REGIONAL_FINE_RELIEF_KIND
            || manifest.encoding != ENCODING
            || manifest.vertical_crs != VERTICAL_CRS
            || manifest.gpu_version != VERSION
        {
            return Err("unsupported regional relief schema, kind, encoding, datum or GPU version".into());
        }
        if !manifest.body_radius.is_finite()
            || manifest.body_radius < MIN_BODY_RADIUS_M
            || !expected_radius.is_finite()
            || manifest.body_radius != expected_radius
        {
            return Err("relief body radius is invalid or does not match expected radius".into());
        }
        if manifest.region_tile_x >= 72
            || manifest.region_tile_y < 1
            || manifest.region_tile_y > 33
        {
            return Err("regional relief tile address is out of range".into());
        }
        let (expected_south, expected_north, expected_west, expected_east) =
            region_bounds(manifest.region_tile_x, manifest.region_tile_y);
        if manifest.region_south != expected_south
            || manifest.region_north != expected_north
            || manifest.region_west != expected_west
            || manifest.region_east != expected_east
        {
            return Err("regional relief geographic bounds do not match tile indices".into());
        }
        if manifest.height < 2
            || manifest.height > MAX_HEIGHT
            || manifest.width > MAX_WIDTH
            || manifest.height.checked_mul(2) != Some(manifest.width)
        {
            return Err("relief dimensions must be bounded 2:1 with height >= 2".into());
        }
        let coarse_samples = manifest
            .width
            .checked_mul(manifest.height)
            .ok_or("relief sample count overflow")?;
        let need = HEADER_FLOATS
            .checked_add(coarse_samples)
            .ok_or("relief coarse word count overflow")?;
        let fine_samples = FINE_GRID_SIZE
            .checked_mul(FINE_GRID_SIZE)
            .ok_or("regional fine sample count overflow")?;
        let word_count = need
            .checked_add(fine_samples)
            .ok_or("regional relief word count overflow")?;
        let payload_bytes = word_count
            .checked_mul(4)
            .ok_or("relief payload bytes overflow")?;
        if manifest.source_bytes == 0
            || manifest.payload_bytes != payload_bytes
            || payload.len() != payload_bytes
        {
            return Err("regional relief source or payload byte count mismatch".into());
        }
        if !canonical_sha256(&manifest.source_sha256) || !canonical_sha256(&manifest.payload_sha256)
        {
            return Err("relief SHA256 must be 64 lowercase hexadecimal characters".into());
        }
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
        validate_regional_fine_words(&words, &manifest, need)?;
        Ok(Self {
            words,
            body_radius: manifest.body_radius,
            dimensions: (manifest.width, manifest.height),
            region_tiles: (manifest.region_tile_x, manifest.region_tile_y),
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

    pub fn region_tiles(&self) -> (usize, usize) {
        self.region_tiles
    }

    pub fn source_sha256(&self) -> &str {
        &self.source_sha256
    }

    pub fn payload_sha256(&self) -> &str {
        &self.payload_sha256
    }
}

/// Immutable 2×2 fine relief address; mirrors `engine/terrain/fine-relief.mjs` `fineReliefPlan`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FineReliefPlan {
    pub x: usize,
    pub y: usize,
    pub tiles: [(usize, usize); 4],
}

/// Geographic degrees from absolute camera offset relative to the body center (not renderer-space f32).
pub fn geographic_from_body_relative(relative_x: f64, relative_y: f64, relative_z: f64) -> Option<(f64, f64)> {
    let rho_sq = relative_x
        .mul_add(relative_x, relative_y.mul_add(relative_y, relative_z * relative_z));
    if !rho_sq.is_finite() || rho_sq <= 0.0 {
        return None;
    }
    let rho = rho_sq.sqrt();
    let lat = (relative_y / rho).asin().to_degrees();
    let lon = relative_x.atan2(relative_z).to_degrees();
    if lat.is_finite() && lon.is_finite() && lat.abs() <= 90.0 {
        Some((lat, lon))
    } else {
        None
    }
}

/// Shared `fineReliefPlan` semantics; `None` at polar residency or invalid coordinates.
pub fn fine_relief_plan(lat: f64, lon: f64) -> Option<FineReliefPlan> {
    if !lat.is_finite() || lat.abs() > 90.0 || !lon.is_finite() {
        return None;
    }
    if lat.abs() >= 84.5 {
        return None;
    }
    let wrap_lon = ((lon % 360.0) + 360.0) % 360.0;
    let x = (((wrap_lon + 180.0) / 5.0) - 0.5 + 72.0).rem_euclid(72.0) as usize;
    let y = ((90.0 - lat) / 5.0 - 0.5)
        .floor()
        .clamp(1.0, 33.0) as usize;
    let tiles = [
        (x, y),
        ((x + 1) % 72, y),
        (x, y + 1),
        ((x + 1) % 72, y + 1),
    ];
    Some(FineReliefPlan { x, y, tiles })
}

fn region_bounds(tile_x: usize, tile_y: usize) -> (f64, f64, f64, f64) {
    let south = 90.0 - (tile_y as f64 + 2.0) * 5.0;
    let north = 90.0 - tile_y as f64 * 5.0;
    let west = tile_x as f64 * 5.0 - 180.0;
    let east = west + 10.0;
    (south, north, west, east)
}

fn validate_regional_fine_words(
    words: &[f32],
    manifest: &RegionalManifest,
    need: usize,
) -> Result<(), String> {
    use contract::*;

    let version = words[VERSION_WORD];
    let enabled = words[ENABLED_WORD];
    if enabled != 1.0 || version != VERSION as f32 || version != manifest.gpu_version as f32 {
        return Err("regional relief header enabled or version mismatch".into());
    }
    if version != 1.0 {
        return Err("regional relief rejects unsupported point packet versions".into());
    }
    if words[REGIONAL_RESERVED_WORD] != 0.0 {
        return Err("regional relief rejects point descriptor metadata".into());
    }
    let width = words[WIDTH_WORD];
    let height = words[HEIGHT_WORD];
    if width != manifest.width as f32 || height != manifest.height as f32 {
        return Err("relief header dimensions mismatch".into());
    }
    let minimum = words[MINIMUM_WORD];
    let maximum = words[MAXIMUM_WORD];
    let bound = words[LIPSCHITZ_WORD];
    if minimum < MIN_HEIGHT_M
        || maximum > MAX_HEIGHT_M
        || minimum > maximum
        || bound < 1.0
        || bound > MAX_LIPSCHITZ as f32
    {
        return Err("invalid regional relief header min/max or Lipschitz".into());
    }
    if words[NORTH_POLE_WORD] < minimum
        || words[NORTH_POLE_WORD] > maximum
        || words[SOUTH_POLE_WORD] < minimum
        || words[SOUTH_POLE_WORD] > maximum
    {
        return Err("relief pole is outside header min/max".into());
    }
    let fine_offset = words[FINE_OFFSET_WORD] as usize;
    if fine_offset != need {
        return Err("regional primary fine offset mismatch".into());
    }
    if words[FINE_SIZE_WORD] as usize != FINE_GRID_SIZE
        || words[FINE_TILE_X_WORD] as usize != manifest.region_tile_x
        || words[FINE_TILE_Y_WORD] as usize != manifest.region_tile_y
        || words[FINE_BLEND_WORD] != FINE_BLEND_DEGREES
        || words[FINE_SECONDS_WORD] != FINE_RESIDENCY_SECONDS
    {
        return Err("regional primary fine header contract mismatch".into());
    }
    for &height in &words[HEADER_FLOATS..fine_offset] {
        if height < MIN_HEIGHT_M
            || height > MAX_HEIGHT_M
            || height < minimum
            || height > maximum
        {
            return Err("relief coarse sample is outside allowed or header min/max".into());
        }
    }
    for &height in &words[fine_offset..] {
        if height < minimum || height > maximum {
            return Err("regional fine sample is outside header min/max".into());
        }
    }
    Ok(())
}

fn canonical_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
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

    fn regional_fixture() -> (Value, Vec<f32>) {
        let tile_x = 35usize;
        let tile_y = 12usize;
        let coarse = 8usize;
        let need = HEADER_FLOATS + coarse;
        let mut words = vec![0.0; need + FINE_GRID_SIZE * FINE_GRID_SIZE];
        words[ENABLED_WORD] = 1.0;
        words[VERSION_WORD] = VERSION as f32;
        words[WIDTH_WORD] = 4.0;
        words[HEIGHT_WORD] = 2.0;
        words[MINIMUM_WORD] = 10.0;
        words[MAXIMUM_WORD] = 20.0;
        words[LIPSCHITZ_WORD] = 2.0;
        words[NORTH_POLE_WORD] = 15.0;
        words[SOUTH_POLE_WORD] = 15.0;
        words[FINE_OFFSET_WORD] = need as f32;
        words[FINE_SIZE_WORD] = FINE_GRID_SIZE as f32;
        words[FINE_TILE_X_WORD] = tile_x as f32;
        words[FINE_TILE_Y_WORD] = tile_y as f32;
        words[FINE_BLEND_WORD] = FINE_BLEND_DEGREES;
        words[FINE_SECONDS_WORD] = FINE_RESIDENCY_SECONDS;
        for height in &mut words[HEADER_FLOATS..] {
            *height = 15.0;
        }
        let (south, north, west, east) = region_bounds(tile_x, tile_y);
        let mut manifest = json!({
            "schemaVersion": TRANSFER_SCHEMA,
            "kind": REGIONAL_FINE_RELIEF_KIND,
            "encoding": ENCODING,
            "verticalCrs": VERTICAL_CRS,
            "bodyRadius": RADIUS,
            "width": 4,
            "height": 2,
            "gpuVersion": VERSION,
            "regionTileX": tile_x,
            "regionTileY": tile_y,
            "regionSouth": south,
            "regionNorth": north,
            "regionWest": west,
            "regionEast": east,
            "sourceBytes": 1,
            "sourceSha256": "0123456789abcdef".repeat(4),
            "payloadBytes": words.len() * 4,
            "payloadSha256": ""
        });
        refresh_hash(&mut manifest, &encode(&words));
        (manifest, words)
    }

    fn decode_regional(
        manifest: &Value,
        payload: &[u8],
        radius: f64,
    ) -> Result<RegionalFineReliefPacket, String> {
        RegionalFineReliefPacket::decode(&serde_json::to_vec(manifest).unwrap(), payload, radius)
    }

    #[test]
    fn base_transfer_rejects_regional_manifest_kind() {
        let (manifest, words) = regional_fixture();
        let payload = encode(&words);
        assert!(GlobalReliefPacket::decode(
            &serde_json::to_vec(&manifest).unwrap(),
            &payload,
            RADIUS
        )
        .is_err());
    }

    #[test]
    fn regional_transfer_payload_bound_matches_admission() {
        let (manifest, words) = regional_fixture();
        let payload = encode(&words);
        assert!(payload.len() <= max_regional_transfer_payload_bytes());
        assert!(decode_regional(&manifest, &payload, RADIUS).is_ok());
    }

    #[test]
    fn fine_relief_plan_matches_shared_js_boundary_cases() {
        let a = fine_relief_plan(0.0, 180.0).expect("0,180");
        let b = fine_relief_plan(0.0, -180.0).expect("0,-180");
        assert_eq!(a, b);
        let c = fine_relief_plan(20.0, 1.0).expect("20,1");
        let d = fine_relief_plan(20.0, 721.0).expect("20,721");
        assert_eq!(c, d);
        assert_eq!(fine_relief_plan(90.0, 0.0), None);
        assert_eq!(fine_relief_plan(-85.0, 0.0), None);
        assert!(fine_relief_plan(f64::NAN, 0.0).is_none());
        assert!(fine_relief_plan(91.0, 0.0).is_none());
        assert!(fine_relief_plan(0.0, f64::INFINITY).is_none());
        let plan = fine_relief_plan(46.5, 9.5).expect("mid-latitude");
        assert_eq!(plan.tiles[0], (plan.x, plan.y));
        assert_eq!(plan.tiles[1], ((plan.x + 1) % 72, plan.y));
    }

    #[test]
    fn geographic_from_body_relative_inverts_orbit_radial_fixture() {
        let lat_deg = 46.5_f64;
        let lon_deg = 9.5_f64;
        let lat = lat_deg.to_radians();
        let lon = lon_deg.to_radians();
        let distance = 6_371_000.0 + 12_000.0;
        let x = distance * lat.cos() * lon.sin();
        let y = distance * lat.sin();
        let z = distance * lat.cos() * lon.cos();
        let (out_lat, out_lon) =
            geographic_from_body_relative(x, y, z).expect("finite body-relative sample");
        assert!((out_lat - lat_deg).abs() < 1e-9, "{out_lat}");
        assert!((out_lon - lon_deg).abs() < 1e-9, "{out_lon}");
    }

    #[test]
    fn fine_relief_plan_rejects_renderer_space_subnormal_only() {
        assert!(
            geographic_from_body_relative(1.0, 0.0, 0.0).is_some(),
            "absolute f64 offset from body center"
        );
        assert!(geographic_from_body_relative(f64::NAN, 0.0, 0.0).is_none());
    }

    #[test]
    fn regional_fine_packet_preserves_bits_and_rejects_point_or_truncation() {
        let (manifest, words) = regional_fixture();
        let payload = encode(&words);
        let packet = decode_regional(&manifest, &payload, RADIUS).unwrap();
        assert_eq!(packet.region_tiles(), (35, 12));
        assert_eq!(packet.words().len(), words.len());
        let mut corrupt = payload.clone();
        corrupt.truncate(corrupt.len() - 4);
        assert!(decode_regional(&manifest, &corrupt, RADIUS).is_err());
        let (mut point, mut point_words) = regional_fixture();
        point_words[VERSION_WORD] = 3.0;
        let point_payload = encode(&point_words);
        refresh_hash(&mut point, &point_payload);
        assert!(decode_regional(&point, &point_payload, RADIUS).is_err());
        let (mut bounds, _) = regional_fixture();
        bounds["regionEast"] = json!(bounds["regionEast"].as_f64().unwrap() + 1.0);
        assert!(decode_regional(&bounds, &payload, RADIUS).is_err());
    }
}
