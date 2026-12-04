use std::{
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    time::Instant,
};

use super::shader_profile::ShaderProfile;

/// `AIR_NATIVE_PROGRESSIVE_LAUNCH`: `0` off, `1` prior dry opt-in; unset keeps Windows DX12 `world-dry` default.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProgressiveLaunchEnv {
    Unset,
    ForceOff,
    ForceOn,
}

/// `AIR_NATIVE_ORBIT_EARLY_PREVIEW=1` — Orbit scene + `WorldDryRelief` QA only (see docs/orbit-preview-opt-in-qa.md).
pub fn read_orbit_early_preview_env() -> bool {
    std::env::var("AIR_NATIVE_ORBIT_EARLY_PREVIEW").ok().as_deref() == Some("1")
}

/// Resolved once per scene warmup request; shared by checklist queueing, worker and display.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ProgressiveLaunchPolicy {
    pub compile_progressive_core: bool,
    pub display_progressive_preview: bool,
}

impl ProgressiveLaunchPolicy {
    pub const DISABLED: Self = Self {
        compile_progressive_core: false,
        display_progressive_preview: false,
    };

    pub fn read_env() -> ProgressiveLaunchEnv {
        match std::env::var("AIR_NATIVE_PROGRESSIVE_LAUNCH").ok().as_deref() {
            Some("0") => ProgressiveLaunchEnv::ForceOff,
            Some("1") => ProgressiveLaunchEnv::ForceOn,
            _ => ProgressiveLaunchEnv::Unset,
        }
    }

    fn orbit_early_preview_qa(
        backend: wgpu::Backend,
        profile: ShaderProfile,
        orbit_scene: bool,
        env: ProgressiveLaunchEnv,
        orbit_early_preview_armed: bool,
    ) -> bool {
        if matches!(env, ProgressiveLaunchEnv::ForceOff) {
            return false;
        }
        if !orbit_scene || profile != ShaderProfile::WorldDryRelief {
            return false;
        }
        if !orbit_early_preview_armed {
            return false;
        }
        cfg!(target_os = "windows")
            && backend == wgpu::Backend::Dx12
    }

    pub fn resolve(
        backend: wgpu::Backend,
        profile: ShaderProfile,
        ordinary_world_dry_earth_or_rocket: bool,
        env: ProgressiveLaunchEnv,
    ) -> Self {
        Self::resolve_with_scene(
            backend,
            profile,
            ordinary_world_dry_earth_or_rocket,
            false,
            env,
        )
    }

    pub fn resolve_with_scene(
        backend: wgpu::Backend,
        profile: ShaderProfile,
        ordinary_world_dry_earth_or_rocket: bool,
        orbit_scene: bool,
        env: ProgressiveLaunchEnv,
    ) -> Self {
        Self::resolve_with_scene_inputs(
            backend,
            profile,
            ordinary_world_dry_earth_or_rocket,
            orbit_scene,
            env,
            read_orbit_early_preview_env(),
        )
    }

    pub fn resolve_with_scene_inputs(
        backend: wgpu::Backend,
        profile: ShaderProfile,
        ordinary_world_dry_earth_or_rocket: bool,
        orbit_scene: bool,
        env: ProgressiveLaunchEnv,
        orbit_early_preview_armed: bool,
    ) -> Self {
        let opt_in_profile = matches!(
            profile,
            ShaderProfile::WorldDry | ShaderProfile::WorldDryFineRelief
        );
        let compile_progressive_core = match env {
            ProgressiveLaunchEnv::ForceOff => false,
            ProgressiveLaunchEnv::ForceOn => {
                opt_in_profile
                    || Self::orbit_early_preview_qa(
                        backend,
                        profile,
                        orbit_scene,
                        env,
                        orbit_early_preview_armed,
                    )
            }
            ProgressiveLaunchEnv::Unset => {
                Self::orbit_early_preview_qa(
                    backend,
                    profile,
                    orbit_scene,
                    env,
                    orbit_early_preview_armed,
                ) || (cfg!(target_os = "windows")
                    && backend == wgpu::Backend::Dx12
                    && profile == ShaderProfile::WorldDry
                    && ordinary_world_dry_earth_or_rocket)
            }
        };
        let display_progressive_preview =
            cfg!(target_os = "windows") && compile_progressive_core;
        Self {
            compile_progressive_core,
            display_progressive_preview,
        }
    }
}

#[derive(Clone, Debug)]
pub struct ShaderLine {
    pub id: String,
    pub state: String,
    pub milliseconds: Option<f64>,
}
struct Entry {
    id: String,
    state: &'static str,
    started: Option<Instant>,
    milliseconds: Option<f64>,
}
#[derive(Clone, Default)]
pub struct ShaderProgress(Arc<Mutex<Vec<Entry>>>, Arc<AtomicBool>);
pub(super) const CANCELLED: &str = "Shader warmup cancelled";
impl ShaderProgress {
    pub fn cancel_pending(&self) {
        self.1.store(true, Ordering::Release);
        let mut rows = self.0.lock().unwrap_or_else(|e| e.into_inner());
        for row in rows.iter_mut().filter(|row| row.state == "waiting") {
            row.state = "cancelled";
        }
    }
    pub fn resume(&self) {
        self.1.store(false, Ordering::Release);
    }
    pub fn check_cancelled(&self) -> Result<(), String> {
        if self.1.load(Ordering::Acquire) { Err(CANCELLED.into()) } else { Ok(()) }
    }
    pub fn queue(&self, id: &str) {
        let mut rows = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(row) = rows.iter_mut().find(|r| r.id == id) {
            if row.state == "cancelled" && !self.1.load(Ordering::Acquire) {
                row.state = "waiting";
            }
        } else {
            rows.push(Entry {
                id: id.into(),
                state: "waiting",
                started: None,
                milliseconds: None,
            });
        }
    }
    pub fn start(&self, id: &str) {
        self.queue(id);
        let mut rows = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let row = rows.iter_mut().find(|r| r.id == id).unwrap();
        row.state = "compiling";
        row.started = Some(Instant::now());
        row.milliseconds = None;
    }
    pub fn ready(&self, id: &str) {
        self.finish(id, "ready");
    }
    pub fn failed(&self, id: &str) {
        self.finish(id, "failed");
    }
    fn finish(&self, id: &str, state: &'static str) {
        self.queue(id);
        let mut rows = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let row = rows.iter_mut().find(|r| r.id == id).unwrap();
        row.milliseconds = row.started.map(|t| t.elapsed().as_secs_f64() * 1000.0);
        row.started = None;
        row.state = state;
    }
    pub fn rows(&self) -> Vec<ShaderLine> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|r| ShaderLine {
                id: r.id.clone(),
                state: r.state.into(),
                milliseconds: r
                    .started
                    .map(|t| t.elapsed().as_secs_f64() * 1000.0)
                    .or(r.milliseconds),
            })
            .collect()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ready_timing_remains_after_completion() {
        let p = ShaderProgress::default();
        p.start("directPrepare");
        p.ready("directPrepare");
        let a = p.rows();
        let b = p.rows();
        assert_eq!(a[0].state, "ready");
        assert!(a[0].milliseconds.is_some());
        assert_eq!(a[0].milliseconds, b[0].milliseconds);
        p.queue("directPrepare");
        assert_eq!(p.rows().len(), 1);
    }

    #[test]
    fn cancellation_leaves_preview_queued_rows_cancelled() {
        let progress = ShaderProgress::default();
        progress.queue("preview");
        progress.queue("output");
        progress.cancel_pending();
        for row in progress.rows() {
            assert_eq!(row.state, "cancelled");
        }
        assert_eq!(progress.check_cancelled().unwrap_err(), CANCELLED);
    }

    #[test]
    fn cancellation_clears_preview_without_marking_ready() {
        let progress = ShaderProgress::default();
        progress.queue("preview");
        progress.start("preview");
        progress.cancel_pending();
        let row = progress
            .rows()
            .into_iter()
            .find(|r| r.id == "preview")
            .unwrap();
        assert_eq!(row.state, "compiling");
        assert_ne!(row.state, "ready");
    }

    #[test]
    fn progressive_policy_respects_env_backend_profile_and_actors() {
        let ordinary = true;
        assert_eq!(
            ProgressiveLaunchPolicy::resolve(
                wgpu::Backend::Dx12,
                ShaderProfile::WorldDry,
                ordinary,
                ProgressiveLaunchEnv::Unset,
            ),
            ProgressiveLaunchPolicy {
                compile_progressive_core: cfg!(target_os = "windows"),
                display_progressive_preview: cfg!(target_os = "windows"),
            }
        );
        assert_eq!(
            ProgressiveLaunchPolicy::resolve(
                wgpu::Backend::Vulkan,
                ShaderProfile::WorldDry,
                ordinary,
                ProgressiveLaunchEnv::Unset,
            ),
            ProgressiveLaunchPolicy::DISABLED
        );
        assert_eq!(
            ProgressiveLaunchPolicy::resolve(
                wgpu::Backend::Dx12,
                ShaderProfile::WorldDryRelief,
                ordinary,
                ProgressiveLaunchEnv::Unset,
            ),
            ProgressiveLaunchPolicy::DISABLED
        );
        assert_eq!(
            ProgressiveLaunchPolicy::resolve(
                wgpu::Backend::Dx12,
                ShaderProfile::WorldDryFineRelief,
                ordinary,
                ProgressiveLaunchEnv::Unset,
            ),
            ProgressiveLaunchPolicy::DISABLED
        );
        assert_eq!(
            ProgressiveLaunchPolicy::resolve(
                wgpu::Backend::Dx12,
                ShaderProfile::WorldDry,
                ordinary,
                ProgressiveLaunchEnv::ForceOff,
            ),
            ProgressiveLaunchPolicy::DISABLED
        );
        let force_on_dry = ProgressiveLaunchPolicy::resolve(
            wgpu::Backend::Vulkan,
            ShaderProfile::WorldDry,
            ordinary,
            ProgressiveLaunchEnv::ForceOn,
        );
        assert!(force_on_dry.compile_progressive_core);
        assert_eq!(
            force_on_dry.display_progressive_preview,
            cfg!(target_os = "windows")
        );
        let force_on_fine = ProgressiveLaunchPolicy::resolve(
            wgpu::Backend::Dx12,
            ShaderProfile::WorldDryFineRelief,
            false,
            ProgressiveLaunchEnv::ForceOn,
        );
        assert!(force_on_fine.compile_progressive_core);
        assert!(!ProgressiveLaunchPolicy::resolve(
            wgpu::Backend::Dx12,
            ShaderProfile::WorldDry,
            false,
            ProgressiveLaunchEnv::Unset,
        )
        .compile_progressive_core);
        assert!(ProgressiveLaunchPolicy::resolve(
            wgpu::Backend::Dx12,
            ShaderProfile::WorldDry,
            true,
            ProgressiveLaunchEnv::ForceOn,
        )
        .compile_progressive_core);
    }

    #[test]
    fn orbit_early_preview_policy() {
        let relief = ShaderProfile::WorldDryRelief;
        let orbit_on = |orbit_scene: bool, orbit_armed: bool| {
            ProgressiveLaunchPolicy::resolve_with_scene_inputs(
                wgpu::Backend::Dx12,
                relief,
                true,
                orbit_scene,
                ProgressiveLaunchEnv::Unset,
                orbit_armed,
            )
        };
        assert_eq!(orbit_on(false, false), ProgressiveLaunchPolicy::DISABLED);
        assert_eq!(orbit_on(true, false), ProgressiveLaunchPolicy::DISABLED);
        assert_eq!(orbit_on(false, true), ProgressiveLaunchPolicy::DISABLED);
        let armed = orbit_on(true, true);
        assert_eq!(
            armed.compile_progressive_core,
            cfg!(target_os = "windows")
        );
        assert_eq!(
            armed.display_progressive_preview,
            cfg!(target_os = "windows") && armed.compile_progressive_core
        );
        assert_eq!(
            ProgressiveLaunchPolicy::resolve_with_scene_inputs(
                wgpu::Backend::Dx12,
                relief,
                true,
                true,
                ProgressiveLaunchEnv::ForceOff,
                true,
            ),
            ProgressiveLaunchPolicy::DISABLED
        );
        assert_eq!(
            ProgressiveLaunchPolicy::resolve_with_scene_inputs(
                wgpu::Backend::Vulkan,
                relief,
                true,
                true,
                ProgressiveLaunchEnv::Unset,
                true,
            ),
            ProgressiveLaunchPolicy::DISABLED
        );
        assert_eq!(
            ProgressiveLaunchPolicy::resolve_with_scene_inputs(
                wgpu::Backend::Dx12,
                ShaderProfile::Forest,
                false,
                true,
                ProgressiveLaunchEnv::Unset,
                true,
            ),
            ProgressiveLaunchPolicy::DISABLED
        );
    }

    fn cancellation_keeps_active_timing_and_prevents_next_stage() {
        let progress = ShaderProgress::default();
        progress.queue("glassPrepare");
        progress.queue("glassExpand");
        progress.start("glassPrepare");
        let worker = progress.clone();
        progress.cancel_pending();
        assert_eq!(worker.rows()[0].state, "compiling");
        assert_eq!(worker.rows()[1].state, "cancelled");
        worker.ready("glassPrepare");
        assert_eq!(worker.check_cancelled().unwrap_err(), CANCELLED);
        assert!(worker.rows()[0].milliseconds.is_some());
        progress.resume();
        progress.queue("glassExpand");
        assert_eq!(worker.rows()[1].state, "waiting");
        assert!(worker.check_cancelled().is_ok());
    }
}
