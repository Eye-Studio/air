//! Portable DXC DLL-pair discovery for native DX12 policy.
//! Pure `std` only: no environment, registry, downloads, GUI, or DLL loading.

use std::fs;
use std::path::{Path, PathBuf};

const COMPILER_DLL: &str = "dxcompiler.dll";
const VALIDATOR_DLL: &str = "dxil.dll";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DxcPair {
    pub compiler: std::path::PathBuf,
    pub validator: PathBuf,
}

/// Require an absolute directory that already contains both DXC DLLs as regular files.
/// Returns canonical absolute paths, or an actionable error string.
pub fn required_pair(directory: &std::path::Path) -> Result<DxcPair, String> {
    if !directory.is_absolute() {
        return Err(format!(
            "DXC directory must be absolute; got relative path '{}'",
            directory.display()
        ));
    }

    let meta = fs::metadata(directory).map_err(|err| {
        format!(
            "DXC directory '{}' is not accessible: {err}",
            directory.display()
        )
    })?;
    if !meta.is_dir() {
        return Err(format!(
            "DXC path '{}' exists but is not a directory",
            directory.display()
        ));
    }

    let compiler_path = directory.join(COMPILER_DLL);
    let validator_path = directory.join(VALIDATOR_DLL);

    require_regular_file(&compiler_path, COMPILER_DLL, directory)?;
    require_regular_file(&validator_path, VALIDATOR_DLL, directory)?;

    let compiler = fs::canonicalize(&compiler_path).map_err(|err| {
        format!(
            "failed to canonicalize DXC compiler '{}': {err}",
            compiler_path.display()
        )
    })?;
    let validator = fs::canonicalize(&validator_path).map_err(|err| {
        format!(
            "failed to canonicalize DXC validator '{}': {err}",
            validator_path.display()
        )
    })?;

    Ok(DxcPair {
        compiler,
        validator,
    })
}

/// Discover a DXC pair without reading or mutating the process environment.
///
/// Search order:
/// 1. packaged `exe_directory`
/// 2. newest numeric Windows SDK version under `sdk_bin` with
///    `sdk_bin/<version>/<architecture>/` containing both DLLs
/// 3. unversioned `sdk_bin/<architecture>/` fallback
pub fn discover(
    exe_directory: &Path,
    sdk_bin: Option<&Path>,
    architecture: &str,
) -> Option<DxcPair> {
    if !matches!(architecture, "x64" | "arm64" | "x86") {
        return None;
    }
    if let Ok(pair) = required_pair(exe_directory) {
        return Some(pair);
    }

    let sdk_bin = sdk_bin?;
    if let Some(pair) = discover_newest_sdk_version(sdk_bin, architecture) {
        return Some(pair);
    }

    let fallback = sdk_bin.join(architecture);
    required_pair(&fallback).ok()
}

fn require_regular_file(path: &Path, name: &str, directory: &Path) -> Result<(), String> {
    let meta = fs::metadata(path).map_err(|_| {
        format!(
            "missing required DXC file '{}' in '{}'",
            name,
            directory.display()
        )
    })?;
    if !meta.is_file() {
        return Err(format!(
            "DXC path '{}' exists but is not a regular file (required in '{}')",
            path.display(),
            directory.display()
        ));
    }
    Ok(())
}

fn discover_newest_sdk_version(sdk_bin: &Path, architecture: &str) -> Option<DxcPair> {
    let entries = fs::read_dir(sdk_bin).ok()?;
    let mut versions: Vec<(SdkVersion, PathBuf)> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(_) => continue,
        };
        if !file_type.is_dir() {
            continue;
        }
        let name = match entry.file_name().into_string() {
            Ok(name) => name,
            Err(_) => continue,
        };
        let Some(version) = SdkVersion::parse(&name) else {
            continue;
        };
        versions.push((version, path));
    }

    versions.sort_by(|a, b| b.0.cmp(&a.0));

    for (_, version_dir) in versions {
        let arch_dir = version_dir.join(architecture);
        if let Ok(pair) = required_pair(&arch_dir) {
            return Some(pair);
        }
    }

    None
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct SdkVersion([u32; 4]);
impl SdkVersion {
    fn parse(name: &str) -> Option<Self> {
        let parts: Vec<u32> = name
            .split('.')
            .map(|v| {
                if !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()) {
                    v.parse().ok()
                } else {
                    None
                }
            })
            .collect::<Option<_>>()?;
        Some(Self(parts.try_into().ok()?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io;
    use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static FIXTURE_SEQ: AtomicU64 = AtomicU64::new(0);

    struct TempFixture {
        root: PathBuf,
        temp_parent: PathBuf,
    }

    impl TempFixture {
        fn new(label: &str) -> io::Result<Self> {
            let temp_parent = std::env::temp_dir();
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let seq = FIXTURE_SEQ.fetch_add(1, AtomicOrdering::Relaxed);
            let name = format!(
                "air-dxc-discovery-{}-{}-{}-{}",
                std::process::id(),
                nanos,
                seq,
                label
            );
            let root = temp_parent.join(name);
            fs::create_dir_all(&root)?;
            Ok(Self { root, temp_parent })
        }

        fn path(&self) -> &Path {
            &self.root
        }

        fn cleanup(self) {
            let root_abs = absolute_path(&self.root);
            let temp_abs = absolute_path(&self.temp_parent);
            assert!(
                root_abs.starts_with(&temp_abs),
                "refusing recursive cleanup outside temp: root={} temp={}",
                root_abs.display(),
                temp_abs.display()
            );
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    fn absolute_path(path: &Path) -> PathBuf {
        if path.is_absolute() {
            fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
        } else {
            fs::canonicalize(path).unwrap_or_else(|_| std::env::current_dir().unwrap().join(path))
        }
    }

    fn write_pair(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join(COMPILER_DLL), b"compiler").unwrap();
        fs::write(dir.join(VALIDATOR_DLL), b"validator").unwrap();
    }

    fn write_only_compiler(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join(COMPILER_DLL), b"compiler").unwrap();
    }

    #[test]
    fn required_pair_rejects_relative_directory() {
        let fixture = TempFixture::new("relative").unwrap();
        write_pair(fixture.path());
        let relative = Path::new("relative-dxc-dir");
        let err = required_pair(relative).unwrap_err();
        assert!(err.contains("absolute"), "{err}");
        fixture.cleanup();
    }

    #[test]
    fn required_pair_accepts_absolute_complete_pair() {
        let fixture = TempFixture::new("absolute-ok").unwrap();
        write_pair(fixture.path());
        let pair = required_pair(fixture.path()).unwrap();
        assert!(pair.compiler.is_absolute());
        assert!(pair.validator.is_absolute());
        assert!(pair.compiler.ends_with(COMPILER_DLL));
        assert!(pair.validator.ends_with(VALIDATOR_DLL));
        fixture.cleanup();
    }

    #[test]
    fn required_pair_supports_spaces_in_directory() {
        let fixture = TempFixture::new("with spaces").unwrap();
        let spaced = fixture.path().join("sdk bin with spaces");
        write_pair(&spaced);
        let pair = required_pair(&spaced).unwrap();
        assert!(pair.compiler.is_absolute());
        assert!(pair.validator.is_absolute());
        fixture.cleanup();
    }

    #[test]
    fn discover_prefers_packaged_exe_directory() {
        let fixture = TempFixture::new("packaged-priority").unwrap();
        let packaged = fixture.path().join("exe");
        let sdk = fixture.path().join("sdk");
        write_pair(&packaged);
        write_pair(&sdk.join("10.0.99999.0").join("x64"));

        let pair = discover(&packaged, Some(&sdk), "x64").expect("packaged pair");
        let packaged_compiler = fs::canonicalize(packaged.join(COMPILER_DLL)).unwrap();
        assert_eq!(pair.compiler, packaged_compiler);
        fixture.cleanup();
    }

    #[test]
    fn discover_selects_newest_numeric_sdk_version() {
        let fixture = TempFixture::new("version-order").unwrap();
        let exe = fixture.path().join("exe-empty");
        fs::create_dir_all(&exe).unwrap();
        let sdk = fixture.path().join("sdk");
        write_pair(&sdk.join("10.0.9.0").join("x64"));
        write_pair(&sdk.join("10.0.10.0").join("x64"));
        write_pair(&sdk.join("10.0.8.0").join("x64"));
        // Non-version and incomplete dirs must be ignored for selection.
        write_pair(&sdk.join("not-a-version").join("x64"));
        write_only_compiler(&sdk.join("10.0.11.0").join("x64"));

        let pair = discover(&exe, Some(&sdk), "x64").expect("newest complete");
        let expected =
            fs::canonicalize(sdk.join("10.0.10.0").join("x64").join(COMPILER_DLL)).unwrap();
        assert_eq!(pair.compiler, expected);
        fixture.cleanup();
    }

    #[test]
    fn discover_skips_incomplete_and_wrong_architecture() {
        let fixture = TempFixture::new("incomplete-wrongarch").unwrap();
        let exe = fixture.path().join("exe-empty");
        fs::create_dir_all(&exe).unwrap();
        let sdk = fixture.path().join("sdk");
        write_only_compiler(&sdk.join("10.0.22621.0").join("x64"));
        write_pair(&sdk.join("10.0.22621.0").join("arm64"));
        write_pair(&sdk.join("10.0.19041.0").join("x86"));

        assert!(discover(&exe, Some(&sdk), "x64").is_none());
        fixture.cleanup();
    }

    #[test]
    fn discover_uses_unversioned_architecture_fallback() {
        let fixture = TempFixture::new("unversioned-fallback").unwrap();
        let exe = fixture.path().join("exe-empty");
        fs::create_dir_all(&exe).unwrap();
        let sdk = fixture.path().join("sdk");
        write_only_compiler(&sdk.join("10.0.22621.0").join("x64"));
        write_pair(&sdk.join("x64"));

        let pair = discover(&exe, Some(&sdk), "x64").expect("fallback");
        let expected = fs::canonicalize(sdk.join("x64").join(COMPILER_DLL)).unwrap();
        assert_eq!(pair.compiler, expected);
        fixture.cleanup();
    }

    #[test]
    fn discover_returns_none_when_empty() {
        let fixture = TempFixture::new("empty").unwrap();
        let exe = fixture.path().join("exe-empty");
        fs::create_dir_all(&exe).unwrap();
        let sdk = fixture.path().join("sdk-empty");
        fs::create_dir_all(&sdk).unwrap();

        assert!(discover(&exe, Some(&sdk), "x64").is_none());
        assert!(discover(&exe, None, "x64").is_none());
        fixture.cleanup();
    }

    #[test]
    fn sdk_version_orders_numeric_components() {
        let older = SdkVersion::parse("10.0.9.0").unwrap();
        let newer = SdkVersion::parse("10.0.10.0").unwrap();
        assert!(newer > older);
        assert!(SdkVersion::parse("x64").is_none());
        assert!(SdkVersion::parse("10.0.abc.0").is_none());
        assert!(SdkVersion::parse("10.0").is_none());
        assert!(SdkVersion::parse("10.0.10.0.0").is_none());
        assert!(SdkVersion::parse("+10.0.10.0").is_none());
    }
}
