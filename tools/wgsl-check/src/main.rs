use std::{env, fs, process::ExitCode};

fn main() -> ExitCode {
    let paths: Vec<_> = env::args_os().skip(1).collect();
    if paths.is_empty() {
        eprintln!("usage: air-wgsl-check <shader.wgsl> ...");
        return ExitCode::from(2);
    }
    let mut failed = false;
    for path in paths {
        let result = fs::read_to_string(&path)
            .map_err(|e| e.to_string())
            .and_then(|source| {
                let module =
                    naga::front::wgsl::parse_str(&source).map_err(|e| e.emit_to_string(&source))?;
                naga::valid::Validator::new(
                    naga::valid::ValidationFlags::all(),
                    naga::valid::Capabilities::all(),
                )
                .validate(&module)
                .map_err(|e| e.emit_to_string(&source))?;
                Ok(())
            });
        match result {
            Ok(()) => println!(
                "PASS {:?}: Naga module validation only; not GPU pipeline/image/FPS",
                path
            ),
            Err(error) => {
                eprintln!("FAIL {:?}: {error}", path);
                failed = true;
            }
        }
    }
    if failed {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}
