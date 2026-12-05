//! CPU-only cross-language packet witness; no window, device or render claim.
use air_native::world::relief_packet::{GlobalReliefPacket, RegionalFineReliefPacket};
use std::{fs::File, io::Read};

fn read_bounded(path: &str, limit: u64) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err("Transfer input exceeds probe budget".into());
    }
    Ok(bytes)
}

fn words_match_payload(words: &[f32], payload: &[u8]) -> bool {
    words.len() * 4 == payload.len()
        && words
            .iter()
            .enumerate()
            .all(|(i, value)| value.to_le_bytes() == payload[i * 4..i * 4 + 4])
}

fn wrong_radius(radius: f64) -> f64 {
    f64::from_bits(radius.to_bits() + 1)
}

fn run_global(
    manifest: &[u8],
    payload: &[u8],
    radius: f64,
) -> Result<(), Box<dyn std::error::Error>> {
    let packet = GlobalReliefPacket::decode(manifest, payload, radius)?;
    if !words_match_payload(packet.words(), payload) {
        return Err("Rust admission changed a shared GPU word".into());
    }
    if GlobalReliefPacket::decode(manifest, payload, wrong_radius(radius)).is_ok() {
        return Err("Wrong body radius was admitted".into());
    }
    let mut corrupt = payload.to_vec();
    *corrupt.last_mut().ok_or("Empty payload")? ^= 1;
    if GlobalReliefPacket::decode(manifest, &corrupt, radius).is_ok() {
        return Err("Corrupt payload was admitted".into());
    }
    println!(
        "PASS shared global field: {} exact words, radius {}; wrong-radius and corruption rejected; GPU not executed",
        packet.words().len(),
        packet.body_radius()
    );
    Ok(())
}

fn run_regional(
    manifest: &[u8],
    payload: &[u8],
    radius: f64,
) -> Result<(), Box<dyn std::error::Error>> {
    let packet = RegionalFineReliefPacket::decode(manifest, payload, radius)?;
    if !words_match_payload(packet.words(), payload) {
        return Err("Rust admission changed a shared GPU word".into());
    }
    if GlobalReliefPacket::decode(manifest, payload, radius).is_ok() {
        return Err("Regional transfer admitted as global relief (reclassification fallback)".into());
    }
    if RegionalFineReliefPacket::decode(manifest, payload, wrong_radius(radius)).is_ok() {
        return Err("Wrong body radius was admitted".into());
    }
    let mut corrupt = payload.to_vec();
    *corrupt.last_mut().ok_or("Empty payload")? ^= 1;
    if RegionalFineReliefPacket::decode(manifest, &corrupt, radius).is_ok() {
        return Err("Corrupt payload was admitted".into());
    }
    if payload.len() >= 4
        && RegionalFineReliefPacket::decode(manifest, &payload[..payload.len() - 4], radius).is_ok()
    {
        return Err("Truncated payload was admitted".into());
    }
    let (tile_x, tile_y) = packet.region_tiles();
    println!(
        "PASS shared regional fine: tile ({tile_x},{tile_y}), {} exact words, payload hash {}; radius {}; global reclassification, wrong-radius, hash corruption and truncation rejected; GPU not executed",
        packet.words().len(),
        packet.payload_sha256(),
        packet.body_radius()
    );
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    let regional = args.get(1).is_some_and(|arg| arg == "--regional");
    let (manifest_path, payload_path, radius_text) = if regional {
        if args.len() != 5 {
            return Err(
                "Usage: global-relief-transfer-probe --regional manifest payload expected-radius"
                    .into(),
            );
        }
        (&args[2], &args[3], &args[4])
    } else if args.len() != 4 {
        return Err("Usage: global-relief-transfer-probe manifest payload expected-radius".into());
    } else {
        (&args[1], &args[2], &args[3])
    };
    let manifest = read_bounded(manifest_path, 16384)?;
    let payload = read_bounded(payload_path, 64 * 1024 * 1024)?;
    let radius = radius_text.parse::<f64>()?;
    if regional {
        run_regional(&manifest, &payload, radius)
    } else {
        run_global(&manifest, &payload, radius)
    }
}
