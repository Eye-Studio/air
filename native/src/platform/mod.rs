//! Host services; no gameplay, physics or rendering policy.
pub mod assets;
#[cfg(all(
    feature = "openxr-frame",
    any(target_os = "windows", target_os = "android")
))]
pub mod openxr_frame;
#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub mod openxr_vulkan;
#[cfg(all(
    feature = "openxr-vulkan",
    any(target_os = "windows", target_os = "android")
))]
pub mod openxr_swapchain;
#[cfg(any(target_os = "android", test))]
pub mod packaged_assets;
#[cfg(target_os = "android")]
pub mod android_assets;
#[cfg(any(
    all(feature = "openxr-android", target_os = "android"),
    all(test, feature = "openxr-android"),
))]
pub mod android_openxr;
