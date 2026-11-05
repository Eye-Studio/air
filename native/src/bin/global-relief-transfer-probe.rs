//! CPU-only cross-language packet witness; no window, device or render claim.
use air_native::world::relief_packet::GlobalReliefPacket;
use std::{fs::File, io::Read};

fn read_bounded(path: &str, limit: u64) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let mut bytes = Vec::new();
    File::open(path)?.take(limit + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err("Transfer input exceeds probe budget".into());
    }
    Ok(bytes)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().collect();
    if args.len() != 4 {
        return Err("Usage: global-relief-transfer-probe manifest payload expected-radius".into());
    }
    let manifest = read_bounded(&args[1], 16384)?;
    let payload = read_bounded(&args[2], 64 * 1024 * 1024)?;
    let radius = args[3].parse::<f64>()?;
    let packet = GlobalReliefPacket::decode(&manifest, &payload, radius)?;
    if packet.words().len() * 4 != payload.len()
        || packet
            .words()
            .iter()
            .enumerate()
            .any(|(i, value)| value.to_le_bytes() != payload[i * 4..i * 4 + 4])
    {
        return Err("Rust admission changed a shared GPU word".into());
    }
    let wrong_radius = f64::from_bits(radius.to_bits() + 1);
    if GlobalReliefPacket::decode(&manifest, &payload, wrong_radius).is_ok() {
        return Err("Wrong body radius was admitted".into());
    }
    let mut corrupt = payload.clone();
    *corrupt.last_mut().ok_or("Empty payload")? ^= 1;
    if GlobalReliefPacket::decode(&manifest, &corrupt, radius).is_ok() {
        return Err("Corrupt payload was admitted".into());
    }
    println!(
        "PASS shared global field: {} exact words, radius {}; wrong-radius and corruption rejected; GPU not executed",
        packet.words().len(), packet.body_radius()
    );
    Ok(())
}
