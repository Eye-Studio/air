//! Portable DXC DLL-pair discovery for native DX12 policy.
//! Pure `std` only: no environment, registry, downloads, GUI, or DLL loading.

use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

const COMPILER_DLL: &str = "dxcompiler.dll";
const VALIDATOR_DLL: &str = "dxil.dll";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DxcPair {
    pub compiler: std::path::PathBuf,
    pub validator: PathBuf,
}

/// Require an absolute directory that already contains both DXC DLLs as regular files.
/// Screen both PE headers against the requested architecture, then return canonical paths.
/// This does not establish loader, signature, dependency or version compatibility.
pub fn required_pair(directory: &std::path::Path, architecture: &str) -> Result<DxcPair, String> {
    let expected = pe_architecture(architecture)?;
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
    validate_pe(&compiler_path, expected)?;
    validate_pe(&validator_path, expected)?;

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
/// A partial or invalid packaged pair is an error; invalid SDK candidates are skipped.
pub fn discover(
    exe_directory: &Path,
    sdk_bin: Option<&Path>,
    architecture: &str,
) -> Result<Option<DxcPair>, String> {
    pe_architecture(architecture)?;
    // A present but broken package must not borrow a developer SDK installation.
    let mut packaged = false;
    for name in [COMPILER_DLL, VALIDATOR_DLL] {
        match fs::symlink_metadata(exe_directory.join(name)) {
            Ok(_) => packaged = true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("Inspect packaged DXC {name}: {error}")),
        }
    }
    if packaged {
        return required_pair(exe_directory, architecture).map(Some);
    }

    let Some(sdk_bin) = sdk_bin else {
        return Ok(None);
    };
    if let Some(pair) = discover_newest_sdk_version(sdk_bin, architecture) {
        return Ok(Some(pair));
    }

    let fallback = sdk_bin.join(architecture);
    Ok(required_pair(&fallback, architecture).ok())
}

fn pe_architecture(architecture: &str) -> Result<(u16, u16), String> {
    match architecture {
        "x64" => Ok((0x8664, 0x20b)),
        "arm64" => Ok((0xaa64, 0x20b)),
        "x86" => Ok((0x14c, 0x10b)),
        _ => Err(format!("Unsupported DXC architecture: {architecture}")),
    }
}

// Header/architecture screening only, not loader, signature or version validation.
fn validate_pe(path: &Path, expected: (u16, u16)) -> Result<(), String> {
    let inspect = || -> Result<(), String> {
        let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
        let metadata = file.metadata().map_err(|e| e.to_string())?;
        if !metadata.is_file() {
            return Err("not a regular file".into());
        }
        let mut dos = [0u8; 64];
        file.read_exact(&mut dos)
            .map_err(|e| format!("DOS header: {e}"))?;
        if &dos[..2] != b"MZ" {
            return Err("missing MZ signature".into());
        }
        let offset = u32::from_le_bytes(dos[60..64].try_into().unwrap()) as u64;
        if !(64..=1024 * 1024).contains(&offset) {
            return Err("PE offset outside 64..=1MiB".into());
        }
        let header_end = offset.checked_add(24).ok_or("PE offset overflow")?;
        if header_end > metadata.len() {
            return Err("truncated PE/COFF header".into());
        }
        file.seek(SeekFrom::Start(offset))
            .map_err(|e| e.to_string())?;
        let mut coff = [0u8; 24];
        file.read_exact(&mut coff).map_err(|e| e.to_string())?;
        if &coff[..4] != b"PE\0\0" {
            return Err("missing PE signature".into());
        }
        let machine = u16::from_le_bytes([coff[4], coff[5]]);
        let size = u16::from_le_bytes([coff[20], coff[21]]) as usize;
        let flags = u16::from_le_bytes([coff[22], coff[23]]);
        if machine != expected.0 {
            return Err(format!(
                "machine {machine:#06x}, expected {:#06x}",
                expected.0
            ));
        }
        if flags & 0x2000 == 0 {
            return Err("missing IMAGE_FILE_DLL flag".into());
        }
        let minimum = if expected.1 == 0x20b { 112 } else { 96 };
        if !(minimum..=4096).contains(&size) {
            return Err("invalid optional header size".into());
        }
        if header_end
            .checked_add(size as u64)
            .ok_or("optional header overflow")?
            > metadata.len()
        {
            return Err("truncated declared optional header".into());
        }
        let mut optional = [0u8; 4096];
        file.read_exact(&mut optional[..size])
            .map_err(|e| e.to_string())?;
        let magic = u16::from_le_bytes([optional[0], optional[1]]);
        if magic != expected.1 {
            return Err(format!(
                "optional magic {magic:#05x}, expected {:#05x}",
                expected.1
            ));
        }
        Ok(())
    };
    inspect().map_err(|error| format!("Invalid DXC PE header '{}': {error}", path.display()))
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
        if let Ok(pair) = required_pair(&arch_dir, architecture) {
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
        fs::write(dir.join(COMPILER_DLL), pe_bytes("x64")).unwrap();
        fs::write(dir.join(VALIDATOR_DLL), pe_bytes("x64")).unwrap();
    }

    fn write_only_compiler(dir: &Path) {
        fs::create_dir_all(dir).unwrap();
        fs::write(dir.join(COMPILER_DLL), pe_bytes("x64")).unwrap();
    }

    fn pe_bytes(architecture: &str) -> Vec<u8> {
        let (machine, magic) = pe_architecture(architecture).unwrap();
        let size: u16 = if magic == 0x20b { 240 } else { 224 };
        let mut bytes = vec![0; 64 + 24 + size as usize];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60..64].copy_from_slice(&64u32.to_le_bytes());
        bytes[64..68].copy_from_slice(b"PE\0\0");
        bytes[68..70].copy_from_slice(&machine.to_le_bytes());
        bytes[84..86].copy_from_slice(&size.to_le_bytes());
        bytes[86..88].copy_from_slice(&0x2000u16.to_le_bytes());
        bytes[88..90].copy_from_slice(&magic.to_le_bytes());
        bytes
    }

    #[test]
    fn required_pair_rejects_relative_directory() {
        let fixture = TempFixture::new("relative").unwrap();
        write_pair(fixture.path());
        let relative = Path::new("relative-dxc-dir");
        let err = required_pair(relative, "x64").unwrap_err();
        assert!(err.contains("absolute"), "{err}");
        fixture.cleanup();
    }

    #[test]
    fn required_pair_accepts_absolute_complete_pair() {
        let fixture = TempFixture::new("absolute-ok").unwrap();
        write_pair(fixture.path());
        let pair = required_pair(fixture.path(), "x64").unwrap();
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
        let pair = required_pair(&spaced, "x64").unwrap();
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

        let pair = discover(&packaged, Some(&sdk), "x64")
            .unwrap()
            .expect("packaged pair");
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

        let pair = discover(&exe, Some(&sdk), "x64")
            .unwrap()
            .expect("newest complete");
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

        assert!(discover(&exe, Some(&sdk), "x64").unwrap().is_none());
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

        let pair = discover(&exe, Some(&sdk), "x64")
            .unwrap()
            .expect("fallback");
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

        assert!(discover(&exe, Some(&sdk), "x64").unwrap().is_none());
        assert!(discover(&exe, None, "x64").unwrap().is_none());
        fixture.cleanup();
    }

    #[test]
    fn all_supported_architectures_and_unsupported_errors() {
        let fixture = TempFixture::new("architectures").unwrap();
        for architecture in ["x64", "arm64", "x86"] {
            for name in [COMPILER_DLL, VALIDATOR_DLL] {
                fs::write(fixture.path().join(name), pe_bytes(architecture)).unwrap();
            }
            required_pair(fixture.path(), architecture).unwrap();
        }
        assert!(required_pair(fixture.path(), "unknown").is_err());
        assert!(discover(fixture.path(), None, "unknown").is_err());
        fixture.cleanup();
    }

    #[test]
    fn rejects_malformed_headers_in_either_member() {
        let fixture = TempFixture::new("malformed").unwrap();
        let valid = pe_bytes("x64");
        let mut cases = Vec::new();
        let mut bytes = valid.clone();
        bytes[68..70].copy_from_slice(&0xaa64u16.to_le_bytes());
        cases.push((bytes, "machine"));
        let mut bytes = valid.clone();
        bytes[88..90].copy_from_slice(&0x10bu16.to_le_bytes());
        cases.push((bytes, "magic"));
        let mut bytes = valid.clone();
        bytes[86..88].fill(0);
        cases.push((bytes, "DLL"));
        cases.push((valid[..63].to_vec(), "DOS"));
        cases.push((valid[..87].to_vec(), "PE/COFF"));
        cases.push((valid[..valid.len() - 1].to_vec(), "optional"));
        for offset in [0u32, 63, 1024 * 1024 + 1, u32::MAX] {
            let mut bytes = valid.clone();
            bytes[60..64].copy_from_slice(&offset.to_le_bytes());
            cases.push((bytes, "offset"));
        }
        for size in [0u16, 2, 111, 4097] {
            let mut bytes = valid.clone();
            bytes[84..86].copy_from_slice(&size.to_le_bytes());
            cases.push((bytes, "size"));
        }
        for (index, signature) in [(0, b'X'), (64, b'X')] {
            let mut bytes = valid.clone();
            bytes[index] = signature;
            cases.push((bytes, "signature"));
        }
        for name in [COMPILER_DLL, VALIDATOR_DLL] {
            for (bytes, message) in &cases {
                write_pair(fixture.path());
                fs::write(fixture.path().join(name), bytes).unwrap();
                let error = required_pair(fixture.path(), "x64").unwrap_err();
                assert!(error.contains(message), "{name}: {error}");
            }
        }
        fixture.cleanup();
    }

    #[test]
    fn packaged_partial_invalid_or_nonfile_never_borrows_sdk() {
        let fixture = TempFixture::new("package-strict").unwrap();
        let exe = fixture.path().join("exe");
        let sdk = fixture.path().join("sdk");
        write_pair(&sdk.join("x64"));
        write_only_compiler(&exe);
        assert!(discover(&exe, Some(&sdk), "x64").is_err());
        fs::remove_file(exe.join(COMPILER_DLL)).unwrap();
        fs::write(exe.join(VALIDATOR_DLL), pe_bytes("x64")).unwrap();
        assert!(discover(&exe, Some(&sdk), "x64").is_err());
        write_pair(&exe);
        fs::write(exe.join(VALIDATOR_DLL), pe_bytes("arm64")).unwrap();
        assert!(discover(&exe, Some(&sdk), "x64").is_err());
        fs::remove_file(exe.join(VALIDATOR_DLL)).unwrap();
        fs::create_dir(exe.join(VALIDATOR_DLL)).unwrap();
        assert!(discover(&exe, Some(&sdk), "x64").is_err());
        fixture.cleanup();
    }

    #[test]
    fn accepts_bounded_offset_and_optional_header_limits() {
        let fixture = TempFixture::new("header-limits").unwrap();
        let source = pe_bytes("x64");
        let offset = 1024 * 1024usize;
        let mut bytes = vec![0u8; offset + 24 + 4096];
        bytes[..64].copy_from_slice(&source[..64]);
        bytes[60..64].copy_from_slice(&(offset as u32).to_le_bytes());
        bytes[offset..offset + 24].copy_from_slice(&source[64..88]);
        bytes[offset + 20..offset + 22].copy_from_slice(&4096u16.to_le_bytes());
        bytes[offset + 24..offset + 26].copy_from_slice(&0x20bu16.to_le_bytes());
        for name in [COMPILER_DLL, VALIDATOR_DLL] {
            fs::write(fixture.path().join(name), &bytes).unwrap();
        }
        required_pair(fixture.path(), "x64").unwrap();
        bytes.pop();
        fs::write(fixture.path().join(VALIDATOR_DLL), &bytes).unwrap();
        assert!(required_pair(fixture.path(), "x64")
            .unwrap_err()
            .contains("truncated"));
        fixture.cleanup();
    }

    #[test]
    fn sdk_invalid_candidates_skip_and_empty_result_allows_later_root() {
        let fixture = TempFixture::new("sdk-skip").unwrap();
        let exe = fixture.path().join("absent-exe");
        let sdk = fixture.path().join("sdk");
        let bad = sdk.join("10.0.99999.0/x64");
        write_pair(&bad);
        fs::write(bad.join(COMPILER_DLL), pe_bytes("arm64")).unwrap();
        assert!(discover(&exe, Some(&sdk), "x64").unwrap().is_none());
        let good = sdk.join("10.0.1.0/x64");
        write_pair(&good);
        let pair = discover(&exe, Some(&sdk), "x64").unwrap().unwrap();
        assert_eq!(
            pair.compiler,
            fs::canonicalize(good.join(COMPILER_DLL)).unwrap()
        );
        let later = fixture.path().join("later-sdk");
        write_pair(&later.join("x64"));
        assert!(discover(&exe, Some(&later), "x64").unwrap().is_some());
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
