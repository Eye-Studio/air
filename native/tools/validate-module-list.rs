//! Standalone witness for the actual build-script validator.
//! Compile with the Cargo build's Naga/bytemuck rlibs and CARGO_MANIFEST_DIR set.
mod actual {
    include!("../build.rs");
    pub fn run(root: &std::path::Path) {
        validate_generated_modules(root);
    }
}

fn main() {
    let root = std::env::args().nth(1).expect("native root");
    actual::run(std::path::Path::new(&root));
}
