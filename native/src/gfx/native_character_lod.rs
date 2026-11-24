//! Bounded native reader + raster LOD owner for shared
//! `air.character.lod-package` v1. Mirrors `engine/character/lod-policy.mjs`,
//! `lod-package-loader.mjs`, and web `lod-render-state.mjs` selection.
//! Ordinary packaged admission: one inventory-owned content read per fixed leaf
//! (sidecar + 12 streams); same bytes/digest validate inventory and sidecar;
//! decode only verified bytes. Missing inventory → no package reads.
//! Diagnostic absolute env opt-in stays separate. Shadows/optical keep full
//! mesh. Mismatch → full.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};

pub const LOD_PACKAGE_SCHEMA: &str = "air.character.lod-package";
pub const LOD_PACKAGE_VERSION: u32 = 1;
pub const LOD_SIDECAR_FILENAME: &str = "lod-package.json";
pub const STREAM_KEYS: [&str; 6] = [
    "position",
    "normal",
    "uv",
    "skinIndex",
    "skinWeight",
    "indices",
];
pub const OPTIONAL_LOD_LEVELS: [&str; 2] = ["medium", "distant"];
#[allow(dead_code)]
pub const MAX_OPTIONAL_LOD_LEVELS: usize = 2;
pub const DEFAULT_MAX_SIDECAR_BYTES: usize = 256 * 1024;
pub const DEFAULT_MAX_STREAM_BYTES: usize = 2 * 1024 * 1024;

/// Fixed artifact-relative package path (same as web/native packager contract).
pub const CHARACTER_LOD_ARTIFACT_REL: &str = "assets/character/lod-package";
/// Installed `air-runtime` inventory marker filename (beside `assets/`).
pub const AIR_RUNTIME_MANIFEST_FILENAME: &str = "manifest.json";
pub const AIR_RUNTIME_MANIFEST_SCHEMA_VERSION: u32 = 1;
pub const AIR_RUNTIME_MANIFEST_MAX_BYTES: usize = 1024 * 1024;

/// Artifact-relative inventory ids staged into `air-runtime/manifest.json`.
pub fn character_lod_runtime_inventory_ids() -> Vec<String> {
    let mut ids = Vec::with_capacity(1 + OPTIONAL_LOD_LEVELS.len() * STREAM_KEYS.len());
    ids.push(format!("{CHARACTER_LOD_ARTIFACT_REL}/{LOD_SIDECAR_FILENAME}"));
    for level in OPTIONAL_LOD_LEVELS {
        for key in STREAM_KEYS {
            ids.push(format!("{CHARACTER_LOD_ARTIFACT_REL}/{level}/{key}.bin"));
        }
    }
    ids
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StreamHash {
    pub bytes: usize,
    pub sha256: String,
}

#[derive(Clone, Debug)]
pub struct BindIdentity {
    pub version: u32,
    pub bone_count: usize,
    pub bind_mode: Option<String>,
    pub bind_matrix: [f32; 16],
    pub bind_matrix_inverse: [f32; 16],
    pub vertex_count: Option<usize>,
    pub triangle_count: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LodReadiness {
    pub full: bool,
    pub medium: bool,
    pub distant: bool,
}

impl LodReadiness {
    pub fn full_only() -> Self {
        Self {
            full: true,
            medium: false,
            distant: false,
        }
    }
}

#[derive(Clone, Debug)]
pub struct LodLevelStreams {
    pub streams: BTreeMap<String, Vec<u8>>,
}

#[derive(Clone, Debug)]
pub struct LodPackageAdmission {
    pub ok: bool,
    pub ready: bool,
    pub readiness: LodReadiness,
    pub sidecar: Option<Value>,
    pub levels: BTreeMap<String, LodLevelStreams>,
    pub issues: Vec<String>,
    pub claim: &'static str,
}

const CLAIM: &str = "optional-package-reader-no-renderer-activation";

fn fail_result(issues: Vec<String>) -> LodPackageAdmission {
    LodPackageAdmission {
        ok: false,
        ready: false,
        readiness: LodReadiness::full_only(),
        sidecar: None,
        levels: BTreeMap::new(),
        issues,
        claim: CLAIM,
    }
}

fn canonical_sha256(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn sha256_hex(buf: &[u8]) -> String {
    format!("{:x}", Sha256::digest(buf))
}

pub fn hash_stream_bytes(buf: &[u8]) -> StreamHash {
    StreamHash {
        bytes: buf.len(),
        sha256: sha256_hex(buf),
    }
}

fn parse_matrix16(value: &Value, label: &str, issues: &mut Vec<String>) -> Option<[f32; 16]> {
    let Some(arr) = value.as_array() else {
        issues.push(label.to_string());
        return None;
    };
    if arr.len() != 16 {
        issues.push(label.to_string());
        return None;
    }
    let mut out = [0f32; 16];
    for (i, entry) in arr.iter().enumerate() {
        let Some(n) = entry.as_f64() else {
            issues.push(label.to_string());
            return None;
        };
        if !n.is_finite() {
            issues.push(label.to_string());
            return None;
        }
        out[i] = n as f32;
    }
    Some(out)
}

fn parse_stream_map(value: &Value, issues: &mut Vec<String>, prefix: &str) -> Option<BTreeMap<String, StreamHash>> {
    let Some(obj) = value.as_object() else {
        issues.push(format!("{prefix}-streams"));
        return None;
    };
    let mut out = BTreeMap::new();
    for key in STREAM_KEYS {
        let Some(entry) = obj.get(key) else {
            issues.push(format!("{prefix}-streams"));
            return None;
        };
        let bytes = entry.get("bytes").and_then(Value::as_u64);
        let sha = entry.get("sha256").and_then(Value::as_str);
        let (Some(bytes), Some(sha)) = (bytes, sha) else {
            issues.push(format!("{prefix}-streams"));
            return None;
        };
        if !canonical_sha256(sha) {
            issues.push(format!("{prefix}-streams"));
            return None;
        }
        out.insert(
            key.to_string(),
            StreamHash {
                bytes: bytes as usize,
                sha256: sha.to_string(),
            },
        );
    }
    Some(out)
}

fn same_stream_map(actual: &BTreeMap<String, StreamHash>, expected: &BTreeMap<String, StreamHash>) -> bool {
    for key in STREAM_KEYS {
        let (Some(a), Some(e)) = (actual.get(key), expected.get(key)) else {
            return false;
        };
        if a.bytes != e.bytes || a.sha256 != e.sha256 {
            return false;
        }
    }
    true
}

/// Validate sidecar shape + optional hash agreement (unknown keys ignored).
pub fn validate_lod_package_sidecar(
    sidecar: &Value,
    expect_streams: Option<&BTreeMap<String, BTreeMap<String, StreamHash>>>,
) -> (bool, Vec<String>) {
    let mut issues = Vec::new();
    if sidecar.get("schema").and_then(Value::as_str) != Some(LOD_PACKAGE_SCHEMA) {
        issues.push("schema-mismatch".into());
    }
    if sidecar.get("version").and_then(Value::as_u64) != Some(LOD_PACKAGE_VERSION as u64) {
        issues.push("version-mismatch".into());
    }
    let source = sidecar.get("source");
    if source.and_then(|s| s.get("version")).and_then(Value::as_u64) != Some(5) {
        issues.push("source-version".into());
    }
    if source.and_then(|s| s.get("boneCount")).and_then(Value::as_u64) != Some(52) {
        issues.push("bone-count".into());
    }
    if let Some(source) = source {
        let _ = parse_matrix16(
            source.get("bindMatrix").unwrap_or(&Value::Null),
            "bind-matrix",
            &mut issues,
        );
        let _ = parse_matrix16(
            source
                .get("bindMatrixInverse")
                .unwrap_or(&Value::Null),
            "bind-matrix-inverse",
            &mut issues,
        );
        let _ = parse_stream_map(
            source.get("streams").unwrap_or(&Value::Null),
            &mut issues,
            "source",
        );
    } else {
        issues.push("source-version".into());
        issues.push("bone-count".into());
        issues.push("bind-matrix".into());
        issues.push("bind-matrix-inverse".into());
        issues.push("source-streams".into());
    }

    let levels = sidecar.get("levels");
    if levels.and_then(|l| l.get("full")).is_none() {
        issues.push("full-level-required".into());
    }
    for id in OPTIONAL_LOD_LEVELS {
        if let Some(level) = levels.and_then(|l| l.get(id)) {
            let _ = parse_stream_map(
                level.get("streams").unwrap_or(&Value::Null),
                &mut issues,
                id,
            );
        }
    }

    let sel = sidecar.get("selection");
    if sel.and_then(|s| s.get("metric")).and_then(Value::as_str) != Some("projected-pixel-size")
    {
        issues.push("selection-metric".into());
    }
    let enter_medium = sel.and_then(|s| s.get("enterMediumPx")).and_then(Value::as_f64);
    let exit_medium = sel.and_then(|s| s.get("exitMediumPx")).and_then(Value::as_f64);
    let enter_distant = sel.and_then(|s| s.get("enterDistantPx")).and_then(Value::as_f64);
    let exit_distant = sel.and_then(|s| s.get("exitDistantPx")).and_then(Value::as_f64);
    for (key, value) in [
        ("enterMediumPx", enter_medium),
        ("exitMediumPx", exit_medium),
        ("enterDistantPx", enter_distant),
        ("exitDistantPx", exit_distant),
    ] {
        if value.filter(|v| v.is_finite() && *v > 0.0).is_none() {
            issues.push(format!("selection-{key}"));
        }
    }
    if let (Some(em), Some(ed)) = (enter_medium, enter_distant) {
        if !(em > ed) {
            issues.push("selection-enter-order".into());
        }
    }
    if let (Some(xm), Some(em)) = (exit_medium, enter_medium) {
        if !(xm > em) {
            issues.push("selection-medium-hysteresis".into());
        }
    }
    if let (Some(xd), Some(ed)) = (exit_distant, enter_distant) {
        if !(xd > ed) {
            issues.push("selection-distant-hysteresis".into());
        }
    }
    if let (Some(xm), Some(xd)) = (exit_medium, exit_distant) {
        if !(xm > xd) {
            issues.push("selection-exit-order".into());
        }
    }
    if sel.and_then(|s| s.get("fallback")).and_then(Value::as_str) != Some("ready-full") {
        issues.push("selection-fallback".into());
    }

    if let Some(expect) = expect_streams {
        if let Some(source_expect) = expect.get("source") {
            if let Some(actual) = source
                .and_then(|s| s.get("streams"))
                .and_then(|v| parse_stream_map(v, &mut Vec::new(), "source"))
            {
                if !same_stream_map(&actual, source_expect) {
                    issues.push("source-hash-mismatch".into());
                }
            }
        }
        for id in OPTIONAL_LOD_LEVELS {
            if let Some(level_expect) = expect.get(id) {
                if let Some(actual) = levels
                    .and_then(|l| l.get(id))
                    .and_then(|lv| lv.get("streams"))
                    .and_then(|v| parse_stream_map(v, &mut Vec::new(), id))
                {
                    if !same_stream_map(&actual, level_expect) {
                        issues.push(format!("{id}-hash-mismatch"));
                    }
                }
            }
        }
    }

    (issues.is_empty(), issues)
}

/// Exact bind identity vs host baked-v5 Character (f32 bits after JSON→f32).
pub fn validate_bind_identity(sidecar: &Value, expected: &BindIdentity) -> Result<(), Vec<String>> {
    let mut issues = Vec::new();
    let Some(source) = sidecar.get("source") else {
        return Err(vec!["source-missing".into()]);
    };
    if source.get("version").and_then(Value::as_u64) != Some(expected.version as u64) {
        issues.push("bind-version".into());
    }
    if source.get("boneCount").and_then(Value::as_u64) != Some(expected.bone_count as u64) {
        issues.push("bind-bone-count".into());
    }
    if let Some(mode) = expected.bind_mode.as_deref() {
        if source.get("bindMode").and_then(Value::as_str) != Some(mode) {
            issues.push("bind-mode".into());
        }
    }
    if let Some(matrix) = parse_matrix16(
        source.get("bindMatrix").unwrap_or(&Value::Null),
        "bind-matrix",
        &mut issues,
    ) {
        if matrix != expected.bind_matrix {
            issues.push("bind-matrix-mismatch".into());
        }
    }
    if let Some(matrix) = parse_matrix16(
        source
            .get("bindMatrixInverse")
            .unwrap_or(&Value::Null),
        "bind-matrix-inverse",
        &mut issues,
    ) {
        if matrix != expected.bind_matrix_inverse {
            issues.push("bind-matrix-inverse-mismatch".into());
        }
    }
    if let Some(vc) = expected.vertex_count {
        if source.get("vertexCount").and_then(Value::as_u64) != Some(vc as u64) {
            issues.push("bind-vertex-count".into());
        }
    }
    if let Some(tc) = expected.triangle_count {
        if source.get("triangleCount").and_then(Value::as_u64) != Some(tc as u64) {
            issues.push("bind-triangle-count".into());
        }
    }
    if issues.is_empty() {
        Ok(())
    } else {
        Err(issues)
    }
}

pub fn bind_identity_from_character(character: &crate::character::Character) -> BindIdentity {
    let mesh = &character.asset.mesh;
    BindIdentity {
        version: character.asset.version,
        bone_count: character.asset.skeleton.len(),
        bind_mode: Some(mesh.bind_mode.clone()),
        bind_matrix: mesh.bind_matrix,
        bind_matrix_inverse: mesh.bind_matrix_inverse,
        vertex_count: mesh.attributes.get("position").map(|a| a.count),
        triangle_count: Some(mesh.indices.count / 3),
    }
}

pub fn decode_lod_package_sidecar(
    raw: &[u8],
    expect_streams: Option<&BTreeMap<String, BTreeMap<String, StreamHash>>>,
) -> (bool, Vec<String>, Option<Value>) {
    let text = match std::str::from_utf8(raw) {
        Ok(t) => t,
        Err(_) => return (false, vec!["sidecar-json".into()], None),
    };
    let sidecar: Value = match serde_json::from_str(text) {
        Ok(v) => v,
        Err(_) => return (false, vec!["sidecar-json".into()], None),
    };
    let (ok, issues) = validate_lod_package_sidecar(&sidecar, expect_streams);
    if ok {
        (true, issues, Some(sidecar))
    } else {
        (false, issues, None)
    }
}

pub fn verify_stream_buffer(buf: &[u8], expected: &StreamHash, label: &str) -> Result<(), String> {
    if buf.len() != expected.bytes {
        return Err(format!("{label}-size-mismatch"));
    }
    let digest = sha256_hex(buf);
    if digest != expected.sha256 {
        return Err(format!("{label}-hash-mismatch"));
    }
    Ok(())
}

fn safe_child(dir: &Path, name: &str) -> Result<std::path::PathBuf, String> {
    if Path::new(name)
        .components()
        .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("invalid-path-{name}"));
    }
    Ok(dir.join(name))
}

fn read_capped(path: &Path, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(path).map_err(|_| format!("{label}-fetch"))?;
    if meta.len() > max_bytes as u64 {
        return Err(format!("{label}-budget"));
    }
    let bytes = fs::read(path).map_err(|_| format!("{label}-fetch"))?;
    if bytes.len() > max_bytes {
        return Err(format!("{label}-budget"));
    }
    Ok(bytes)
}

/// One bounded content read of a regular (non-symlink) leaf. Length is taken
/// from the returned bytes; callers compare against inventory/sidecar.
fn read_regular_leaf_capped(path: &Path, max_bytes: usize, label: &str) -> Result<Vec<u8>, String> {
    let meta = fs::symlink_metadata(path).map_err(|_| format!("{label}-fetch"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(format!("missing-or-irregular:{label}"));
    }
    if meta.len() > max_bytes as u64 {
        return Err(format!("{label}-budget"));
    }
    let bytes = fs::read(path).map_err(|_| format!("{label}-fetch"))?;
    if bytes.len() > max_bytes {
        return Err(format!("{label}-budget"));
    }
    Ok(bytes)
}

/// Resolver seam for ordinary packaged leaves (sidecar + 12 streams).
/// Counts content reads so admission can regress to one read per leaf.
pub trait LodPackageLeafResolver {
    fn read_package_leaf(
        &mut self,
        inventory_id: &str,
        path: &Path,
        max_bytes: usize,
    ) -> Result<Vec<u8>, String>;
    fn package_leaf_reads(&self) -> usize;
}

#[derive(Default, Debug)]
pub struct FsLodPackageLeafResolver {
    reads: usize,
}

impl LodPackageLeafResolver for FsLodPackageLeafResolver {
    fn read_package_leaf(
        &mut self,
        inventory_id: &str,
        path: &Path,
        max_bytes: usize,
    ) -> Result<Vec<u8>, String> {
        self.reads = self.reads.saturating_add(1);
        read_regular_leaf_capped(path, max_bytes, inventory_id)
    }

    fn package_leaf_reads(&self) -> usize {
        self.reads
    }
}

#[derive(Clone, Debug)]
struct VerifiedPackageLeaf {
    bytes: Vec<u8>,
    sha256: String,
}

/// Optional package directory load. Caller supplies path (no hardcoded QA roots).
/// Bind mismatch or sidecar failure → full-only. Per-level stream mismatch
/// rejects only that level.
pub fn load_optional_lod_package_dir(
    package_dir: &Path,
    bind: Option<&BindIdentity>,
    load_streams: bool,
    max_sidecar_bytes: usize,
    max_stream_bytes: usize,
    expect_streams: Option<&BTreeMap<String, BTreeMap<String, StreamHash>>>,
) -> LodPackageAdmission {
    if max_sidecar_bytes == 0 || max_stream_bytes == 0 {
        return fail_result(vec!["positive budgets required".into()]);
    }
    let sidecar_path = match safe_child(package_dir, LOD_SIDECAR_FILENAME) {
        Ok(p) => p,
        Err(e) => return fail_result(vec![e]),
    };
    let sidecar_bytes = match read_capped(&sidecar_path, max_sidecar_bytes, "sidecar") {
        Ok(b) => b,
        Err(e) => return fail_result(vec![e]),
    };
    let (ok, issues, sidecar) = decode_lod_package_sidecar(&sidecar_bytes, expect_streams);
    if !ok {
        return fail_result(if issues.is_empty() {
            vec!["sidecar-invalid".into()]
        } else {
            issues
        });
    }
    let sidecar = sidecar.expect("ok decode yields sidecar");
    if let Some(expected) = bind {
        if let Err(bind_issues) = validate_bind_identity(&sidecar, expected) {
            return fail_result(bind_issues);
        }
    }

    let mut readiness = LodReadiness::full_only();
    let mut loaded = BTreeMap::new();
    if load_streams {
        for level_id in OPTIONAL_LOD_LEVELS {
            let Some(level_meta) = sidecar
                .get("levels")
                .and_then(|l| l.get(level_id))
                .and_then(|lv| lv.get("streams"))
            else {
                continue;
            };
            let Some(expected_map) = parse_stream_map(level_meta, &mut Vec::new(), level_id) else {
                continue;
            };
            let mut streams = BTreeMap::new();
            let mut level_ok = true;
            let mut level_issues = Vec::new();
            for key in STREAM_KEYS {
                let expected = &expected_map[key];
                if expected.bytes > max_stream_bytes {
                    level_ok = false;
                    level_issues.push(format!("{level_id}-{key}-budget"));
                    break;
                }
                let stream_cap = expected.bytes.min(max_stream_bytes);
                let path = match safe_child(package_dir, level_id)
                    .and_then(|d| safe_child(&d, &format!("{key}.bin")))
                {
                    Ok(p) => p,
                    Err(e) => {
                        level_ok = false;
                        level_issues.push(e);
                        break;
                    }
                };
                let bytes = match read_capped(&path, stream_cap, &format!("{level_id}-{key}")) {
                    Ok(b) => b,
                    Err(e) => {
                        level_ok = false;
                        level_issues.push(e);
                        break;
                    }
                };
                if let Err(e) = verify_stream_buffer(&bytes, expected, &format!("{level_id}-{key}")) {
                    level_ok = false;
                    level_issues.push(e);
                    break;
                }
                streams.insert(key.to_string(), bytes);
            }
            if level_ok {
                match level_id {
                    "medium" => readiness.medium = true,
                    "distant" => readiness.distant = true,
                    _ => {}
                }
                loaded.insert(level_id.to_string(), LodLevelStreams { streams });
            } else if !level_issues.is_empty() {
                // Reject level; keep full. Continue other levels independently.
                let _ = level_issues;
            }
        }
    } else {
        for level_id in OPTIONAL_LOD_LEVELS {
            if sidecar
                .get("levels")
                .and_then(|l| l.get(level_id))
                .and_then(|lv| lv.get("streams"))
                .is_some()
            {
                match level_id {
                    "medium" => readiness.medium = true,
                    "distant" => readiness.distant = true,
                    _ => {}
                }
            }
        }
    }

    let ready = readiness.medium || readiness.distant;
    LodPackageAdmission {
        ok: true,
        ready,
        readiness,
        sidecar: Some(sidecar),
        levels: loaded,
        issues: Vec::new(),
        claim: CLAIM,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LodLevelId {
    Full,
    Medium,
    Distant,
}

impl LodLevelId {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Full => "full",
            Self::Medium => "medium",
            Self::Distant => "distant",
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct SelectionThresholds {
    pub enter_medium_px: f64,
    pub exit_medium_px: f64,
    pub enter_distant_px: f64,
    pub exit_distant_px: f64,
}

impl Default for SelectionThresholds {
    fn default() -> Self {
        Self {
            enter_medium_px: 280.0,
            exit_medium_px: 320.0,
            enter_distant_px: 120.0,
            exit_distant_px: 150.0,
        }
    }
}

/// Hysteresis pick then ready/full fallback (upgrade detail when not ready).
pub fn select_character_lod(
    projected_pixel_size: f64,
    previous: Option<LodLevelId>,
    readiness: &LodReadiness,
    thresholds: SelectionThresholds,
) -> (LodLevelId, LodLevelId, bool) {
    assert!(
        projected_pixel_size.is_finite() && projected_pixel_size >= 0.0,
        "projectedPixelSize must be finite and >= 0"
    );
    let desired = {
        let px = projected_pixel_size;
        let t = thresholds;
        match previous {
            None | Some(LodLevelId::Full) => {
                if px < t.enter_distant_px {
                    LodLevelId::Distant
                } else if px < t.enter_medium_px {
                    LodLevelId::Medium
                } else {
                    LodLevelId::Full
                }
            }
            Some(LodLevelId::Medium) => {
                if px >= t.exit_medium_px {
                    LodLevelId::Full
                } else if px < t.enter_distant_px {
                    LodLevelId::Distant
                } else {
                    LodLevelId::Medium
                }
            }
            Some(LodLevelId::Distant) => {
                if px >= t.exit_medium_px {
                    LodLevelId::Full
                } else if px >= t.exit_distant_px {
                    LodLevelId::Medium
                } else {
                    LodLevelId::Distant
                }
            }
        }
    };
    let ladder = [LodLevelId::Distant, LodLevelId::Medium, LodLevelId::Full];
    let start = ladder.iter().position(|l| *l == desired).unwrap_or(0);
    for level in &ladder[start..] {
        let ready = match level {
            LodLevelId::Full => readiness.full,
            LodLevelId::Medium => readiness.medium,
            LodLevelId::Distant => readiness.distant,
        };
        if ready {
            return (*level, desired, *level != desired);
        }
    }
    (LodLevelId::Full, desired, true)
}

/// Web `SELECTION_THRESHOLDS` projected-height defaults (px).
pub const WEB_ENTER_MEDIUM_PX: f64 = 280.0;
pub const WEB_EXIT_MEDIUM_PX: f64 = 320.0;
pub const WEB_ENTER_DISTANT_PX: f64 = 120.0;
pub const WEB_EXIT_DISTANT_PX: f64 = 150.0;

/// Proven cooked level counts (same as web `LEVEL_COUNTS`).
pub const FULL_VERTEX_COUNT: usize = 65691;
pub const FULL_TRIANGLE_COUNT: usize = 94800;
pub const FULL_INDEX_COUNT: usize = 284400;
pub const MEDIUM_VERTEX_COUNT: usize = 21004;
pub const MEDIUM_TRIANGLE_COUNT: usize = 24000;
pub const MEDIUM_INDEX_COUNT: usize = 72000;
pub const DISTANT_VERTEX_COUNT: usize = 8810;
pub const DISTANT_TRIANGLE_COUNT: usize = 8000;
pub const DISTANT_INDEX_COUNT: usize = 24000;

/// Diagnostic local opt-in: `AIR_CHARACTER_RASTER_LOD=1` and absolute
/// `AIR_CHARACTER_LOD_PACKAGE_DIR`. Separate from ordinary packaged admission.
pub fn diagnostic_raster_lod_opt_in() -> bool {
    matches!(std::env::var_os("AIR_CHARACTER_RASTER_LOD"), Some(v) if v == "1")
        && std::env::var_os("AIR_CHARACTER_LOD_PACKAGE_DIR")
            .map(|p| Path::new(&p).is_absolute())
            .unwrap_or(false)
}

pub fn diagnostic_lod_package_dir() -> Option<PathBuf> {
    let path = std::env::var_os("AIR_CHARACTER_LOD_PACKAGE_DIR")?;
    let path = PathBuf::from(path);
    path.is_absolute().then_some(path)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OrdinaryPackagedLodInspect {
    pub admitted: bool,
    pub mode: &'static str,
    pub present: bool,
    pub package_rel: &'static str,
    pub package_dir: Option<PathBuf>,
    pub issues: Vec<String>,
}

fn ordinary_off(issues: Vec<String>, present: bool) -> OrdinaryPackagedLodInspect {
    OrdinaryPackagedLodInspect {
        admitted: false,
        mode: "off",
        present,
        package_rel: CHARACTER_LOD_ARTIFACT_REL,
        package_dir: None,
        issues,
    }
}

fn portable_manifest_component(part: &str) -> bool {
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

fn is_safe_asset_inventory_id(id: &str) -> bool {
    if id.is_empty()
        || !id.starts_with("assets/")
        || id.contains(['\\', ':', '<', '>', '"', '|', '?', '*'])
        || id.chars().any(char::is_control)
        || id.split('/').any(|p| !portable_manifest_component(p))
        || Path::new(id)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return false;
    }
    true
}

#[derive(Clone, Debug)]
struct InventoryEntry {
    bytes: u64,
    sha256: String,
}

/// Parse installed `air-runtime/manifest.json` inventory (schemaVersion 1).
fn parse_air_runtime_inventory(
    bytes: &[u8],
) -> Result<BTreeMap<String, InventoryEntry>, Vec<String>> {
    if bytes.len() > AIR_RUNTIME_MANIFEST_MAX_BYTES {
        return Err(vec!["manifest-budget".into()]);
    }
    let value: Value = match serde_json::from_slice(bytes) {
        Ok(v) => v,
        Err(_) => return Err(vec!["manifest-json".into()]),
    };
    if value.get("schemaVersion").and_then(Value::as_u64)
        != Some(AIR_RUNTIME_MANIFEST_SCHEMA_VERSION as u64)
    {
        return Err(vec!["manifest-schema".into()]);
    }
    let Some(files) = value.get("files").and_then(Value::as_array) else {
        return Err(vec!["manifest-files".into()]);
    };
    if files.is_empty() || files.len() > 2048 {
        return Err(vec!["manifest-files".into()]);
    }
    let mut out = BTreeMap::new();
    let mut names = BTreeSet::new();
    for entry in files {
        let path = entry.get("path").and_then(Value::as_str).unwrap_or("");
        let bytes = entry.get("bytes").and_then(Value::as_u64);
        let sha = entry.get("sha256").and_then(Value::as_str).unwrap_or("");
        if !is_safe_asset_inventory_id(path)
            || bytes.is_none()
            || !canonical_sha256(sha)
        {
            return Err(vec![format!("manifest-entry:{path}")]);
        }
        let bytes = bytes.unwrap();
        if !names.insert(path.to_ascii_lowercase()) {
            return Err(vec![format!("manifest-duplicate:{path}")]);
        }
        out.insert(
            path.to_string(),
            InventoryEntry {
                bytes,
                sha256: sha.to_string(),
            },
        );
    }
    Ok(out)
}

/// Parse installed inventory and decide whether LOD ids are present/complete.
/// Performs **no** package-leaf reads (sidecar/streams). Manifest-only.
fn ordinary_lod_inventory_presence(
    asset_root: &Path,
) -> Result<(BTreeMap<String, InventoryEntry>, Vec<String>), OrdinaryPackagedLodInspect> {
    if !asset_root.is_absolute() {
        return Err(ordinary_off(vec!["asset-root-not-absolute".into()], false));
    }
    let manifest_path = asset_root.join(AIR_RUNTIME_MANIFEST_FILENAME);
    let manifest_bytes = match fs::read(&manifest_path) {
        Ok(b) => b,
        Err(_) => return Err(ordinary_off(Vec::new(), false)),
    };
    let inventory = match parse_air_runtime_inventory(&manifest_bytes) {
        Ok(m) => m,
        Err(issues) => return Err(ordinary_off(issues, false)),
    };

    let expected_ids = character_lod_runtime_inventory_ids();
    let mut present_count = 0usize;
    for id in &expected_ids {
        if inventory.contains_key(id) {
            present_count += 1;
        }
    }
    if present_count == 0 {
        // Explicitly absent from installed inventory — do not probe package dir.
        return Err(ordinary_off(Vec::new(), false));
    }
    if present_count != expected_ids.len() {
        return Err(ordinary_off(
            vec![format!(
                "lod-inventory-incomplete:{present_count}/{}",
                expected_ids.len()
            )],
            true,
        ));
    }
    Ok((inventory, expected_ids))
}

/// One bounded owner/read per package leaf; digest matches installed inventory
/// size/SHA. Sidecar stream agreement uses these same digests in admission.
/// Missing/incomplete inventory → no package-leaf reads.
fn resolve_ordinary_packaged_leaves(
    asset_root: &Path,
    max_sidecar_bytes: usize,
    max_stream_bytes: usize,
    resolver: &mut dyn LodPackageLeafResolver,
) -> Result<(OrdinaryPackagedLodInspect, BTreeMap<String, VerifiedPackageLeaf>), OrdinaryPackagedLodInspect>
{
    if max_sidecar_bytes == 0 || max_stream_bytes == 0 {
        return Err(ordinary_off(vec!["positive budgets required".into()], false));
    }
    let (inventory, expected_ids) = ordinary_lod_inventory_presence(asset_root)?;

    let mut leaves = BTreeMap::new();
    let mut issues = Vec::new();
    for id in &expected_ids {
        let entry = &inventory[id];
        let budget = if id.ends_with(LOD_SIDECAR_FILENAME) {
            max_sidecar_bytes
        } else {
            max_stream_bytes
        };
        if entry.bytes == 0 || entry.bytes as usize > budget {
            issues.push(format!("budget:{id}"));
            continue;
        }
        let path = asset_root.join(id);
        let bytes = match resolver.read_package_leaf(id, &path, entry.bytes as usize) {
            Ok(b) => b,
            Err(e) => {
                issues.push(e);
                continue;
            }
        };
        if bytes.len() as u64 != entry.bytes {
            issues.push(format!("size-mismatch:{id}"));
            continue;
        }
        let digest = sha256_hex(&bytes);
        if digest != entry.sha256 {
            issues.push(format!("hash-mismatch:{id}"));
            continue;
        }
        leaves.insert(
            id.clone(),
            VerifiedPackageLeaf {
                bytes,
                sha256: digest,
            },
        );
    }
    if !issues.is_empty() || leaves.len() != expected_ids.len() {
        return Err(ordinary_off(issues, true));
    }

    let inspect = OrdinaryPackagedLodInspect {
        admitted: true,
        mode: "ordinary-packaged",
        present: true,
        package_rel: CHARACTER_LOD_ARTIFACT_REL,
        package_dir: Some(asset_root.join(CHARACTER_LOD_ARTIFACT_REL)),
        issues: Vec::new(),
    };
    Ok((inspect, leaves))
}

/// Build admission from already-verified leaf bytes (no further filesystem reads).
fn admission_from_verified_ordinary_leaves(
    mut leaves: BTreeMap<String, VerifiedPackageLeaf>,
    bind: Option<&BindIdentity>,
) -> LodPackageAdmission {
    let sidecar_id = format!("{CHARACTER_LOD_ARTIFACT_REL}/{LOD_SIDECAR_FILENAME}");
    let Some(sidecar_leaf) = leaves.remove(&sidecar_id) else {
        return fail_result(vec!["ordinary-packaged-absent".into()]);
    };
    let (ok, issues, sidecar) = decode_lod_package_sidecar(&sidecar_leaf.bytes, None);
    if !ok {
        return fail_result(if issues.is_empty() {
            vec!["sidecar-invalid".into()]
        } else {
            issues
        });
    }
    let sidecar = sidecar.expect("ok decode yields sidecar");
    if let Some(expected) = bind {
        if let Err(bind_issues) = validate_bind_identity(&sidecar, expected) {
            return fail_result(bind_issues);
        }
    }

    let mut readiness = LodReadiness::full_only();
    let mut loaded = BTreeMap::new();
    for level_id in OPTIONAL_LOD_LEVELS {
        let Some(level_meta) = sidecar
            .get("levels")
            .and_then(|l| l.get(level_id))
            .and_then(|lv| lv.get("streams"))
        else {
            continue;
        };
        let Some(expected_map) = parse_stream_map(level_meta, &mut Vec::new(), level_id) else {
            continue;
        };
        let mut streams = BTreeMap::new();
        let mut level_ok = true;
        for key in STREAM_KEYS {
            let expected = &expected_map[key];
            let leaf_id = format!("{CHARACTER_LOD_ARTIFACT_REL}/{level_id}/{key}.bin");
            let Some(leaf) = leaves.remove(&leaf_id) else {
                level_ok = false;
                break;
            };
            // Same bytes/digest already matched inventory; require sidecar agreement.
            if leaf.bytes.len() != expected.bytes || leaf.sha256 != expected.sha256 {
                level_ok = false;
                break;
            }
            streams.insert(key.to_string(), leaf.bytes);
        }
        if level_ok {
            match level_id {
                "medium" => readiness.medium = true,
                "distant" => readiness.distant = true,
                _ => {}
            }
            loaded.insert(level_id.to_string(), LodLevelStreams { streams });
        }
    }

    let ready = readiness.medium || readiness.distant;
    if !ready {
        return fail_result(vec!["no-optional-levels".into()]);
    }
    LodPackageAdmission {
        ok: true,
        ready,
        readiness,
        sidecar: Some(sidecar),
        levels: loaded,
        issues: Vec::new(),
        claim: CLAIM,
    }
}

/// Inspect ordinary packaged LOD against the validated installed inventory.
///
/// Containment rules:
/// - Requires `manifest.json` beside `assets/` (installed air-runtime root).
/// - No LOD inventory ids → `off` with **no** package directory reads.
/// - Partial / corrupt inventory or hash drift → `off` (fail closed).
/// - Never follows arbitrary absolute env paths (diagnostic stays separate).
/// - One content read per present leaf (no second inspect/load pass).
pub fn inspect_ordinary_packaged_lod_inventory(
    asset_root: &Path,
) -> OrdinaryPackagedLodInspect {
    let mut resolver = FsLodPackageLeafResolver::default();
    match resolve_ordinary_packaged_leaves(
        asset_root,
        DEFAULT_MAX_SIDECAR_BYTES,
        DEFAULT_MAX_STREAM_BYTES,
        &mut resolver,
    ) {
        Ok((inspect, _)) => inspect,
        Err(off) => off,
    }
}

/// Load ordinary packaged LOD with one bounded owner/read per leaf.
/// Missing inventory → full-only without package reads. Corrupt → full-only.
/// Decodes only bytes whose size/SHA already matched inventory (+ sidecar).
pub fn load_ordinary_packaged_lod_from_inventory(
    asset_root: &Path,
    bind: Option<&BindIdentity>,
    max_sidecar_bytes: usize,
    max_stream_bytes: usize,
) -> LodPackageAdmission {
    let mut resolver = FsLodPackageLeafResolver::default();
    load_ordinary_packaged_lod_with_resolver(
        asset_root,
        bind,
        max_sidecar_bytes,
        max_stream_bytes,
        &mut resolver,
    )
}

/// Resolver-seam entry for ordinary packaged admission (read-count tests).
pub fn load_ordinary_packaged_lod_with_resolver(
    asset_root: &Path,
    bind: Option<&BindIdentity>,
    max_sidecar_bytes: usize,
    max_stream_bytes: usize,
    resolver: &mut dyn LodPackageLeafResolver,
) -> LodPackageAdmission {
    match resolve_ordinary_packaged_leaves(
        asset_root,
        max_sidecar_bytes,
        max_stream_bytes,
        resolver,
    ) {
        Ok((_inspect, leaves)) => admission_from_verified_ordinary_leaves(leaves, bind),
        Err(off) => fail_result(if off.issues.is_empty() {
            vec!["ordinary-packaged-absent".into()]
        } else {
            off.issues
        }),
    }
}

/// Same screen-height metric as web `estimateProjectedCharacterHeightPx`.
pub fn estimate_projected_character_height_px(
    height_m: f64,
    dist_m: f64,
    fov_deg: f64,
    render_height: f64,
) -> Result<f64, String> {
    if !height_m.is_finite() || height_m < 0.0 {
        return Err("heightM must be finite >= 0".into());
    }
    if !dist_m.is_finite() || dist_m < 0.0 {
        return Err("distM must be finite >= 0".into());
    }
    if !fov_deg.is_finite() || fov_deg <= 0.0 {
        return Err("fovDeg must be finite > 0".into());
    }
    if !render_height.is_finite() || render_height <= 0.0 {
        return Err("renderHeight must be finite > 0".into());
    }
    let angular = height_m / dist_m.max(0.05);
    let pixels = angular / (2.0 * (fov_deg.max(1.0) * std::f64::consts::PI / 360.0).tan())
        * render_height;
    Ok(pixels.max(0.0))
}

#[derive(Clone, Debug)]
pub struct LodBindStreams {
    pub vertex_count: usize,
    pub triangle_count: usize,
    pub index_count: usize,
    pub positions: Vec<f32>,
    pub normals: Vec<f32>,
    pub uvs: Vec<f32>,
    pub skin_indices: Vec<f32>,
    pub skin_weights: Vec<f32>,
    pub indices: Vec<u32>,
}

impl LodBindStreams {
    pub fn counts_consistent(&self) -> bool {
        self.vertex_count > 0
            && self.triangle_count > 0
            && self.index_count == self.triangle_count * 3
            && self.positions.len() == self.vertex_count * 3
            && self.normals.len() == self.vertex_count * 3
            && self.uvs.len() == self.vertex_count * 2
            && self.skin_indices.len() == self.vertex_count * 4
            && self.skin_weights.len() == self.vertex_count * 4
            && self.indices.len() == self.index_count
            && self.indices.iter().all(|&i| (i as usize) < self.vertex_count)
    }
}

fn f32_slice_from_bytes(bytes: &[u8], label: &str) -> Result<Vec<f32>, String> {
    if bytes.len() % 4 != 0 {
        return Err(format!("{label}-align"));
    }
    let mut out = Vec::with_capacity(bytes.len() / 4);
    for chunk in bytes.chunks_exact(4) {
        let v = f32::from_le_bytes(chunk.try_into().unwrap());
        if !v.is_finite() {
            return Err(format!("{label}-nonfinite"));
        }
        out.push(v);
    }
    Ok(out)
}

fn u32_slice_from_bytes(bytes: &[u8], label: &str) -> Result<Vec<u32>, String> {
    if bytes.len() % 4 != 0 {
        return Err(format!("{label}-align"));
    }
    Ok(bytes
        .chunks_exact(4)
        .map(|c| u32::from_le_bytes(c.try_into().unwrap()))
        .collect())
}

/// Decode validated optional level bytes into bind-pose streams.
pub fn decode_lod_level_streams(
    streams: &BTreeMap<String, Vec<u8>>,
    expected_vertex_count: Option<usize>,
    expected_triangle_count: Option<usize>,
) -> Result<LodBindStreams, String> {
    for key in STREAM_KEYS {
        if !streams.contains_key(key) {
            return Err(format!("missing stream {key}"));
        }
    }
    let positions = f32_slice_from_bytes(&streams["position"], "position")?;
    let normals = f32_slice_from_bytes(&streams["normal"], "normal")?;
    let uvs = f32_slice_from_bytes(&streams["uv"], "uv")?;
    let skin_indices = f32_slice_from_bytes(&streams["skinIndex"], "skinIndex")?;
    let skin_weights = f32_slice_from_bytes(&streams["skinWeight"], "skinWeight")?;
    let indices = u32_slice_from_bytes(&streams["indices"], "indices")?;
    if positions.len() % 3 != 0 {
        return Err("position length".into());
    }
    let vertex_count = positions.len() / 3;
    if normals.len() != vertex_count * 3 {
        return Err("normal count".into());
    }
    if uvs.len() != vertex_count * 2 {
        return Err("uv count".into());
    }
    if skin_indices.len() != vertex_count * 4 {
        return Err("skinIndex count".into());
    }
    if skin_weights.len() != vertex_count * 4 {
        return Err("skinWeight count".into());
    }
    if indices.len() % 3 != 0 {
        return Err("indices not triangles".into());
    }
    let triangle_count = indices.len() / 3;
    if let Some(vc) = expected_vertex_count {
        if vertex_count != vc {
            return Err("vertexCount mismatch".into());
        }
    }
    if let Some(tc) = expected_triangle_count {
        if triangle_count != tc {
            return Err("triangleCount mismatch".into());
        }
    }
    if indices.iter().any(|&i| i as usize >= vertex_count) {
        return Err("index out of range".into());
    }
    let decoded = LodBindStreams {
        vertex_count,
        triangle_count,
        index_count: indices.len(),
        positions,
        normals,
        uvs,
        skin_indices,
        skin_weights,
        indices,
    };
    if !decoded.counts_consistent() {
        return Err("vertex-index-count-mismatch".into());
    }
    Ok(decoded)
}

#[derive(Clone, Debug)]
pub struct RasterLodStatus {
    pub enabled: bool,
    pub selected: LodLevelId,
    pub uploaded: LodLevelId,
    pub desired: LodLevelId,
    pub fallback: bool,
    pub mesh_upload_dirty: bool,
    pub vertex_count: usize,
    pub index_count: usize,
    pub triangle_count: usize,
    pub shadow_consumer: &'static str,
    pub optical_consumer: &'static str,
}

#[derive(Debug)]
pub struct NativeRasterLodState {
    readiness: LodReadiness,
    levels: BTreeMap<String, LodBindStreams>,
    previous: Option<LodLevelId>,
    selected: LodLevelId,
    uploaded: LodLevelId,
    mesh_upload_dirty: bool,
    desired: LodLevelId,
    fallback: bool,
    full_vertex_count: usize,
    full_index_count: usize,
    full_triangle_count: usize,
}

impl NativeRasterLodState {
    pub fn from_admission(
        admission: &LodPackageAdmission,
        full_vertex_count: usize,
        full_index_count: usize,
    ) -> Result<Self, Vec<String>> {
        if !admission.ok {
            return Err(if admission.issues.is_empty() {
                vec!["package-missing".into()]
            } else {
                admission.issues.clone()
            });
        }
        let sidecar = admission
            .sidecar
            .as_ref()
            .ok_or_else(|| vec!["package-missing".into()])?;
        let mut levels = BTreeMap::new();
        let mut readiness = LodReadiness::full_only();
        let mut issues = Vec::new();
        for id in OPTIONAL_LOD_LEVELS {
            let Some(entry) = admission.levels.get(id) else {
                continue;
            };
            let expected_vc = sidecar
                .pointer(&format!("/levels/{id}/vertexCount"))
                .and_then(Value::as_u64)
                .map(|v| v as usize)
                .or(Some(match id {
                    "medium" => MEDIUM_VERTEX_COUNT,
                    "distant" => DISTANT_VERTEX_COUNT,
                    _ => 0,
                }));
            let expected_tc = sidecar
                .pointer(&format!("/levels/{id}/achievedTriangles"))
                .and_then(Value::as_u64)
                .map(|v| v as usize)
                .or(Some(match id {
                    "medium" => MEDIUM_TRIANGLE_COUNT,
                    "distant" => DISTANT_TRIANGLE_COUNT,
                    _ => 0,
                }));
            match decode_lod_level_streams(&entry.streams, expected_vc, expected_tc) {
                Ok(decoded) => {
                    match id {
                        "medium" => readiness.medium = true,
                        "distant" => readiness.distant = true,
                        _ => {}
                    }
                    levels.insert(id.to_string(), decoded);
                }
                Err(e) => issues.push(format!("{id}:{e}")),
            }
        }
        if !readiness.medium && !readiness.distant {
            return Err(if issues.is_empty() {
                vec!["no-optional-levels".into()]
            } else {
                issues
            });
        }
        let full_triangle_count = full_index_count / 3;
        Ok(Self {
            readiness,
            levels,
            previous: None,
            selected: LodLevelId::Full,
            uploaded: LodLevelId::Full,
            mesh_upload_dirty: false,
            desired: LodLevelId::Full,
            fallback: false,
            full_vertex_count,
            full_index_count,
            full_triangle_count,
        })
    }

    pub fn readiness(&self) -> &LodReadiness {
        &self.readiness
    }

    pub fn selected(&self) -> LodLevelId {
        self.selected
    }

    pub fn uploaded(&self) -> LodLevelId {
        self.uploaded
    }

    pub fn mesh_upload_dirty(&self) -> bool {
        self.mesh_upload_dirty
    }

    pub fn level_streams(&self, id: LodLevelId) -> Option<&LodBindStreams> {
        match id {
            LodLevelId::Full => None,
            LodLevelId::Medium => self.levels.get("medium"),
            LodLevelId::Distant => self.levels.get("distant"),
        }
    }

    pub fn level_streams_mut(&mut self, id: LodLevelId) -> Option<&mut LodBindStreams> {
        match id {
            LodLevelId::Full => None,
            LodLevelId::Medium => self.levels.get_mut("medium"),
            LodLevelId::Distant => self.levels.get_mut("distant"),
        }
    }

    pub fn select(&mut self, projected_pixel_size: f64) -> RasterLodStatus {
        let (level, desired, fallback) = select_character_lod(
            projected_pixel_size,
            self.previous,
            &self.readiness,
            SelectionThresholds::default(),
        );
        self.desired = desired;
        self.fallback = fallback;
        self.previous = Some(level);
        self.selected = level;
        if self.uploaded != level {
            self.mesh_upload_dirty = true;
        }
        self.status()
    }

    pub fn mark_uploaded(&mut self, level: LodLevelId) {
        self.uploaded = level;
        self.mesh_upload_dirty = false;
    }

    pub fn status(&self) -> RasterLodStatus {
        let (vertex_count, index_count, triangle_count) = match self.selected {
            LodLevelId::Full => (
                self.full_vertex_count,
                self.full_index_count,
                self.full_triangle_count,
            ),
            other => self
                .level_streams(other)
                .map(|s| (s.vertex_count, s.index_count, s.triangle_count))
                .unwrap_or((
                    self.full_vertex_count,
                    self.full_index_count,
                    self.full_triangle_count,
                )),
        };
        RasterLodStatus {
            enabled: true,
            selected: self.selected,
            uploaded: self.uploaded,
            desired: self.desired,
            fallback: self.fallback,
            mesh_upload_dirty: self.mesh_upload_dirty,
            vertex_count,
            index_count,
            triangle_count,
            shadow_consumer: "full",
            optical_consumer: "full",
        }
    }
}

/// Skin LOD bind streams with the current Pose by temporarily swapping Character
/// attribute vectors (skeleton unchanged). Restores full mesh attributes after.
pub fn skin_lod_with_pose(
    pose: &crate::character::pose::Pose,
    character: &mut crate::character::Character,
    bind: &mut LodBindStreams,
    positions: &mut Vec<[f32; 3]>,
    normals: &mut Vec<[f32; 3]>,
) {
    std::mem::swap(&mut character.positions, &mut bind.positions);
    std::mem::swap(&mut character.normals, &mut bind.normals);
    std::mem::swap(&mut character.skin_indices, &mut bind.skin_indices);
    std::mem::swap(&mut character.skin_weights, &mut bind.skin_weights);
    pose.positions_and_normals(character, positions, normals);
    std::mem::swap(&mut character.positions, &mut bind.positions);
    std::mem::swap(&mut character.normals, &mut bind.normals);
    std::mem::swap(&mut character.skin_indices, &mut bind.skin_indices);
    std::mem::swap(&mut character.skin_weights, &mut bind.skin_weights);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn stream_map_from_payloads(payloads: &BTreeMap<&str, Vec<u8>>) -> BTreeMap<String, StreamHash> {
        let mut out = BTreeMap::new();
        for key in STREAM_KEYS {
            let buf = &payloads[key];
            out.insert(key.to_string(), hash_stream_bytes(buf));
        }
        out
    }

    fn fixture_sidecar(
        bind: &BindIdentity,
        source_streams: &BTreeMap<String, StreamHash>,
        medium: &BTreeMap<String, StreamHash>,
        distant: &BTreeMap<String, StreamHash>,
    ) -> Value {
        serde_json::json!({
            "schema": LOD_PACKAGE_SCHEMA,
            "version": LOD_PACKAGE_VERSION,
            "claim": "policy-data-only-no-renderer-activation",
            "source": {
                "dir": "assets/character/baked-v5",
                "version": bind.version,
                "bindMode": bind.bind_mode,
                "bindMatrix": bind.bind_matrix,
                "bindMatrixInverse": bind.bind_matrix_inverse,
                "boneCount": bind.bone_count,
                "vertexCount": bind.vertex_count,
                "triangleCount": bind.triangle_count,
                "streams": source_streams,
            },
            "levels": {
                "full": {
                    "id": "full",
                    "role": "canonical-source",
                    "triangleCount": bind.triangle_count,
                    "vertexCount": bind.vertex_count,
                    "streams": "source"
                },
                "medium": {
                    "id": "medium",
                    "requestedTriangles": 24000,
                    "achievedTriangles": 24,
                    "vertexCount": 12,
                    "streams": medium
                },
                "distant": {
                    "id": "distant",
                    "requestedTriangles": 8000,
                    "achievedTriangles": 8,
                    "vertexCount": 6,
                    "streams": distant
                }
            },
            "selection": {
                "metric": "projected-pixel-size",
                "enterMediumPx": 280,
                "exitMediumPx": 320,
                "enterDistantPx": 120,
                "exitDistantPx": 150,
                "hysteresis": true,
                "fallback": "ready-full"
            }
        })
    }

    fn sample_bind() -> BindIdentity {
        BindIdentity {
            version: 5,
            bone_count: 52,
            bind_mode: Some("attached".into()),
            bind_matrix: [
                1., 0., 0., 0., 0., 0., 1., 0., 0., -1., 0., 0., 0., 0., 0., 1.,
            ],
            bind_matrix_inverse: [
                1., 0., 0., 0., 0., 0., -1., 0., 0., 1., 0., 0., 0., 0., 0., 1.,
            ],
            vertex_count: Some(12),
            triangle_count: Some(4),
        }
    }

    fn payloads(label: &str) -> BTreeMap<&'static str, Vec<u8>> {
        let mut m = BTreeMap::new();
        for key in STREAM_KEYS {
            m.insert(key, format!("{label}:{key}:ok").into_bytes());
        }
        m
    }

    #[test]
    fn sidecar_and_bind_admit_matching_streams() {
        let bind = sample_bind();
        let medium_payloads = payloads("medium");
        let distant_payloads = payloads("distant");
        let source_payloads = payloads("source");
        let medium = stream_map_from_payloads(&medium_payloads);
        let distant = stream_map_from_payloads(&distant_payloads);
        let source = stream_map_from_payloads(&source_payloads);
        let sidecar = fixture_sidecar(&bind, &source, &medium, &distant);
        let (ok, issues) = validate_lod_package_sidecar(&sidecar, None);
        assert!(ok, "{issues:?}");
        validate_bind_identity(&sidecar, &bind).unwrap();

        let dir = std::env::temp_dir().join(format!(
            "air-lod-native-{}-{}",
            std::process::id(),
            sha256_hex(b"admit")
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("medium")).unwrap();
        fs::create_dir_all(dir.join("distant")).unwrap();
        fs::write(
            dir.join(LOD_SIDECAR_FILENAME),
            serde_json::to_vec(&sidecar).unwrap(),
        )
        .unwrap();
        for key in STREAM_KEYS {
            fs::write(dir.join("medium").join(format!("{key}.bin")), &medium_payloads[key])
                .unwrap();
            fs::write(
                dir.join("distant").join(format!("{key}.bin")),
                &distant_payloads[key],
            )
            .unwrap();
        }
        let admitted = load_optional_lod_package_dir(
            &dir,
            Some(&bind),
            true,
            DEFAULT_MAX_SIDECAR_BYTES,
            DEFAULT_MAX_STREAM_BYTES,
            None,
        );
        assert!(admitted.ok, "{:?}", admitted.issues);
        assert!(admitted.readiness.medium && admitted.readiness.distant);
        assert_eq!(admitted.levels["medium"].streams["position"], medium_payloads["position"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn bind_or_hash_mismatch_fails_to_full() {
        let bind = sample_bind();
        let medium_payloads = payloads("medium");
        let distant_payloads = payloads("distant");
        let source = stream_map_from_payloads(&payloads("source"));
        let medium = stream_map_from_payloads(&medium_payloads);
        let distant = stream_map_from_payloads(&distant_payloads);
        let mut sidecar = fixture_sidecar(&bind, &source, &medium, &distant);

        let mut wrong = bind.clone();
        wrong.bind_matrix[0] = 2.;
        assert!(validate_bind_identity(&sidecar, &wrong).is_err());

        let dir = std::env::temp_dir().join(format!(
            "air-lod-native-bad-{}-{}",
            std::process::id(),
            sha256_hex(b"bad")
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("medium")).unwrap();
        fs::create_dir_all(dir.join("distant")).unwrap();
        fs::write(
            dir.join(LOD_SIDECAR_FILENAME),
            serde_json::to_vec(&sidecar).unwrap(),
        )
        .unwrap();
        for key in STREAM_KEYS {
            let mut bytes = medium_payloads[key].clone();
            if key == "position" {
                bytes.push(b'x');
            }
            fs::write(dir.join("medium").join(format!("{key}.bin")), bytes).unwrap();
            fs::write(
                dir.join("distant").join(format!("{key}.bin")),
                &distant_payloads[key],
            )
            .unwrap();
        }
        let admitted = load_optional_lod_package_dir(
            &dir,
            Some(&bind),
            true,
            DEFAULT_MAX_SIDECAR_BYTES,
            DEFAULT_MAX_STREAM_BYTES,
            None,
        );
        assert!(admitted.ok);
        assert!(!admitted.readiness.medium);
        assert!(admitted.readiness.distant);
        assert!(admitted.readiness.full);

        sidecar["schema"] = Value::String("wrong".into());
        let mut f = fs::File::create(dir.join(LOD_SIDECAR_FILENAME)).unwrap();
        f.write_all(serde_json::to_vec(&sidecar).unwrap().as_slice())
            .unwrap();
        let rejected = load_optional_lod_package_dir(
            &dir,
            Some(&bind),
            true,
            DEFAULT_MAX_SIDECAR_BYTES,
            DEFAULT_MAX_STREAM_BYTES,
            None,
        );
        assert!(!rejected.ok);
        assert_eq!(rejected.readiness, LodReadiness::full_only());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn selection_falls_back_to_full_when_unready() {
        let readiness = LodReadiness::full_only();
        let (level, desired, fallback) =
            select_character_lod(50.0, None, &readiness, SelectionThresholds::default());
        assert_eq!(desired, LodLevelId::Distant);
        assert_eq!(level, LodLevelId::Full);
        assert!(fallback);
    }

    #[test]
    fn thresholds_match_web_projected_height_defaults() {
        let t = SelectionThresholds::default();
        assert_eq!(t.enter_medium_px, WEB_ENTER_MEDIUM_PX);
        assert_eq!(t.exit_medium_px, WEB_EXIT_MEDIUM_PX);
        assert_eq!(t.enter_distant_px, WEB_ENTER_DISTANT_PX);
        assert_eq!(t.exit_distant_px, WEB_EXIT_DISTANT_PX);
        assert!(!diagnostic_raster_lod_opt_in());
    }

    #[test]
    fn projected_height_and_hysteresis_match_web_ladder() {
        let px = estimate_projected_character_height_px(1.8, 12.0, 60.0, 720.0).unwrap();
        assert!(px.is_finite() && px > 0.0);
        let ready = LodReadiness {
            full: true,
            medium: true,
            distant: true,
        };
        let (d, _, _) = select_character_lod(50.0, None, &ready, SelectionThresholds::default());
        assert_eq!(d, LodLevelId::Distant);
        let (m, _, _) = select_character_lod(200.0, None, &ready, SelectionThresholds::default());
        assert_eq!(m, LodLevelId::Medium);
        let (f, _, _) = select_character_lod(400.0, None, &ready, SelectionThresholds::default());
        assert_eq!(f, LodLevelId::Full);
        let (stay, _, _) =
            select_character_lod(300.0, Some(LodLevelId::Medium), &ready, SelectionThresholds::default());
        assert_eq!(stay, LodLevelId::Medium);
        let (up, _, _) =
            select_character_lod(321.0, Some(LodLevelId::Medium), &ready, SelectionThresholds::default());
        assert_eq!(up, LodLevelId::Full);
    }

    #[test]
    fn decode_keeps_vertex_and_index_counts_together() {
        let mut streams = BTreeMap::new();
        let vc = 4usize;
        let tc = 2usize;
        let mut position = Vec::new();
        let mut normal = Vec::new();
        let mut uv = Vec::new();
        let mut skin_index = Vec::new();
        let mut skin_weight = Vec::new();
        for i in 0..vc {
            position.extend_from_slice(&[i as f32, 0., 0.]);
            normal.extend_from_slice(&[0., 1., 0.]);
            uv.extend_from_slice(&[0., 0.]);
            skin_index.extend_from_slice(&[0., 0., 0., 0.]);
            skin_weight.extend_from_slice(&[1., 0., 0., 0.]);
        }
        let indices: Vec<u32> = vec![0, 1, 2, 0, 2, 3];
        let pack = |v: &[f32]| {
            v.iter()
                .flat_map(|x| x.to_le_bytes())
                .collect::<Vec<u8>>()
        };
        streams.insert("position".into(), pack(&position));
        streams.insert("normal".into(), pack(&normal));
        streams.insert("uv".into(), pack(&uv));
        streams.insert("skinIndex".into(), pack(&skin_index));
        streams.insert("skinWeight".into(), pack(&skin_weight));
        streams.insert(
            "indices".into(),
            indices.iter().flat_map(|x| x.to_le_bytes()).collect(),
        );
        let decoded = decode_lod_level_streams(&streams, Some(vc), Some(tc)).unwrap();
        assert!(decoded.counts_consistent());
        assert_eq!(decoded.vertex_count, vc);
        assert_eq!(decoded.index_count, tc * 3);
        assert_eq!(decoded.triangle_count, tc);

        let mut admission_levels = BTreeMap::new();
        admission_levels.insert(
            "medium".into(),
            LodLevelStreams {
                streams: streams.clone(),
            },
        );
        let sidecar = serde_json::json!({
            "levels": {
                "medium": { "vertexCount": vc, "achievedTriangles": tc }
            }
        });
        let admission = LodPackageAdmission {
            ok: true,
            ready: true,
            readiness: LodReadiness {
                full: true,
                medium: true,
                distant: false,
            },
            sidecar: Some(sidecar),
            levels: admission_levels,
            issues: Vec::new(),
            claim: CLAIM,
        };
        let mut state =
            NativeRasterLodState::from_admission(&admission, FULL_VERTEX_COUNT, FULL_INDEX_COUNT)
                .unwrap();
        let status = state.select(200.0);
        assert_eq!(status.selected, LodLevelId::Medium);
        assert_eq!(status.vertex_count, vc);
        assert_eq!(status.index_count, tc * 3);
        assert_eq!(status.shadow_consumer, "full");
        assert_eq!(status.optical_consumer, "full");
        assert!(status.mesh_upload_dirty);
        state.mark_uploaded(LodLevelId::Medium);
        assert!(!state.mesh_upload_dirty());
    }

    fn write_air_runtime_with_lod(
        root: &Path,
        sidecar: &Value,
        medium_payloads: &BTreeMap<&str, Vec<u8>>,
        distant_payloads: &BTreeMap<&str, Vec<u8>>,
        tamper_medium_position: bool,
    ) {
        let pkg = root.join(CHARACTER_LOD_ARTIFACT_REL);
        fs::create_dir_all(pkg.join("medium")).unwrap();
        fs::create_dir_all(pkg.join("distant")).unwrap();
        let sidecar_bytes = serde_json::to_vec(sidecar).unwrap();
        fs::write(pkg.join(LOD_SIDECAR_FILENAME), &sidecar_bytes).unwrap();
        let mut files = vec![(
            format!("{CHARACTER_LOD_ARTIFACT_REL}/{LOD_SIDECAR_FILENAME}"),
            sidecar_bytes,
        )];
        for key in STREAM_KEYS {
            let mut medium = medium_payloads[key].clone();
            if tamper_medium_position && key == "position" {
                medium.push(b'x');
            }
            let distant = distant_payloads[key].clone();
            let m_rel = format!("{CHARACTER_LOD_ARTIFACT_REL}/medium/{key}.bin");
            let d_rel = format!("{CHARACTER_LOD_ARTIFACT_REL}/distant/{key}.bin");
            fs::write(root.join(&m_rel), &medium).unwrap();
            fs::write(root.join(&d_rel), &distant).unwrap();
            files.push((m_rel, medium));
            files.push((d_rel, distant));
        }
        // Anchor asset so inventory is non-empty beyond LOD when needed.
        let anchor = b"ok";
        let anchor_rel = "assets/character/baked-v5/manifest.json";
        fs::create_dir_all(root.join("assets/character/baked-v5")).unwrap();
        fs::write(root.join(anchor_rel), anchor).unwrap();
        files.push((anchor_rel.into(), anchor.to_vec()));

        let manifest = serde_json::json!({
            "schemaVersion": 1,
            "files": files.iter().map(|(path, bytes)| serde_json::json!({
                "path": path,
                "bytes": bytes.len(),
                "sha256": sha256_hex(bytes),
            })).collect::<Vec<_>>()
        });
        fs::write(
            root.join(AIR_RUNTIME_MANIFEST_FILENAME),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn ordinary_installed_relative_package_admits_from_inventory() {
        let bind = sample_bind();
        let medium_payloads = payloads("medium");
        let distant_payloads = payloads("distant");
        let source = stream_map_from_payloads(&payloads("source"));
        let medium = stream_map_from_payloads(&medium_payloads);
        let distant = stream_map_from_payloads(&distant_payloads);
        let sidecar = fixture_sidecar(&bind, &source, &medium, &distant);
        let dir = std::env::temp_dir().join(format!(
            "air-lod-ord-ok-{}-{}",
            std::process::id(),
            sha256_hex(b"ord-ok")
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        write_air_runtime_with_lod(&dir, &sidecar, &medium_payloads, &distant_payloads, false);

        let inspect = inspect_ordinary_packaged_lod_inventory(&dir);
        assert!(inspect.admitted, "{:?}", inspect.issues);
        assert_eq!(inspect.mode, "ordinary-packaged");
        assert!(inspect.present);
        assert_eq!(
            inspect.package_dir.as_deref(),
            Some(dir.join(CHARACTER_LOD_ARTIFACT_REL).as_path())
        );

        let mut resolver = FsLodPackageLeafResolver::default();
        let admitted = load_ordinary_packaged_lod_with_resolver(
            &dir,
            Some(&bind),
            DEFAULT_MAX_SIDECAR_BYTES,
            DEFAULT_MAX_STREAM_BYTES,
            &mut resolver,
        );
        assert!(admitted.ok, "{:?}", admitted.issues);
        assert!(admitted.readiness.medium && admitted.readiness.distant);
        // Sidecar + 12 streams: one content read per leaf (no inspect+reload).
        assert_eq!(
            resolver.package_leaf_reads(),
            character_lod_runtime_inventory_ids().len()
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ordinary_missing_inventory_stays_off_without_package_reads() {
        let dir = std::env::temp_dir().join(format!(
            "air-lod-ord-miss-{}-{}",
            std::process::id(),
            sha256_hex(b"ord-miss")
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("assets")).unwrap();
        // No manifest → off, no discovery under assets/character/lod-package.
        let inspect = inspect_ordinary_packaged_lod_inventory(&dir);
        assert!(!inspect.admitted);
        assert!(!inspect.present);
        assert!(inspect.issues.is_empty());
        assert!(inspect.package_dir.is_none());

        let anchor = b"{}";
        fs::create_dir_all(dir.join("assets/character/baked-v5")).unwrap();
        fs::write(dir.join("assets/character/baked-v5/manifest.json"), anchor).unwrap();
        let manifest = serde_json::json!({
            "schemaVersion": 1,
            "files": [{
                "path": "assets/character/baked-v5/manifest.json",
                "bytes": anchor.len(),
                "sha256": sha256_hex(anchor),
            }]
        });
        fs::write(
            dir.join(AIR_RUNTIME_MANIFEST_FILENAME),
            serde_json::to_vec_pretty(&manifest).unwrap(),
        )
        .unwrap();
        // Plant a decoy package directory that must be ignored when not inventoried.
        fs::create_dir_all(dir.join(CHARACTER_LOD_ARTIFACT_REL)).unwrap();
        fs::write(
            dir.join(CHARACTER_LOD_ARTIFACT_REL).join(LOD_SIDECAR_FILENAME),
            b"{\"schema\":\"decoy\"}",
        )
        .unwrap();
        let inspect2 = inspect_ordinary_packaged_lod_inventory(&dir);
        assert!(!inspect2.admitted);
        assert!(!inspect2.present);
        assert!(inspect2.issues.is_empty());
        assert!(inspect2.package_dir.is_none());
        let mut resolver = FsLodPackageLeafResolver::default();
        let absent = load_ordinary_packaged_lod_with_resolver(
            &dir,
            None,
            DEFAULT_MAX_SIDECAR_BYTES,
            DEFAULT_MAX_STREAM_BYTES,
            &mut resolver,
        );
        assert!(!absent.ok);
        assert_eq!(absent.readiness, LodReadiness::full_only());
        assert_eq!(resolver.package_leaf_reads(), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ordinary_corrupt_inventory_hash_fails_closed() {
        let bind = sample_bind();
        let medium_payloads = payloads("medium");
        let distant_payloads = payloads("distant");
        let source = stream_map_from_payloads(&payloads("source"));
        let medium = stream_map_from_payloads(&medium_payloads);
        let distant = stream_map_from_payloads(&distant_payloads);
        let sidecar = fixture_sidecar(&bind, &source, &medium, &distant);
        let dir = std::env::temp_dir().join(format!(
            "air-lod-ord-bad-{}-{}",
            std::process::id(),
            sha256_hex(b"ord-bad")
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        // Manifest records untampered hashes; on-disk medium/position is mutated.
        write_air_runtime_with_lod(&dir, &sidecar, &medium_payloads, &distant_payloads, false);
        let pos = dir
            .join(CHARACTER_LOD_ARTIFACT_REL)
            .join("medium/position.bin");
        let mut bytes = fs::read(&pos).unwrap();
        bytes.push(b'Z');
        fs::write(&pos, &bytes).unwrap();

        let inspect = inspect_ordinary_packaged_lod_inventory(&dir);
        assert!(!inspect.admitted);
        assert!(inspect.present);
        assert!(
            inspect
                .issues
                .iter()
                .any(|i| i.contains("hash-mismatch") || i.contains("size-mismatch")),
            "{:?}",
            inspect.issues
        );
        let admitted = load_ordinary_packaged_lod_from_inventory(
            &dir,
            Some(&bind),
            DEFAULT_MAX_SIDECAR_BYTES,
            DEFAULT_MAX_STREAM_BYTES,
        );
        assert!(!admitted.ok);
        assert_eq!(admitted.readiness, LodReadiness::full_only());
        let _ = fs::remove_dir_all(&dir);
    }

    /// Opt-in: set `AIR_CHARACTER_LOD_PACKAGE_DIR` to an absolute package root
    /// (e.g. `D:/Air-QA-Temp-20261120/character-lod-package-staging-16d7bc09`).
    /// Skips when unset so default offline unit tests stay hermetic.
    #[test]
    fn opt_in_actual_package_admits_baked_v5_bind_identity() {
        let Some(package) = std::env::var_os("AIR_CHARACTER_LOD_PACKAGE_DIR") else {
            return;
        };
        let package_dir = Path::new(&package);
        assert!(
            package_dir.is_absolute(),
            "AIR_CHARACTER_LOD_PACKAGE_DIR must be absolute"
        );
        let baked = Path::new(env!("CARGO_MANIFEST_DIR")).join("../assets/character/baked-v5");
        let character = crate::character::Character::load(&baked)
            .expect("real baked-v5 character required for opt-in package admission");
        let bind = bind_identity_from_character(&character);
        assert_eq!(bind.version, 5);
        assert_eq!(bind.bone_count, 52);
        assert_eq!(bind.bind_mode.as_deref(), Some("attached"));
        assert_eq!(bind.vertex_count, Some(65691));
        assert_eq!(bind.triangle_count, Some(94800));

        let admitted = load_optional_lod_package_dir(
            package_dir,
            Some(&bind),
            true,
            DEFAULT_MAX_SIDECAR_BYTES,
            DEFAULT_MAX_STREAM_BYTES,
            None,
        );
        assert!(admitted.ok, "admission failed: {:?}", admitted.issues);
        assert!(
            admitted.issues.is_empty(),
            "expected no admission warnings/issues, got {:?}",
            admitted.issues
        );
        assert!(admitted.ready);
        assert!(admitted.readiness.full);
        assert!(admitted.readiness.medium);
        assert!(admitted.readiness.distant);

        let sidecar = admitted.sidecar.as_ref().expect("sidecar on ok admission");
        let medium = sidecar
            .pointer("/levels/medium")
            .expect("medium level");
        let distant = sidecar
            .pointer("/levels/distant")
            .expect("distant level");
        assert_eq!(
            medium.get("achievedTriangles").and_then(Value::as_u64),
            Some(24000)
        );
        assert_eq!(
            medium.get("vertexCount").and_then(Value::as_u64),
            Some(21004)
        );
        assert_eq!(
            distant.get("achievedTriangles").and_then(Value::as_u64),
            Some(8000)
        );
        assert_eq!(
            distant.get("vertexCount").and_then(Value::as_u64),
            Some(8810)
        );
        assert_eq!(
            sidecar
                .pointer("/source/vertexCount")
                .and_then(Value::as_u64),
            Some(65691)
        );
        assert_eq!(
            sidecar
                .pointer("/source/triangleCount")
                .and_then(Value::as_u64),
            Some(94800)
        );

        let medium_streams = &admitted.levels["medium"].streams;
        let distant_streams = &admitted.levels["distant"].streams;
        assert_eq!(medium_streams.len(), STREAM_KEYS.len());
        assert_eq!(distant_streams.len(), STREAM_KEYS.len());
        for key in STREAM_KEYS {
            let expected_m = medium
                .pointer(&format!("/streams/{key}/bytes"))
                .and_then(Value::as_u64)
                .expect("medium stream bytes");
            let expected_d = distant
                .pointer(&format!("/streams/{key}/bytes"))
                .and_then(Value::as_u64)
                .expect("distant stream bytes");
            assert_eq!(
                medium_streams[key].len() as u64,
                expected_m,
                "medium {key} byte count"
            );
            assert_eq!(
                distant_streams[key].len() as u64,
                expected_d,
                "distant {key} byte count"
            );
        }
    }
}
