//! Host compiler policy; shader sources and backend selection remain shared/unchanged.
use super::dxc_discovery::{self, DxcPair};
use std::path::Path;

pub struct InstanceSetup {
    pub descriptor: wgpu::InstanceDescriptor,
    pub compiler_note: Option<String>,
    pub legacy_fallback: bool,
}

fn use_pair(descriptor: &mut wgpu::InstanceDescriptor, pair: DxcPair) -> Result<String, String> {
    let compiler = pair
        .compiler
        .to_str()
        .ok_or("DXC compiler path is not Unicode")?;
    let validator = pair
        .validator
        .to_str()
        .ok_or("DXIL validator path is not Unicode")?;
    descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
        dxc_path: compiler.into(),
        dxil_path: validator.into(),
    };
    Ok(format!("DXC ({compiler}; {validator})"))
}

// Explicit inputs keep tests independent of process-global environment mutation.
fn configure(
    descriptor: &mut wgpu::InstanceDescriptor,
    explicit: Option<&str>,
    directory: Option<&Path>,
    exe_directory: &Path,
    sdk_bins: &[std::path::PathBuf],
    architecture: &str,
) -> Result<(String, bool), String> {
    match explicit.map(str::to_ascii_lowercase).as_deref() {
        Some("fxc") => {
            descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::Fxc;
            return Ok(("FXC (explicit WGPU_DX12_COMPILER)".into(), false));
        }
        Some("staticdxc") => {
            return Err("WGPU_DX12_COMPILER=staticdxc is not supported by this build; use dxc, dynamicdxc, fxc, or Vulkan".into());
        }
        Some("dxc" | "dynamicdxc") | None => {}
        Some(_) => {
            return Err("Unknown WGPU_DX12_COMPILER; use fxc, dxc, dynamicdxc or staticdxc".into())
        }
    }
    if let Some(directory) = directory {
        return Ok((
            use_pair(
                descriptor,
                dxc_discovery::required_pair(directory, architecture)?,
            )?,
            false,
        ));
    }
    let mut pair = dxc_discovery::discover(exe_directory, None, architecture)?;
    for sdk in sdk_bins {
        if pair.is_some() {
            break;
        }
        pair = dxc_discovery::discover(exe_directory, Some(sdk), architecture)?;
    }
    if let Some(pair) = pair {
        return Ok((use_pair(descriptor, pair)?, false));
    }
    if explicit.is_some() {
        // Honor explicit DXC with the platform's loader paths; never silently select FXC.
        descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::DynamicDxc {
            dxc_path: "dxcompiler.dll".into(),
            dxil_path: "dxil.dll".into(),
        };
        Ok((
            "DXC (explicit; DLLs resolved by system loader)".into(),
            false,
        ))
    } else {
        descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::Fxc;
        Ok(("FXC fallback: complete DXC pair not found; package dxcompiler.dll + dxil.dll, set AIR_DXC_DIRECTORY, or use Vulkan".into(),true))
    }
}

pub fn descriptor() -> Result<InstanceSetup, String> {
    configure_descriptor(wgpu::InstanceDescriptor::from_env_or_default())
}
pub(crate) fn configure_descriptor(
    descriptor: wgpu::InstanceDescriptor,
) -> Result<InstanceSetup, String> {
    #[cfg(target_os = "windows")]
    if descriptor.backends.contains(wgpu::Backends::DX12) {
        let mut descriptor = descriptor;
        let explicit = std::env::var("WGPU_DX12_COMPILER")
            .map(Some)
            .or_else(|e| match e {
                std::env::VarError::NotPresent => Ok(None),
                _ => Err("WGPU_DX12_COMPILER must be Unicode".to_string()),
            })?;
        let directory = std::env::var_os("AIR_DXC_DIRECTORY").map(std::path::PathBuf::from);
        let exe = std::env::current_exe()
            .map_err(|e| format!("Current executable for DXC discovery: {e}"))?;
        let mut sdk_bins = Vec::new();
        if let Some(root) = std::env::var_os("WindowsSdkDir") {
            sdk_bins.push(std::path::PathBuf::from(root).join("bin"));
        }
        if let Some(root) = std::env::var_os("ProgramFiles(x86)") {
            let root = std::path::PathBuf::from(root).join("Windows Kits/10/bin");
            if !sdk_bins.contains(&root) {
                sdk_bins.push(root);
            }
        }
        let architecture = match std::env::consts::ARCH {
            "x86_64" => "x64",
            "aarch64" => "arm64",
            "x86" => "x86",
            _ => "unsupported",
        };
        let (note, legacy_fallback) = configure(
            &mut descriptor,
            explicit.as_deref(),
            directory.as_deref(),
            exe.parent().ok_or("Executable has no parent")?,
            &sdk_bins,
            architecture,
        )?;
        return Ok(InstanceSetup {
            descriptor,
            compiler_note: Some(note),
            legacy_fallback,
        });
    }
    Ok(InstanceSetup {
        descriptor,
        compiler_note: None,
        legacy_fallback: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Header-only fixtures: deliberately not loadable DLLs.
    fn x64_dll_header() -> Vec<u8> {
        let mut bytes = vec![0u8; 64 + 24 + 240];
        bytes[..2].copy_from_slice(b"MZ");
        bytes[60..64].copy_from_slice(&64u32.to_le_bytes());
        bytes[64..68].copy_from_slice(b"PE\0\0");
        bytes[68..70].copy_from_slice(&0x8664u16.to_le_bytes());
        bytes[84..86].copy_from_slice(&240u16.to_le_bytes());
        bytes[86..88].copy_from_slice(&0x2000u16.to_le_bytes());
        bytes[88..90].copy_from_slice(&0x20bu16.to_le_bytes());
        bytes
    }
    #[test]
    fn later_sdk_root_is_used_but_explicit_directory_stays_strict() {
        let temporary = std::env::temp_dir().canonicalize().unwrap();
        let root = temporary.join(format!(
            "air-dxc-policy-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let sdk = root.join("sdk");
        let directory = sdk.join("10.0.26100.0/x64");
        std::fs::create_dir_all(&directory).unwrap();
        for file in ["dxcompiler.dll", "dxil.dll"] {
            std::fs::write(directory.join(file), x64_dll_header()).unwrap();
        }
        let roots = [root.join("stale-sdk"), sdk];
        let mut descriptor = wgpu::InstanceDescriptor::default();
        let (_, fallback) = configure(
            &mut descriptor,
            None,
            None,
            &root.join("exe"),
            &roots,
            "x64",
        )
        .unwrap();
        assert!(!fallback);
        match &descriptor.backend_options.dx12.shader_compiler {
            wgpu::Dx12Compiler::DynamicDxc {
                dxc_path,
                dxil_path,
            } => {
                assert_eq!(
                    std::path::Path::new(dxc_path),
                    directory.join("dxcompiler.dll").canonicalize().unwrap()
                );
                assert_eq!(
                    std::path::Path::new(dxil_path),
                    directory.join("dxil.dll").canonicalize().unwrap()
                );
            }
            _ => panic!("Expected complete DXC pair"),
        }
        assert!(configure(
            &mut descriptor,
            None,
            Some(&root.join("missing-override")),
            &root,
            &roots,
            "x64"
        )
        .is_err());
        let exe = root.join("exe");
        std::fs::create_dir_all(&exe).unwrap();
        std::fs::write(exe.join("dxcompiler.dll"), x64_dll_header()).unwrap();
        let error = configure(&mut descriptor, None, None, &exe, &roots, "x64").unwrap_err();
        assert!(error.contains("dxil.dll"), "{error}");
        let resolved = root.canonicalize().unwrap();
        assert!(resolved.starts_with(&temporary) && resolved != temporary);
        std::fs::remove_dir_all(resolved).unwrap();
    }
    #[test]
    fn explicit_compilers_preserve_backend_flags_and_override_discovery() {
        for name in ["FxC"] {
            let mut descriptor = wgpu::InstanceDescriptor {
                backends: wgpu::Backends::VULKAN | wgpu::Backends::DX12,
                ..Default::default()
            };
            let original = descriptor.backends;
            let flags = descriptor.flags;
            let (note, fallback) = configure(
                &mut descriptor,
                Some(name),
                Some(Path::new("missing-relative")),
                Path::new("missing"),
                &[],
                "x64",
            )
            .unwrap();
            assert!(!fallback);
            assert_eq!(descriptor.backends, original);
            assert_eq!(descriptor.flags, flags);
            assert!(note.contains("explicit"));
            assert!(matches!(
                descriptor.backend_options.dx12.shader_compiler,
                wgpu::Dx12Compiler::Fxc
            ));
        }
    }
    #[test]
    fn unsupported_static_dxc_errors_without_mutating_descriptor() {
        let mut descriptor = wgpu::InstanceDescriptor::default();
        descriptor.backend_options.dx12.shader_compiler = wgpu::Dx12Compiler::Fxc;
        let original = descriptor.backends;
        let flags = descriptor.flags;
        let error = configure(
            &mut descriptor,
            Some("StaticDxc"),
            None,
            Path::new("missing"),
            &[],
            "x64",
        )
        .unwrap_err();
        assert!(error.contains("not supported by this build"), "{error}");
        assert_eq!(descriptor.backends, original);
        assert_eq!(descriptor.flags, flags);
        assert!(matches!(
            descriptor.backend_options.dx12.shader_compiler,
            wgpu::Dx12Compiler::Fxc
        ));
    }
    #[test]
    fn missing_auto_pair_falls_back_but_explicit_dxc_does_not() {
        let mut descriptor = wgpu::InstanceDescriptor::default();
        let (_, fallback) = configure(
            &mut descriptor,
            None,
            None,
            Path::new("missing-relative"),
            &[],
            "x64",
        )
        .unwrap();
        assert!(fallback);
        let (_, fallback) = configure(
            &mut descriptor,
            Some("dxc"),
            None,
            Path::new("missing-relative"),
            &[],
            "x64",
        )
        .unwrap();
        assert!(!fallback);
        assert!(matches!(
            descriptor.backend_options.dx12.shader_compiler,
            wgpu::Dx12Compiler::DynamicDxc { .. }
        ));
        assert!(configure(
            &mut descriptor,
            Some("unknown"),
            None,
            Path::new("missing-relative"),
            &[],
            "x64"
        )
        .is_err());
        assert!(configure(
            &mut descriptor,
            None,
            Some(Path::new("relative")),
            Path::new("missing-relative"),
            &[],
            "x64"
        )
        .is_err());
    }
}
