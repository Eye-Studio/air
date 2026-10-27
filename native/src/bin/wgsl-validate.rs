//! Bounded stdin Naga validation for shared shader capability tests; no GPU.
use std::io::{self, Read};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    const MAX_BYTES: u64 = 4 * 1024 * 1024;
    let mut source = String::new();
    io::stdin()
        .take(MAX_BYTES + 1)
        .read_to_string(&mut source)?;
    if source.is_empty() || source.len() as u64 > MAX_BYTES {
        return Err("WGSL input must contain 1..4194304 UTF-8 bytes".into());
    }
    let module =
        naga::front::wgsl::parse_str(&source).map_err(|error| error.emit_to_string(&source))?;
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&module)
    .map_err(|error| error.emit_to_string(&source))?;
    println!("PASS Naga; no GPU pipeline or dispatch executed");
    Ok(())
}
