# Native Orbit early progressive preview (internal QA)

## Purpose

Optional QA path to exercise the shared progressive **preview** launch on Orbit
without changing default native behavior or the ordinary Windows `WorldDry`
default.

## Arming (all required)

| Input | Meaning |
| --- | --- |
| `GameSceneKind::Orbit` | Scene identity at `GpuRenderer` warmup resolution (`load_scene` / pre-scene init uses non-Orbit). Not inferred from `WorldDryRelief` alone. |
| `ShaderProfile::WorldDryRelief` | Orbit production profile from `ShaderProfile::for_scene`. |
| `AIR_NATIVE_ORBIT_EARLY_PREVIEW=1` | Explicit opt-in env (runtime reads process env once per resolve). |
| Windows + DXGI backend (`Dx12`) | Same backend gate as ordinary progressive default. |

`AIR_NATIVE_PROGRESSIVE_LAUNCH=0` (**ForceOff**) disables orbit preview and
ordinary opt-in. Unset `AIR_NATIVE_PROGRESSIVE_LAUNCH` keeps prior `WorldDry`
Windows default unchanged.

## Warmup / display policy

One `ProgressiveLaunchPolicy` per scene admission: drives
`WarmupRequest::queue_progress`, ray-warmup worker (`spawn_ray_warmup`), and
`display_progressive_preview` / `preview_session`. Reentry, cancel, and
`queued_warmup` behavior are unchanged.

## Readiness / checklist

Core checklist queues: `textures`, `trace`, optional `preview`/`output`,
`direct`, `atmosphere` — not optional reflection glass (`glass` / `specular`)
or extra lighting packs. `is_ray_ready` matches warmup request + graph profile
only.

## Compile scope (honest limits)

When armed, the worker calls `ProFrameGraph::compile_preview_launch` then
`finish_progressive_launch`: **trace, preview, output, direct, atmosphere**
pipelines only. Optional reflection/glossy/indirect/DoF jobs are unchanged and
not required for preview display.

This worktree did **not** run `cargo build`, GPU submission, or browser parity.
Compilation success, shader timing, and frame images remain open runtime gates.

## Headless GPU witness (opt-in, bounded)

| Gate | Role |
| --- | --- |
| `AIR_NATIVE_ORBIT_PREVIEW_GPU=1` | Test-only arming for `orbit_world_dry_relief_progressive_preview_gpu` in `native/src/gfx/ray_warmup_gpu_tests.rs` (policy inputs injected as Orbit+armed; independent of prod env). |
| `AIR_GPU_BACKEND=dx12` | Matches orbit early-preview backend gate. |
| `#[ignore]` | Requires explicit `cargo test -- --ignored`. |

**Evidence class:** real GPU HDR readback on equatorial `radial_view` + owned
relief buffers — finite radiance + preview≠canonical byte identity. **Not**
visual acceptance (preview leaf is albedo-only; canonical runs direct/atmosphere).

**Witnessed contract:** checklist order; `Preview` poll before `Terminal`;
`WorldDryRelief` on request/launch; uploaded textures move with preview publish;
`finish_progressive_launch` retains `preview_launch` + owned preview pass;
existing `progressive_preview_launch_gpu` / `actorless_native_warmup_gpu` unchanged.

**Future coordinator commands (not run here):**

```text
set AIR_GPU_BACKEND=dx12
set AIR_NATIVE_ORBIT_PREVIEW_GPU=1
cargo test -p air_native orbit_world_dry_relief_progressive_preview_gpu -- --ignored --exact --nocapture
cargo test -p air_native progressive_preview_launch_gpu actorless_native_warmup_gpu -- --ignored
```

**Source-only checks (this session):**

```text
set AIR_WGSL_VALIDATOR=D:\AirBmngSeamQA\target-android-contract-20261202\debug\wgsl-validate.exe
node --test tests/progressive-preview-builder.test.mjs
```

Limits: no Rust build in validator assignment; JS asserts `ProFrameGraph::new`
omits `ImagePassKind::Preview` while `compile_preview_launch` includes it; Naga
success ≠ GPU/images; no browser/window/renderer integration proof.

## Negative cases (unit-tested)

- Relief profile without `GameSceneKind::Orbit` → disabled.
- Orbit scene without env arm → disabled.
- `ForceOff`, Vulkan, or non-relief profile → disabled.
- Tests inject `orbit_early_preview_armed` via `resolve_*_inputs`; no env mutation.

## Coordinator verification (2026-12-04)

- Offline locked `cargo check --bin gl-native`: PASS; Naga validated 168 native profile modules.
- `node --test tests/progressive-preview-builder.test.mjs`: 8 passed with Naga.
- CPU policy and queue checks: 4 passed across the two focused filters.
- With `AIR_GPU_BACKEND=dx12` and `AIR_NATIVE_ORBIT_PREVIEW_GPU=1`,
  `cargo test --offline --locked --manifest-path native/Cargo.toml --lib orbit_world_dry_relief_progressive_preview_gpu -- --ignored --nocapture`:
  1 passed in 151.33 s. This is total test time, not first present latency.
  Both HDR readbacks passed, the preview event preceded canonical publication,
  and every queued core stage finished ready. No desktop present, glass-ready
  timing, cold-cache comparison, or visual quality acceptance is claimed.

## Windowed DX12 observation (2026-12-04)

Same debug Jolt executable from `6cafc7a14` (SHA-256
`78158a208497a80503fbc47d7b5300bfad1941e0ef47799406d4e22dd4c297f0`), same mounted
assets, 1280x800 surface, RTX 3060 Ti, `WGPU_BACKEND=dx12`, and `--scene orbit`.
`AIR_NATIVE_LAUNCH_TIMING=1` measures after `present`, not display scanout.

| Sequential run | Preview present | Canonical present |
| --- | ---: | ---: |
| `AIR_NATIVE_ORBIT_EARLY_PREVIEW=1` | 5.980 s | 31.627 s |
| `AIR_NATIVE_ORBIT_EARLY_PREVIEW=0` | none | 17.369 s |

Both runs reached `glassCompose` and `specularCompose` ready. The armed window's
final frame showed the ring, the astronaut and the planet; this was not a fixed
image comparison. Pipeline cache/order and background load were not controlled;
the result proves early presentation, not a cold-start speedup or a lower total
compile time. No default change. Both owned test windows were closed; the
pre-existing Vulkan process was left running.
