//! Android-only OpenXR loader boundary: `AndroidPlatformInfo`, optional `Entry::load`,
//! minimal instance, head-mounted form-factor probe, and read-only Vulkan graphics requirements.
//!
//! With `openxr-android` only, an HMD diagnostic runs before winit and tears down handles.
//! With `openxr-android-gameplay`, the Activity thread owns loader/`Instance` lifetime and calls
//! the shared [`crate::gfx::run_openxr_gameplay_after_instance`] loop (no duplicate renderer).

use std::ffi::c_void;
use std::ptr;

#[cfg(target_os = "android")]
use openxr as xr;

pub const LOG_PREFIX: &str = "air-native Android OpenXR probe";
pub const GAMEPLAY_LOG_PREFIX: &str = "air-native Android OpenXR gameplay";

/// Activity phase relevant to OpenXR stereo submit (CPU policy, unit-tested).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AndroidActivityPlayPhase {
    /// Before first `Resume`, or after `Pause` / `Stop` (must not render).
    NotResumed,
    /// After `Resume` until `Pause`, `Stop`, or `Destroy`.
    Resumed,
    /// `Destroy` received; Activity exit is pending.
    Destroying,
}

/// Reduced `MainEvent` lifecycle commands for pure tests.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AndroidLifecycleKind {
    Start,
    Resume,
    Pause,
    Stop,
    Destroy,
}

/// Apply a lifecycle command on the Android app thread model (no OpenXR I/O).
pub fn apply_android_lifecycle_event(
    phase: AndroidActivityPlayPhase,
    event: AndroidLifecycleKind,
) -> (AndroidActivityPlayPhase, bool) {
    let activity_terminal = matches!(event, AndroidLifecycleKind::Destroy);
    let next = match event {
        AndroidLifecycleKind::Resume => AndroidActivityPlayPhase::Resumed,
        AndroidLifecycleKind::Pause | AndroidLifecycleKind::Stop => {
            AndroidActivityPlayPhase::NotResumed
        }
        AndroidLifecycleKind::Destroy => AndroidActivityPlayPhase::Destroying,
        AndroidLifecycleKind::Start => phase,
    };
    (next, activity_terminal)
}

/// Maps Activity phase to the shared OpenXR runner continuation poll (never submit while paused).
#[cfg(feature = "openxr-vulkan")]
pub fn map_activity_phase_to_platform_poll(
    phase: AndroidActivityPlayPhase,
    activity_terminal: bool,
) -> crate::gfx::OpenXrPlatformPoll {
    use crate::gfx::OpenXrPlatformPoll;
    if activity_terminal
        || matches!(
            phase,
            AndroidActivityPlayPhase::NotResumed | AndroidActivityPlayPhase::Destroying
        )
    {
        OpenXrPlatformPoll::RequestShutdown
    } else {
        OpenXrPlatformPoll::Continue
    }
}

#[cfg(feature = "openxr-vulkan")]
pub fn android_activity_may_render_openxr(phase: AndroidActivityPlayPhase, activity_terminal: bool) -> bool {
    !activity_terminal && phase == AndroidActivityPlayPhase::Resumed
}

/// Validates JNI handles re-exported from `AndroidApp::vm_as_ptr` / `activity_as_ptr`.
pub fn admit_activity_jni_pointers(
    java_vm: *mut c_void,
    activity: *mut c_void,
) -> Result<(), &'static str> {
    if java_vm.is_null() {
        return Err("JavaVM pointer from AndroidApp::vm_as_ptr() is null");
    }
    if activity.is_null() {
        return Err("Activity global ref from AndroidApp::activity_as_ptr() is null");
    }
    Ok(())
}

/// Loader/instance prerequisites on Android before `create_instance`.
pub fn admit_android_openxr_loader_prerequisites(
    loader_init_android: bool,
    android_create_instance: bool,
) -> Result<(), &'static str> {
    if !loader_init_android {
        return Err(
            "OpenXR runtime missing XR_KHR_loader_init_android (required for Android loader init)",
        );
    }
    if !android_create_instance {
        return Err(
            "OpenXR runtime missing XR_KHR_android_create_instance (required for Android instances)",
        );
    }
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HmdAvailability {
    /// `xrGetSystem` succeeded for `HEAD_MOUNTED_DISPLAY`.
    Available { system_id: u64 },
    /// No HMD for this form factor; instance and loader still initialized.
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AndroidOpenXrDiagnosticStage {
    ActivityPointers,
    LoaderSharedLibrary,
    LoaderInit,
    EnumerateExtensions,
    LoaderPrerequisites,
    CreateInstance,
    HmdFormFactor,
    /// Read-only `xrGetVulkanGraphicsRequirements2KHR` after HMD `SystemId` (no Vulkan session).
    VulkanGraphicsRequirements,
}

/// Result of the optional Vulkan API band query (orthogonal to HMD form-factor success).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum VulkanGraphicsRequirementsOutcome {
    /// `XR_KHR_vulkan_enable2` not advertised by the active runtime.
    RuntimeMissingVulkanEnable2,
    /// Extension was requested at instance create but did not load.
    Enable2NotLoadedOnInstance,
    /// `graphics_requirements` succeeded; min/max are informational only (no device/session claim).
    Queried { min_api: String, max_api: String },
    /// HMD was found but OpenXR rejected the graphics requirements query.
    QueryFailed { detail: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HmdDiagnosticOutcome {
    pub stage_reached: AndroidOpenXrDiagnosticStage,
    pub ok: bool,
    pub detail: String,
    pub hmd: Option<HmdAvailability>,
    pub runtime_name: Option<String>,
    pub vulkan_graphics: Option<VulkanGraphicsRequirementsOutcome>,
}

impl HmdDiagnosticOutcome {
    pub fn failure(
        stage: AndroidOpenXrDiagnosticStage,
        detail: impl Into<String>,
    ) -> Self {
        Self {
            stage_reached: stage,
            ok: false,
            detail: detail.into(),
            hmd: None,
            runtime_name: None,
            vulkan_graphics: None,
        }
    }
}

pub fn format_openxr_api_version(major: u16, minor: u16, patch: u32) -> String {
    format!("{major}.{minor}.{patch}")
}

/// Mirrors the Windows `openxr_vulkan` graphics-requirements admission classification (read-only).
pub fn classify_vulkan_graphics_requirements_outcome(
    vulkan_enable2_advertised: bool,
    vulkan_enable2_loaded: bool,
    query_succeeded: Option<(String, String)>,
    query_error: Option<String>,
) -> VulkanGraphicsRequirementsOutcome {
    if !vulkan_enable2_advertised {
        return VulkanGraphicsRequirementsOutcome::RuntimeMissingVulkanEnable2;
    }
    if !vulkan_enable2_loaded {
        return VulkanGraphicsRequirementsOutcome::Enable2NotLoadedOnInstance;
    }
    match query_succeeded {
        Some((min_api, max_api)) => VulkanGraphicsRequirementsOutcome::Queried { min_api, max_api },
        None => VulkanGraphicsRequirementsOutcome::QueryFailed {
            detail: query_error.unwrap_or_else(|| "xrGetVulkanGraphicsRequirements2KHR failed".into()),
        },
    }
}

const VULKAN_GRAPHICS_LOG_DISCLAIMER: &str =
    "(informational min/max API only; does not prove graphics-device selection or session compatibility)";

pub fn log_vulkan_graphics_requirements(outcome: &VulkanGraphicsRequirementsOutcome) {
    match outcome {
        VulkanGraphicsRequirementsOutcome::RuntimeMissingVulkanEnable2 => {
            log::info!(
                "{LOG_PREFIX}: HMD probe ok; Vulkan enable2 extension not advertised by runtime \
                 (Vulkan graphics-requirements skipped; ordinary game continues)"
            );
        }
        VulkanGraphicsRequirementsOutcome::Enable2NotLoadedOnInstance => {
            log::warn!(
                "{LOG_PREFIX}: HMD probe ok; XR_KHR_vulkan_enable2 advertised but not loaded on \
                 OpenXR instance (Vulkan graphics-requirements skipped)"
            );
        }
        VulkanGraphicsRequirementsOutcome::Queried { min_api, max_api } => {
            log::info!(
                "{LOG_PREFIX}: Vulkan graphics requirements {VULKAN_GRAPHICS_LOG_DISCLAIMER}: \
                 min_api={min_api}; max_api={max_api}"
            );
        }
        VulkanGraphicsRequirementsOutcome::QueryFailed { detail } => {
            log::warn!(
                "{LOG_PREFIX}: HMD probe ok; Vulkan graphics-requirements query failed: {detail} \
                 (HMD detection succeeded; no VkDevice/session created)"
            );
        }
    }
}

#[cfg(target_os = "android")]
fn probe_vulkan_graphics_requirements(
    instance: &xr::Instance,
    system: xr::SystemId,
    vulkan_enable2_advertised: bool,
) -> VulkanGraphicsRequirementsOutcome {
    let loaded = instance.exts().khr_vulkan_enable2.is_some();
    if !vulkan_enable2_advertised || !loaded {
        return classify_vulkan_graphics_requirements_outcome(vulkan_enable2_advertised, loaded, None, None);
    }
    match instance.graphics_requirements::<xr::Vulkan>(system) {
        Ok(requirements) => classify_vulkan_graphics_requirements_outcome(
            true,
            true,
            Some((
                format_openxr_api_version(
                    requirements.min_api_version_supported.major(),
                    requirements.min_api_version_supported.minor(),
                    requirements.min_api_version_supported.patch(),
                ),
                format_openxr_api_version(
                    requirements.max_api_version_supported.major(),
                    requirements.max_api_version_supported.minor(),
                    requirements.max_api_version_supported.patch(),
                ),
            )),
            None,
        ),
        Err(result) => classify_vulkan_graphics_requirements_outcome(
            true,
            true,
            None,
            Some(format!("{result:?}")),
        ),
    }
}

pub fn log_hmd_diagnostic(outcome: &HmdDiagnosticOutcome) {
    if outcome.ok {
        let runtime = outcome
            .runtime_name
            .as_deref()
            .unwrap_or("<unknown runtime>");
        match outcome.hmd {
            Some(HmdAvailability::Available { system_id }) => {
                log::info!(
                    "{LOG_PREFIX}: success at {:?}; runtime={runtime}; HMD form factor available (system_id={system_id})",
                    outcome.stage_reached
                );
            }
            Some(HmdAvailability::Unavailable) => {
                log::info!(
                    "{LOG_PREFIX}: success at {:?}; runtime={runtime}; no HEAD_MOUNTED_DISPLAY (ordinary game continues)",
                    outcome.stage_reached
                );
            }
            None => {
                log::info!(
                    "{LOG_PREFIX}: success at {:?}; runtime={runtime}",
                    outcome.stage_reached
                );
            }
        }
        if let Some(vk) = &outcome.vulkan_graphics {
            log_vulkan_graphics_requirements(vk);
        }
        return;
    }
    log::error!(
        "{LOG_PREFIX}: failed at {:?}: {} (ordinary game continues)",
        outcome.stage_reached,
        outcome.detail
    );
}

#[cfg(target_os = "android")]
struct AndroidOpenXrProbeSession {
    #[allow(dead_code)]
    instance: xr::Instance,
    #[allow(dead_code)]
    entry: xr::Entry,
}

#[cfg(target_os = "android")]
impl Drop for AndroidOpenXrProbeSession {
    fn drop(&mut self) {
        // `Instance` and `Entry` drop here while the `AndroidApp` JNI refs are still valid.
    }
}

/// Runs loader init, minimal instance creation, and HMD form-factor probe.
/// Destroys OpenXR handles before returning so the Activity can outlive the probe.
#[cfg(target_os = "android")]
pub fn run_startup_hmd_diagnostic(
    app: &winit::platform::android::activity::AndroidApp,
) -> HmdDiagnosticOutcome {
    let java_vm = app.vm_as_ptr();
    let activity = app.activity_as_ptr();
    if let Err(reason) = admit_activity_jni_pointers(java_vm, activity) {
        let outcome = HmdDiagnosticOutcome::failure(
            AndroidOpenXrDiagnosticStage::ActivityPointers,
            reason,
        );
        log_hmd_diagnostic(&outcome);
        return outcome;
    }

    // SAFETY: pointers come from the live `AndroidApp` and are only used until this function returns.
    let platform_info = unsafe { xr::AndroidPlatformInfo::new(java_vm, activity) };

    let entry = match unsafe { xr::Entry::load(&platform_info) } {
        Ok(entry) => entry,
        Err(xr::EntryError::Load(err)) => {
            let outcome = HmdDiagnosticOutcome::failure(
                AndroidOpenXrDiagnosticStage::LoaderSharedLibrary,
                format!(
                    "could not load libopenxr_loader.so ({err}); package must ship a matching loader .so (no automatic download)"
                ),
            );
            log_hmd_diagnostic(&outcome);
            return outcome;
        }
        Err(xr::EntryError::Xr(result)) => {
            let outcome = HmdDiagnosticOutcome::failure(
                AndroidOpenXrDiagnosticStage::LoaderInit,
                format!(
                    "xrInitializeLoaderKHR failed ({result}); verify Activity JNI refs and XR_KHR_loader_init_android"
                ),
            );
            log_hmd_diagnostic(&outcome);
            return outcome;
        }
    };

    let extensions = match entry.enumerate_extensions() {
        Ok(ext) => ext,
        Err(result) => {
            let outcome = HmdDiagnosticOutcome::failure(
                AndroidOpenXrDiagnosticStage::EnumerateExtensions,
                format!("xrEnumerateInstanceExtensionProperties failed ({result})"),
            );
            log_hmd_diagnostic(&outcome);
            return outcome;
        }
    };

    if let Err(reason) = admit_android_openxr_loader_prerequisites(
        extensions.khr_loader_init_android,
        extensions.khr_android_create_instance,
    ) {
        let outcome = HmdDiagnosticOutcome::failure(
            AndroidOpenXrDiagnosticStage::LoaderPrerequisites,
            reason,
        );
        log_hmd_diagnostic(&outcome);
        return outcome;
    }

    let vulkan_enable2_advertised = extensions.khr_vulkan_enable2;

    let mut required = xr::ExtensionSet::default();
    required.khr_android_create_instance = true;
    required.khr_vulkan_enable2 = vulkan_enable2_advertised;

    let instance = match entry.create_instance(
        &xr::ApplicationInfo {
            application_name: "air-native",
            engine_name: "air-native",
            ..Default::default()
        },
        &required,
        &[],
        &platform_info,
    ) {
        Ok(instance) => instance,
        Err(result) => {
            let outcome = HmdDiagnosticOutcome::failure(
                AndroidOpenXrDiagnosticStage::CreateInstance,
                format!("xrCreateInstance failed ({result})"),
            );
            log_hmd_diagnostic(&outcome);
            return outcome;
        }
    };

    let runtime_name = instance
        .properties()
        .ok()
        .map(|props| props.runtime_name.to_string());

    let hmd = match instance.system(xr::FormFactor::HEAD_MOUNTED_DISPLAY) {
        Ok(system_id) => {
            let vulkan_graphics = Some(probe_vulkan_graphics_requirements(
                &instance,
                system_id,
                vulkan_enable2_advertised,
            ));
            let outcome = HmdDiagnosticOutcome {
                stage_reached: AndroidOpenXrDiagnosticStage::VulkanGraphicsRequirements,
                ok: true,
                detail: String::new(),
                hmd: Some(HmdAvailability::Available {
                    system_id: system_id.into_raw() as u64,
                }),
                runtime_name: runtime_name.clone(),
                vulkan_graphics,
            };
            log_hmd_diagnostic(&outcome);
            let _guard = AndroidOpenXrProbeSession { instance, entry };
            return outcome;
        }
        Err(xr::sys::Result::ERROR_FORM_FACTOR_UNAVAILABLE) => HmdAvailability::Unavailable,
        Err(result) => {
            let outcome = HmdDiagnosticOutcome::failure(
                AndroidOpenXrDiagnosticStage::HmdFormFactor,
                format!("xrGetSystem(HEAD_MOUNTED_DISPLAY) failed ({result})"),
            );
            log_hmd_diagnostic(&outcome);
            drop(instance);
            drop(entry);
            return outcome;
        }
    };

    let outcome = HmdDiagnosticOutcome {
        stage_reached: AndroidOpenXrDiagnosticStage::HmdFormFactor,
        ok: true,
        detail: String::new(),
        hmd: Some(hmd),
        runtime_name,
        vulkan_graphics: None,
    };
    log_hmd_diagnostic(&outcome);

    let _guard = AndroidOpenXrProbeSession { instance, entry };
    outcome
}

#[cfg(target_os = "android")]
pub fn android_gameplay_instance_extensions(
    vulkan_enable2_advertised: bool,
) -> Result<xr::ExtensionSet, &'static str> {
    if !vulkan_enable2_advertised {
        return Err("OpenXR gameplay requires XR_KHR_vulkan_enable2 advertised by runtime");
    }
    let mut required = xr::ExtensionSet::default();
    required.khr_android_create_instance = true;
    required.khr_vulkan_enable2 = true;
    Ok(required)
}

#[cfg(all(target_os = "android", feature = "openxr-android-gameplay"))]
struct AndroidGameplayLifetime {
    _entry: xr::Entry,
}

#[cfg(all(target_os = "android", feature = "openxr-android-gameplay"))]
struct AndroidLifecycleGate {
    phase: std::cell::Cell<AndroidActivityPlayPhase>,
    activity_terminal: std::cell::Cell<bool>,
}

/// Non-blocking `poll_events` timeout for the shared OpenXR runner (android-activity 0.6.1 maps `None` → `ALooper_pollOnce(-1)`).
#[cfg(all(target_os = "android", feature = "openxr-android-gameplay"))]
const OPENXR_RUNNER_POLL_TIMEOUT: std::time::Duration = std::time::Duration::ZERO;

#[cfg(all(target_os = "android", feature = "openxr-android-gameplay"))]
impl AndroidLifecycleGate {
    fn new() -> Self {
        Self {
            phase: std::cell::Cell::new(AndroidActivityPlayPhase::NotResumed),
            activity_terminal: std::cell::Cell::new(false),
        }
    }

    fn ingest_main_event(&self, event: winit::platform::android::activity::MainEvent<'_>) {
        use winit::platform::android::activity::MainEvent;
        let kind = match event {
            MainEvent::Start => AndroidLifecycleKind::Start,
            MainEvent::Resume { .. } => AndroidLifecycleKind::Resume,
            MainEvent::Pause => AndroidLifecycleKind::Pause,
            MainEvent::Stop => AndroidLifecycleKind::Stop,
            MainEvent::Destroy => AndroidLifecycleKind::Destroy,
            _ => return,
        };
        let (phase, terminal) =
            apply_android_lifecycle_event(self.phase.get(), kind);
        self.phase.set(phase);
        if terminal {
            self.activity_terminal.set(true);
        }
    }

    fn poll_events(
        &self,
        app: &winit::platform::android::activity::AndroidApp,
        timeout: Option<std::time::Duration>,
    ) {
        use winit::platform::android::activity::PollEvent;
        app.poll_events(timeout, |event| {
            if let PollEvent::Main(main) = event {
                self.ingest_main_event(main);
            }
        });
    }

    fn platform_poll(&self) -> crate::gfx::OpenXrPlatformPoll {
        map_activity_phase_to_platform_poll(self.phase.get(), self.activity_terminal.get())
    }

    fn activity_alive(&self) -> bool {
        !self.activity_terminal.get()
    }

    fn wait_until_resumed(
        &self,
        app: &winit::platform::android::activity::AndroidApp,
    ) -> Result<(), String> {
        while self.activity_alive() && self.phase.get() != AndroidActivityPlayPhase::Resumed {
            self.poll_events(app, Some(std::time::Duration::from_millis(50)));
        }
        if self.activity_alive() {
            Ok(())
        } else {
            Err("Activity destroyed before first resume".into())
        }
    }
}

#[cfg(all(target_os = "android", feature = "openxr-android-gameplay"))]
fn load_android_openxr_entry_for_activity(
    app: &winit::platform::android::activity::AndroidApp,
) -> Result<xr::Entry, String> {
    let java_vm = app.vm_as_ptr();
    let activity = app.activity_as_ptr();
    admit_activity_jni_pointers(java_vm, activity).map_err(String::from)?;
    let platform_info = unsafe { xr::AndroidPlatformInfo::new(java_vm, activity) };
    match unsafe { xr::Entry::load(&platform_info) } {
        Ok(entry) => Ok(entry),
        Err(xr::EntryError::Load(err)) => Err(format!(
            "could not load libopenxr_loader.so ({err}); package must ship a matching loader .so"
        )),
        Err(xr::EntryError::Xr(result)) => Err(format!(
            "xrInitializeLoaderKHR failed ({result}); verify Activity JNI refs and XR_KHR_loader_init_android"
        )),
    }
}

#[cfg(all(target_os = "android", feature = "openxr-android-gameplay"))]
fn create_android_openxr_gameplay_instance(
    entry: &xr::Entry,
    app: &winit::platform::android::activity::AndroidApp,
) -> Result<xr::Instance, String> {
    let java_vm = app.vm_as_ptr();
    let activity = app.activity_as_ptr();
    admit_activity_jni_pointers(java_vm, activity).map_err(String::from)?;
    let platform_info = unsafe { xr::AndroidPlatformInfo::new(java_vm, activity) };

    let extensions = entry
        .enumerate_extensions()
        .map_err(|result| format!("xrEnumerateInstanceExtensionProperties failed ({result})"))?;

    admit_android_openxr_loader_prerequisites(
        extensions.khr_loader_init_android,
        extensions.khr_android_create_instance,
    )
    .map_err(String::from)?;

    let required = android_gameplay_instance_extensions(extensions.khr_vulkan_enable2)
        .map_err(String::from)?;

    entry
        .create_instance(
            &xr::ApplicationInfo {
                application_name: "air-native",
                engine_name: "air-native",
                ..Default::default()
            },
            &required,
            &[],
            &platform_info,
        )
        .map_err(|result| format!("xrCreateInstance failed ({result})"))
}

/// Activity-thread OpenXR gameplay host: loader + `Instance` for Activity lifetime, shared gameplay runner.
/// Does not enter the ordinary winit loop; does not assert headset/runtime acceptance (debug wiring only).
#[cfg(all(target_os = "android", feature = "openxr-android-gameplay"))]
pub fn run_android_openxr_gameplay_activity_host(
    app: winit::platform::android::activity::AndroidApp,
) -> Result<(), String> {
    let entry = load_android_openxr_entry_for_activity(&app)?;
    let _lifetime = AndroidGameplayLifetime { _entry: entry };
    let entry = &_lifetime._entry;

    let gate = AndroidLifecycleGate::new();
    gate.poll_events(&app, Some(OPENXR_RUNNER_POLL_TIMEOUT));

    log::info!(
        "{GAMEPLAY_LOG_PREFIX}: waiting for Activity resume before OpenXR session (no winit fallback)"
    );
    if let Err(reason) = gate.wait_until_resumed(&app) {
        log::warn!("{GAMEPLAY_LOG_PREFIX}: {reason}");
        return Ok(());
    }

    while gate.activity_alive() {
        let instance = create_android_openxr_gameplay_instance(entry, &app)?;
        log::info!("{GAMEPLAY_LOG_PREFIX}: starting shared OpenXR gameplay runner");

        let poll_gate = &gate;
        let app_poll = &app;
        let run = crate::gfx::run_openxr_gameplay_after_instance(
            instance,
            None,
            move || {
                poll_gate.poll_events(app_poll, Some(OPENXR_RUNNER_POLL_TIMEOUT));
                poll_gate.platform_poll()
            },
        );

        match run {
            Ok(()) => log::info!("{GAMEPLAY_LOG_PREFIX}: OpenXR gameplay runner returned"),
            Err(error) => {
                log::error!("{GAMEPLAY_LOG_PREFIX}: runner error: {error}");
                if !gate.activity_alive() {
                    break;
                }
                // Pause/stop surface as runner exit; hold until resume or destroy.
            }
        }

        if !gate.activity_alive() {
            break;
        }
        if gate.phase.get() == AndroidActivityPlayPhase::Resumed {
            log::warn!(
                "{GAMEPLAY_LOG_PREFIX}: runner returned while still resumed; exiting host loop"
            );
            break;
        }
        log::info!("{GAMEPLAY_LOG_PREFIX}: paused; waiting for resume");
        gate.wait_until_resumed(&app)?;
    }

    log::info!("{GAMEPLAY_LOG_PREFIX}: Activity teardown complete");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn null_vm_is_rejected() {
        let err = admit_activity_jni_pointers(ptr::null_mut(), 1 as *mut c_void).unwrap_err();
        assert!(err.contains("JavaVM"));
    }

    #[test]
    fn null_activity_is_rejected() {
        let err = admit_activity_jni_pointers(1 as *mut c_void, ptr::null_mut()).unwrap_err();
        assert!(err.contains("activity_as_ptr"));
    }

    #[test]
    fn loader_init_extension_is_required() {
        let err =
            admit_android_openxr_loader_prerequisites(false, true).unwrap_err();
        assert!(err.contains("loader_init_android"));
    }

    #[test]
    fn android_create_instance_extension_is_required() {
        let err =
            admit_android_openxr_loader_prerequisites(true, false).unwrap_err();
        assert!(err.contains("android_create_instance"));
    }

    #[test]
    fn satisfied_prerequisites_pass() {
        admit_android_openxr_loader_prerequisites(true, true).unwrap();
    }

    #[test]
    fn failure_outcome_logs_without_panic() {
        let outcome = HmdDiagnosticOutcome::failure(
            AndroidOpenXrDiagnosticStage::LoaderSharedLibrary,
            "synthetic",
        );
        log_hmd_diagnostic(&outcome);
        assert!(!outcome.ok);
    }

    #[test]
    fn api_version_formatting() {
        assert_eq!(format_openxr_api_version(1, 2, 0), "1.2.0");
    }

    #[test]
    fn vulkan_outcome_when_runtime_omits_enable2() {
        let o = classify_vulkan_graphics_requirements_outcome(false, false, None, None);
        assert_eq!(o, VulkanGraphicsRequirementsOutcome::RuntimeMissingVulkanEnable2);
    }

    #[test]
    fn vulkan_outcome_when_enable2_not_loaded() {
        let o = classify_vulkan_graphics_requirements_outcome(true, false, None, None);
        assert_eq!(o, VulkanGraphicsRequirementsOutcome::Enable2NotLoadedOnInstance);
    }

    #[test]
    fn vulkan_outcome_when_query_succeeds() {
        let o = classify_vulkan_graphics_requirements_outcome(
            true,
            true,
            Some(("1.1.0".into(), "1.3.0".into())),
            None,
        );
        assert_eq!(
            o,
            VulkanGraphicsRequirementsOutcome::Queried {
                min_api: "1.1.0".into(),
                max_api: "1.3.0".into(),
            }
        );
    }

    #[test]
    fn vulkan_outcome_when_query_fails() {
        let o = classify_vulkan_graphics_requirements_outcome(
            true,
            true,
            None,
            Some("OpenXR ERROR_RUNTIME_UNAVAILABLE".into()),
        );
        assert!(matches!(
            o,
            VulkanGraphicsRequirementsOutcome::QueryFailed { .. }
        ));
    }

    #[test]
    fn vulkan_graphics_log_paths_do_not_panic() {
        for outcome in [
            VulkanGraphicsRequirementsOutcome::RuntimeMissingVulkanEnable2,
            VulkanGraphicsRequirementsOutcome::Enable2NotLoadedOnInstance,
            VulkanGraphicsRequirementsOutcome::Queried {
                min_api: "1.0.0".into(),
                max_api: "1.2.0".into(),
            },
            VulkanGraphicsRequirementsOutcome::QueryFailed {
                detail: "synthetic".into(),
            },
        ] {
            log_vulkan_graphics_requirements(&outcome);
        }
    }

    #[test]
    fn resume_enables_play_phase() {
        let (phase, terminal) = apply_android_lifecycle_event(
            AndroidActivityPlayPhase::NotResumed,
            AndroidLifecycleKind::Resume,
        );
        assert_eq!(phase, AndroidActivityPlayPhase::Resumed);
        assert!(!terminal);
    }

    #[test]
    fn pause_after_resume_blocks_render_phase() {
        let (phase, _) = apply_android_lifecycle_event(
            AndroidActivityPlayPhase::Resumed,
            AndroidLifecycleKind::Pause,
        );
        assert_eq!(phase, AndroidActivityPlayPhase::NotResumed);
    }

    #[test]
    fn stop_after_resume_blocks_render_phase() {
        let (phase, _) = apply_android_lifecycle_event(
            AndroidActivityPlayPhase::Resumed,
            AndroidLifecycleKind::Stop,
        );
        assert_eq!(phase, AndroidActivityPlayPhase::NotResumed);
    }

    #[test]
    fn destroy_marks_activity_terminal() {
        let (phase, terminal) = apply_android_lifecycle_event(
            AndroidActivityPlayPhase::Resumed,
            AndroidLifecycleKind::Destroy,
        );
        assert_eq!(phase, AndroidActivityPlayPhase::Destroying);
        assert!(terminal);
    }

    #[cfg(feature = "openxr-vulkan")]
    #[test]
    fn platform_poll_requests_shutdown_while_paused() {
        use crate::gfx::OpenXrPlatformPoll;
        assert_eq!(
            map_activity_phase_to_platform_poll(AndroidActivityPlayPhase::NotResumed, false),
            OpenXrPlatformPoll::RequestShutdown
        );
        assert_eq!(
            map_activity_phase_to_platform_poll(AndroidActivityPlayPhase::Resumed, false),
            OpenXrPlatformPoll::Continue
        );
        assert_eq!(
            map_activity_phase_to_platform_poll(AndroidActivityPlayPhase::Resumed, true),
            OpenXrPlatformPoll::RequestShutdown
        );
    }

    #[cfg(feature = "openxr-vulkan")]
    #[test]
    fn render_gate_matches_resumed_phase() {
        assert!(!android_activity_may_render_openxr(
            AndroidActivityPlayPhase::NotResumed,
            false
        ));
        assert!(android_activity_may_render_openxr(
            AndroidActivityPlayPhase::Resumed,
            false
        ));
        assert!(!android_activity_may_render_openxr(
            AndroidActivityPlayPhase::Resumed,
            true
        ));
    }
}