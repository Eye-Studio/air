//! OpenXR Vulkan **stereo swapchain bridge** for `VulkanOpenXrSession` (opt-in `openxr-vulkan`;
//! compiles on Windows and Android ARM64). Desktop `gl-native --vr` host remains Windows-only.
//! Two runtime-owned color swapchains (one per eye), wgpu texture import with HAL drop
//! callbacks that retain the OpenXR swapchain — runtime `VkImage` handles are never destroyed here.
//! Does not submit composition layers or drive the game loop.
//!
//! **OpenXR 0.22 `Swapchain::wait_image`:** `cvt` treats positive `TIMEOUT_EXPIRED` as success and
//! sets the wrapper `waited` flag. This module uses raw `acquire_swapchain_image` /
//! `wait_swapchain_image` / `release_swapchain_image` via `instance().fp()` and a single
//! [`EyeLease`] per eye — never the wrapper's `waited` state.
//!
//! **Ready-pair lease:** After both eyes complete raw wait, [`StereoReadyPairLease`] borrows the
//! bridge exclusively and exposes raw `VkImage` handles and extents only. Caller may initialize GPU
//! state, then `unsafe` import. Abort before import releases through the lease — no forgeable image
//! indices. After import, [`StereoImportedPair`] carries a private per-bridge identity token (not
//! indices alone) and must be consumed by `unsafe` [`release_stereo`] on the **same** bridge.
//! Partial release or failed abort/import cleanup marks the bridge **terminally poisoned** —
//! subsequent acquire returns [`OpenXrSwapchainError::BridgePoisoned`] without reopening stale leases.
//!
//! **Image layouts / initialization:** `wgpu::Device::create_texture_from_hal` requires an
//! initialized HAL texture matching `desc`. On first import of each swapchain image index the
//! bridge runs an **`unsafe`** Vulkan clear pass (`UNDEFINED`→`COLOR_ATTACHMENT_OPTIMAL`) on the
//! session HAL queue before `texture_from_raw` (host must serialize queue use). Post-wgpu compositor
//! layouts remain the gameplay host’s duty.

use std::mem::ManuallyDrop;
use std::ptr;
use std::sync::{Arc, Mutex};

use ash::vk;
use ash::vk::Handle as _;
use openxr as xr;
use wgpu::TextureView;
use wgpu_hal::api::Vulkan as VulkanHal;
use wgpu_hal::{DropCallback, TextureUses};

use super::openxr_vulkan::admission::VIEW_CONFIGURATION;

/// Stereo eye index for the dual-swapchain policy (not OpenXR view array layers).
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum StereoEye {
    Left = 0,
    Right = 1,
}

#[derive(Debug)]
pub enum OpenXrSwapchainError {
    Message(&'static str),
    OpenXr(xr::sys::Result),
    IllegalTransition { eye: StereoEye, detail: &'static str },
    PartialRelease { left: Option<xr::sys::Result>, right: Option<xr::sys::Result> },
    BridgePoisoned,
}

/// Raw runtime swapchain image + extent for one eye (no wgpu import yet).
#[derive(Clone, Copy, Debug)]
pub struct ReadyEyeImage {
    pub vk_image: vk::Image,
    pub width: u32,
    pub height: u32,
}

/// Exclusive bridge borrow after **both** eyes reach [`EyeLease::Ready`]. No `TextureView`s.
pub struct StereoReadyPairLease<'a> {
    bridge: &'a mut VulkanOpenXrStereoSwapchainBridge,
    left_index: u32,
    right_index: u32,
}

/// Left eye is [`EyeLease::Ready`]; right did not finish acquire/wait. Bridge borrow for abort only.
pub struct StereoPartialReadyLease<'a> {
    bridge: &'a mut VulkanOpenXrStereoSwapchainBridge,
}

impl<'a> StereoPartialReadyLease<'a> {
    /// Releases the ready left image without importing either eye. Right eye was not waited.
    pub fn abort(self) -> Result<(), OpenXrSwapchainError> {
        let Self { bridge, .. } = self;
        bridge.release_ready_eye(StereoEye::Left)
    }
}

impl<'a> StereoReadyPairLease<'a> {
    pub fn left_raw(&self) -> ReadyEyeImage {
        self.bridge.ready_eye_image(StereoEye::Left, self.left_index)
    }

    pub fn right_raw(&self) -> ReadyEyeImage {
        self.bridge.ready_eye_image(StereoEye::Right, self.right_index)
    }

    /// Releases both ready swapchain images without wgpu import. Safe while no GPU work references them.
    pub fn abort(self) -> Result<(), OpenXrSwapchainError> {
        let Self {
            bridge,
            left_index,
            right_index,
        } = self;
        bridge.release_ready_pair(left_index, right_index)
    }
}

impl<'a> StereoReadyPairLease<'a> {
    /// Imports both ready images into wgpu. On failure, releases known-unused ready leases when
    /// possible; returns [`ImportFailure::BridgePoisoned`] if the swapchain mutex is poisoned.
    ///
    /// # Safety
    ///
    /// Caller attests each runtime image's content and Vulkan layouts match `desc` for
    /// `wgpu::create_texture_from_hal` (initialized color attachments), and that no concurrent
    /// queue work runs on the OpenXR session queue during init/import (see module docs).
    pub unsafe fn import_into_attachments(
        self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
    ) -> Result<StereoImportedPair, ImportFailure> {
        let Self {
            bridge,
            left_index,
            right_index,
        } = self;
        if let Err(e) = bridge.mark_importing_pair(left_index, right_index) {
            return Err(map_import_err(e));
        }

        let left_att = match import_attachment_unsafe(
            device,
            queue,
            bridge,
            StereoEye::Left,
            left_index,
            "xr-left-swapchain",
            bridge.format,
        ) {
            Ok(att) => att,
            Err(e) => {
                if swapchain_mutex_poisoned(&e) {
                    bridge.mark_terminal_poison();
                } else if bridge
                    .recover_after_failed_import(left_index, right_index)
                    .is_err()
                {
                    bridge.mark_terminal_poison();
                }
                return Err(map_import_err(e));
            }
        };
        let right_att = match import_attachment_unsafe(
            device,
            queue,
            bridge,
            StereoEye::Right,
            right_index,
            "xr-right-swapchain",
            bridge.format,
        ) {
            Ok(att) => att,
            Err(e) => {
                drop(left_att);
                if swapchain_mutex_poisoned(&e) {
                    bridge.mark_terminal_poison();
                } else if bridge
                    .recover_after_failed_import(left_index, right_index)
                    .is_err()
                {
                    bridge.mark_terminal_poison();
                }
                return Err(map_import_err(e));
            }
        };

        bridge.slot = BridgeSlot::Imported {
            left_index,
            right_index,
        };

        Ok(StereoImportedPair {
            left: left_att.view,
            right: right_att.view,
            _textures: FrameTextures {
                left: left_att.texture,
                right: right_att.texture,
            },
            _import: ImportedPairProof {
                left_index,
                right_index,
                bridge: bridge.bridge_id.clone(),
            },
        })
    }
}

fn swapchain_mutex_poisoned(e: &OpenXrSwapchainError) -> bool {
    matches!(
        e,
        OpenXrSwapchainError::Message("swapchain mutex poisoned")
    )
}

fn map_import_err(e: OpenXrSwapchainError) -> ImportFailure {
    match &e {
        OpenXrSwapchainError::Message("swapchain mutex poisoned") => ImportFailure::BridgePoisoned,
        _ => ImportFailure::Recovered(e),
    }
}

#[derive(Debug)]
pub enum ImportFailure {
    /// Ready leases were released where possible; bridge is usable again unless inner is poisoned.
    Recovered(OpenXrSwapchainError),
    /// Mutex poisoned; caller must tear down the bridge/session correctly — do not retry acquire.
    BridgePoisoned,
}

/// wgpu views after successful import; must be consumed by [`VulkanOpenXrStereoSwapchainBridge::release_stereo`].
pub struct StereoImportedPair {
    pub left: TextureView,
    pub right: TextureView,
    _textures: FrameTextures,
    _import: ImportedPairProof,
}

#[derive(Clone)]
struct ImportedPairProof {
    left_index: u32,
    right_index: u32,
    bridge: BridgeIdentity,
}

/// Opaque per-bridge token; compared by `Arc` pointer before any imported-pair release.
#[derive(Clone)]
struct BridgeIdentity(Arc<()>);

impl BridgeIdentity {
    fn new() -> Self {
        Self(Arc::new(()))
    }

    fn admits_release_from(&self, proof: &BridgeIdentity) -> bool {
        policy::imported_pair_bridge_matches(&self.0, &proof.0)
    }
}

struct FrameTextures {
    #[allow(dead_code)]
    left: wgpu::Texture,
    #[allow(dead_code)]
    right: wgpu::Texture,
}

/// Two OpenXR color swapchains + wgpu import bridge.
pub struct VulkanOpenXrStereoSwapchainBridge {
    bridge_id: BridgeIdentity,
    terminal_poison: bool,
    format: wgpu::TextureFormat,
    sample_count: u32,
    left: EyeSwapchain,
    right: EyeSwapchain,
    slot: BridgeSlot,
    /// In-flight Vulkan init retained when fence completion is unknown (see `VulkanInitTerminalHolder`).
    unknown_init_holders: Vec<VulkanInitTerminalHolder>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum BridgeSlot {
    Open,
    ReadyPair {
        left_index: u32,
        right_index: u32,
    },
    Imported {
        left_index: u32,
        right_index: u32,
    },
}

struct EyeSwapchain {
    eye: StereoEye,
    chain: Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
    vk_images: Vec<vk::Image>,
    vk_format: vk::Format,
    /// Per-runtime-image flag: first wgpu import requires a Vulkan clear/init pass.
    image_initialized: Vec<bool>,
    width: u32,
    height: u32,
    lease: EyeLease,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum EyeLease {
    Idle,
    Acquired(u32),
    Ready(u32),
}

fn dual_ready_release(
    bridge: &mut VulkanOpenXrStereoSwapchainBridge,
    left_index: u32,
    right_index: u32,
) -> Result<(), OpenXrSwapchainError> {
    let left = bridge.release_ready_eye_internal(StereoEye::Left, left_index);
    if let Err(e) = left {
        bridge.mark_terminal_poison();
        return Err(e);
    }
    let right = bridge.release_ready_eye_internal(StereoEye::Right, right_index);
    match policy::dual_runtime_release_policy(true, right.is_ok()) {
        policy::DualReleasePolicy::Success => {
            bridge.slot = BridgeSlot::Open;
            Ok(())
        }
        policy::DualReleasePolicy::TerminalPoison { .. } => {
            bridge.mark_terminal_poison();
            right
        }
    }
}

impl VulkanOpenXrStereoSwapchainBridge {
    /// Create per-eye swapchains using runtime recommended extents and a shared sRGB format.
    pub fn create(
        xr_instance: &xr::Instance,
        system: xr::SystemId,
        session: &xr::Session<xr::Vulkan>,
        _device: &wgpu::Device,
    ) -> Result<Self, OpenXrSwapchainError> {
        admission::admit_primary_stereo_view_count(xr_instance, system)
            .map_err(OpenXrSwapchainError::Message)?;

        let (vk_format, wgpu_format) = admission::pick_session_srgb_format(session)
            .map_err(OpenXrSwapchainError::Message)?;
        let views = xr_instance
            .enumerate_view_configuration_views(system, VIEW_CONFIGURATION)
            .map_err(OpenXrSwapchainError::OpenXr)?;
        let (left_extent, right_extent) = admission::admit_stereo_extents(&views)
            .map_err(OpenXrSwapchainError::Message)?;

        let left = Self::create_eye_swapchain(session, StereoEye::Left, vk_format, left_extent)?;
        let right = Self::create_eye_swapchain(session, StereoEye::Right, vk_format, right_extent)?;

        Ok(Self {
            bridge_id: BridgeIdentity::new(),
            terminal_poison: false,
            format: wgpu_format,
            sample_count: 1,
            left,
            right,
            slot: BridgeSlot::Open,
            unknown_init_holders: Vec::new(),
        })
    }

    pub fn color_format(&self) -> wgpu::TextureFormat {
        self.format
    }

    pub fn eye_extent(&self, eye: StereoEye) -> (u32, u32) {
        match eye {
            StereoEye::Left => (self.left.width, self.left.height),
            StereoEye::Right => (self.right.width, self.right.height),
        }
    }

    /// Borrow both runtime swapchains while projection layers are built.
    pub fn with_projection_swapchains<R>(
        &self,
        f: impl FnOnce(&xr::Swapchain<xr::Vulkan>, &xr::Swapchain<xr::Vulkan>) -> R,
    ) -> Result<R, OpenXrSwapchainError> {
        let left_guard = self
            .left
            .chain
            .lock()
            .map_err(|_| OpenXrSwapchainError::Message("swapchain mutex poisoned"))?;
        let right_guard = self
            .right
            .chain
            .lock()
            .map_err(|_| OpenXrSwapchainError::Message("swapchain mutex poisoned"))?;
        Ok(f(&left_guard, &right_guard))
    }

    fn park_unknown_init(
        &mut self,
        device: wgpu::Device,
        swapchain_guard: Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
        mut lease: InitSubmitLease,
    ) {
        debug_assert!(lease.submitted && !lease.retired);
        lease.retired = true;
        self.mark_terminal_poison();
        self.unknown_init_holders
            .push(VulkanInitTerminalHolder::new(device, swapchain_guard, lease));
    }

    /// One raw acquire + wait per eye. On success returns an exclusive [`StereoReadyPairLease`]
    /// with raw Vulkan handles only — no render targets until `import_into_attachments`.
    ///
    /// `TIMEOUT_EXPIRED` keeps [`EyeLease::Acquired`] and returns [`AcquireTimeout`] without
    /// exposing handles. If the left eye is ready and the right eye fails or times out, returns
    /// [`AcquireReadyPairError::PartialReady`] (abort via lease, not forgeable indices).
    pub fn try_acquire_ready_pair<'a>(
        &'a mut self,
        timeout: xr::Duration,
    ) -> Result<Result<StereoReadyPairLease<'a>, AcquireTimeout>, AcquireReadyPairError<'a>> {
        self.acquire_gate()
            .map_err(AcquireReadyPairError::Fatal)?;

        let left_index = match acquire_and_wait_eye(&mut self.left, timeout) {
            Ok(Ok(index)) => index,
            Ok(Err(AcquireTimeout)) => return Ok(Err(AcquireTimeout)),
            Err(e) => {
                return Err(AcquireReadyPairError::Fatal(e));
            }
        };

        match acquire_and_wait_eye(&mut self.right, timeout) {
            Ok(Ok(right_index)) => {
                self.slot = BridgeSlot::ReadyPair {
                    left_index,
                    right_index,
                };
                Ok(Ok(StereoReadyPairLease {
                    bridge: self,
                    left_index,
                    right_index,
                }))
            }
            Ok(Err(AcquireTimeout)) => Err(AcquireReadyPairError::PartialReady(
                StereoPartialReadyLease { bridge: self },
            )),
            Err(_) => Err(AcquireReadyPairError::PartialReady(
                StereoPartialReadyLease { bridge: self },
            )),
        }
    }

    /// Convenience: acquire ready pair and import in one step (no caller init between wait and import).
    ///
    /// # Safety
    ///
    /// Same attestation as [`StereoReadyPairLease::import_into_attachments`].
    pub unsafe fn try_acquire_render_attachments(
        &mut self,
        timeout: xr::Duration,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
    ) -> Result<Result<StereoImportedPair, AcquireTimeout>, AcquireReadyPairError<'_>> {
        match self.try_acquire_ready_pair(timeout) {
            Ok(Ok(lease)) => {
                let imported = match unsafe { lease.import_into_attachments(device, queue) } {
                    Ok(pair) => pair,
                    Err(ImportFailure::BridgePoisoned) => {
                        return Err(AcquireReadyPairError::Fatal(
                            OpenXrSwapchainError::BridgePoisoned,
                        ));
                    }
                    Err(ImportFailure::Recovered(e)) => {
                        return Err(AcquireReadyPairError::Fatal(e));
                    }
                };
                Ok(Ok(imported))
            }
            Ok(Err(t)) => Ok(Err(t)),
            Err(e) => Err(e),
        }
    }

    /// Raw `release_swapchain_image` on both eyes. Consumes the imported pair proof held by `pair`.
    ///
    /// # Safety
    ///
    /// Caller must have submitted all GPU rendering targeting `pair` and waited for that queue
    /// work (exact submission index) before release. OpenXR requires a successful wait before
    /// release; imported wgpu textures must be dropped or unused. Layout transitions into the
    /// compositor-read state are the caller's responsibility — this module does not encode passes.
    pub unsafe fn release_stereo(
        &mut self,
        pair: StereoImportedPair,
    ) -> Result<(), OpenXrSwapchainError> {
        if self.terminal_poison {
            return Err(OpenXrSwapchainError::BridgePoisoned);
        }

        let ImportedPairProof {
            left_index,
            right_index,
            bridge: proof_bridge,
        } = pair._import;

        if !self.bridge_id.admits_release_from(&proof_bridge) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: StereoEye::Left,
                detail: "release_stereo requires the imported pair issued by this bridge",
            });
        }

        if !matches!(
            self.slot,
            BridgeSlot::Imported {
                left_index: li,
                right_index: ri,
            } if li == left_index && ri == right_index
        ) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: StereoEye::Left,
                detail: "release_stereo requires the active imported pair from this bridge",
            });
        }

        if !self.left.lease.matches_ready(left_index) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: StereoEye::Left,
                detail: "release indices do not match the ready left swapchain image",
            });
        }
        if !self.right.lease.matches_ready(right_index) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: StereoEye::Right,
                detail: "release indices do not match the ready right swapchain image",
            });
        }

        let left_result = self.release_ready_eye_internal(StereoEye::Left, left_index);
        if let Err(e) = &left_result {
            self.mark_terminal_poison();
            return Err(OpenXrSwapchainError::PartialRelease {
                left: match e {
                    OpenXrSwapchainError::OpenXr(r) => Some(*r),
                    _ => None,
                },
                right: None,
            });
        }
        let right_result = self.release_ready_eye_internal(StereoEye::Right, right_index);
        match policy::dual_runtime_release_policy(left_result.is_ok(), right_result.is_ok()) {
            policy::DualReleasePolicy::Success => {
                self.slot = BridgeSlot::Open;
                Ok(())
            }
            policy::DualReleasePolicy::TerminalPoison { .. } => {
                self.mark_terminal_poison();
                Err(OpenXrSwapchainError::PartialRelease {
                    left: None,
                    right: right_result.err().and_then(|e| match e {
                        OpenXrSwapchainError::OpenXr(r) => Some(r),
                        _ => None,
                    }),
                })
            }
        }
    }

    fn acquire_gate(&self) -> Result<(), OpenXrSwapchainError> {
        policy::terminal_poison_acquire_gate(self.terminal_poison)?;
        self.assert_open_slot()
    }

    fn mark_terminal_poison(&mut self) {
        self.terminal_poison = true;
    }

    fn assert_open_slot(&self) -> Result<(), OpenXrSwapchainError> {
        if self.slot != BridgeSlot::Open {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: StereoEye::Left,
                detail: "bridge ready-pair or imported lease is still active",
            });
        }
        Ok(())
    }

    fn ready_eye_image(&self, eye_side: StereoEye, index: u32) -> ReadyEyeImage {
        let eye = match eye_side {
            StereoEye::Left => &self.left,
            StereoEye::Right => &self.right,
        };
        let vk_image = eye.vk_images[index as usize];
        ReadyEyeImage {
            vk_image,
            width: eye.width,
            height: eye.height,
        }
    }

    fn release_ready_pair(
        &mut self,
        left_index: u32,
        right_index: u32,
    ) -> Result<(), OpenXrSwapchainError> {
        if !matches!(
            self.slot,
            BridgeSlot::ReadyPair {
                left_index: li,
                right_index: ri,
            } if li == left_index && ri == right_index
        ) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: StereoEye::Left,
                detail: "abort requires the active ready-pair lease",
            });
        }
        dual_ready_release(self, left_index, right_index)
    }

    fn release_ready_eye(&mut self, eye_side: StereoEye) -> Result<(), OpenXrSwapchainError> {
        let eye = match eye_side {
            StereoEye::Left => &mut self.left,
            StereoEye::Right => &mut self.right,
        };
        let EyeLease::Ready(index) = eye.lease else {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: eye_side,
                detail: "abort requires a ready swapchain lease on this eye",
            });
        };
        if let Err(e) = self.release_ready_eye_internal(eye_side, index) {
            self.mark_terminal_poison();
            return Err(e);
        }
        if matches!(
            self.slot,
            BridgeSlot::ReadyPair { .. } | BridgeSlot::Imported { .. }
        ) {
            self.slot = BridgeSlot::Open;
        }
        Ok(())
    }

    fn release_ready_eye_internal(
        &mut self,
        eye_side: StereoEye,
        index: u32,
    ) -> Result<(), OpenXrSwapchainError> {
        let eye = match eye_side {
            StereoEye::Left => &mut self.left,
            StereoEye::Right => &mut self.right,
        };
        if !eye.lease.matches_ready(index) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: eye_side,
                detail: "release_swapchain_image requires a matching ready index on this eye",
            });
        }
        raw_release_image(&mut eye.chain)?;
        eye.lease = EyeLease::Idle;
        Ok(())
    }

    fn mark_importing_pair(
        &mut self,
        left_index: u32,
        right_index: u32,
    ) -> Result<(), OpenXrSwapchainError> {
        if !matches!(
            self.slot,
            BridgeSlot::ReadyPair {
                left_index: li,
                right_index: ri,
            } if li == left_index && ri == right_index
        ) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: StereoEye::Left,
                detail: "import requires the active ready-pair lease",
            });
        }
        Ok(())
    }

    fn recover_after_failed_import(
        &mut self,
        left_index: u32,
        right_index: u32,
    ) -> Result<(), OpenXrSwapchainError> {
        dual_ready_release(self, left_index, right_index)
    }

    fn create_eye_swapchain(
        session: &xr::Session<xr::Vulkan>,
        eye: StereoEye,
        vk_format: vk::Format,
        extent: (u32, u32),
    ) -> Result<EyeSwapchain, OpenXrSwapchainError> {
        let (width, height) = extent;
        let swapchain = session
            .create_swapchain(&xr::SwapchainCreateInfo {
                create_flags: xr::SwapchainCreateFlags::EMPTY,
                usage_flags: xr::SwapchainUsageFlags::COLOR_ATTACHMENT
                    | xr::SwapchainUsageFlags::SAMPLED,
                format: vk_format.as_raw() as u32,
                sample_count: 1,
                width,
                height,
                face_count: 1,
                array_size: 1,
                mip_count: 1,
            })
            .map_err(OpenXrSwapchainError::OpenXr)?;

        let raw_images = swapchain
            .enumerate_images()
            .map_err(OpenXrSwapchainError::OpenXr)?;
        let vk_images: Vec<vk::Image> = raw_images
            .into_iter()
            .map(|handle| vk::Image::from_raw(handle))
            .collect();
        if vk_images.is_empty() {
            return Err(OpenXrSwapchainError::Message(
                "runtime swapchain enumerated zero Vulkan images",
            ));
        }

        let image_count = vk_images.len();
        let chain = Arc::new(Mutex::new(swapchain));

        Ok(EyeSwapchain {
            eye,
            chain,
            vk_images,
            vk_format,
            image_initialized: vec![false; image_count],
            width,
            height,
            lease: EyeLease::Idle,
        })
    }
}

impl Drop for VulkanOpenXrStereoSwapchainBridge {
    fn drop(&mut self) {
        // Unknown-fence init holders retain session device + swapchain until proven quiescent;
        // process-lifetime quarantine (opt-in diagnostic path), not normal teardown.
        let holders = std::mem::take(&mut self.unknown_init_holders);
        std::mem::forget(holders);
    }
}

/// Left ready, right incomplete — caller must [`StereoPartialReadyLease::abort`] before another acquire.
pub enum AcquireReadyPairError<'a> {
    Fatal(OpenXrSwapchainError),
    PartialReady(StereoPartialReadyLease<'a>),
}

struct ImportedAttachment {
    texture: wgpu::Texture,
    view: TextureView,
}

/// `wait_swapchain_image` returned positive `TIMEOUT_EXPIRED`; acquire is retained for retry.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct AcquireTimeout;

fn acquire_and_wait_eye(
    eye: &mut EyeSwapchain,
    timeout: xr::Duration,
) -> Result<Result<u32, AcquireTimeout>, OpenXrSwapchainError> {
    let index = match eye.lease {
        EyeLease::Idle => {
            let index = raw_acquire_image(&mut eye.chain)?;
            admission::admit_image_index(index, eye.vk_images.len())
                .map_err(OpenXrSwapchainError::Message)?;
            eye.lease = EyeLease::Acquired(index);
            index
        }
        EyeLease::Acquired(index) => index,
        EyeLease::Ready(_) => {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: eye.eye,
                detail: "release_swapchain_image must complete before another acquire on this eye",
            });
        }
    };

    match raw_wait_image(&mut eye.chain, timeout)? {
        Ok(()) => {
            eye.lease = EyeLease::Ready(index);
            Ok(Ok(index))
        }
        Err(WaitLeaseOutcome::TimeoutPreservingAcquire) => Ok(Err(AcquireTimeout)),
        Err(WaitLeaseOutcome::Failed(r)) => Err(OpenXrSwapchainError::OpenXr(r)),
    }
}

fn with_locked_swapchain<R>(
    chain: &mut Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
    f: impl FnOnce(&xr::Swapchain<xr::Vulkan>) -> R,
) -> Result<R, OpenXrSwapchainError> {
    let guard = chain
        .lock()
        .map_err(|_| OpenXrSwapchainError::Message("swapchain mutex poisoned"))?;
    Ok(f(&guard))
}

fn map_xr_failure(code: xr::sys::Result) -> Result<(), OpenXrSwapchainError> {
    if code.into_raw() >= 0 {
        Ok(())
    } else {
        Err(OpenXrSwapchainError::OpenXr(code))
    }
}

fn raw_acquire_image(
    chain: &mut Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
) -> Result<u32, OpenXrSwapchainError> {
    with_locked_swapchain(chain, |swapchain| {
        let fp = swapchain.instance().fp();
        let mut index = 0u32;
        let code = unsafe {
            (fp.acquire_swapchain_image)(swapchain.as_raw(), ptr::null(), &mut index)
        };
        map_xr_failure(code)?;
        Ok(index)
    })?
}

fn raw_wait_image(
    chain: &mut Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
    timeout: xr::Duration,
) -> Result<Result<(), WaitLeaseOutcome>, OpenXrSwapchainError> {
    with_locked_swapchain(chain, |swapchain| {
        let fp = swapchain.instance().fp();
        let info = xr::sys::SwapchainImageWaitInfo {
            ty: xr::sys::SwapchainImageWaitInfo::TYPE,
            next: ptr::null_mut(),
            timeout,
        };
        let code = unsafe { (fp.wait_swapchain_image)(swapchain.as_raw(), &info) };
        match admission::lease::classify_raw_wait(code.into_raw()) {
            Ok(inner) => Ok(inner),
            Err(r) => Err(OpenXrSwapchainError::OpenXr(r)),
        }
    })?
}

fn raw_release_image(
    chain: &mut Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
) -> Result<(), OpenXrSwapchainError> {
    with_locked_swapchain(chain, |swapchain| {
        let fp = swapchain.instance().fp();
        let code = unsafe { (fp.release_swapchain_image)(swapchain.as_raw(), ptr::null()) };
        map_xr_failure(code)
    })?
}

/// # Safety
///
/// Runtime image must match `hal_desc` / `wgpu_desc` and be initialized for import. See module docs.
unsafe fn import_attachment_unsafe(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    bridge: &mut VulkanOpenXrStereoSwapchainBridge,
    eye_side: StereoEye,
    index: u32,
    label: &'static str,
    format: wgpu::TextureFormat,
) -> Result<ImportedAttachment, OpenXrSwapchainError> {
    let init_snapshot = {
        let eye = match eye_side {
            StereoEye::Left => &bridge.left,
            StereoEye::Right => &bridge.right,
        };
        admission::admit_image_index(index, eye.vk_images.len())
            .map_err(OpenXrSwapchainError::Message)?;
        if !eye.lease.matches_ready(index) {
            return Err(OpenXrSwapchainError::IllegalTransition {
                eye: eye.eye,
                detail: "wgpu import requires a ready swapchain lease for this index",
            });
        }
        let slot = index as usize;
        if eye.image_initialized.get(slot).copied().unwrap_or(false) {
            None
        } else {
            Some((
                slot,
                eye.vk_images[slot],
                eye.chain.clone(),
                eye.vk_format,
                eye.width,
                eye.height,
            ))
        }
    };
    if let Some((slot, vk_image, swapchain_guard, vk_format, width, height)) = init_snapshot {
        unsafe {
            initialize_runtime_swapchain_image(
                device,
                queue,
                bridge,
                swapchain_guard,
                vk_image,
                vk_format,
                width,
                height,
            )?;
        }
        let eye = match eye_side {
            StereoEye::Left => &mut bridge.left,
            StereoEye::Right => &mut bridge.right,
        };
        if let Some(flag) = eye.image_initialized.get_mut(slot) {
            *flag = true;
        }
    }
    let eye = match eye_side {
        StereoEye::Left => &mut bridge.left,
        StereoEye::Right => &mut bridge.right,
    };
    let vk_image = eye.vk_images[index as usize];
    let texture = import_wgpu_texture(
        device,
        eye.chain.clone(),
        vk_image,
        format,
        eye.width,
        eye.height,
        label,
    )?;
    let view = texture.create_view(&wgpu::TextureViewDescriptor {
        label: Some(label),
        format: Some(format),
        dimension: Some(wgpu::TextureViewDimension::D2),
        aspect: wgpu::TextureAspect::All,
        usage: Some(wgpu::TextureUsages::RENDER_ATTACHMENT),
        ..Default::default()
    });
    Ok(ImportedAttachment { texture, view })
}

/// RAII for Vulkan objects created during swapchain image init; destroys only what was constructed.
struct VulkanImagePartialInit {
    raw_device: ash::Device,
    render_pass: Option<vk::RenderPass>,
    image_view: Option<vk::ImageView>,
    framebuffer: Option<vk::Framebuffer>,
    command_pool: Option<vk::CommandPool>,
}

impl Drop for VulkanImagePartialInit {
    fn drop(&mut self) {
        unsafe {
            if let Some(pool) = self.command_pool.take() {
                self.raw_device.destroy_command_pool(pool, None);
            }
            if let Some(fb) = self.framebuffer.take() {
                self.raw_device.destroy_framebuffer(fb, None);
            }
            if let Some(iv) = self.image_view.take() {
                self.raw_device.destroy_image_view(iv, None);
            }
            if let Some(rp) = self.render_pass.take() {
                self.raw_device.destroy_render_pass(rp, None);
            }
        }
    }
}

struct VulkanImageInitializer {
    raw_device: ash::Device,
    render_pass: vk::RenderPass,
    image_view: vk::ImageView,
    framebuffer: vk::Framebuffer,
    command_pool: vk::CommandPool,
    /// Destroy helpers only after submit/fence are known quiescent (set in `InitSubmitLease::retire`).
    quiescent: bool,
}

impl Drop for VulkanImageInitializer {
    fn drop(&mut self) {
        if !self.quiescent {
            return;
        }
        unsafe {
            self.raw_device.destroy_command_pool(self.command_pool, None);
            self.raw_device.destroy_framebuffer(self.framebuffer, None);
            self.raw_device.destroy_image_view(self.image_view, None);
            self.raw_device.destroy_render_pass(self.render_pass, None);
        }
    }
}

struct InitSubmitLease {
    init: VulkanImageInitializer,
    cmd: vk::CommandBuffer,
    fence: vk::Fence,
    retired: bool,
    submitted: bool,
}

impl InitSubmitLease {
    fn abandon_never_submitted(&mut self) {
        if self.submitted {
            return;
        }
        unsafe {
            self.init.raw_device.destroy_fence(self.fence, None);
            self.init
                .raw_device
                .free_command_buffers(self.init.command_pool, &[self.cmd]);
        }
        self.init.quiescent = true;
    }

    fn retire(&mut self) {
        self.retired = true;
        unsafe {
            self.init.raw_device.destroy_fence(self.fence, None);
            self.init
                .raw_device
                .free_command_buffers(self.init.command_pool, &[self.cmd]);
        }
        self.init.quiescent = true;
    }
}

impl Drop for InitSubmitLease {
    fn drop(&mut self) {
        if self.retired {
            return;
        }
        debug_assert!(
            !self.submitted,
            "submitted init lease must be parked before drop"
        );
        self.abandon_never_submitted();
    }
}

/// Retains session `wgpu::Device`, swapchain guard, and raw Vulkan init when fence completion is unknown.
struct VulkanInitTerminalHolder {
    _wgpu_device: ManuallyDrop<wgpu::Device>,
    _swapchain_guard: ManuallyDrop<Arc<Mutex<xr::Swapchain<xr::Vulkan>>>>,
    submit_lease: ManuallyDrop<InitSubmitLease>,
}

impl VulkanInitTerminalHolder {
    fn new(
        device: wgpu::Device,
        swapchain_guard: Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
        submit_lease: InitSubmitLease,
    ) -> Self {
        Self {
            _wgpu_device: ManuallyDrop::new(device),
            _swapchain_guard: ManuallyDrop::new(swapchain_guard),
            submit_lease: ManuallyDrop::new(submit_lease),
        }
    }
}

impl Drop for VulkanInitTerminalHolder {
    fn drop(&mut self) {
        // ManuallyDrop: no field drops; no ash destroy until device loss or host-proven quiescence.
    }
}

/// One-time UNDEFINED → COLOR_ATTACHMENT_OPTIMAL clear on the OpenXR session queue (via HAL `raw_queue`).
///
/// # Safety (queue contract)
///
/// Caller must serialize all use of the OpenXR session `VkQueue` / wgpu `Queue` on this device: no
/// concurrent wgpu submits, `device.poll`, warmup/upload workers, or other raw `VkQueue` submits until
/// this returns. Ends with fence wait plus `device.poll(Wait)` on success.
unsafe fn initialize_runtime_swapchain_image(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    bridge: &mut VulkanOpenXrStereoSwapchainBridge,
    swapchain_guard: Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
    image: vk::Image,
    format: vk::Format,
    width: u32,
    height: u32,
) -> Result<(), OpenXrSwapchainError> {
    let init = with_vulkan_hal_device(device, |hal_device| {
        let raw_device = hal_device.raw_device().clone();
        let mut partial = VulkanImagePartialInit {
            raw_device: raw_device.clone(),
            render_pass: None,
            image_view: None,
            framebuffer: None,
            command_pool: None,
        };
        let attachment = [vk::AttachmentDescription::default()
            .format(format)
            .samples(vk::SampleCountFlags::TYPE_1)
            .load_op(vk::AttachmentLoadOp::CLEAR)
            .store_op(vk::AttachmentStoreOp::STORE)
            .initial_layout(vk::ImageLayout::UNDEFINED)
            .final_layout(vk::ImageLayout::COLOR_ATTACHMENT_OPTIMAL)];
        let color_ref = [vk::AttachmentReference {
            attachment: 0,
            layout: vk::ImageLayout::COLOR_ATTACHMENT_OPTIMAL,
        }];
        let subpass = [vk::SubpassDescription::default()
            .pipeline_bind_point(vk::PipelineBindPoint::GRAPHICS)
            .color_attachments(&color_ref)];
        let dependency = [vk::SubpassDependency::default()
            .src_subpass(vk::SUBPASS_EXTERNAL)
            .dst_subpass(0)
            .src_stage_mask(vk::PipelineStageFlags::COLOR_ATTACHMENT_OUTPUT)
            .dst_stage_mask(vk::PipelineStageFlags::COLOR_ATTACHMENT_OUTPUT)
            .dst_access_mask(vk::AccessFlags::COLOR_ATTACHMENT_WRITE)];
        let render_pass = unsafe {
            partial
                .raw_device
                .create_render_pass(
                    &vk::RenderPassCreateInfo::default()
                        .attachments(&attachment)
                        .subpasses(&subpass)
                        .dependencies(&dependency),
                    None,
                )
                .map_err(|_| OpenXrSwapchainError::Message("Vulkan render pass for XR init failed"))
        }?;
        partial.render_pass = Some(render_pass);
        let image_view = unsafe {
            partial
                .raw_device
                .create_image_view(
                    &vk::ImageViewCreateInfo::default()
                        .image(image)
                        .view_type(vk::ImageViewType::TYPE_2D)
                        .format(format)
                        .subresource_range(vk::ImageSubresourceRange {
                            aspect_mask: vk::ImageAspectFlags::COLOR,
                            base_mip_level: 0,
                            level_count: 1,
                            base_array_layer: 0,
                            layer_count: 1,
                        }),
                    None,
                )
                .map_err(|_| OpenXrSwapchainError::Message("Vulkan image view for XR init failed"))
        }?;
        partial.image_view = Some(image_view);
        let framebuffer = unsafe {
            partial
                .raw_device
                .create_framebuffer(
                    &vk::FramebufferCreateInfo::default()
                        .render_pass(render_pass)
                        .attachments(&[image_view])
                        .width(width)
                        .height(height)
                        .layers(1),
                    None,
                )
                .map_err(|_| OpenXrSwapchainError::Message("Vulkan framebuffer for XR init failed"))
        }?;
        partial.framebuffer = Some(framebuffer);
        let command_pool = unsafe {
            partial
                .raw_device
                .create_command_pool(
                    &vk::CommandPoolCreateInfo::default()
                        .queue_family_index(hal_device.queue_family_index())
                        .flags(vk::CommandPoolCreateFlags::TRANSIENT),
                    None,
                )
                .map_err(|_| OpenXrSwapchainError::Message("Vulkan command pool for XR init failed"))
        }?;
        partial.command_pool = Some(command_pool);
        let init = VulkanImageInitializer {
            raw_device,
            render_pass,
            image_view,
            framebuffer,
            command_pool,
            quiescent: true,
        };
        std::mem::forget(partial);
        Ok(init)
    })?;

    let cmd_bufs = unsafe {
        init.raw_device
            .allocate_command_buffers(
                &vk::CommandBufferAllocateInfo::default()
                    .command_pool(init.command_pool)
                    .level(vk::CommandBufferLevel::PRIMARY)
                    .command_buffer_count(1),
            )
            .map_err(|_| OpenXrSwapchainError::Message("XR init command buffer allocation failed"))?
    };
    let cmd = cmd_bufs[0];
    unsafe {
        init.raw_device
            .begin_command_buffer(
                cmd,
                &vk::CommandBufferBeginInfo::default()
                    .flags(vk::CommandBufferUsageFlags::ONE_TIME_SUBMIT),
            )
            .map_err(|_| OpenXrSwapchainError::Message("XR init command buffer begin failed"))?;
        let clear = [vk::ClearValue {
            color: vk::ClearColorValue {
                float32: [0.0, 0.0, 0.0, 1.0],
            },
        }];
        init.raw_device.cmd_begin_render_pass(
            cmd,
            &vk::RenderPassBeginInfo::default()
                .render_pass(init.render_pass)
                .framebuffer(init.framebuffer)
                .render_area(vk::Rect2D {
                    offset: vk::Offset2D { x: 0, y: 0 },
                    extent: vk::Extent2D { width, height },
                })
                .clear_values(&clear),
            vk::SubpassContents::INLINE,
        );
        init.raw_device.cmd_end_render_pass(cmd);
        init.raw_device
            .end_command_buffer(cmd)
            .map_err(|_| OpenXrSwapchainError::Message("XR init command buffer end failed"))?;
    }
    let fence = unsafe {
        init.raw_device
            .create_fence(&vk::FenceCreateInfo::default(), None)
            .map_err(|_| OpenXrSwapchainError::Message("XR init fence create failed"))?
    };
    let mut submit_lease = InitSubmitLease {
        init,
        cmd,
        fence,
        retired: false,
        submitted: false,
    };
    let raw_queue = with_vulkan_hal_device(device, |hal| Ok(unsafe { hal.raw_queue() }))?;
    let submit_result = unsafe {
        submit_lease.init.raw_device.queue_submit(
            raw_queue,
            &[vk::SubmitInfo::default().command_buffers(&[cmd])],
            fence,
        )
    };
    if submit_result.is_err() {
        return Err(OpenXrSwapchainError::Message("XR init queue submit failed"));
    }
    submit_lease.submitted = true;
    submit_lease.init.quiescent = false;
    let wait_result =
        unsafe { submit_lease.init.raw_device.wait_for_fences(&[fence], true, u64::MAX) };
    if wait_result.is_err() {
        bridge.park_unknown_init(device.clone(), swapchain_guard, submit_lease);
        return Err(OpenXrSwapchainError::BridgePoisoned);
    }
    submit_lease.retire();
    let _ = queue;
    device.poll(wgpu::Maintain::Wait);
    Ok(())
}

fn with_vulkan_hal_device<R>(
    device: &wgpu::Device,
    f: impl FnOnce(&wgpu_hal::vulkan::Device) -> Result<R, OpenXrSwapchainError>,
) -> Result<R, OpenXrSwapchainError> {
    match unsafe {
        device.as_hal::<VulkanHal, _, Option<Result<R, OpenXrSwapchainError>>>(|hal| hal.map(f))
    } {
        Some(Ok(value)) => Ok(value),
        Some(Err(error)) => Err(error),
        None => Err(OpenXrSwapchainError::Message(
            "Vulkan HAL device missing on wgpu device",
        )),
    }
}

/// Build HAL texture under `as_hal`, then import outside the device read lock.
unsafe fn import_wgpu_texture(
    device: &wgpu::Device,
    chain: Arc<Mutex<xr::Swapchain<xr::Vulkan>>>,
    vk_image: vk::Image,
    format: wgpu::TextureFormat,
    width: u32,
    height: u32,
    label: &'static str,
) -> Result<wgpu::Texture, OpenXrSwapchainError> {
    let drop_callback: Option<DropCallback> = Some(Box::new(move || {
        let _ = chain;
    }));

    let wgpu_desc = wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    };

    let hal_desc = wgpu_hal::TextureDescriptor {
        label: Some(label.into()),
        size: wgpu_desc.size,
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: TextureUses::COLOR_TARGET | TextureUses::RESOURCE,
        memory_flags: wgpu_hal::MemoryFlags::empty(),
        view_formats: vec![],
    };

    let hal_texture = unsafe {
        device.as_hal::<VulkanHal, _, Option<wgpu_hal::vulkan::Texture>>(|hal_device| {
            hal_device.map(|_| {
                wgpu_hal::vulkan::Device::texture_from_raw(vk_image, &hal_desc, drop_callback)
            })
        })
    };
    let hal_texture = hal_texture
        .ok_or(OpenXrSwapchainError::Message("Vulkan HAL device missing on wgpu device"))?;

    Ok(unsafe { device.create_texture_from_hal::<VulkanHal>(hal_texture, &wgpu_desc) })
}

impl EyeLease {
    fn matches_ready(self, index: u32) -> bool {
        matches!(self, EyeLease::Ready(i) if i == index)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum WaitLeaseOutcome {
    TimeoutPreservingAcquire,
    Failed(xr::sys::Result),
}

pub(crate) mod policy {
    use super::OpenXrSwapchainError;
    use std::sync::Arc;

    pub fn imported_pair_bridge_matches(bridge: &Arc<()>, proof: &Arc<()>) -> bool {
        Arc::ptr_eq(bridge, proof)
    }

    pub fn terminal_poison_acquire_gate(terminal_poison: bool) -> Result<(), OpenXrSwapchainError> {
        if terminal_poison {
            Err(OpenXrSwapchainError::BridgePoisoned)
        } else {
            Ok(())
        }
    }

    #[derive(Clone, Copy, Debug, Eq, PartialEq)]
    pub enum DualReleasePolicy {
        Success,
        TerminalPoison { left_ok: bool, right_ok: bool },
    }

    pub fn dual_runtime_release_policy(left_ok: bool, right_ok: bool) -> DualReleasePolicy {
        if left_ok && right_ok {
            DualReleasePolicy::Success
        } else {
            DualReleasePolicy::TerminalPoison { left_ok, right_ok }
        }
    }

    #[derive(Clone, Copy, Debug, Eq, PartialEq)]
    pub enum InitSubmitLifetime {
        NeverSubmittedDrop,
        UnknownFencePark,
        QuiescentRetired,
    }

    pub fn classify_init_submit_lifetime(submitted: bool, retired: bool) -> InitSubmitLifetime {
        if retired {
            InitSubmitLifetime::QuiescentRetired
        } else if submitted {
            InitSubmitLifetime::UnknownFencePark
        } else {
            InitSubmitLifetime::NeverSubmittedDrop
        }
    }

    /// `VulkanImageInitializer` destroys ash helpers on drop only when this is true.
    pub fn initializer_drop_destroys_helpers(quiescent: bool) -> bool {
        quiescent
    }
}

pub mod admission {
    use super::*;

    pub fn admit_primary_stereo_view_count(
        instance: &xr::Instance,
        system: xr::SystemId,
    ) -> Result<(), &'static str> {
        let views = instance
            .enumerate_view_configuration_views(system, VIEW_CONFIGURATION)
            .map_err(|_| "enumerate_view_configuration_views failed")?;
        if views.len() != 2 {
            return Err("PRIMARY_STEREO requires exactly two view configuration slots");
        }
        Ok(())
    }

    pub fn admit_stereo_extents(views: &[xr::ViewConfigurationView]) -> Result<((u32, u32), (u32, u32)), &'static str> {
        let [left, right] = views else {
            return Err("stereo extents require two views");
        };
        Ok((admit_view_extent(left)?, admit_view_extent(right)?))
    }

    pub fn admit_view_extent(view: &xr::ViewConfigurationView) -> Result<(u32, u32), &'static str> {
        let w = view.recommended_image_rect_width;
        let h = view.recommended_image_rect_height;
        if w == 0 || h == 0 {
            return Err("recommended image rect extent is zero");
        }
        if w > view.max_image_rect_width || h > view.max_image_rect_height {
            return Err("recommended extent exceeds runtime maximum image rect");
        }
        Ok((w, h))
    }

    pub fn pick_session_srgb_format(
        session: &xr::Session<xr::Vulkan>,
    ) -> Result<(vk::Format, wgpu::TextureFormat), &'static str> {
        let raw = session
            .enumerate_swapchain_formats()
            .map_err(|_| "enumerate_swapchain_formats failed")?;
        pick_supported_srgb_format(&raw)
    }

    pub fn pick_supported_srgb_format(
        raw_formats: &[u32],
    ) -> Result<(vk::Format, wgpu::TextureFormat), &'static str> {
        const CANDIDATES: [vk::Format; 2] =
            [vk::Format::R8G8B8A8_SRGB, vk::Format::B8G8R8A8_SRGB];
        for candidate in CANDIDATES {
            let key = candidate.as_raw() as u32;
            if raw_formats.iter().any(|f| *f == key) {
                let wgpu_format = map_vk_srgb_to_wgpu(candidate)?;
                return Ok((candidate, wgpu_format));
            }
        }
        Err("runtime exposes no R8G8B8A8_SRGB or B8G8R8A8_SRGB swapchain format")
    }

    pub fn map_vk_srgb_to_wgpu(format: vk::Format) -> Result<wgpu::TextureFormat, &'static str> {
        match format {
            vk::Format::R8G8B8A8_SRGB => Ok(wgpu::TextureFormat::Rgba8UnormSrgb),
            vk::Format::B8G8R8A8_SRGB => Ok(wgpu::TextureFormat::Bgra8UnormSrgb),
            _ => Err("Vulkan format is not an admitted sRGB swapchain format"),
        }
    }

    pub fn admit_image_index(index: u32, image_count: usize) -> Result<u32, &'static str> {
        if image_count == 0 {
            return Err("swapchain has no images");
        }
        if (index as usize) >= image_count {
            return Err("acquired swapchain image index out of range");
        }
        Ok(index)
    }

    pub fn classify_wait_result(result: Result<(), xr::sys::Result>) -> Result<(), WaitLeaseOutcome> {
        match result {
            Ok(()) => Ok(()),
            Err(xr::sys::Result::TIMEOUT_EXPIRED) => Err(WaitLeaseOutcome::TimeoutPreservingAcquire),
            Err(e) => Err(WaitLeaseOutcome::Failed(e)),
        }
    }

    /// Pure lease / OpenXR wait classification (raw `XrResult` from `fp().wait_swapchain_image`).
    pub mod lease {
        use super::{WaitLeaseOutcome, *};

        #[derive(Clone, Copy, Debug, Eq, PartialEq)]
        pub enum Phase {
            Idle,
            Acquired(u32),
            Ready(u32),
        }

        #[derive(Clone, Copy, Debug, Eq, PartialEq)]
        pub enum BridgePhase {
            Open,
            ReadyPair,
            Imported,
        }

        #[derive(Clone, Copy, Debug, Eq, PartialEq)]
        pub enum RawWaitStatus {
            Ready,
            TimeoutPreservingAcquire,
            Failed(i32),
        }

        pub fn classify_raw_wait(raw: i32) -> Result<Result<(), WaitLeaseOutcome>, xr::sys::Result> {
            let status = raw_wait_status(raw);
            match status {
                RawWaitStatus::Ready => Ok(Ok(())),
                RawWaitStatus::TimeoutPreservingAcquire => Ok(Err(WaitLeaseOutcome::TimeoutPreservingAcquire)),
                RawWaitStatus::Failed(code) => Err(xr::sys::Result::from_raw(code)),
            }
        }

        pub fn raw_wait_status(raw: i32) -> RawWaitStatus {
            if raw == 0 {
                RawWaitStatus::Ready
            } else if raw == xr::sys::Result::TIMEOUT_EXPIRED.into_raw() {
                RawWaitStatus::TimeoutPreservingAcquire
            } else if raw < 0 {
                RawWaitStatus::Failed(raw)
            } else {
                // OpenXR `cvt` treats any positive code as success; wait must not promote lease on timeout.
                RawWaitStatus::Ready
            }
        }

        pub fn apply_wait_outcome(phase: Phase, index: u32, outcome: Result<(), WaitLeaseOutcome>) -> Phase {
            match (phase, outcome) {
                (Phase::Acquired(i), Ok(())) if i == index => Phase::Ready(index),
                (Phase::Acquired(i), Err(WaitLeaseOutcome::TimeoutPreservingAcquire)) if i == index => {
                    Phase::Acquired(index)
                }
                (p, _) => p,
            }
        }

        pub fn release_resets(phase: Phase) -> Phase {
            match phase {
                Phase::Ready(_) => Phase::Idle,
                other => other,
            }
        }

        pub fn ready_pair_slot(left_ready: bool, right_ready: bool) -> BridgePhase {
            if left_ready && right_ready {
                BridgePhase::ReadyPair
            } else {
                BridgePhase::Open
            }
        }

        pub fn import_advances_slot(from: BridgePhase) -> BridgePhase {
            match from {
                BridgePhase::ReadyPair => BridgePhase::Imported,
                other => other,
            }
        }

        pub fn release_opens_bridge(from: BridgePhase) -> BridgePhase {
            match from {
                BridgePhase::Imported | BridgePhase::ReadyPair => BridgePhase::Open,
                other => other,
            }
        }

        pub fn acquire_requires_open(slot: BridgePhase) -> bool {
            slot == BridgePhase::Open
        }
    }
}

#[cfg(test)]
mod tests {
    use super::admission::*;
    use super::WaitLeaseOutcome;
    use ash::vk;
    use openxr as xr;

    #[test]
    fn stereo_extents_reject_zero_and_overflow() {
        let ok = xr::ViewConfigurationView {
            recommended_image_rect_width: 1920,
            max_image_rect_width: 2048,
            recommended_image_rect_height: 1080,
            max_image_rect_height: 1200,
            recommended_swapchain_sample_count: 1,
            max_swapchain_sample_count: 1,
        };
        assert!(admit_view_extent(&ok).is_ok());

        let zero = xr::ViewConfigurationView {
            recommended_image_rect_width: 0,
            ..ok
        };
        assert!(admit_view_extent(&zero).is_err());

        let over = xr::ViewConfigurationView {
            recommended_image_rect_width: 4096,
            max_image_rect_width: 2048,
            ..ok
        };
        assert!(admit_view_extent(&over).is_err());
    }

    #[test]
    fn srgb_format_agreement() {
        let raw = [
            vk::Format::R8G8B8_UNORM.as_raw() as u32,
            vk::Format::R8G8B8A8_SRGB.as_raw() as u32,
        ];
        let (vk_fmt, wgpu_fmt) = pick_supported_srgb_format(&raw).unwrap();
        assert_eq!(vk_fmt, vk::Format::R8G8B8A8_SRGB);
        assert_eq!(wgpu_fmt, wgpu::TextureFormat::Rgba8UnormSrgb);
    }

    #[test]
    fn image_index_admission() {
        assert!(admit_image_index(0, 3).is_ok());
        assert!(admit_image_index(3, 3).is_err());
        assert!(admit_image_index(0, 0).is_err());
    }

    #[test]
    fn wrapper_timeout_classified_separately_from_success() {
        assert_eq!(
            classify_wait_result(Err(xr::sys::Result::TIMEOUT_EXPIRED)),
            Err(WaitLeaseOutcome::TimeoutPreservingAcquire)
        );
        assert!(classify_wait_result(Ok(())).is_ok());
    }

    #[test]
    fn raw_positive_timeout_does_not_become_ready() {
        use super::admission::lease::*;
        assert_eq!(
            raw_wait_status(xr::sys::Result::TIMEOUT_EXPIRED.into_raw()),
            RawWaitStatus::TimeoutPreservingAcquire
        );
        assert_eq!(raw_wait_status(0), RawWaitStatus::Ready);
    }

    #[test]
    fn lease_phase_timeout_keeps_acquired() {
        use super::admission::lease::*;
        let before = Phase::Acquired(1);
        let after = apply_wait_outcome(before, 1, Err(WaitLeaseOutcome::TimeoutPreservingAcquire));
        assert_eq!(after, Phase::Acquired(1));

        let ready = apply_wait_outcome(before, 1, Ok(()));
        assert_eq!(ready, Phase::Ready(1));

        assert_eq!(release_resets(Phase::Ready(1)), Phase::Idle);
    }

    #[test]
    fn bridge_slot_transitions() {
        use super::admission::lease::*;
        assert_eq!(ready_pair_slot(true, true), BridgePhase::ReadyPair);
        assert_eq!(ready_pair_slot(true, false), BridgePhase::Open);
        assert!(acquire_requires_open(BridgePhase::Open));
        assert!(!acquire_requires_open(BridgePhase::ReadyPair));
        assert_eq!(
            import_advances_slot(BridgePhase::ReadyPair),
            BridgePhase::Imported
        );
        assert_eq!(release_opens_bridge(BridgePhase::Imported), BridgePhase::Open);
        assert_eq!(release_opens_bridge(BridgePhase::ReadyPair), BridgePhase::Open);
        assert_eq!(release_opens_bridge(BridgePhase::Open), BridgePhase::Open);
    }

    #[test]
    fn ready_eye_does_not_reacquire() {
        use super::admission::lease::*;
        let stuck = Phase::Ready(2);
        assert_eq!(
            apply_wait_outcome(stuck, 2, Ok(())),
            Phase::Ready(2),
        );
    }

    #[test]
    fn imported_pair_bridge_identity_is_arc_pointer() {
        use super::policy::*;
        use std::sync::Arc;
        let bridge_a = Arc::new(());
        let bridge_b = Arc::new(());
        let proof_from_a = bridge_a.clone();
        assert!(imported_pair_bridge_matches(&bridge_a, &proof_from_a));
        assert!(!imported_pair_bridge_matches(&bridge_b, &proof_from_a));
    }

    #[test]
    fn terminal_poison_acquire_gate_rejects() {
        use super::policy::*;
        use super::OpenXrSwapchainError;
        assert!(terminal_poison_acquire_gate(false).is_ok());
        assert!(matches!(
            terminal_poison_acquire_gate(true),
            Err(OpenXrSwapchainError::BridgePoisoned)
        ));
    }

    #[test]
    fn init_submit_lifetime_transitions() {
        use super::policy::*;
        assert_eq!(
            classify_init_submit_lifetime(false, false),
            InitSubmitLifetime::NeverSubmittedDrop
        );
        assert_eq!(
            classify_init_submit_lifetime(true, false),
            InitSubmitLifetime::UnknownFencePark
        );
        assert_eq!(
            classify_init_submit_lifetime(true, true),
            InitSubmitLifetime::QuiescentRetired
        );
        assert!(!initializer_drop_destroys_helpers(false));
        assert!(initializer_drop_destroys_helpers(true));
    }

    #[test]
    fn partial_dual_release_policy_poisions_bridge() {
        use super::policy::*;
        assert_eq!(
            dual_runtime_release_policy(true, true),
            DualReleasePolicy::Success
        );
        assert!(matches!(
            dual_runtime_release_policy(true, false),
            DualReleasePolicy::TerminalPoison {
                left_ok: true,
                right_ok: false
            }
        ));
        assert!(matches!(
            dual_runtime_release_policy(false, true),
            DualReleasePolicy::TerminalPoison {
                left_ok: false,
                right_ok: true
            }
        ));
    }
}