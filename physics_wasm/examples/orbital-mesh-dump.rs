//! Binary parity fixture: common native/WASM core, not an alternate geometry.
use std::io::{self, Write};

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    assert_eq!(args.len(), 7, "major tube offset-x offset-y offset-z first-cell last-cell");
    let value = |i: usize| args[i].parse::<f64>().expect("finite scalar");
    let mesh = physics_wasm::orbital_shell::build(value(0), value(1),
        [value(2), value(3), value(4)], args[5].parse().unwrap(), args[6].parse().unwrap())
        .expect("valid mesh descriptor");
    let mut out = io::BufWriter::new(io::stdout().lock());
    out.write_all(&(mesh.positions.len() as u64).to_le_bytes()).unwrap();
    out.write_all(&(mesh.indices.len() as u64).to_le_bytes()).unwrap();
    for p in mesh.positions { out.write_all(&p.to_le_bytes()).unwrap(); }
    for i in mesh.indices { out.write_all(&i.to_le_bytes()).unwrap(); }
    out.flush().unwrap();
}
