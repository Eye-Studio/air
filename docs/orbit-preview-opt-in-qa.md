# Native Orbit early progressive preview (internal QA)

## Purpose

Shared progressive **preview** launch on Orbit. The QA branch defaults to it
only for optimized Windows DX12 Orbit with `WorldDryRelief`; the ordinary
Windows `WorldDry` default and other scene/backend combinations are unchanged.

## Arming (all required)

| Input | Meaning |
| --- | --- |
| `GameSceneKind::Orbit` | Scene identity at `GpuRenderer` warmup resolution (`load_scene` / pre-scene init uses non-Orbit). Not inferred from `WorldDryRelief` alone. |
| `ShaderProfile::WorldDryRelief` | Orbit production profile from `ShaderProfile::for_scene`. |
| `AIR_NATIVE_ORBIT_EARLY_PREVIEW` | `0` force off; `1` explicit dev/QA opt-in; **unset** arms only when `debug_assertions` is false (optimized release). Any other spelling fails closed (off). Process env read once per `resolve_progressive_launch_policy_for_scene*`. |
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
- Orbit scene with `=0`, unknown env, or unset in debug/dev builds → disabled.
- Orbit + relief + unset env in optimized release → release default candidate (same scene/backend gates).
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

## DX12 live export witness `glassSolarLighting` (QA isolate, default off)

Bounded **runtime** export after a successful live DXC compile + validator pass on the
stock seam only. Does not arm embed consumption, reuse cache, or runtime DXIL file reads.

| Input | Meaning |
| --- | --- |
| `AIR_DXIL_EXPORT_QA=1` | Exact spelling; unset/0 → no writes (forensic log only if seam matches). |
| `AIR_DXIL_EXPORT_SINK=<abs-existing-empty-dir>` | Must be an absolute existing directory; writes three artifacts with `create_new` (never overwrite). |
| Stock seam | `glassSolarLighting` / `glassMain` / `cs_6_7`; pin schema `orbit-glass-solar-dxil-pin-v0`. |
| Cap | One successful export per process (`write_cap` thereafter); HLSL/DXIL each ≤ 8 MiB. |

**Coordinator export invocation (not run in this assignment):**

```text
set AIR_DXIL_EXPORT_QA=1
set AIR_DXIL_EXPORT_SINK=D:\path\to\empty\air-orbit-glass-solar-dxil-export-YYYYMMDD-HHMM
set AIR_DXC_DIRECTORY=D:\Windows Kits\10\bin\10.0.26100.0\x64
set WGPU_BACKEND=dx12
rem run native once through Orbit glass compile; RUST_LOG=debug surfaces air::dxil_export
```

Stale build-embed pin still misses with `phase=miss reason=source_identity` until the
coordinator rebakes from a fresh verified sink (`tools/helpers/dx12-orbit-glass-solar-dxil-pin.mjs`).

## DX12 build-embedded `glassSolarLighting` DXIL (QA isolate, default off)

Glass-only port from packed-light-shadow-release; **not** bundled with
`directPrepare`, DXIL export QA, reuse diagnostic, or unrelated HAL deltas.

| Input | Meaning |
| --- | --- |
| `AIR_DXIL_EMBED_QA` | `=1` keeps historical QA (embed attempts on any verified active bake). `=0` or any other spelling → live DXC only (fail closed). Unset: optimized **release** binaries baked with verified **nodebug** pin may consume embed when `ORBIT_GLASS_SOLAR_DXIL_EMBED_RELEASE_LAUNCH_ARMED` is true and neither `cfg!(debug_assertions)` nor wgpu `InstanceFlags::DEBUG` is set. Unbaked stub, debug-pin bake, debug Rust builds, and non-Windows/non-DX12 unchanged (unset → live DXC). |
| `AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE=<abs-export-dir>` | Build-time only on **Windows + `dx12` feature**; verified sink → `include_bytes!` in `OUT_DIR` via Node exporter. Unset, empty, non-Windows, or non-DX12 builds write the inactive Rust stub in `build.rs` with **no Node requirement**. |
| Stock seam | `glassSolarLighting` / `glassMain` / `cs_6_7`; pin schema `orbit-glass-solar-dxil-pin-v0`. |
| Identity | Pinned HLSL/DXIL SHA256, full DXC argv, and SHA256 of the **loader-confirmed** dynamic `dxcompiler.dll` + `dxil.dll` pair in `DxcContainer`. At dynamic load, requested paths are canonicalized first; `GetModuleHandleExW` / `GetModuleFileNameW` on `DxcCreateInstance` must resolve the same canonical paths or identity stays unset (fail closed). Bounded DLL reads (≤32 MiB each) run only on an embed hit attempt. Digests must match `tools/helpers/orbit-glass-solar-dxil-embed-contract.json`. Static DXC, FXC, relative paths, mapping mismatch, or digest drift → `phase=miss reason=compiler_identity`. **Embed does not read `AIR_DXC_DIRECTORY`.** |
| Miss path | Any guard failure, validator miss, or DXIL blob reconstruction miss → log `phase=miss` and unchanged live `compile_dxc`; no runtime `.dxil` file reads. |

**Bounded CPU checks (this port):**

```text
set AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_PRIMARY=<abs-dir-export-1>
set AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_SECONDARY=<abs-dir-export-2>
node --test tests/dx12-dxil-embed.test.mjs
```

Two-export pin tests skip until both env vars point at absolute directories with the
standard three export artifacts; stale `-Gis` or mismatched HLSL/DXIL digests fail
`assertEmbedSinkMatchesContract`. Current pin (independent re-hash): HLSL **117368** B /
`ad02b584…1c8ab2`, DXIL **640732** B / `db8c4154…ddb9b2a`, argv includes **`-Ges`** (not
`-Gis`); `10.0.26100.0/x64` `dxcompiler.dll` / `dxil.dll` digests unchanged in contract.
No `cargo build`, GPU PSO timing, or frame images in this assignment.

**Release caveat:** coordinator / CI default `cargo` graphs must not depend on Node for
`wgpu-hal` embed export; only opt-in Windows DX12 builds with an explicit verified
`AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE` invoke the exporter. Runtime embed QA still
requires the same pinned DLL digests on the **instance’s loaded dynamic DXC pair**
(autodiscovered SDK or explicit `AIR_DXC_DIRECTORY` at instance setup only); assembly/Naga
success does not prove DX12 PSO reuse or Orbit glass frame parity.

### Build-only no-debug DXIL witness (opt-in, debug contract unchanged)

| Input | Meaning |
| --- | --- |
| `AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT=nodebug` | Selects `tools/helpers/orbit-glass-solar-dxil-embed-nodebug-contract.json`; unset or `debug` keeps the existing `-Zi`/`-Od` pin. Any other spelling fails the exporter. |
| `AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE=<abs-export-dir>` | Same as debug: one verified three-artifact sink per build; witness bytes stay outside Git. |
| Pin | HLSL **117368** B / `ad02b584…1c8ab2` and DLL digests match debug; DXIL **235440** B / `359e823d…6784e6`; argv is debug minus `-Zi` and `-Od`. |
| Runtime | `air_dxil_embed_consumption_enabled` in `shader_compilation.rs`: explicit `AIR_DXIL_EMBED_QA=1` **or** unset on nodebug-armed release builds; stage/source/argv/hash/validator gates and live fallback unchanged. Missing or mismatched dynamic compiler still `phase=miss reason=compiler_identity`. Export pin JSON may record `AIR_DXC_DIRECTORY` when set. |

**Witness checks (coordinator, not run here):**

```text
set AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_PRIMARY=D:\Air-QA-Temp-20261120\orbit-glass-nodebug-fbe358d8
set AIR_ORBIT_GLASS_SOLAR_DXIL_WITNESS_NODEBUG_SECONDARY=D:\Air-QA-Temp-20261120\orbit-glass-nodebug-69f6872f
node --test tests/dx12-dxil-embed.test.mjs
```

**Nodebug bake (Windows + `dx12` feature only):**

```text
set AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_VARIANT=nodebug
set AIR_ORBIT_GLASS_SOLAR_DXIL_EMBED_SOURCE=D:\Air-QA-Temp-20261120\orbit-glass-nodebug-fbe358d8
cargo build -p wgpu-hal --features dx12
```

**No non-debug HDR acceptance yet:** fixed-frame HDR parity, window timing, and visual
quality gates in this doc remain tied to the debug embed pin only; a nodebug-enabled
binary must not be treated as release-qualified without a separate HDR witness run.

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

## Verified DXIL hit on RTX 3060 Ti (2026-12-04)

Three sequential windowed runs used the same Windows DX12 debug Jolt binary,
Orbit assets, Windows SDK 10.0.26100.0 compiler, and early preview enabled.
Only `AIR_DXIL_EMBED_QA` differed. The enabled runs logged a verified
640732-byte `glassMain` / `cs_6_7` hit. All three reached glass and specular
composition readiness.

| Embed | Preview present | Canonical present | `glassSolarLighting` ready duration |
| --- | ---: | ---: | ---: |
| On | 5.248 s | 17.030 s | 369 ms |
| Off | 5.103 s | 16.334 s | 8942 ms |
| On | 4.995 s | 16.393 s | 368 ms |

This verifies the opt-in stage path, not a cold-cache benchmark, image parity,
steady-state FPS, Vulkan improvement, or first-frame speedup. The glass stage
started after the initial canonical frame. No production default was changed.

## Fixed-frame HDR comparison (2026-12-04)

On the same RTX 3060 Ti/DX12, run the debug Jolt lib test
`gfx::pro_frame::orbit_fixed_frame_gpu_tests::native_orbit_fixed_frame_gpu`
with `--ignored --exact --nocapture`, first with `AIR_DXIL_EMBED_QA=0`, then
with `=1`. Keep the same embedded test binary, compiler DLLs and resource root.
Both runs passed (640x400, time 12.5, 249639 ring pixels); the enabled run
logged a 640732-byte `glassMain` / `cs_6_7` hit. Uniforms, character uniforms,
shadow, all four primary buffers and final HDR digests matched across arms.
HDR SHA-256: `9e9a805ebf4420d7b0a3cb72daeb770933be2ea72a4cb3c478be90f3cc890cfb`.
Whole-graph medians of 14.60 and 14.51 ms do not establish an FPS improvement.

The current pin includes `-Zi` and `-Od`: an instance without the DEBUG flag
does not match and falls back to live DXC. A separately verified release pin
and release-frame comparison are required before considering production use.

## Non-debug compiler invocation, windowed QA (2026-12-04)

The separate `nodebug` pin passed all 22 focused Node tests with both debug
and both non-debug export witnesses. The native dev/Jolt executable built with
this pin and ran with `WGPU_DEBUG=0` on RTX 3060 Ti/DX12. The log confirmed a
235440-byte DXIL hit for `glassMain` / `cs_6_7`, `glassSolarLighting` ready
in 311 ms, and readiness of `glassCompose` and `specularCompose`. Earlier
non-debug live-export runs took 9281 and 13017 ms for the same stage, but are
not a matched timing control. This dev executable with a non-debug compiler
invocation is not a packaged release build. Default behavior is unchanged.

## Non-debug fixed-frame HDR comparison (2026-12-04)

Repeat the fixed Orbit lib test above with the `nodebug` pin and
`AIR_QA_ORBIT_DX12_NODEBUG=1`. This test-only flag removes `DEBUG` and
retains `VALIDATION`; it is valid only for the Orbit DX12 replay. Run the
same binary with `AIR_DXIL_EMBED_QA=0` and then `=1`. Both passed on RTX
3060 Ti/DX12, with 249639 ring pixels per run and the 235440-byte hit only
in the enabled run. Uniforms, character uniforms, shadow, all four primary
buffers and HDR SHA-256 matched between these two non-debug runs.
HDR SHA-256: `163e1263769f76b0fe2fdaf340364763b90dab774f3c5fe7ccf5b4cce5a5c203`.
Whole-graph medians were 14.10 and 14.18 ms, not an FPS improvement.
Packaged release behavior, alternate driver coverage and default activation
are still open.

## Optimized Windows executable A/B (2026-12-04)

Cargo reported `opt_level=3`, `debug_assertions=false`, `native-jolt` and
successful completion for the same `gl-native.exe` in both windowed runs.
Executable SHA-256: `9ffc0c38370ae7aabc2a7618341cbd6d228db97940306a5ddf40fa7faa34fdb0`.
Run from outside the source tree with the same existing packaged assets,
RTX 3060 Ti/DX12, `WGPU_DEBUG=0` and SDK 10.0.26100.0 compiler pair. Only
`AIR_DXIL_EMBED_QA` differed: on first, off second. The 235440-byte hit
occurred only when enabled. `glassSolarLighting` was ready in 54 ms enabled
and 9579 ms disabled; both runs reached `glassCompose` and `specularCompose`.
These are stage readiness times, not a cold-cache or first-frame benchmark.
An optimized executable using pre-existing packaged assets is not a new
standalone installer test. The opt-in remains off by default.

## Relocated Windows staging package (2026-12-04)

The regular `native-demo-package.mjs` packager produced 29 manifest entries
and 111367609 bytes from the same optimized executable and current assets.
Seven missing Earth payloads and `assets/README.md` were sparse-checkout
omissions, not missing upstream content; they were materialized from Git.
Every staged entry was checked against its manifest length and SHA-256.
`GROUND.exe --scene orbit` ran from a separate working directory with no
`AIR_RESOURCE_ROOT` override, RTX 3060 Ti/DX12 and the host SDK DXC pair.
It presented a canonical frame and logged a 235440-byte embed hit plus glass
and specular composition readiness. The glass stage took 3779 ms in this run:
an embed hit avoids live DXC work, but does not guarantee low PSO setup time.
No independent package A/B, clean-machine dependency test, installation,
redistribution clearance or store delivery is implied. Not publication-ready.

An additional run of that package left `AIR_DXC_DIRECTORY` and
`WGPU_DX12_COMPILER` unset while keeping the embed opt-in on. Native discovery
requested the same SDK 10.0.26100.0 x64 pair as the pinned run, but the embed
logged `miss reason=compiler_identity` on the pre-fix build (requested path only,
no mapped-module confirmation). Normal DXC completed the stage in 9335 ms and both
compositions reached readiness. The port now binds identity to loader-confirmed
canonical paths with hash matching, validation, and live-DXC fallback when mapping
or digests do not match. This run does not cover machines without DXC.

With loader-confirmed identity in a new dev/Jolt executable, the same
auto-discovered SDK pair produced a 235440-byte embed hit without
`AIR_DXC_DIRECTORY` or `WGPU_DX12_COMPILER`. On RTX 3060 Ti/DX12 with
`WGPU_DEBUG=0`, glass solar was ready in 319 ms and both compositions were
ready. Windows Cargo check/build and all 24 focused Node tests passed with
the four live export witnesses. This run reused staged assets; the updated
optimized package and a different DXC pair have not been tested.

## Explicitly baked release policy, packaged A/B (2026-12-04)

The optimized native-Jolt build was explicitly baked with the verified nodebug
pin. The regular packager staged 29 entries (111375801 bytes); size and SHA-256
matched for each entry. On RTX 3060 Ti/DX12 the same packaged `GROUND.exe` ran
outside the package directory with no resource or DXC path override and no
`WGPU_DEBUG` override. With `AIR_DXIL_EMBED_QA` unset it auto-discovered the host
SDK pair and logged the 235440-byte hit; `glassSolarLighting` was ready in
3909 ms. With `AIR_DXIL_EMBED_QA=0` no embed hit occurred and the same stage was
ready in 9258 ms. Both reached glass and specular composition readiness.
Sequential stage timings are not cold-cache, first-frame, or FPS benchmarks.
No change to unbaked builds, no clean-machine DXC/VC closure, and no publication.

A separate release-package run enabled `AIR_NATIVE_ORBIT_EARLY_PREVIEW=1`
and `AIR_NATIVE_LAUNCH_TIMING=1`, keeping DXIL and the compiler discovery
at their packaged defaults. Preview present was 1896 ms; canonical present
was 18091 ms; embedded glass and both compositions later reached readiness.
This verifies earlier presentation on this RTX 3060 Ti/DX12 package, not a
first-canonical-frame speedup, visual parity, or a cold-cache timing. The
early preview remains opt-in unless unset on an optimized release build (see arming table).

## Source-only policy checks (release default candidate)

```text
cargo test -p gl-native orbit_early_preview --lib
cargo test -p gl-native progressive_policy_respects_env_backend_profile_and_actors --lib -- --exact
```

Interpretation: first test pins pure `resolve_orbit_early_preview_armed`; release-default integration uses injected `optimized_release_build=true`; debug `cfg!(debug_assertions)` keeps unset off via `orbit_early_preview_armed_from_process_env`. Worker/display share `resolve_progressive_launch_policy_for_scene*` → `orbit_early_preview_armed_from_process_env` (not a second mirror).

## Primary-miss sky budget: no promotion (2026-12-04)

At `edd981512`, run the fixed Orbit lib test with DX12/no-debug and embed
disabled. The existing build flag `AIR_QA_PRIMARY_SKY_BUDGET=1` changes
eligible dry-relief Direct Prepare assembly; use `=0` for the control.
Candidate first, control second on RTX 3060 Ti: `directPrepare` **6954 / 3933
ms**, `atmosphere` **4789 / 4645 ms**, whole-graph median **14.13 / 14.21 ms**.
Both passed with 249639 ring pixels and identical HDR SHA-256
`163e1263769f76b0fe2fdaf340364763b90dab774f3c5fe7ccf5b4cce5a5c203`.
CPU atmosphere/reachability tests: 34 pass, 2 skip. This pair does not
demonstrate a startup win (driver cache state uncontrolled) or broader scene
parity. Keep the existing flag experimental; no new default or deploy.

## Release-default preview package verification (2026-12-04)

Windows Rust policy tests passed 6/6. The optimized native-Jolt package had
29 manifest entries; all lengths and SHA-256 digests verified. On RTX 3060 Ti
DX12, the same packaged executable ran twice with automatic DXC discovery:
unset Orbit flag first (preview present **2280 ms**, canonical present
**22325 ms**), then `AIR_NATIVE_ORBIT_EARLY_PREVIEW=0` (no preview present,
canonical present **14441 ms**). Both reached glass/specular composition
readiness with the 235440-byte DXIL hit; both QA windows were closed.
This verifies earlier presentation and the escape switch, not visual parity,
steady-state FPS or a fair canonical timing comparison (cache state not reset).
The package was not published.

## Selective PR #6 port, Vulkan negative control (2026-12-04)

The optimized unbaked PR #6 port executable (code at `31727d8c6`, same code
in `08b188cde` with public docs) ran on RTX 3060 Ti with `WGPU_BACKEND=vulkan`,
existing staged assets and no preview overrides. No preview-present receipt
was emitted; canonical present was 473 ms, Direct Prepare 8 ms, atmosphere
7 ms, glass compose 5 ms, and specular compose 2 ms. The QA process closed
and the pre-existing game process remained running. This verifies Vulkan
exclusion from the Windows DX12 default on this executable. Driver caches
were not controlled; the observation does not close Vulkan cold startup.
