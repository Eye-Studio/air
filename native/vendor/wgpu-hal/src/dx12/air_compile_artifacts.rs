//! Opt-in capture of the exact HLSL request, without changing compiler inputs.

use std::{fs::OpenOptions, io::Write, path::Path};

const SOURCE_FILE: &str = "specularSolarLighting.hlsl";
const REQUEST_FILE: &str = "specularSolarLighting.request.json";
const MAX_SOURCE_BYTES: usize = 4 * 1024 * 1024;
const MAX_ARGUMENTS: usize = 64;
const MAX_ARGUMENT_BYTES: usize = 4096;

pub fn dump(shader: Option<&str>, source: &str, arguments: &[String]) -> Result<(), String> {
    if !super::air_compile_timing::enabled(shader) {
        return Ok(());
    }
    let Some(directory) = std::env::var_os("AIR_DX12_HLSL_DIRECTORY") else {
        return Ok(());
    };
    export_to(Path::new(&directory), source, arguments)
}

fn export_to(directory: &Path, source: &str, arguments: &[String]) -> Result<(), String> {
    if !directory.is_absolute() {
        return Err("DX12 HLSL artifact directory must be absolute and nonempty".into());
    }
    if source.is_empty() || source.len() > MAX_SOURCE_BYTES {
        return Err("DX12 HLSL source must contain 1..=4194304 bytes".into());
    }
    if arguments.is_empty() || arguments.len() > MAX_ARGUMENTS {
        return Err("DX12 HLSL request must contain 1..=64 arguments".into());
    }
    if arguments
        .iter()
        .any(|argument| argument.is_empty() || argument.len() > MAX_ARGUMENT_BYTES)
    {
        return Err("DX12 HLSL arguments must each contain 1..=4096 bytes".into());
    }
    let directory = directory
        .canonicalize()
        .map_err(|error| format!("DX12 HLSL artifact directory must already exist: {error}"))?;
    if !directory.is_dir() {
        return Err("DX12 HLSL artifact path must be an existing directory".into());
    }
    let request = serde_json::to_vec_pretty(&serde_json::json!({
        "schema": 1,
        "kind": "dx12-hlsl-request",
        "sourceBytes": source.len(),
        "arguments": arguments.to_vec(),
    }))
    .map_err(|error| format!("DX12 HLSL request serialization failed: {error}"))?;

    // The caller owns the directory exclusively. Reserve both names before writing;
    // failures deliberately leave artifacts in place rather than deleting evidence.
    let create = |name: &str| {
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(directory.join(name))
            .map_err(|error| {
                format!("DX12 HLSL artifact {name} exclusive creation failed: {error}")
            })
    };
    let mut source_file = create(SOURCE_FILE)?;
    let mut request_file = create(REQUEST_FILE)?;
    source_file
        .write_all(source.as_bytes())
        .and_then(|()| source_file.sync_all())
        .map_err(|error| format!("DX12 HLSL artifact {SOURCE_FILE} write failed: {error}"))?;
    request_file
        .write_all(&request)
        .and_then(|()| request_file.sync_all())
        .map_err(|error| format!("DX12 HLSL artifact {REQUEST_FILE} write failed: {error}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        path::PathBuf,
        sync::atomic::{AtomicU64, Ordering},
    };

    struct OwnedDirectory(PathBuf);

    impl OwnedDirectory {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let root = std::env::temp_dir().canonicalize().unwrap();
            loop {
                let path = root.join(format!(
                    "air-dx12-artifacts-{}-{}",
                    std::process::id(),
                    NEXT.fetch_add(1, Ordering::Relaxed)
                ));
                match fs::create_dir(&path) {
                    Ok(()) => return Self(path),
                    Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(error) => panic!("temporary directory creation failed: {error}"),
                }
            }
        }

        fn assert_empty(&self) {
            assert_eq!(fs::read_dir(&self.0).unwrap().count(), 0);
        }
    }

    impl Drop for OwnedDirectory {
        fn drop(&mut self) {
            for name in [SOURCE_FILE, REQUEST_FILE] {
                let path = self.0.join(name);
                if path.exists() {
                    fs::remove_file(path).unwrap();
                }
            }
            fs::remove_dir(&self.0).unwrap();
        }
    }

    fn arguments() -> Vec<String> {
        vec!["-E".into(), "main".into(), "quoted\"\\\n\u{e9}".into()]
    }

    #[test]
    fn exports_exact_source_and_request_without_changing_arguments() {
        let directory = OwnedDirectory::new();
        let source = "// HLSL \u{e9}\nvoid main() {}\n";
        let args = arguments();
        let original = args.clone();
        export_to(&directory.0, source, &args).unwrap();
        assert_eq!(
            fs::read(directory.0.join(SOURCE_FILE)).unwrap(),
            source.as_bytes()
        );
        let request: serde_json::Value =
            serde_json::from_slice(&fs::read(directory.0.join(REQUEST_FILE)).unwrap()).unwrap();
        assert_eq!(
            request,
            serde_json::json!({
                "schema": 1,
                "kind": "dx12-hlsl-request",
                "sourceBytes": source.len(),
                "arguments": original,
            })
        );
        assert_eq!(args, original);
        assert_eq!(fs::read_dir(&directory.0).unwrap().count(), 2);
    }

    #[test]
    fn existing_either_file_is_never_overwritten() {
        for name in [SOURCE_FILE, REQUEST_FILE] {
            let directory = OwnedDirectory::new();
            let path = directory.0.join(name);
            fs::write(&path, b"owned sentinel").unwrap();
            let error = export_to(&directory.0, "source", &arguments()).unwrap_err();
            assert!(error.contains("exclusive creation failed"));
            assert_eq!(fs::read(path).unwrap(), b"owned sentinel");
            if name == REQUEST_FILE {
                assert_eq!(fs::read(directory.0.join(SOURCE_FILE)).unwrap(), b"");
            } else {
                assert!(!directory.0.join(REQUEST_FILE).exists());
            }
        }
    }

    #[test]
    fn rejects_empty_relative_missing_and_non_directory_paths() {
        let directory = OwnedDirectory::new();
        for path in [Path::new(""), Path::new("relative")] {
            assert!(export_to(path, "source", &arguments()).is_err());
        }
        let missing = directory.0.join("missing");
        assert!(export_to(&missing, "source", &arguments()).is_err());
        assert!(!missing.exists());
        let file = directory.0.join(SOURCE_FILE);
        fs::write(&file, b"sentinel").unwrap();
        assert!(export_to(&file, "source", &arguments()).is_err());
        assert_eq!(fs::read(file).unwrap(), b"sentinel");
    }

    #[test]
    fn rejects_empty_and_over_budget_inputs_before_creating_files() {
        let directory = OwnedDirectory::new();
        for source in [String::new(), "s".repeat(MAX_SOURCE_BYTES + 1)] {
            assert!(export_to(&directory.0, &source, &arguments()).is_err());
            directory.assert_empty();
        }
        for args in [
            vec![],
            vec![String::new()],
            vec!["a".into(); MAX_ARGUMENTS + 1],
            vec!["a".repeat(MAX_ARGUMENT_BYTES + 1)],
            vec!["\u{e9}".repeat(MAX_ARGUMENT_BYTES / 2 + 1)],
        ] {
            assert!(export_to(&directory.0, "source", &args).is_err());
            directory.assert_empty();
        }
    }

    #[test]
    fn accepts_exact_byte_and_count_limits() {
        let directory = OwnedDirectory::new();
        let source = "s".repeat(MAX_SOURCE_BYTES);
        let args = vec!["a".repeat(MAX_ARGUMENT_BYTES); MAX_ARGUMENTS];
        export_to(&directory.0, &source, &args).unwrap();
        assert_eq!(
            fs::metadata(directory.0.join(SOURCE_FILE)).unwrap().len(),
            MAX_SOURCE_BYTES as u64
        );
    }
}
