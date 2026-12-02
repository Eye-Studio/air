# Native progressive cloud first-present (2026-12-02)

## Status

**Isolated candidate, not shipped.** Implementation lives in worktree
`native-progressive-cloud-owner-admission-c2fb9476`; it is **not** merged into main
or enabled by default. Unset `AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT` keeps the
ordinary WorldDryRelief canonical graph.

## Mechanism

Windows **windowed** desktop presentation only (`ShaderProfile::WorldDryRelief`,
`has_window_surface()`, not XR/headless/mobile). Exact opt-in:

`AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT=1`

Admission sets `progressive_cloud_session` and passes `progressive_cloud_boot` into
`WarmupRequest` / `RayInit` (not read again inside `ProFrameGraph::new_with_overview_cell`).

1. **Boot compile (warmup):** `ProFrameGraph::new_with_progressive_cloud_boot` keeps
   production Trace/Output and substitutes assembler QA modules
   `qa/progressive-cloud-boot-direct-prepare.wgsl` and
   `qa/progressive-cloud-boot-atmosphere.wgsl` (`cloudTransport: false`,
   `primarySkyDeferred: true`, clear-cloud / deferred primary sky). See
   `native/tools/assemble-shaders.mjs` and `shader_profile.rs`.
2. **First usable presents:** gameplay encodes the boot graph; after `output.present()`
   the renderer marks `progressive_cloud_first_presented` and may schedule canonical
   promotion (`renderer.rs`).
3. **After first present only:** `schedule_progressive_cloud_canonical` queues
   `directPrepare` + `atmosphere`, spawns `pro-optional-warmup` worker,
   `OptionalPasses::compile(ProgressiveCloudCanonical)` builds **canonical** Direct
   prepare and Atmosphere **serially** (no extra gameplay dispatches for promotion).
4. **Publish:** `attach` swaps pipelines under `graph_session_matches` /
   `Arc::ptr_eq`; successful publish sets `progressive_cloud_canonical` and bumps
   `revision` (history invalidation). Stale results are ignored. A rejected
   replacement or worker failure in the current session records
   `OptionalKind::ProgressiveCloudCanonical` once via
   `record_progressive_cloud_failure_once`. `reset_to_base` does **not** clear boot
   promotion flags. Optional reflection scheduling is **not** starved by pending
   progressive canonical.

**Sources (candidate):** `native/src/gfx/shader_profile.rs`, `pro_frame.rs`,
`renderer.rs`, `ray_init.rs`, `tests/native-progressive-cloud-first-present.test.mjs`.

## Coordinator runtime evidence (not re-run here)

Internal receipts: `progressive-owner-admission-*` under coordinator BMNG seam QA
store (stderr/metadata/PNG pairs; no raw log copy in this doc).

| Witness | Notes |
| --- | --- |
| Orbit DX12, uncontrolled cache | mode0 base ~20 s; mode1 repeat ~16 s; canonical attach ~10 s later; first DX12 ~23 s base + ~28 s promotion |
| Orbit Vulkan warm pair | both arms ~6 s to comparable readiness |
| Earth WorldDryRelief fixed | ~802393.5 m, same window profile, 650 frames; promotion logged before snapshot; HDR four samples exact; full PNG 1025/1024000 — mostly HUD |
| PNG pair `relief-fixed-{0,1}` @ z3 | promotion before snapshot |

Timings are **compile / admission observations**, not compositor FPS, isolated
single-frame jitter, cross-backend parity, failure/re-entry on live GPU, or cold-cache
benchmarks (another native instance may have been open).

## Reproduce (isolated QA; adjust binary/checkout)

```powershell
$env:AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT = "1"
$env:AIR_RESOURCE_ROOT = "<checkout-with-assembled-shaders>"
# Optional: $env:WGPU_BACKEND = "vulkan"  # or dx12
.\GROUND.exe --scene orbit   # WorldDryRelief window path
# Earth fixed relief: add planet relief QA envs per indexed BMNG handoff
```

Run `node native/tools/assemble-shaders.mjs` before a binary that embeds generated WGSL.

## Static checks (coordinator on candidate; not re-run in docs worktree)

| Layer | Result |
| --- | --- |
| `cargo check --tests` (native) | PASS (coordinator) |
| Rust unit | `progressive_cloud_first_present_defaults_off_and_requires_explicit_env`, `progressive_cloud_boot_wgsl_differs_from_canonical_relief_modules` |
| Node `tests/native-progressive-cloud-first-present.test.mjs` | 8/8 PASS (assembler + source contracts) |
| Debug `gl-native` / GROUND | built (coordinator); **no** GPU re-witness in this worker |

**This worker:** docs only; **no** `cargo`/`npm`/`node --test`, **no** runtime launch.

## Open gates

Controlled cold startup A/B vs default relief; visual acceptance (cloud limb/transition);
Metal/Android/browser parity; compositor FPS; explicit GPU failure and scene re-entry;
promotion under driver-cache sweep; ship decision and merge from owner-admission branch.

Public summary: [website/docs/mechanisms.md](../website/docs/mechanisms.md) (progressive
cloud subsection). Browser `progressiveCore` Preview is unrelated.
