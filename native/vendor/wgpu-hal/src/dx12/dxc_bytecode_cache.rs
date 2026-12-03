//! Opt-in DXIL bytecode disk cache for DX12 compute shaders (env-gated).

use std::{
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        OnceLock,
    },
};

use sha2::{Digest, Sha256};
use windows::core::PCWSTR;

const MAGIC: &[u8; 8] = b"AIRDXCV1";
const MAX_ENTRY_BYTES: u64 = 32 * 1024 * 1024;
const MAX_DLL_BYTES: u64 = 64 * 1024 * 1024;
const MAX_CACHE_DIR_BYTES: u64 = 128 * 1024 * 1024;
const VERSION_BYTE: u8 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct DxcDllHashes {
    pub dxcompiler: [u8; 32],
    pub dxil: [u8; 32],
}

pub(super) fn dll_hashes(dxcompiler: &Path, dxil: &Path) -> Option<DxcDllHashes> {
    Some(DxcDllHashes {
        dxcompiler: hash_file_bounded(dxcompiler, MAX_DLL_BYTES)?,
        dxil: hash_file_bounded(dxil, MAX_DLL_BYTES)?,
    })
}

fn hash_file_bounded(path: &Path, max_bytes: u64) -> Option<[u8; 32]> {
    let meta = fs::metadata(path).ok()?;
    if meta.len() > max_bytes {
        return None;
    }
    let mut file = File::open(path).ok()?;
    let mut hasher = Sha256::new();
    let nbytes = io::copy(&mut file.take(max_bytes), &mut hasher).ok()?;
    if nbytes != meta.len() {
        return None;
    }
    Some(hasher.finalize().into())
}

/// Hash the wchar contents of each argv element exactly as passed to `Compile` (null-terminated).
pub(super) fn hash_compile_argv(argv: &[PCWSTR]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    for arg in argv {
        hasher.update(b"\narg:");
        if arg.0.is_null() {
            hasher.update(b"<null>");
            continue;
        }
        let mut len = 0usize;
        while len < 4096 {
            let wchar = unsafe { *arg.0.add(len) };
            if wchar == 0 {
                break;
            }
            hasher.update(&wchar.to_le_bytes());
            len += 1;
        }
        hasher.update(&0u16.to_le_bytes());
    }
    hasher.finalize().into()
}

pub(super) fn cache_lookup_key(
    source: &[u8],
    argv_hash: [u8; 32],
    dlls: DxcDllHashes,
    validator_present: bool,
) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update([VERSION_BYTE]);
    hasher.update(source);
    hasher.update(argv_hash);
    hasher.update(dlls.dxcompiler);
    hasher.update(dlls.dxil);
    hasher.update([validator_present as u8]);
    hasher.finalize().into()
}

struct CacheDirConfig {
    path: PathBuf,
}

fn cache_config() -> Option<&'static CacheDirConfig> {
    static CONFIG: OnceLock<Option<CacheDirConfig>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let path = PathBuf::from(std::env::var_os("AIR_DXC_BYTECODE_CACHE_DIR")?);
            if path.as_os_str().is_empty() {
                return None;
            }
            Some(CacheDirConfig { path })
        })
        .as_ref()
}

/// True when `AIR_DXC_BYTECODE_CACHE_DIR` is set and non-empty (opt-in disk cache).
pub(super) fn cache_enabled() -> bool {
    cache_config().is_some()
}

const STORE_LOCK_FILE: &str = ".air-dxc-store.lock";
static STORE_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn store_tmp_file_name(key_hex: &str) -> OsString {
    let pid = std::process::id();
    let seq = STORE_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    format!(".{key_hex}.{pid}.{seq}.tmp").into()
}

#[cfg(windows)]
fn try_acquire_store_lock(dir: &Path) -> Option<File> {
    use std::os::windows::fs::OpenOptionsExt;

    const FILE_SHARE_NONE: u32 = 0;
    let lock_path = dir.join(STORE_LOCK_FILE);
    match OpenOptions::new()
        .write(true)
        .create_new(true)
        .share_mode(FILE_SHARE_NONE)
        .open(&lock_path)
    {
        Ok(file) => return Some(file),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(_) => return None,
    }
    OpenOptions::new()
        .write(true)
        .share_mode(FILE_SHARE_NONE)
        .open(&lock_path)
        .ok()
}

#[cfg(not(windows))]
fn try_acquire_store_lock(_dir: &Path) -> Option<File> {
    None
}

fn hex32(bytes: &[u8; 32]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

struct CachePayload {
    dxil: Vec<u8>,
}

fn decode_entry(mut reader: impl Read, expected_key: &[u8; 32]) -> Option<CachePayload> {
    let mut header = [0u8; 8];
    reader.read_exact(&mut header).ok()?;
    if header != *MAGIC {
        return None;
    }
    let mut key = [0u8; 32];
    reader.read_exact(&mut key).ok()?;
    if &key != expected_key {
        return None;
    }
    let mut len_buf = [0u8; 4];
    reader.read_exact(&mut len_buf).ok()?;
    let len = u32::from_le_bytes(len_buf) as u64;
    if len == 0 || len > MAX_ENTRY_BYTES {
        return None;
    }
    let mut digest = [0u8; 32];
    reader.read_exact(&mut digest).ok()?;
    let mut dxil = vec![0u8; len as usize];
    reader.read_exact(&mut dxil).ok()?;
    let actual: [u8; 32] = Sha256::digest(&dxil).into();
    if actual != digest {
        return None;
    }
    let mut trailing = [0u8; 1];
    match reader.read_exact(&mut trailing) {
        Ok(()) => return None,
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => {}
        Err(_) => return None,
    }
    Some(CachePayload { dxil })
}

pub(super) fn try_load(key: &[u8; 32]) -> Option<Vec<u8>> {
    let cfg = cache_config()?;
    let path = cfg.path.join(hex32(key));
    let file = File::open(&path).ok()?;
    let payload = decode_entry(file.take(MAX_ENTRY_BYTES + 8 + 32 + 4 + 32), key)?;
    Some(payload.dxil)
}

fn encode_entry(key: &[u8; 32], dxil: &[u8]) -> Vec<u8> {
    let digest: [u8; 32] = Sha256::digest(dxil).into();
    let mut out = Vec::with_capacity(8 + 32 + 4 + 32 + dxil.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(key);
    out.extend_from_slice(&(dxil.len() as u32).to_le_bytes());
    out.extend_from_slice(&digest);
    out.extend_from_slice(dxil);
    out
}

fn is_owned_cache_file_name(name: &str) -> bool {
    !name.starts_with('.')
        && name.len() == 64
        && name.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Sum on-disk sizes of owned cache files in `dir`, excluding the file for `key_hex` if present.
fn owned_cache_bytes_excluding_key(dir: &Path, key_hex: &str) -> Option<u64> {
    let mut total = 0u64;
    for entry in fs::read_dir(dir).ok()? {
        let entry = entry.ok()?;
        if !entry.file_type().ok()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !is_owned_cache_file_name(&name) {
            continue;
        }
        if name == key_hex {
            continue;
        }
        total = total.saturating_add(entry.metadata().ok()?.len());
    }
    Some(total)
}

pub(super) fn try_store(key: &[u8; 32], dxil: &[u8]) {
    if dxil.is_empty() || dxil.len() as u64 > MAX_ENTRY_BYTES {
        return;
    }
    let Some(cfg) = cache_config() else {
        return;
    };
    let dir = &cfg.path;
    if fs::create_dir_all(dir).is_err() {
        return;
    }
    let body = encode_entry(key, dxil);
    let key_hex = hex32(key);
    let new_bytes = body.len() as u64;
    let _store_lock = match try_acquire_store_lock(dir) {
        Some(file) => file,
        None => return,
    };
    let projected = owned_cache_bytes_excluding_key(dir, &key_hex)
        .map(|base| base.saturating_add(new_bytes));
    if projected.is_none_or(|total| total > MAX_CACHE_DIR_BYTES) {
        return;
    }
    let final_path = dir.join(&key_hex);
    let tmp_path = dir.join(store_tmp_file_name(&key_hex));
    let mut owned_tmp: Option<PathBuf> = None;
    let write_result = (|| -> io::Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)?;
        owned_tmp = Some(tmp_path.clone());
        file.write_all(&body)?;
        file.sync_all()?;
        Ok(())
    })();
    match write_result {
        Ok(()) => {
            if fs::rename(&tmp_path, &final_path).is_err() {
                if let Some(path) = owned_tmp.take() {
                    let _ = fs::remove_file(path);
                }
            }
        }
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(_) => {
            if let Some(path) = owned_tmp.take() {
                let _ = fs::remove_file(path);
            }
        }
    }
}

pub(super) fn drop_corrupt(key: &[u8; 32]) {
    let Some(cfg) = cache_config() else {
        return;
    };
    let _ = fs::remove_file(cfg.path.join(hex32(key)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn argv_hash_stable_for_same_wchars() {
        let w1: Vec<u16> = "-E\0".encode_utf16().collect();
        let w2: Vec<u16> = "main\0".encode_utf16().collect();
        let args = [
            PCWSTR(w1.as_ptr()),
            PCWSTR(w2.as_ptr()),
        ];
        let h1 = hash_compile_argv(&args);
        let h2 = hash_compile_argv(&args);
        assert_eq!(h1, h2);
    }

    #[test]
    fn cache_key_changes_with_source() {
        let dlls = DxcDllHashes {
            dxcompiler: [1u8; 32],
            dxil: [2u8; 32],
        };
        let argv = [0u8; 32];
        let k1 = cache_lookup_key(b"a", argv, dlls, true);
        let k2 = cache_lookup_key(b"b", argv, dlls, true);
        assert_ne!(k1, k2);
    }

    #[test]
    fn entry_roundtrip() {
        let key = [7u8; 32];
        let dxil = vec![9u8; 128];
        let encoded = encode_entry(&key, &dxil);
        let payload = decode_entry(&encoded[..], &key).expect("decode");
        assert_eq!(payload.dxil, dxil);
    }

    #[test]
    fn entry_rejects_payload_tamper() {
        let key = [3u8; 32];
        let mut encoded = encode_entry(&key, b"dxil");
        let last = encoded.len() - 1;
        encoded[last] ^= 0x55;
        assert!(decode_entry(&encoded[..], &key).is_none());
    }

    #[test]
    fn entry_rejects_trailing_bytes() {
        let key = [5u8; 32];
        let mut encoded = encode_entry(&key, b"dxil");
        encoded.push(0xab);
        assert!(decode_entry(&encoded[..], &key).is_none());
    }

    #[test]
    fn owned_cache_bytes_ignores_unrelated_and_counts_owned() {
        let dir = std::env::temp_dir().join(format!(
            "air_dxc_cache_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir");
        let owned_name = "a".repeat(64);
        fs::write(dir.join(&owned_name), vec![0u8; 50]).expect("owned");
        fs::write(dir.join("not-a-cache-entry.txt"), b"x").expect("other");
        fs::write(dir.join(".hidden"), b"y").expect("dot");
        let key_hex = hex32(&[2u8; 32]);
        let total = owned_cache_bytes_excluding_key(&dir, &key_hex).expect("scan");
        assert_eq!(total, 50);
        let projected = total.saturating_add(10);
        assert!(projected <= MAX_CACHE_DIR_BYTES);
        assert!(total.saturating_add(MAX_CACHE_DIR_BYTES) > MAX_CACHE_DIR_BYTES);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn store_tmp_names_are_unique_per_call() {
        let key_hex = hex32(&[1u8; 32]);
        let a = store_tmp_file_name(&key_hex);
        let b = store_tmp_file_name(&key_hex);
        assert_ne!(a, b);
        let a = a.to_string_lossy();
        let b = b.to_string_lossy();
        assert!(a.contains(&format!(".{}", std::process::id())));
        assert!(a.ends_with(".tmp"));
        assert!(b.ends_with(".tmp"));
    }

    #[test]
    #[cfg(windows)]
    fn store_lock_serializes_two_writers() {
        let dir = std::env::temp_dir().join(format!(
            "air_dxc_store_lock_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("mkdir");
        let first = try_acquire_store_lock(&dir).expect("first lock");
        assert!(try_acquire_store_lock(&dir).is_none());
        drop(first);
        assert!(try_acquire_store_lock(&dir).is_some());
        let _ = fs::remove_dir_all(&dir);
    }
}