//! Verified filesystem materialization for a trusted host's packaged byte reader.
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

const MANIFEST_LIMIT: usize = 1024 * 1024;
const FILE_LIMIT: u64 = 256 * 1024 * 1024;
const TOTAL_LIMIT: u64 = 512 * 1024 * 1024;
const MARKER: &str = "manifest.json";
static NEXT: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Manifest {
    schema_version: u32,
    files: Vec<Entry>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    path: String,
    bytes: u64,
    sha256: String,
}

fn portable_component(part: &str) -> bool {
    if part.is_empty() || part.ends_with(['.', ' ']) {
        return false;
    }
    let stem = part
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end_matches(' ')
        .to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") {
        return false;
    }
    let bytes = stem.as_bytes();
    !(bytes.len() == 4
        && (bytes.starts_with(b"COM") || bytes.starts_with(b"LPT"))
        && (b'1'..=b'9').contains(&bytes[3]))
}

fn parse(bytes: &[u8]) -> Result<Manifest, String> {
    if bytes.len() > MANIFEST_LIMIT {
        return Err("Manifest exceeds 1 MiB".into());
    }
    let m: Manifest = serde_json::from_slice(bytes).map_err(|e| e.to_string())?;
    if m.schema_version != 1 || m.files.is_empty() || m.files.len() > 2048 {
        return Err("Unsupported manifest schema or file count".into());
    }
    let mut names = BTreeSet::new();
    let mut total = 0u64;
    for e in &m.files {
        if !e.path.starts_with("assets/")
            || e.path.contains(['\\', ':', '<', '>', '"', '|', '?', '*'])
            || e.path.chars().any(char::is_control)
            || e.path.split('/').any(|p| !portable_component(p))
            || Path::new(&e.path)
                .components()
                .any(|c| !matches!(c, Component::Normal(_)))
        {
            return Err(format!("Invalid asset ID: {:?}", e.path));
        }
        if e.bytes > FILE_LIMIT
            || e.sha256.len() != 64
            || !e
                .sha256
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return Err(format!("Invalid size or SHA256: {}", e.path));
        }
        total = total.checked_add(e.bytes).ok_or("Asset total overflow")?;
        if total > TOTAL_LIMIT || !names.insert(e.path.to_lowercase()) {
            return Err("Asset total exceeds limit or duplicate ID".into());
        }
    }
    for name in &names {
        for (i, _) in name.match_indices('/') {
            if names.contains(&name[..i]) {
                return Err("File/directory conflict".into());
            }
        }
    }
    Ok(m)
}

fn io(e: std::io::Error) -> String {
    e.to_string()
}
fn create_directory(path: &Path) -> std::io::Result<()> {
    let builder = fs::DirBuilder::new();
    #[cfg(unix)]
    let builder = {
        use std::os::unix::fs::DirBuilderExt;
        let mut builder = builder;
        builder.mode(0o700);
        builder
    };
    builder.create(path)
}
fn directory(path: &Path, create: bool) -> Result<(), String> {
    if create {
        match create_directory(path) {
            Ok(()) => (),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
            Err(e) => return Err(io(e)),
        }
    }
    let meta = fs::symlink_metadata(path).map_err(io)?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(format!("Not a nonsymlink directory: {}", path.display()));
    }
    Ok(())
}

// Walk from the filesystem anchor, rejecting lexical traversal and symlink ancestors.
fn directories(path: &Path, create: bool) -> Result<(), String> {
    if !path.is_absolute() {
        return Err("Resource root must be absolute".into());
    }
    let mut current = PathBuf::new();
    for c in path.components() {
        match c {
            Component::Prefix(_) | Component::RootDir => current.push(c.as_os_str()),
            Component::Normal(_) => {
                current.push(c.as_os_str());
                directory(&current, create)?;
            }
            _ => return Err("Invalid directory component".into()),
        }
    }
    Ok(())
}

fn regular(path: &Path, length: u64) -> Result<File, String> {
    let meta = fs::symlink_metadata(path).map_err(io)?;
    if !meta.is_file() || meta.file_type().is_symlink() || meta.len() != length {
        return Err(format!("Invalid cached file: {}", path.display()));
    }
    File::open(path).map_err(io)
}

fn stream(reader: &mut dyn Read, mut output: Option<&mut File>, e: &Entry) -> Result<(), String> {
    let mut remaining = e.bytes;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    while remaining != 0 {
        let cap = remaining.min(buffer.len() as u64) as usize;
        let n = reader.read(&mut buffer[..cap]).map_err(io)?;
        if n == 0 {
            return Err(format!("Truncated asset: {}", e.path));
        }
        hash.update(&buffer[..n]);
        if let Some(file) = output.as_deref_mut() {
            file.write_all(&buffer[..n]).map_err(io)?;
        }
        remaining -= n as u64;
    }
    if reader.read(&mut buffer[..1]).map_err(io)? != 0 {
        return Err(format!("Oversized asset: {}", e.path));
    }
    if format!("{:x}", hash.finalize()) != e.sha256 {
        return Err(format!("SHA256 mismatch: {}", e.path));
    }
    Ok(())
}

fn verify(cache: &Path, bytes: &[u8], manifest: &Manifest) -> Result<(), String> {
    directories(cache, false)?;
    let mut marker = regular(&cache.join(MARKER), bytes.len() as u64)?;
    let mut stored = Vec::with_capacity(bytes.len());
    (&mut marker)
        .take(bytes.len() as u64 + 1)
        .read_to_end(&mut stored)
        .map_err(io)?;
    if stored != bytes {
        return Err("Cache manifest mismatch".into());
    }
    for e in &manifest.files {
        let path = cache.join(&e.path);
        directories(path.parent().ok_or("Missing parent")?, false)?;
        stream(&mut regular(&path, e.bytes)?, None, e)?;
    }
    Ok(())
}

struct Staging(PathBuf);
impl Drop for Staging {
    fn drop(&mut self) {
        // Only the exclusive directory this invocation created is eligible for cleanup.
        if fs::symlink_metadata(&self.0).is_ok_and(|m| m.is_dir() && !m.file_type().is_symlink()) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "android"))]
fn publish(from: &Path, to: &Path) -> Result<(), String> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let a = CString::new(from.as_os_str().as_bytes()).map_err(|e| e.to_string())?;
    let b = CString::new(to.as_os_str().as_bytes()).map_err(|e| e.to_string())?;
    #[cfg(target_os = "android")]
    let result = {
        // Avoid the public renameat2 symbol's Android API-level requirement.
        // Kernel/filesystem rejection fails closed; never retry with plain rename.
        unsafe {
            libc::syscall(
                libc::SYS_renameat2,
                libc::AT_FDCWD,
                a.as_ptr(),
                libc::AT_FDCWD,
                b.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        }
    };
    #[cfg(target_os = "linux")]
    let result = {
        unsafe extern "C" {
            fn renameat2(
                a: i32,
                p: *const std::ffi::c_char,
                b: i32,
                q: *const std::ffi::c_char,
                flags: u32,
            ) -> i32;
        }
        // RENAME_NOREPLACE prevents replacing even an empty corrupt cache directory.
        unsafe { renameat2(-100, a.as_ptr(), -100, b.as_ptr(), 1) }
    };
    #[cfg(target_os = "macos")]
    let result = {
        unsafe extern "C" {
            fn renamex_np(
                p: *const std::ffi::c_char,
                q: *const std::ffi::c_char,
                flags: u32,
            ) -> i32;
        }
        unsafe { renamex_np(a.as_ptr(), b.as_ptr(), 4) } // RENAME_EXCL
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io(std::io::Error::last_os_error()))
    }
}
#[cfg(windows)]
fn publish(from: &Path, to: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(existing: *const u16, destination: *const u16, flags: u32) -> i32;
    }
    let wide = |path: &Path| -> Result<Vec<u16>, String> {
        let mut value: Vec<u16> = path.as_os_str().encode_wide().collect();
        if value.contains(&0) {
            return Err("Publication path contains NUL".into());
        }
        value.push(0);
        Ok(value)
    };
    let source = wide(from)?;
    let destination = wide(to)?;
    // Both directories are under one root. No replacement or cross-volume copy.
    let result = unsafe { MoveFileExW(source.as_ptr(), destination.as_ptr(), 0) };
    if result == 0 {
        Err(io(std::io::Error::last_os_error()))
    } else {
        Ok(())
    }
}
#[cfg(not(any(
    windows,
    target_os = "linux",
    target_os = "macos",
    target_os = "android"
)))]
fn publish(_: &Path, _: &Path) -> Result<(), String> {
    Err("No atomic no-replace publication implementation for this host".into())
}

/// `root` must be private to cooperating application processes (including its ACLs).
/// Path checks reject existing symlinks, but do not defend against hostile concurrent
/// filesystem mutation. Unsupported atomic-publication hosts fail without fallback.
pub fn materialize(
    root: &Path,
    manifest_bytes: &[u8],
    open: impl Fn(&str) -> Result<Box<dyn Read>, String>,
) -> Result<PathBuf, String> {
    let manifest = parse(manifest_bytes)?;
    directories(root, true)?;
    let cache = root.join(format!("{:x}", Sha256::digest(manifest_bytes)));
    match fs::symlink_metadata(&cache) {
        Ok(_) => {
            verify(&cache, manifest_bytes, &manifest)?;
            return Ok(cache);
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
        Err(e) => return Err(io(e)),
    }
    let staging = loop {
        let candidate = root.join(format!(
            ".staging-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        match create_directory(&candidate) {
            Ok(()) => break Staging(candidate),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(io(e)),
        }
    };
    for e in &manifest.files {
        let path = staging.0.join(&e.path);
        directories(path.parent().ok_or("Missing parent")?, true)?;
        let mut source = open(&e.path)?;
        let mut target = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(io)?;
        stream(&mut source, Some(&mut target), e)?;
        target.sync_all().map_err(io)?;
    }
    let mut marker = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(staging.0.join(MARKER))
        .map_err(io)?;
    marker.write_all(manifest_bytes).map_err(io)?;
    marker.sync_all().map_err(io)?;
    drop(marker);
    if let Err(error) = publish(&staging.0, &cache) {
        // A competing publisher is usable only after the same complete verification.
        verify(&cache, manifest_bytes, &manifest)
            .map_err(|e| format!("Publish failed ({error}); cache verification: {e}"))?;
        return Ok(cache);
    }
    verify(&cache, manifest_bytes, &manifest)?;
    Ok(cache)
}

#[cfg(test)]
#[path = "packaged_assets_tests.rs"]
mod tests;
