use crate::auxil::dxgi::result::HResult;
use std::ffi::{CStr, OsStr};
use std::num::NonZeroU64;
use std::path::PathBuf;
use std::io::Write;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::Instant;
use thiserror::Error;
use windows::{
    core::{Interface, PCSTR, PCWSTR},
    Win32::Graphics::Direct3D::{Dxc, Fxc},
};

// Currently this will use Dxc if it is chosen as the dx12 compiler at `Instance` creation time, and will
// fallback to FXC if the Dxc libraries (dxil.dll and dxcompiler.dll) are not found, or if Fxc is chosen at'
// `Instance` creation time.

#[cfg(all(windows, feature = "dx12"))]
include!(concat!(env!("OUT_DIR"), "/orbit_glass_solar_dxil_embed.rs"));

pub(super) fn compile_fxc(
    device: &super::Device,
    source: &str,
    source_name: Option<&CStr>,
    raw_ep: &str,
    stage_bit: wgt::ShaderStages,
    full_stage: &str,
) -> Result<super::CompiledShader, crate::PipelineError> {
    profiling::scope!("compile_fxc");
    let mut shader_data = None;
    let mut compile_flags = Fxc::D3DCOMPILE_ENABLE_STRICTNESS;
    if device
        .private_caps
        .instance_flags
        .contains(wgt::InstanceFlags::DEBUG)
    {
        compile_flags |= Fxc::D3DCOMPILE_DEBUG | Fxc::D3DCOMPILE_SKIP_OPTIMIZATION;
    }

    let raw_ep = std::ffi::CString::new(raw_ep).unwrap();
    let full_stage = std::ffi::CString::new(full_stage).unwrap();

    // If no name has been set, D3DCompile wants the null pointer.
    let source_name = source_name
        .map(|cstr| cstr.as_ptr().cast())
        .unwrap_or(core::ptr::null());

    let mut error = None;
    let hr = unsafe {
        profiling::scope!("Fxc::D3DCompile");
        Fxc::D3DCompile(
            // TODO: Update low-level bindings to accept a slice here
            source.as_ptr().cast(),
            source.len(),
            PCSTR(source_name),
            None,
            None,
            PCSTR(raw_ep.as_ptr().cast()),
            PCSTR(full_stage.as_ptr().cast()),
            compile_flags,
            0,
            &mut shader_data,
            Some(&mut error),
        )
    };

    match hr {
        Ok(()) => {
            let shader_data = shader_data.unwrap();
            Ok(super::CompiledShader::Fxc(shader_data))
        }
        Err(e) => {
            let mut full_msg = format!("FXC D3DCompile error ({e})");
            if let Some(error) = error {
                use std::fmt::Write as _;
                let message = unsafe {
                    std::slice::from_raw_parts(
                        error.GetBufferPointer().cast(),
                        error.GetBufferSize(),
                    )
                };
                let _ = write!(full_msg, ": {}", String::from_utf8_lossy(message));
            }
            Err(crate::PipelineError::Linkage(stage_bit, full_msg))
        }
    }
}

trait DxcObj: Interface {
    const CLSID: windows::core::GUID;
}
impl DxcObj for Dxc::IDxcCompiler3 {
    const CLSID: windows::core::GUID = Dxc::CLSID_DxcCompiler;
}
impl DxcObj for Dxc::IDxcUtils {
    const CLSID: windows::core::GUID = Dxc::CLSID_DxcUtils;
}
impl DxcObj for Dxc::IDxcValidator {
    const CLSID: windows::core::GUID = Dxc::CLSID_DxcValidator;
}

#[derive(Debug)]
struct DxcLib {
    lib: crate::dx12::DynLib,
}

impl DxcLib {
    fn new_dynamic(lib_path: PathBuf) -> Result<Self, libloading::Error> {
        unsafe { crate::dx12::DynLib::new(lib_path).map(|lib| Self { lib }) }
    }

    /// Canonical path of the module actually mapped for `DxcCreateInstance` (Windows dynamic DXC only).
    #[cfg(windows)]
    fn loader_mapped_canonical_path(&self) -> Option<PathBuf> {
        type DxcCreateInstanceFn = unsafe extern "system" fn(
            rclsid: *const windows_core::GUID,
            riid: *const windows_core::GUID,
            ppv: *mut *mut core::ffi::c_void,
        ) -> windows_core::HRESULT;
        let symbol: libloading::Symbol<DxcCreateInstanceFn> =
            unsafe { self.lib.get(b"DxcCreateInstance\0") }.ok()?;
        let address = unsafe { symbol.into_raw() }
            .as_raw_ptr()
            .cast::<core::ffi::c_void>();
        loader_mapped_canonical_path_from_symbol(address)
    }

    pub fn create_instance<T: DxcObj>(&self) -> Result<T, crate::DeviceError> {
        unsafe {
            type DxcCreateInstanceFn = unsafe extern "system" fn(
                rclsid: *const windows_core::GUID,
                riid: *const windows_core::GUID,
                ppv: *mut *mut core::ffi::c_void,
            )
                -> windows_core::HRESULT;

            let func: libloading::Symbol<DxcCreateInstanceFn> =
                self.lib.get(b"DxcCreateInstance\0")?;
            dxc_create_instance::<T>(|clsid, iid, ppv| func(clsid, iid, ppv))
        }
    }
}

/// Invokes the provided library function to create a DXC object.
unsafe fn dxc_create_instance<T: DxcObj>(
    f: impl Fn(
        *const windows_core::GUID,
        *const windows_core::GUID,
        *mut *mut core::ffi::c_void,
    ) -> windows_core::HRESULT,
) -> Result<T, crate::DeviceError> {
    let mut result__ = None;
    f(&T::CLSID, &T::IID, <*mut _>::cast(&mut result__))
        .ok()
        .into_device_result("DxcCreateInstance")?;
    result__.ok_or(crate::DeviceError::Unexpected)
}

static DXC_INSTANCE_COUNTER: AtomicU64 = AtomicU64::new(1);

const AIR_DXIL_EMBED_MAX_DXIL_BYTES: usize = 8 * 1024 * 1024;
const AIR_DXIL_EMBED_MAX_COMPILER_DLL_BYTES: usize = 32 * 1024 * 1024;
const AIR_DXIL_EXPORT_QA_MAX_DXIL_BYTES: usize = 8 * 1024 * 1024;
const AIR_DXIL_EXPORT_QA_MAX_SOURCE_BYTES: usize = 8 * 1024 * 1024;
const AIR_DXIL_EXPORT_QA_MAX_WRITES: usize = 1;

const ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID: &str = "glassSolarLighting";
const ORBIT_GLASS_SOLAR_DXIL_EXPORT_ENTRY: &str = "glassMain";
const ORBIT_GLASS_SOLAR_DXIL_EXPORT_PROFILE: &str = "cs_6_7";
const ORBIT_GLASS_SOLAR_DXIL_EXPORT_PIN_SCHEMA: &str = "orbit-glass-solar-dxil-pin-v0";
const ORBIT_GLASS_SOLAR_DXIL_EXPORT_HLSL_FILE: &str = "orbit-glass-solar-lighting.hlsl";
const ORBIT_GLASS_SOLAR_DXIL_EXPORT_DXIL_FILE: &str = "orbit-glass-solar-lighting.dxil";
const ORBIT_GLASS_SOLAR_DXIL_EXPORT_PIN_FILE: &str = "orbit-glass-solar-dxil-pin.v0.json";

static AIR_DXIL_EXPORT_QA_WRITTEN: AtomicUsize = AtomicUsize::new(0);

#[derive(Clone, Debug, Eq, PartialEq)]
struct DxilReuseKey {
    compiler_instance: NonZeroU64,
    source: Vec<u8>,
    entry: String,
    profile: String,
    dxc_args: Vec<String>,
}

fn next_dxc_instance_id() -> NonZeroU64 {
    loop {
        let id = DXC_INSTANCE_COUNTER.fetch_add(1, Ordering::Relaxed);
        if let Some(value) = NonZeroU64::new(id) {
            return value;
        }
    }
}

fn air_dxil_export_qa_enabled() -> bool {
    std::env::var_os("AIR_DXIL_EXPORT_QA").as_deref() == Some(OsStr::new("1"))
}

#[cfg(test)]
fn air_dxil_export_qa_enabled_for(value: Option<&OsStr>) -> bool {
    value == Some(OsStr::new("1"))
}

fn air_dxil_embed_qa_env(value: Option<&OsStr>) -> Option<bool> {
    match value {
        Some(v) if v == OsStr::new("1") => Some(true),
        Some(v) if v == OsStr::new("0") => Some(false),
        Some(_) => Some(false),
        None => None,
    }
}

#[cfg(all(windows, feature = "dx12"))]
fn orbit_glass_solar_dxil_embed_release_launch_default(instance_debug: bool) -> bool {
    ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_ARMED
        && !instance_debug
        && !cfg!(debug_assertions)
}

#[cfg(not(all(windows, feature = "dx12")))]
fn orbit_glass_solar_dxil_embed_release_launch_default(_instance_debug: bool) -> bool {
    false
}

fn air_dxil_embed_consumption_enabled(instance_debug: bool) -> bool {
    match air_dxil_embed_qa_env(std::env::var_os("AIR_DXIL_EMBED_QA").as_deref()) {
        Some(true) => true,
        Some(false) => false,
        None => orbit_glass_solar_dxil_embed_release_launch_default(instance_debug),
    }
}

#[cfg(test)]
fn air_dxil_embed_qa_env_for(value: Option<&OsStr>) -> Option<bool> {
    air_dxil_embed_qa_env(value)
}

#[cfg(test)]
fn air_dxil_embed_consumption_enabled_for(
    env: Option<&OsStr>,
    instance_debug: bool,
    release_launch_armed: bool,
    debug_assertions: bool,
) -> bool {
    match air_dxil_embed_qa_env(env) {
        Some(true) => true,
        Some(false) => false,
        None => release_launch_armed && !instance_debug && !debug_assertions,
    }
}

fn air_compile_phase_enabled() -> bool {
    std::env::var_os("AIR_REPLAY_COMPILE_PHASES").as_deref() == Some(OsStr::new("1"))
        && log::log_enabled!(target: "air::compile_phase", log::Level::Info)
}

#[cfg(test)]
fn air_compile_phase_enabled_for(
    replay_phases: Option<&OsStr>,
    compile_phase_logging: bool,
) -> bool {
    replay_phases == Some(OsStr::new("1")) && compile_phase_logging
}

fn stock_orbit_glass_solar_export_seam(source_name: Option<&str>, raw_ep: &str) -> bool {
    source_name == Some(ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID)
        && raw_ep == ORBIT_GLASS_SOLAR_DXIL_EXPORT_ENTRY
}

fn stock_orbit_glass_solar_dxil_export_seam(
    source_name: Option<&str>,
    raw_ep: &str,
    profile: &str,
) -> bool {
    stock_orbit_glass_solar_export_seam(source_name, raw_ep)
        && profile == ORBIT_GLASS_SOLAR_DXIL_EXPORT_PROFILE
}

#[cfg(all(windows, feature = "dx12"))]
fn orbit_glass_solar_dxil_embed_sha256(bytes: &[u8]) -> [u8; 32] {
    use sha2::{Digest, Sha256};
    let mut digest = Sha256::new();
    digest.update(bytes);
    digest.finalize().into()
}

/// Fail-closed: only absolute canonical paths owned by the dynamic loader pair qualify.
fn canonical_loader_owned_dll_path(path: PathBuf) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    std::fs::canonicalize(path).ok()
}

#[cfg(windows)]
fn loader_mapped_canonical_path_from_symbol(address: *const core::ffi::c_void) -> Option<PathBuf> {
    use std::os::windows::ffi::OsStringExt;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleExW(
            dw_flags: u32,
            lp_module_name: *const core::ffi::c_void,
            ph_module: *mut *mut core::ffi::c_void,
        ) -> i32;
        fn GetModuleFileNameW(
            h_module: *mut core::ffi::c_void,
            lp_filename: *mut u16,
            n_size: u32,
        ) -> u32;
    }

    const GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS: u32 = 0x0000_0004;
    const GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT: u32 = 0x0000_0002;

    if address.is_null() {
        return None;
    }
    let mut module = std::ptr::null_mut();
    let flags = GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT;
    let ok = unsafe { GetModuleHandleExW(flags, address, &mut module) };
    if ok == 0 || module.is_null() {
        return None;
    }

    let mut wide = vec![0u16; 260];
    loop {
        let written =
            unsafe { GetModuleFileNameW(module, wide.as_mut_ptr(), wide.len() as u32) };
        if written == 0 {
            return None;
        }
        if (written as usize) < wide.len() {
            let path = PathBuf::from(std::ffi::OsString::from_wide(&wide[..written as usize]));
            return std::fs::canonicalize(path).ok();
        }
        if wide.len() >= 32_768 {
            return None;
        }
        wide.resize(wide.len() * 2, 0);
    }
}

#[cfg(all(windows, feature = "dx12"))]
fn read_bounded_embed_dll(path: &std::path::Path, max_bytes: usize) -> Option<Vec<u8>> {
    use std::io::Read;

    let mut file = std::fs::File::open(path).ok()?;
    let mut buf = Vec::new();
    file.take(max_bytes as u64 + 1)
        .read_to_end(&mut buf)
        .ok()?;
    if buf.is_empty() || buf.len() > max_bytes {
        return None;
    }
    Some(buf)
}

/// Trusted loader-owned path: mapped module must match the requested absolute canonical path.
#[cfg(windows)]
fn loader_confirmed_dll_path(
    requested_canonical: Option<PathBuf>,
    loaded: &DxcLib,
) -> Option<PathBuf> {
    let requested = requested_canonical?;
    let mapped = loaded.loader_mapped_canonical_path()?;
    if requested == mapped {
        Some(mapped)
    } else {
        None
    }
}

#[cfg(all(windows, feature = "dx12"))]
fn orbit_glass_solar_embed_compiler_identity_match(dxc_container: &DxcContainer) -> bool {
    dxc_container.embed_compiler_identity_matches_pin()
}

#[cfg(all(windows, feature = "dx12"))]
fn orbit_glass_solar_embed_invocation_match(reuse_key: &DxilReuseKey) -> bool {
    reuse_key.entry == ORBIT_GLASS_SOLAR_DXIL_EMBED_ENTRY
        && reuse_key.profile == ORBIT_GLASS_SOLAR_DXIL_EMBED_PROFILE
        && reuse_key.dxc_args.len() == ORBIT_GLASS_SOLAR_DXIL_EMBED_DXC_ARGS.len()
        && reuse_key
            .dxc_args
            .iter()
            .zip(ORBIT_GLASS_SOLAR_DXIL_EMBED_DXC_ARGS.iter())
            .all(|(left, right)| left == *right)
}

#[cfg(all(windows, feature = "dx12"))]
fn validate_build_embed_orbit_glass_solar_dxil(
    validator: &Dxc::IDxcValidator,
    utils: &Dxc::IDxcUtils,
    dxil: &[u8],
) -> bool {
    let blob = match dxil_blob_from_bytes(utils, dxil) {
        Ok(blob) => blob,
        Err(_) => {
            log::debug!(
                target: "air::dxil_embed",
                "air_dxil_embed phase=miss reason=dxil_blob_reconstruct"
            );
            return false;
        }
    };
    let err_blob = match unsafe { validator.Validate(&blob, Dxc::DxcValidatorFlags_InPlaceEdit) }
        .into_device_result("Validate")
    {
        Ok(res) => match unsafe { res.GetErrorBuffer() }.into_device_result("GetErrorBuffer") {
            Ok(err_blob) => err_blob,
            Err(_) => return false,
        },
        Err(_) => return false,
    };
    let size = unsafe { err_blob.GetBufferSize() };
    size == 0
}

#[cfg(all(windows, feature = "dx12"))]
fn try_orbit_glass_solar_build_embed_hit(
    source_name: Option<&str>,
    raw_ep: &str,
    full_stage: &str,
    source: &str,
    reuse_key: &DxilReuseKey,
    dxc_container: &DxcContainer,
) -> Option<Vec<u8>> {
    if !ORBIT_GLASS_SOLAR_DXIL_EMBED_ACTIVE {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=embed_inactive"
        );
        return None;
    }
    if !stock_orbit_glass_solar_export_seam(source_name, raw_ep)
        || full_stage != ORBIT_GLASS_SOLAR_DXIL_EMBED_PROFILE
    {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=stock_seam"
        );
        return None;
    }
    if orbit_glass_solar_dxil_embed_sha256(source.as_bytes())
        != ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE_SHA256
    {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=source_identity"
        );
        return None;
    }
    if !orbit_glass_solar_embed_invocation_match(reuse_key) {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=invocation_argv"
        );
        return None;
    }
    if !orbit_glass_solar_embed_compiler_identity_match(dxc_container) {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=compiler_identity"
        );
        return None;
    }
    let dxil = ORBIT_GLASS_SOLAR_DXIL_EMBED_BYTES;
    if dxil.len() < 4
        || dxil[0] != b'D'
        || dxil[1] != b'X'
        || dxil[2] != b'B'
        || dxil[3] != b'C'
    {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=dxbc_header"
        );
        return None;
    }
    if orbit_glass_solar_dxil_embed_sha256(dxil) != ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_SHA256 {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=dxil_identity"
        );
        return None;
    }
    if dxil.len() > AIR_DXIL_EMBED_MAX_DXIL_BYTES {
        log::debug!(
            target: "air::dxil_embed",
            "air_dxil_embed phase=miss reason=bounded_cap"
        );
        return None;
    }
    if let Some(validator) = &dxc_container.validator {
        let validate_start = air_compile_phase_enabled().then(Instant::now);
        let valid = validate_build_embed_orbit_glass_solar_dxil(
            validator,
            &dxc_container.utils,
            dxil,
        );
        if let Some(start) = validate_start {
            log::info!(
                target: "air::compile_phase",
                "air_compile_phase phase=embed_dxil_validate stage={:?} elapsed_ms={:.3}",
                source_name,
                start.elapsed().as_secs_f64() * 1000.0
            );
        }
        if !valid {
            log::debug!(
                target: "air::dxil_embed",
                "air_dxil_embed phase=miss reason=validator"
            );
            return None;
        }
    }
    Some(dxil.to_vec())
}

fn dxil_blob_from_bytes(
    utils: &Dxc::IDxcUtils,
    dxil: &[u8],
) -> Result<Dxc::IDxcBlob, crate::DeviceError> {
    let blob_encoding = unsafe {
        utils.CreateBlob(dxil.as_ptr().cast(), dxil.len() as u32, Dxc::DXC_CP_ACP)
    }
    .into_device_result("CreateBlob")?;
    blob_encoding
        .cast()
        .map_err(|_| crate::DeviceError::Unexpected)
}

fn dxc_compile_arg_strings(
    source_name: Option<&str>,
    raw_ep: &str,
    full_stage: &str,
    skip_validation: bool,
    debug: bool,
) -> Vec<String> {
    let mut args = Vec::with_capacity(12);
    if let Some(name) = source_name {
        args.push(name.to_owned());
    }
    args.extend([
        "-E".to_owned(),
        raw_ep.to_owned(),
        "-T".to_owned(),
        full_stage.to_owned(),
        "-HV".to_owned(),
        "2018".to_owned(),
        "-no-warnings".to_owned(),
        "-Ges".to_owned(),
    ]);
    if skip_validation {
        args.push("-Vd".to_owned());
    }
    if debug {
        args.push("-Zi".to_owned());
        args.push("-Od".to_owned());
    }
    args
}

fn dxil_reuse_key(
    dxc_container: &DxcContainer,
    source: &str,
    source_name: Option<&str>,
    raw_ep: &str,
    full_stage: &str,
    skip_validation: bool,
    debug: bool,
) -> DxilReuseKey {
    DxilReuseKey {
        compiler_instance: dxc_container.instance_id,
        source: source.as_bytes().to_vec(),
        entry: raw_ep.to_owned(),
        profile: full_stage.to_owned(),
        dxc_args: dxc_compile_arg_strings(
            source_name,
            raw_ep,
            full_stage,
            skip_validation,
            debug,
        ),
    }
}

fn copy_validated_dxil(blob: &Dxc::IDxcBlob) -> Result<Vec<u8>, crate::DeviceError> {
    let size = unsafe { blob.GetBufferSize() };
    let ptr = unsafe { blob.GetBufferPointer() };
    Ok(unsafe { std::slice::from_raw_parts(ptr.cast(), size) }.to_vec())
}

fn json_escape_ascii(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len() + 4);
    for ch in value.chars() {
        match ch {
            '\\' => escaped.push_str(r"\\"),
            '"' => escaped.push_str(r#"\""#),
            '\n' => escaped.push_str(r"\n"),
            '\r' => escaped.push_str(r"\r"),
            '\t' => escaped.push_str(r"\t"),
            ch if ch.is_control() => escaped.push_str(&format!("\\u{:04x}", ch as u32)),
            ch => escaped.push(ch),
        }
    }
    escaped
}

fn write_create_new(path: &std::path::Path, bytes: &[u8]) -> Result<(), std::io::Error> {
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(bytes)?;
    Ok(())
}

fn write_orbit_glass_solar_dxil_export_pin_json(
    sink: &std::path::Path,
    reuse_key: &DxilReuseKey,
    source_len: usize,
    dxil_len: usize,
) -> Result<(), std::io::Error> {
    let dxc_directory = std::env::var_os("AIR_DXC_DIRECTORY")
        .map(|value| json_escape_ascii(&value.to_string_lossy()));
    let mut json = String::new();
    json.push_str("{\n");
    json.push_str(&format!(
        "  \"schema\": \"{}\",\n",
        json_escape_ascii(ORBIT_GLASS_SOLAR_DXIL_EXPORT_PIN_SCHEMA)
    ));
    json.push_str("  \"exportOnly\": true,\n");
    json.push_str("  \"runtimeImport\": false,\n");
    json.push_str("  \"stockSeam\": {\n");
    json.push_str(&format!(
        "    \"stageId\": \"{}\",\n",
        json_escape_ascii(ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID)
    ));
    json.push_str(&format!(
        "    \"entry\": \"{}\",\n",
        json_escape_ascii(ORBIT_GLASS_SOLAR_DXIL_EXPORT_ENTRY)
    ));
    json.push_str(&format!(
        "    \"hlslProfile\": \"{}\",\n",
        json_escape_ascii(&reuse_key.profile)
    ));
    json.push_str("    \"shaderProfileHint\": \"world-dry-relief\"\n");
    json.push_str("  },\n");
    json.push_str("  \"invocation\": {\n");
    json.push_str(&format!(
        "    \"compilerInstance\": {},\n",
        reuse_key.compiler_instance
    ));
    json.push_str("    \"dxcArgs\": [");
    for (index, arg) in reuse_key.dxc_args.iter().enumerate() {
        if index > 0 {
            json.push_str(", ");
        }
        json.push_str(&format!("\"{}\"", json_escape_ascii(arg)));
    }
    json.push_str("],\n");
    json.push_str(&format!("    \"sourceByteLength\": {source_len},\n"));
    json.push_str(&format!("    \"dxilByteLength\": {dxil_len}\n"));
    json.push_str("  },\n");
    json.push_str("  \"compilerIdentity\": {\n");
    json.push_str("    \"dxcDirectoryEnvKey\": \"AIR_DXC_DIRECTORY\"");
    if let Some(directory) = dxc_directory {
        json.push_str(&format!(",\n    \"dxcDirectory\": \"{directory}\""));
    }
    json.push_str("\n  },\n");
    json.push_str("  \"artifacts\": {\n");
    json.push_str(&format!(
        "    \"hlslFile\": \"{}\",\n",
        json_escape_ascii(ORBIT_GLASS_SOLAR_DXIL_EXPORT_HLSL_FILE)
    ));
    json.push_str(&format!(
        "    \"dxilFile\": \"{}\",\n",
        json_escape_ascii(ORBIT_GLASS_SOLAR_DXIL_EXPORT_DXIL_FILE)
    ));
    json.push_str(&format!(
        "    \"pinFile\": \"{}\"\n",
        json_escape_ascii(ORBIT_GLASS_SOLAR_DXIL_EXPORT_PIN_FILE)
    ));
    json.push_str("  }\n");
    json.push_str("}\n");
    write_create_new(
        &sink.join(ORBIT_GLASS_SOLAR_DXIL_EXPORT_PIN_FILE),
        json.as_bytes(),
    )
}

fn reserve_dxil_export_qa_write_slot() -> bool {
    loop {
        let written = AIR_DXIL_EXPORT_QA_WRITTEN.load(Ordering::Relaxed);
        if written >= AIR_DXIL_EXPORT_QA_MAX_WRITES {
            return false;
        }
        if AIR_DXIL_EXPORT_QA_WRITTEN
            .compare_exchange(written, written + 1, Ordering::Relaxed, Ordering::Relaxed)
            .is_ok()
        {
            return true;
        }
    }
}

fn export_validated_orbit_glass_solar_dxil_qa(
    source_name: Option<&str>,
    raw_ep: &str,
    reuse_key: &DxilReuseKey,
    source: &str,
    dxil: &[u8],
) {
    if !stock_orbit_glass_solar_dxil_export_seam(source_name, raw_ep, &reuse_key.profile) {
        return;
    }
    if !air_dxil_export_qa_enabled() {
        return;
    }
    if dxil.len() > AIR_DXIL_EXPORT_QA_MAX_DXIL_BYTES
        || source.len() > AIR_DXIL_EXPORT_QA_MAX_SOURCE_BYTES
    {
        log::debug!(
            target: "air::dxil_export",
            "air_dxil_export phase=skip reason=bounded_cap stage={} entry={} profile={} source_bytes={} dxil_bytes={}",
            ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID,
            raw_ep,
            reuse_key.profile,
            source.len(),
            dxil.len()
        );
        return;
    }
    if !reserve_dxil_export_qa_write_slot() {
        log::debug!(
            target: "air::dxil_export",
            "air_dxil_export phase=skip reason=write_cap stage={}",
            ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID
        );
        return;
    }

    let Some(sink_os) = std::env::var_os("AIR_DXIL_EXPORT_SINK") else {
        log::debug!(
            target: "air::dxil_export",
            "air_dxil_export phase=forensic stage={} entry={} profile={} source_bytes={} dxil_bytes={} compiler_instance={} dxc_args_count={}",
            ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID,
            raw_ep,
            reuse_key.profile,
            source.len(),
            dxil.len(),
            reuse_key.compiler_instance,
            reuse_key.dxc_args.len()
        );
        return;
    };
    let sink = PathBuf::from(sink_os);
    if !sink.is_absolute() {
        log::debug!(
            target: "air::dxil_export",
            "air_dxil_export phase=skip reason=sink_not_absolute stage={}",
            ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID
        );
        return;
    }
    if !sink.is_dir() {
        log::debug!(
            target: "air::dxil_export",
            "air_dxil_export phase=skip reason=sink_not_dir stage={}",
            ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID
        );
        return;
    }

    let hlsl_path = sink.join(ORBIT_GLASS_SOLAR_DXIL_EXPORT_HLSL_FILE);
    let dxil_path = sink.join(ORBIT_GLASS_SOLAR_DXIL_EXPORT_DXIL_FILE);
    let pin_path = sink.join(ORBIT_GLASS_SOLAR_DXIL_EXPORT_PIN_FILE);
    let export_result = (|| -> Result<(), std::io::Error> {
        write_create_new(&hlsl_path, source.as_bytes())?;
        write_create_new(&dxil_path, dxil)?;
        write_orbit_glass_solar_dxil_export_pin_json(&sink, reuse_key, source.len(), dxil.len())?;
        Ok(())
    })();

    match export_result {
        Ok(()) => log::debug!(
            target: "air::dxil_export",
            "air_dxil_export phase=write stage={} entry={} profile={} source_bytes={} dxil_bytes={} pin={}",
            ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID,
            raw_ep,
            reuse_key.profile,
            source.len(),
            dxil.len(),
            pin_path.display()
        ),
        Err(error) => log::debug!(
            target: "air::dxil_export",
            "air_dxil_export phase=fail stage={} error={error}",
            ORBIT_GLASS_SOLAR_DXIL_EXPORT_STAGE_ID
        ),
    }
}

// Destructor order should be fine since _dxil and _dxc don't rely on each other.
pub(super) struct DxcContainer {
    compiler: Dxc::IDxcCompiler3,
    utils: Dxc::IDxcUtils,
    validator: Option<Dxc::IDxcValidator>,
    instance_id: NonZeroU64,
    /// Absolute canonical `dxcompiler.dll` path used for this dynamic pair; unset for static DXC.
    loader_compiler_dll: Option<PathBuf>,
    /// Absolute canonical `dxil.dll` path used for this dynamic pair; unset for static DXC.
    loader_validator_dll: Option<PathBuf>,
    /// Cached embed pin digest check for the loader-owned DLL pair (once per container).
    #[cfg(all(windows, feature = "dx12"))]
    embed_compiler_identity_verified: OnceLock<bool>,
    // Has to be held onto for the lifetime of the device otherwise shaders will fail to compile.
    // Only needed when using dynamic linking.
    _dxc: Option<DxcLib>,
    // Also Has to be held onto for the lifetime of the device otherwise shaders will fail to validate.
    // Only needed when using dynamic linking.
    _dxil: Option<DxcLib>,
}

impl DxcContainer {
    #[cfg(all(windows, feature = "dx12"))]
    fn embed_compiler_identity_matches_pin(&self) -> bool {
        if self._dxc.is_none() || self._dxil.is_none() || self.validator.is_none() {
            return false;
        }
        let (Some(compiler_path), Some(validator_path)) =
            (&self.loader_compiler_dll, &self.loader_validator_dll)
        else {
            return false;
        };
        if !compiler_path.is_absolute() || !validator_path.is_absolute() {
            return false;
        }
        *self.embed_compiler_identity_verified.get_or_init(|| {
            let compiler_bytes = match read_bounded_embed_dll(
                compiler_path,
                AIR_DXIL_EMBED_MAX_COMPILER_DLL_BYTES,
            ) {
                Some(bytes) => bytes,
                None => return false,
            };
            let validator_bytes = match read_bounded_embed_dll(
                validator_path,
                AIR_DXIL_EMBED_MAX_COMPILER_DLL_BYTES,
            ) {
                Some(bytes) => bytes,
                None => return false,
            };
            orbit_glass_solar_dxil_embed_sha256(&compiler_bytes)
                == ORBIT_GLASS_SOLAR_DXIL_EMBED_DXCOMPILER_SHA256
                && orbit_glass_solar_dxil_embed_sha256(&validator_bytes)
                    == ORBIT_GLASS_SOLAR_DXIL_EMBED_DXIL_DLL_SHA256
        })
    }
}

#[derive(Debug, Error)]
pub(super) enum GetDynamicDXCContainerError {
    #[error(transparent)]
    Device(#[from] crate::DeviceError),
    #[error("Failed to load {0}: {1}")]
    FailedToLoad(&'static str, libloading::Error),
}

pub(super) fn get_dynamic_dxc_container(
    dxc_path: PathBuf,
    dxil_path: PathBuf,
) -> Result<DxcContainer, GetDynamicDXCContainerError> {
    let requested_compiler_dll = canonical_loader_owned_dll_path(dxc_path.clone());
    let requested_validator_dll = canonical_loader_owned_dll_path(dxil_path.clone());

    let dxc = DxcLib::new_dynamic(dxc_path)
        .map_err(|e| GetDynamicDXCContainerError::FailedToLoad("dxcompiler.dll", e))?;

    let dxil = DxcLib::new_dynamic(dxil_path)
        .map_err(|e| GetDynamicDXCContainerError::FailedToLoad("dxil.dll", e))?;

    let compiler = dxc.create_instance::<Dxc::IDxcCompiler3>()?;
    let utils = dxc.create_instance::<Dxc::IDxcUtils>()?;
    let validator = dxil.create_instance::<Dxc::IDxcValidator>()?;

    #[cfg(windows)]
    let loader_compiler_dll = loader_confirmed_dll_path(requested_compiler_dll, &dxc);
    #[cfg(windows)]
    let loader_validator_dll = loader_confirmed_dll_path(requested_validator_dll, &dxil);
    #[cfg(not(windows))]
    let loader_compiler_dll = None;
    #[cfg(not(windows))]
    let loader_validator_dll = None;

    Ok(DxcContainer {
        compiler,
        utils,
        validator: Some(validator),
        instance_id: next_dxc_instance_id(),
        loader_compiler_dll,
        loader_validator_dll,
        #[cfg(all(windows, feature = "dx12"))]
        embed_compiler_identity_verified: OnceLock::new(),
        _dxc: Some(dxc),
        _dxil: Some(dxil),
    })
}

/// Creates a [`DxcContainer`] that delegates to the statically-linked version of DXC.
pub(super) fn get_static_dxc_container() -> Result<DxcContainer, crate::DeviceError> {
    #[cfg(static_dxc)]
    {
        unsafe {
            let compiler = dxc_create_instance::<Dxc::IDxcCompiler3>(|clsid, iid, ppv| {
                windows_core::HRESULT(mach_dxcompiler_rs::DxcCreateInstance(
                    clsid.cast(),
                    iid.cast(),
                    ppv,
                ))
            })?;
            let utils = dxc_create_instance::<Dxc::IDxcUtils>(|clsid, iid, ppv| {
                windows_core::HRESULT(mach_dxcompiler_rs::DxcCreateInstance(
                    clsid.cast(),
                    iid.cast(),
                    ppv,
                ))
            })?;

            Ok(DxcContainer {
                compiler,
                utils,
                validator: None,
                instance_id: next_dxc_instance_id(),
                loader_compiler_dll: None,
                loader_validator_dll: None,
                #[cfg(all(windows, feature = "dx12"))]
                embed_compiler_identity_verified: OnceLock::new(),
                _dxc: None,
                _dxil: None,
            })
        }
    }
    #[cfg(not(static_dxc))]
    {
        panic!("Attempted to create a static DXC shader compiler, but the static-dxc feature was not enabled")
    }
}

/// Owned PCWSTR
#[allow(clippy::upper_case_acronyms)]
struct OPCWSTR {
    inner: Vec<u16>,
}

impl OPCWSTR {
    fn new(s: &str) -> Self {
        let mut inner: Vec<_> = s.encode_utf16().collect();
        inner.push(0);
        Self { inner }
    }

    fn ptr(&self) -> PCWSTR {
        PCWSTR(self.inner.as_ptr())
    }
}

fn get_output<T: Interface>(
    res: &Dxc::IDxcResult,
    kind: Dxc::DXC_OUT_KIND,
) -> Result<T, crate::DeviceError> {
    let mut result__: Option<T> = None;
    unsafe { res.GetOutput::<T>(kind, &mut None, <*mut _>::cast(&mut result__)) }
        .into_device_result("GetOutput")?;
    result__.ok_or(crate::DeviceError::Unexpected)
}

fn as_err_str(blob: &Dxc::IDxcBlobUtf8) -> Result<&str, crate::DeviceError> {
    let ptr = unsafe { blob.GetStringPointer() };
    let len = unsafe { blob.GetStringLength() };
    core::str::from_utf8(unsafe { core::slice::from_raw_parts(ptr.0, len) })
        .map_err(|_| crate::DeviceError::Unexpected)
}

pub(super) fn compile_dxc(
    device: &crate::dx12::Device,
    source: &str,
    source_name: Option<&CStr>,
    raw_ep: &str,
    stage_bit: wgt::ShaderStages,
    full_stage: &str,
    dxc_container: &DxcContainer,
) -> Result<crate::dx12::CompiledShader, crate::PipelineError> {
    profiling::scope!("compile_dxc");

    let source_name_utf8 = source_name.and_then(|cstr| cstr.to_str().ok());
    let skip_validation = dxc_container.validator.is_some();
    let debug = device
        .private_caps
        .instance_flags
        .contains(wgt::InstanceFlags::DEBUG);
    let dxil_embed_enabled = air_dxil_embed_consumption_enabled(debug);
    let reuse_key = dxil_reuse_key(
        dxc_container,
        source,
        source_name_utf8,
        raw_ep,
        full_stage,
        skip_validation,
        debug,
    );

    if dxil_embed_enabled {
        if let Some(dxil) = try_orbit_glass_solar_build_embed_hit(
            source_name_utf8,
            raw_ep,
            full_stage,
            source,
            &reuse_key,
            dxc_container,
        ) {
            match dxil_blob_from_bytes(&dxc_container.utils, &dxil) {
                Ok(blob) => {
                    log::debug!(
                        target: "air::dxil_embed",
                        "air_dxil_embed phase=hit entry={} profile={} dxil_bytes={}",
                        raw_ep,
                        full_stage,
                        dxil.len()
                    );
                    return Ok(crate::dx12::CompiledShader::Dxc(blob));
                }
                Err(_) => {
                    log::debug!(
                        target: "air::dxil_embed",
                        "air_dxil_embed phase=miss reason=dxil_blob_reconstruct"
                    );
                }
            }
        }
    }

    let source_name = source_name_utf8.map(OPCWSTR::new);
    let raw_ep_wide = OPCWSTR::new(raw_ep);
    let full_stage_wide = OPCWSTR::new(full_stage);

    let mut compile_args = arrayvec::ArrayVec::<PCWSTR, 12>::new_const();

    if let Some(source_name) = source_name.as_ref() {
        compile_args.push(source_name.ptr())
    }

    compile_args.extend([
        windows::core::w!("-E"),
        raw_ep_wide.ptr(),
        windows::core::w!("-T"),
        full_stage_wide.ptr(),
        windows::core::w!("-HV"),
        windows::core::w!("2018"), // Use HLSL 2018, Naga doesn't supported 2021 yet.
        windows::core::w!("-no-warnings"),
        Dxc::DXC_ARG_ENABLE_STRICTNESS,
    ]);

    if skip_validation {
        compile_args.push(Dxc::DXC_ARG_SKIP_VALIDATION); // Disable implicit validation to work around bugs when dxil.dll isn't in the local directory.)
    }

    if debug {
        compile_args.push(Dxc::DXC_ARG_DEBUG);
        compile_args.push(Dxc::DXC_ARG_SKIP_OPTIMIZATIONS);
    }

    let buffer = Dxc::DxcBuffer {
        Ptr: source.as_ptr().cast(),
        Size: source.len(),
        Encoding: Dxc::DXC_CP_UTF8.0,
    };

    let dxc_direct_invoke_start = air_compile_phase_enabled().then(Instant::now);
    let compile_res: Dxc::IDxcResult = unsafe {
        dxc_container
            .compiler
            .Compile(&buffer, Some(&compile_args), None)
    }
    .into_device_result("Compile")?;
    if let Some(start) = dxc_direct_invoke_start {
        log::info!(
            target: "air::compile_phase",
            "air_compile_phase phase=dxc_direct_invoke compiler=dxc stage={:?} elapsed_ms={:.3}",
            source_name_utf8,
            start.elapsed().as_secs_f64() * 1000.0
        );
    }

    drop(compile_args);
    drop(source_name);
    drop(raw_ep_wide);
    drop(full_stage_wide);

    let err_blob = get_output::<Dxc::IDxcBlobUtf8>(&compile_res, Dxc::DXC_OUT_ERRORS)?;

    let len = unsafe { err_blob.GetStringLength() };
    if len != 0 {
        let err = as_err_str(&err_blob)?;
        return Err(crate::PipelineError::Linkage(
            stage_bit,
            format!("DXC compile error: {err}"),
        ));
    }

    let blob = get_output::<Dxc::IDxcBlob>(&compile_res, Dxc::DXC_OUT_OBJECT)?;

    if let Some(validator) = &dxc_container.validator {
        let err_blob = {
            let res = unsafe { validator.Validate(&blob, Dxc::DxcValidatorFlags_InPlaceEdit) }
                .into_device_result("Validate")?;

            unsafe { res.GetErrorBuffer() }.into_device_result("GetErrorBuffer")?
        };

        let size = unsafe { err_blob.GetBufferSize() };
        if size != 0 {
            let err_blob = unsafe { dxc_container.utils.GetBlobAsUtf8(&err_blob) }
                .into_device_result("GetBlobAsUtf8")?;
            let err = as_err_str(&err_blob)?;
            return Err(crate::PipelineError::Linkage(
                stage_bit,
                format!("DXC validation error: {err}"),
            ));
        }
    }

    if air_dxil_export_qa_enabled() {
        if let Ok(dxil_bytes) = copy_validated_dxil(&blob) {
            export_validated_orbit_glass_solar_dxil_qa(
                source_name_utf8,
                raw_ep,
                &reuse_key,
                source,
                &dxil_bytes,
            );
        }
    }

    Ok(crate::dx12::CompiledShader::Dxc(blob))
}

#[cfg(test)]
mod dxil_embed_tests {
    use super::*;

    #[test]
    fn embed_qa_gate_requires_exact_env_spelling() {
        assert_eq!(air_dxil_embed_qa_env_for(None), None);
        assert_eq!(air_dxil_embed_qa_env_for(Some(OsStr::new("0"))), Some(false));
        assert_eq!(air_dxil_embed_qa_env_for(Some(OsStr::new("true"))), Some(false));
        assert_eq!(air_dxil_embed_qa_env_for(Some(OsStr::new("1"))), Some(true));
    }

    #[test]
    fn embed_release_launch_policy_arms_nodebug_release_only_when_env_unset() {
        assert!(!air_dxil_embed_consumption_enabled_for(
            None,
            false,
            true,
            true,
        ));
        assert!(air_dxil_embed_consumption_enabled_for(
            None,
            false,
            true,
            false,
        ));
        assert!(!air_dxil_embed_consumption_enabled_for(
            None,
            true,
            true,
            false,
        ));
        assert!(!air_dxil_embed_consumption_enabled_for(
            None,
            false,
            false,
            false,
        ));
        assert!(!air_dxil_embed_consumption_enabled_for(
            Some(OsStr::new("0")),
            false,
            true,
            false,
        ));
        assert!(!air_dxil_embed_consumption_enabled_for(
            Some(OsStr::new("true")),
            false,
            true,
            false,
        ));
        assert!(air_dxil_embed_consumption_enabled_for(
            Some(OsStr::new("1")),
            true,
            false,
            true,
        ));
    }

    #[test]
    fn compile_phase_gate_requires_replay_env_and_logging_target() {
        assert!(!air_compile_phase_enabled_for(None, true));
        assert!(!air_compile_phase_enabled_for(Some(OsStr::new("0")), true));
        assert!(!air_compile_phase_enabled_for(Some(OsStr::new("1")), false));
        assert!(air_compile_phase_enabled_for(Some(OsStr::new("1")), true));
    }

    #[test]
    fn glass_solar_stock_seam_matches_export_contract() {
        assert!(stock_orbit_glass_solar_export_seam(Some("glassSolarLighting"), "glassMain"));
        assert!(!stock_orbit_glass_solar_export_seam(
            Some("specularSolarLighting"),
            "glassMain"
        ));
        assert!(!stock_orbit_glass_solar_export_seam(
            Some("glassSolarLighting"),
            "main"
        ));
        assert!(stock_orbit_glass_solar_dxil_export_seam(
            Some("glassSolarLighting"),
            "glassMain",
            "cs_6_7",
        ));
        assert!(!stock_orbit_glass_solar_dxil_export_seam(
            Some("glassSolarLighting"),
            "glassMain",
            "cs_6_6",
        ));
    }

    #[test]
    fn export_qa_gate_requires_exact_env_spelling() {
        assert!(!air_dxil_export_qa_enabled_for(None));
        assert!(!air_dxil_export_qa_enabled_for(Some(OsStr::new("0"))));
        assert!(!air_dxil_export_qa_enabled_for(Some(OsStr::new("true"))));
        assert!(air_dxil_export_qa_enabled_for(Some(OsStr::new("1"))));
    }

    #[test]
    fn export_qa_allows_one_write_per_process() {
        assert_eq!(AIR_DXIL_EXPORT_QA_MAX_WRITES, 1);
    }

    #[test]
    fn loader_owned_dll_path_rejects_relative_and_nonexistent_absolute() {
        assert!(canonical_loader_owned_dll_path(PathBuf::from("dxcompiler.dll")).is_none());
        assert!(canonical_loader_owned_dll_path(PathBuf::from("dxil.dll")).is_none());
        let missing = PathBuf::from(r"C:\air-nonexistent-dxc-embed-identity\dxcompiler.dll");
        if missing.is_absolute() {
            assert!(canonical_loader_owned_dll_path(missing).is_none());
        }
    }

    #[test]
    fn embed_compiler_dll_read_cap_matches_pinned_contract_headroom() {
        assert!(AIR_DXIL_EMBED_MAX_COMPILER_DLL_BYTES >= 14_316_920);
    }
}
