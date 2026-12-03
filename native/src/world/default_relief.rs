//! Embedded global parent for all native hosts; detailed streaming remains separate.

use super::relief_packet::GlobalReliefPacket;
use serde::Deserialize;
use std::sync::{Arc, OnceLock};

const MANIFEST: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/global-relief-default.json"));
const PAYLOAD: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/global-relief-default.bin"));

type ReliefCache = OnceLock<Result<Arc<GlobalReliefPacket>, String>>;
static DEFAULT_RELIEF: ReliefCache = OnceLock::new();

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthoredRadius {
    body_radius: f64,
}

/// Admit the trusted build artifact once, with no runtime filesystem, Node or GPU.
pub fn load_default_relief(expected_radius: f64) -> Result<Arc<GlobalReliefPacket>, String> {
    load_cached(&DEFAULT_RELIEF, expected_radius)
}

fn load_cached(
    cache: &ReliefCache,
    expected_radius: f64,
) -> Result<Arc<GlobalReliefPacket>, String> {
    let packet = cache.get_or_init(|| {
        let authored: AuthoredRadius = serde_json::from_slice(MANIFEST)
            .map_err(|err| format!("invalid default relief manifest: {err}"))?;
        // Caller input must never become the authority for cached admission.
        GlobalReliefPacket::decode(MANIFEST, PAYLOAD, authored.body_radius).map(Arc::new)
    });
    match packet {
        Ok(packet) if expected_radius.is_finite() && expected_radius == packet.body_radius() => {
            Ok(Arc::clone(packet))
        }
        Ok(_) => Err("default relief body radius does not match expected radius".into()),
        Err(error) => Err(error.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::super::relief_packet::BASE_HEADER_FLOATS;
    use super::*;
    use serde_json::Value;

    fn authored_radius() -> f64 {
        serde_json::from_slice::<AuthoredRadius>(MANIFEST)
            .unwrap()
            .body_radius
    }

    #[test]
    fn embedded_packet_matches_actual_permanent_source_manifest() {
        let source: Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../assets/world/terrain/global/relief-10min.json"
        )))
        .unwrap();
        let generated: Value = serde_json::from_slice(MANIFEST).unwrap();
        let packet = load_default_relief(authored_radius()).unwrap();
        let width = source["width"].as_u64().unwrap() as usize;
        let height = source["height"].as_u64().unwrap() as usize;
        assert_eq!((width, height), (2160, 1080));
        assert_eq!(packet.dimensions(), (width, height));
        assert_eq!(packet.words().len(), BASE_HEADER_FLOATS + width * height);
        assert_eq!(packet.words().len(), 2_332_816);
        assert_eq!(PAYLOAD.len(), packet.words().len() * 4);
        assert_eq!(packet.source_sha256(), source["sha256"].as_str().unwrap());
        assert_eq!(generated["sourceSha256"], source["sha256"]);
        assert_eq!(generated["sourceBytes"], source["bytes"]);
    }

    #[test]
    fn repeated_loads_reuse_the_same_arc() {
        let first = load_default_relief(authored_radius()).unwrap();
        let second = load_default_relief(authored_radius()).unwrap();
        assert!(Arc::ptr_eq(&first, &second));
    }

    #[test]
    fn embedded_coarse_height_matches_canonical_js_oracle_on_permanent_source() {
        const ABS_TOLERANCE_M: f64 = 1e-3;
        let packet = load_default_relief(authored_radius()).unwrap();
        let sites: [(f64, f64); 8] = [
            (55.7558, 37.6173),
            (-33.8688, 151.2093),
            (0.0, 0.0),
            (89.0, 179.9),
            (-89.0, -179.9),
            (45.0, -180.0),
            (45.0, 180.0),
            (12.5, 712.5),
        ];
        let script = format!(
            r#"import {{ decodeGlobalRelief }} from './engine/terrain/global-relief.mjs';
import {{ readFileSync }} from 'node:fs';
const field = decodeGlobalRelief(new Uint8Array(readFileSync('./assets/world/terrain/global/relief-10min.airdem')));
const sites = {};
process.stdout.write(JSON.stringify(sites.map(([lat,lon]) => field.sampleHeight(lat, lon))));"#,
            serde_json::to_string(&sites).unwrap()
        );
        let mut command = std::process::Command::new("node");
        command
            .args(["--input-type=module", "-e", &script])
            .current_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/.."));
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.output().expect("node oracle");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        let oracle: Vec<f64> = serde_json::from_slice(&output.stdout).unwrap();
        assert_eq!(oracle.len(), sites.len());
        for (index, ((lat, lon), reference)) in sites.iter().zip(oracle.iter()).enumerate() {
            let cpu = packet.coarse_height_at(*lat, *lon).unwrap();
            assert!(
                (f64::from(cpu) - reference).abs() <= ABS_TOLERANCE_M,
                "site {index}: cpu={cpu} oracle={reference}"
            );
        }
    }

    #[test]
    fn wrong_radius_first_does_not_poison_correct_load() {
        // A fresh cache makes this independent of parallel test execution order.
        let cache = ReliefCache::new();
        let radius = authored_radius();
        assert!(load_cached(&cache, radius + 1.0).is_err());
        let correct = load_cached(&cache, radius).unwrap();
        for wrong in [
            f64::NAN,
            f64::INFINITY,
            f64::NEG_INFINITY,
            0.0,
            radius - 1.0,
        ] {
            assert!(load_cached(&cache, wrong).is_err());
        }
        assert!(Arc::ptr_eq(&correct, &load_cached(&cache, radius).unwrap()));
    }
}
