//! OpenXR Vulkan session + wgpu 24 HAL import (opt-in `openxr-vulkan` feature).
//! Windows and Android compile this module; stereo swapchain and desktop `--vr` host are Windows-only.
//! Does not wire the game loop, swapchains, or composition layers.

use std::sync::{Arc, Mutex};

use ash::vk;
use ash::vk::Handle as _;
use openxr as xr;
use wgpu_hal::vulkan::Instance as HalVulkanInstance;
use wgpu_hal::api::Vulkan as VulkanHal;
use wgpu_hal::DropCallback;

/// Retains OpenXR-created Vulkan handles until the OpenXR session and wgpu-hal consumers release them.
struct VulkanXrGpuOwner {
    entry: ash::Entry,
    vk_instance: vk::Instance,
    vk_device: Mutex<Option<vk::Device>>,
}

impl VulkanXrGpuOwner {
    fn register_device(&self, device: vk::Device) {
        *self.vk_device.lock().expect("VulkanXrGpuOwner device lock") = Some(device);
    }
}

impl Drop for VulkanXrGpuOwner {
    fn drop(&mut self) {
        unsafe {
            let instance = ash::Instance::load(self.entry.static_fn(), self.vk_instance);
            if let Some(device_handle) = self.vk_device.lock().expect("VulkanXrGpuOwner device lock").take()
            {
                let device = ash::Device::load(instance.fp_v1_0(), device_handle);
                device.destroy_device(None);
            }
            instance.destroy_instance(None);
        }
    }
}

/// OpenXR + Vulkan objects exposed to `openxr_frame` and future XR host wiring.
pub struct VulkanOpenXrSession {
    pub blend_mode: xr::EnvironmentBlendMode,
    pub frame_stream: xr::FrameStream<xr::Vulkan>,
    pub frame_waiter: xr::FrameWaiter,
    pub session: xr::Session<xr::Vulkan>,
    pub queue: wgpu::Queue,
    pub device: wgpu::Device,
    pub wgpu_adapter: wgpu::Adapter,
    pub wgpu_instance: wgpu::Instance,
    _gpu_owner: Arc<VulkanXrGpuOwner>,
}

#[derive(Debug)]
pub enum VulkanOpenXrError {
    Message(&'static str),
    OpenXr(xr::sys::Result),
    Vulkan(ash::vk::Result),
    WgpuHal(wgpu_hal::InstanceError),
    WgpuDevice(wgpu::RequestDeviceError),
    Ash(String),
}

impl From<xr::sys::Result> for VulkanOpenXrError {
    fn from(value: xr::sys::Result) -> Self {
        Self::OpenXr(value)
    }
}

impl std::fmt::Display for VulkanOpenXrError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Message(m) => f.write_str(m),
            Self::OpenXr(r) => write!(f, "OpenXR {r:?}"),
            Self::Vulkan(r) => write!(f, "Vulkan {r:?}"),
            Self::WgpuHal(e) => write!(f, "wgpu-hal instance: {e}"),
            Self::WgpuDevice(e) => write!(f, "wgpu device: {e:?}"),
            Self::Ash(e) => write!(f, "ash: {e}"),
        }
    }
}

impl std::error::Error for VulkanOpenXrError {}

pub mod admission {
    use super::*;

    pub const VIEW_CONFIGURATION: xr::ViewConfigurationType = xr::ViewConfigurationType::PRIMARY_STEREO;

    /// Runtime must expose `XR_KHR_vulkan_enable2`; legacy `khr_vulkan_enable` alone is rejected.
    pub fn admit_extension_set(extensions: &xr::ExtensionSet) -> Result<(), &'static str> {
        if !extensions.khr_vulkan_enable2 {
            return Err("XR_KHR_vulkan_enable2 is required");
        }
        Ok(())
    }

    pub fn admit_vulkan_enable2_loaded(xr_instance: &xr::Instance) -> Result<(), &'static str> {
        if xr_instance.exts().khr_vulkan_enable2.is_none() {
            return Err("OpenXR instance did not load KHR_vulkan_enable2");
        }
        Ok(())
    }

    pub fn admit_graphics_requirements(
        requirements: &xr::vulkan::Requirements,
        target: xr::Version,
    ) -> Result<(), &'static str> {
        if target < requirements.min_api_version_supported {
            return Err("target Vulkan API below OpenXR minimum");
        }
        if xr::Version::new(target.major(), target.minor(), 0) > requirements.max_api_version_supported {
            return Err("target Vulkan API above OpenXR tested version");
        }
        Ok(())
    }

    pub fn admit_vulkan_loader_version(
        entry: &ash::Entry,
        requirements: &xr::vulkan::Requirements,
    ) -> Result<u32, &'static str> {
        let loader_version = unsafe { entry.try_enumerate_instance_version() }
            .map_err(|_| "Vulkan loader enumerate_instance_version failed")?
            .unwrap_or(vk::API_VERSION_1_0);
        let loader_xr = xr::Version::new(
            vk::api_version_major(loader_version) as u16,
            vk::api_version_minor(loader_version) as u16,
            vk::api_version_patch(loader_version),
        );
        if loader_xr < requirements.min_api_version_supported {
            return Err("Vulkan loader API below OpenXR minimum");
        }
        Ok(loader_version)
    }

    /// Air renderer needs graphics and compute on one queue (same family as wgpu-hal open path).
    pub fn select_graphics_compute_queue_family(
        families: &[vk::QueueFamilyProperties],
    ) -> Result<u32, &'static str> {
        families
            .iter()
            .enumerate()
            .find_map(|(index, family)| {
                let flags = family.queue_flags;
                if flags.contains(vk::QueueFlags::GRAPHICS) && flags.contains(vk::QueueFlags::COMPUTE) {
                    Some(index as u32)
                } else {
                    None
                }
            })
            .ok_or("no Vulkan queue family with GRAPHICS and COMPUTE")
    }

    pub fn admit_wgpu_features(supported: wgpu::Features, required: wgpu::Features) -> Result<(), &'static str> {
        if !supported.contains(required) {
            return Err("wgpu adapter does not expose renderer required_features");
        }
        Ok(())
    }

    pub fn admit_wgpu_limits(supported: &wgpu::Limits, required: &wgpu::Limits) -> Result<(), &'static str> {
        if !required.check_limits(supported) {
            return Err("Vulkan adapter limits below renderer contract");
        }
        Ok(())
    }

    pub fn pick_vk_api_version(
        requirements: &xr::vulkan::Requirements,
        preferred: u32,
        loader_version: u32,
    ) -> Result<u32, &'static str> {
        let min = vk::make_api_version(
            0,
            requirements.min_api_version_supported.major() as u32,
            requirements.min_api_version_supported.minor() as u32,
            requirements.min_api_version_supported.patch() as u32,
        );
        let picked = preferred.min(loader_version);
        if picked < min {
            return Err("Vulkan API below OpenXR minimum");
        }
        admit_graphics_requirements(requirements, xr::Version::new(
            vk::api_version_major(picked) as u16,
            vk::api_version_minor(picked) as u16,
            0,
        ))?;
        Ok(picked)
    }

    pub fn default_vk_target_version() -> xr::Version {
        xr::Version::new(1, 2, 0)
    }

    /// Load the platform Vulkan loader for enable2 session construction.
    ///
    /// Uses `ash` with the `loaded` feature (`Entry::load`). Windows resolves `vulkan-1.dll`;
    /// Android resolves `libvulkan.so` from the process namespace (NDK stub or device loader).
    /// Hosts must ensure `libvulkan.so` is available before calling `create_session_with_guard`.
    pub fn load_vulkan_entry() -> Result<ash::Entry, super::VulkanOpenXrError> {
        unsafe { ash::Entry::load() }.map_err(|e| super::VulkanOpenXrError::Ash(e.to_string()))
    }

    /// Hosts must pass [`crate::gfx::GpuRenderer::vulkan_openxr_device_descriptor`] into session creation
    /// and build the gameplay renderer from the returned `device`/`queue` without a second adapter request.
    pub fn admit_renderer_session_device_queue(
        session: &super::VulkanOpenXrSession,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
    ) -> Result<(), &'static str> {
        if device != &session.device {
            return Err("renderer device must be VulkanOpenXrSession.device");
        }
        if queue != &session.queue {
            return Err("renderer queue must be VulkanOpenXrSession.queue");
        }
        Ok(())
    }

    pub fn admit_openxr_gameplay_session(session: &super::VulkanOpenXrSession) -> Result<(), &'static str> {
        if session.wgpu_adapter.get_info().backend != wgpu::Backend::Vulkan {
            return Err("OpenXR gameplay renderer requires Vulkan wgpu backend");
        }
        Ok(())
    }
}

/// Build an OpenXR instance with Vulkan enable2 only (pure admission helper for hosts).
pub fn enabled_instance_extensions() -> xr::ExtensionSet {
    let mut extensions = xr::ExtensionSet::default();
    extensions.khr_vulkan_enable2 = true;
    extensions
}

fn hal_instance_drop_callback(owner: Arc<VulkanXrGpuOwner>) -> Option<DropCallback> {
    Some(Box::new(move || drop(owner)))
}

/// Create `Session` + frame pump + wgpu `Device`/`Queue` on the runtime-selected GPU.
///
/// Pass `device_descriptor` from [`crate::gfx::GpuRenderer::vulkan_openxr_device_descriptor`].
/// Construct gameplay with [`crate::gfx::GpuRenderer::new_from_vulkan_openxr_session`]
/// using the same `device`/`queue` handles (submissions must target the OpenXR queue).
///
/// # Safety
///
/// Respects `XR_KHR_vulkan_enable2` ordering: graphics requirements, Vulkan instance/device creation,
/// then session binding. Vulkan handles outlive the OpenXR `Session` via `Arc<VulkanXrGpuOwner>`,
/// wgpu-hal drop callbacks, and the OpenXR session drop guard; drop `VulkanOpenXrSession` fields in
/// the default order (frame stream → session → queue/device → wgpu instance) before unloading the
/// OpenXR runtime.
pub unsafe fn create_session_with_guard(
    xr_instance: &xr::Instance,
    system: xr::SystemId,
    device_descriptor: &wgpu::DeviceDescriptor<'_>,
    vk_target: xr::Version,
) -> Result<VulkanOpenXrSession, VulkanOpenXrError> {
    admission::admit_vulkan_enable2_loaded(xr_instance).map_err(VulkanOpenXrError::Message)?;

    let requirements = xr_instance
        .graphics_requirements::<xr::Vulkan>(system)
        .map_err(VulkanOpenXrError::OpenXr)?;
    admission::admit_graphics_requirements(&requirements, vk_target).map_err(VulkanOpenXrError::Message)?;

    let vk_entry = admission::load_vulkan_entry()?;
    let loader_version =
        admission::admit_vulkan_loader_version(&vk_entry, &requirements).map_err(VulkanOpenXrError::Message)?;

    let preferred_vk_version = vk::make_api_version(0, vk_target.major() as u32, vk_target.minor() as u32, vk_target.patch() as u32);
    let instance_api_version = admission::pick_vk_api_version(&requirements, preferred_vk_version, loader_version)
        .map_err(VulkanOpenXrError::Message)?;

    let instance_flags = wgpu::InstanceFlags::default();
    let enabled_instance_extensions =
        HalVulkanInstance::desired_extensions(&vk_entry, instance_api_version, instance_flags)
            .map_err(VulkanOpenXrError::WgpuHal)?;

    let instance_extension_ptrs: Vec<*const std::ffi::c_char> = enabled_instance_extensions
        .iter()
        .map(|name| name.as_ptr())
        .collect();

    let vk_app_info = vk::ApplicationInfo::default().api_version(instance_api_version);
    let vk_instance_info = vk::InstanceCreateInfo::default()
        .application_info(&vk_app_info)
        .enabled_extension_names(&instance_extension_ptrs);

    let vk_instance_raw = xr_instance
        .create_vulkan_instance(
            system,
            std::mem::transmute(vk_entry.static_fn().get_instance_proc_addr),
            (&vk_instance_info as *const vk::InstanceCreateInfo).cast(),
        )
        .map_err(VulkanOpenXrError::OpenXr)?
        .map_err(|code| VulkanOpenXrError::Vulkan(vk::Result::from_raw(code)))?;
    let vk_instance_handle = vk::Instance::from_raw(vk_instance_raw as _);

    let vk_physical_device_raw = xr_instance
        .vulkan_graphics_device(system, vk_instance_raw)
        .map_err(|e| {
            unsafe {
                let orphan = ash::Instance::load(vk_entry.static_fn(), vk_instance_handle);
                orphan.destroy_instance(None);
            }
            VulkanOpenXrError::OpenXr(e)
        })?;
    let vk_physical_device = vk::PhysicalDevice::from_raw(vk_physical_device_raw as _);

    let gpu_owner = Arc::new(VulkanXrGpuOwner {
        entry: vk_entry.clone(),
        vk_instance: vk_instance_handle,
        vk_device: Mutex::new(None),
    });

    let vk_instance = ash::Instance::load(vk_entry.static_fn(), vk_instance_handle);

    let hal_instance_owner = Arc::clone(&gpu_owner);
    let hal_instance = HalVulkanInstance::from_raw(
        vk_entry.clone(),
        vk_instance,
        instance_api_version,
        0,
        None,
        enabled_instance_extensions,
        instance_flags,
        false,
        hal_instance_drop_callback(hal_instance_owner),
    )
    .map_err(VulkanOpenXrError::WgpuHal)?;

    let exposed = hal_instance
        .expose_adapter(vk_physical_device)
        .ok_or(VulkanOpenXrError::Message(
            "wgpu-hal could not expose the OpenXR Vulkan physical device",
        ))?;
    admission::admit_wgpu_features(exposed.features, device_descriptor.required_features)
        .map_err(VulkanOpenXrError::Message)?;
    admission::admit_wgpu_limits(&exposed.capabilities.limits, &device_descriptor.required_limits)
        .map_err(VulkanOpenXrError::Message)?;

    let queue_families = unsafe {
        hal_instance
            .shared_instance()
            .raw_instance()
            .get_physical_device_queue_family_properties(vk_physical_device)
    };
    let queue_family_index = admission::select_graphics_compute_queue_family(&queue_families)
        .map_err(VulkanOpenXrError::Message)?;
    let queue_index = 0u32;

    let requested_features = device_descriptor.required_features;
    let enabled_device_extensions = exposed.adapter.required_device_extensions(requested_features);
    let device_extension_ptrs: Vec<*const std::ffi::c_char> = enabled_device_extensions
        .iter()
        .copied()
        .map(|name| name.as_ptr())
        .collect();

    let mut enabled_phd_features =
        exposed
            .adapter
            .physical_device_features(&enabled_device_extensions, requested_features);

    let queue_create_info = vk::DeviceQueueCreateInfo::default()
        .queue_family_index(queue_family_index)
        .queue_priorities(&[1.0]);
    let queue_create_infos = [queue_create_info];
    let pre_info = vk::DeviceCreateInfo::default()
        .queue_create_infos(&queue_create_infos)
        .enabled_extension_names(&device_extension_ptrs);
    let vk_device_info = enabled_phd_features.add_to_device_create(pre_info);
    let vk_device_raw = xr_instance
        .create_vulkan_device(
            system,
            std::mem::transmute(vk_entry.static_fn().get_instance_proc_addr),
            vk_physical_device.as_raw() as _,
            (&vk_device_info as *const vk::DeviceCreateInfo).cast(),
        )
        .map_err(VulkanOpenXrError::OpenXr)?
        .map_err(|code| VulkanOpenXrError::Vulkan(vk::Result::from_raw(code)))?;
    let vk_device_handle = vk::Device::from_raw(vk_device_raw as _);
    gpu_owner.register_device(vk_device_handle);

    let vk_device = ash::Device::load(
        ash::Instance::load(vk_entry.static_fn(), vk_instance_handle).fp_v1_0(),
        vk_device_handle,
    );

    let wgpu_instance = unsafe { wgpu::Instance::from_hal::<VulkanHal>(hal_instance) };
    let wgpu_adapter = unsafe { wgpu_instance.create_adapter_from_hal(exposed) };

    let device_owner_for_hal = Arc::clone(&gpu_owner);
    let hal_open_device = unsafe {
        wgpu_adapter.as_hal::<VulkanHal, _, _>(|hal_adapter| {
            let hal_adapter =
                hal_adapter.ok_or(VulkanOpenXrError::Message("Vulkan HAL adapter missing"))?;
            hal_adapter
                .device_from_raw(
                    vk_device,
                    hal_instance_drop_callback(device_owner_for_hal),
                    &enabled_device_extensions,
                    requested_features,
                    &device_descriptor.memory_hints,
                    queue_family_index,
                    queue_index,
                )
                .map_err(|_| VulkanOpenXrError::Message("wgpu-hal device_from_raw failed"))
        })?
    };

    let (device, queue) = unsafe {
        wgpu_adapter.create_device_from_hal::<VulkanHal>(hal_open_device, device_descriptor, None)
    }
    .map_err(VulkanOpenXrError::WgpuDevice)?;

    let session_info = xr::vulkan::SessionCreateInfo {
        instance: vk_instance_raw,
        physical_device: vk_physical_device_raw,
        device: vk_device_raw,
        queue_family_index,
        queue_index,
    };

    let (session, frame_waiter, frame_stream) = xr_instance
        .create_session_with_guard::<xr::Vulkan>(system, &session_info, Box::new(Arc::clone(&gpu_owner)))
        .map_err(VulkanOpenXrError::OpenXr)?;

    let blend_modes = xr_instance
        .enumerate_environment_blend_modes(system, admission::VIEW_CONFIGURATION)
        .map_err(VulkanOpenXrError::OpenXr)?;
    let blend_mode = blend_modes
        .first()
        .copied()
        .ok_or(VulkanOpenXrError::Message("no OpenXR environment blend modes"))?;

    Ok(VulkanOpenXrSession {
        _gpu_owner: gpu_owner,
        blend_mode,
        wgpu_instance,
        wgpu_adapter,
        device,
        queue,
        session,
        frame_waiter,
        frame_stream,
    })
}

/// Re-export frame adapter entry points for hosts that already own `FrameStream`/`FrameWaiter`.
/// Stereo gameplay submission lives in [`crate::gfx::GpuRenderer::submit_openxr_stereo_gameplay_frame`].
pub use crate::platform::openxr_frame::{
    begin_frame, stereo_projection_layer, stereo_projection_views, FrameTransaction,
    LocatedStereo, StereoEyeSubImage, TimingGate,
};

#[cfg(test)]
mod tests {
    use super::admission::*;
    use ash::vk;
    use openxr as xr;

    #[test]
    fn vulkan_enable2_required() {
        let mut supported = xr::ExtensionSet::default();
        assert!(admit_extension_set(&supported).is_err());
        supported.khr_vulkan_enable2 = true;
        assert!(admit_extension_set(&supported).is_ok());
    }

    #[test]
    fn graphics_requirements_window() {
        let reqs = xr::vulkan::Requirements {
            min_api_version_supported: xr::Version::new(1, 1, 0),
            max_api_version_supported: xr::Version::new(1, 3, 0),
        };
        assert!(admit_graphics_requirements(&reqs, xr::Version::new(1, 2, 0)).is_ok());
        assert!(admit_graphics_requirements(&reqs, xr::Version::new(1, 0, 0)).is_err());
        assert!(admit_graphics_requirements(&reqs, xr::Version::new(2, 0, 0)).is_err());
    }

    #[test]
    fn queue_family_requires_graphics_and_compute() {
        let families = [
            vk::QueueFamilyProperties {
                queue_flags: vk::QueueFlags::GRAPHICS,
                ..Default::default()
            },
            vk::QueueFamilyProperties {
                queue_flags: vk::QueueFlags::GRAPHICS | vk::QueueFlags::COMPUTE,
                ..Default::default()
            },
        ];
        assert_eq!(select_graphics_compute_queue_family(&families).unwrap(), 1);
        assert!(select_graphics_compute_queue_family(&families[..1]).is_err());
    }

    #[test]
    fn wgpu_feature_and_limit_admission() {
        let required = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES;
        let supported = wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES
            | wgpu::Features::TIMESTAMP_QUERY;
        assert!(admit_wgpu_features(supported, required).is_ok());
        assert!(admit_wgpu_features(wgpu::Features::empty(), required).is_err());

        let mut limits = wgpu::Limits::default();
        limits.max_storage_textures_per_shader_stage = 7;
        let mut required_limits = wgpu::Limits::default();
        required_limits.max_storage_textures_per_shader_stage = 7;
        assert!(admit_wgpu_limits(&limits, &required_limits).is_ok());
        required_limits.max_storage_textures_per_shader_stage = 8;
        assert!(admit_wgpu_limits(&limits, &required_limits).is_err());
    }

    #[test]
    fn pick_vk_api_version_respects_openxr_caps() {
        let reqs = xr::vulkan::Requirements {
            min_api_version_supported: xr::Version::new(1, 1, 0),
            max_api_version_supported: xr::Version::new(1, 2, 0),
        };
        let picked = pick_vk_api_version(&reqs, vk::API_VERSION_1_2, vk::API_VERSION_1_2).expect("1.2 should be allowed");
        assert!(picked >= vk::API_VERSION_1_1);
        assert!(admit_graphics_requirements(&reqs, xr::Version::new(1, 2, 0)).is_ok());
        assert!(pick_vk_api_version(&reqs, vk::API_VERSION_1_3, vk::API_VERSION_1_3).is_err());
        assert!(pick_vk_api_version(&reqs, vk::API_VERSION_1_2, vk::API_VERSION_1_0).is_err());
    }

    #[test]
    fn enabled_instance_extensions_policy() {
        let exts = super::enabled_instance_extensions();
        assert!(exts.khr_vulkan_enable2);
        assert!(!exts.khr_vulkan_enable);
    }
}
