# Current Agent Handoff

## Native progressive cloud first-present — public docs (2026-12-02)

Worktree `native-progressive-cloud-evidence-docs-6e792538`. **Docs/skill handoff only** — no
code, build, deploy, runtime, or artifact copy. Candidate `native-progressive-cloud-owner-admission-c2fb9476`
remains **not merged** and **default off** (`AIR_NATIVE_PROGRESSIVE_CLOUD_FIRST_PRESENT` unset).

**Mechanism (source-verified on candidate, not main tree):** Windows windowed
`WorldDryRelief` only; exact `=1` env; boot clear-cloud DirectPrepare+Atmosphere QA WGSL;
first `present` then optional worker compiles canonical `directPrepare`+`atmosphere` serially;
session-checked atomic publish + revision/history invalidation; no extra promotion dispatch.

**Coordinator evidence (read, not re-run):** `progressive-owner-admission-*` under internal
BMNG seam QA store — DX12 base/promotion and Vulkan warm timings, Earth fixed relief HDR/PNG
pairs (`relief-fixed-{0,1}` @ z3). Cadence/promotion logs only; **no** isolated FPS, jitter,
device parity, or failure/re-entry GPU proof.

**Checks (this worker):** **No** `cargo`/`npm`. Coordinator on candidate: `cargo check --tests`;
Rust unit **2**; `native-progressive-cloud-first-present.test.mjs` **8**; debug app built.

**Open:** merge gate, cold controlled startup, visual acceptance, Metal/Android, compositor FPS.
Detail: [native-progressive-cloud-first-present-2026-12-02.md](native-progressive-cloud-first-present-2026-12-02.md);
public: `website/docs/mechanisms.md`.

## Android `88b97f15a` Orbit emulator + ARM64 packaging (2026-12-02)

Worktree `android-88b97f15-runtime-handoff-5bfa8cc3`. **Internal docs only** — no build,
commit, public manual, or artifact copy. Public `website/docs` already matches `88b97f15a`.

Coordinator-read evidence under `D:\AirBmngSeamQA\`:
`android-88b97f15-{orbit,build,arm64-build}.log` and Orbit PNG. x86_64 APK SHA-256
`644338D2F0362099952880593A652C11A688E692EF8DE6410261F8142E02E3A7`: API 36.1 AVD,
Goldfish GFXStream (RTX 3060 Ti), 1080×2400, menu → Orbit with astronaut/rings,
Glass/Specular ready, HOME/HOT same **PID 4495** with detach/reattach logs. One HUD
**12 FPS** is diagnostic only. ARM64 debug APK SHA-256
`7B9CEF9FFDC0BEB5109B7EEC386BFBE2B40486978539DA172193AA4D7ED82A7C`: v2 signature,
16 KiB zipalign and AArch64 LOAD **0x4000** checks pass; **no** physical device.
Artifacts: `GROUND-88b97f15a-android-{x86_64,arm64}-debug.apk`. Prior **18** Rust + **24**
JS focused checks reported pass on this revision (not re-run here).

Detail and next physical QA steps:
[android-88b97f15-runtime-2026-12-02.md](android-88b97f15-runtime-2026-12-02.md).
iOS, XR, and store gates remain open per [mobile-and-xr-readiness.md](mobile-and-xr-readiness.md).

## Native indexed BMNG local-pyramid runtime witness (2026-12-02)

Worktree `earth-bmng-relief-evidence-bed92554`. **Docs/skill handoff only** — no code,
build, deploy, public manual, or artifact copy. Indexed BMNG remains **default off**
(`AIR_NATIVE_INDEXED_BMNG_IMAGERY` unset/0).

**Data root (coordinator-verified pins, not re-hashed here):** `D:\AirWorldData` →
`assets/world/imagery/nasa-bmng-august/tiles-lod` — **43 688** JPEGs,
**967 641 715** JPEG bytes, manifest SHA-256
`6c8df0166ea5bebd64af74e35a1b99fec591f4af9ce2b5f81563a8a8eccb07e7`. Manifest present
on disk in this batch; full `verifyBmngPyramidPack` not awaited in docs worker.

**Evidence (read 2026-12-02):** `D:\AirBmngSeamQA\local-pyramid-residency-vulkan.stderr.log`,
`local-pyramid-residency-dx12.stderr.log`, `local-pyramid-relief-vulkan.stderr.log`,
`local-pyramid-relief-dx12.stderr.log`, plus matching `earth-bmng-descent-capture-*\pairs.jsonl`
(one dir per arm/backend). RTX 3060 Ti, windowed **1280×800** capture readback,
`trace_arm=production`.

**Route:** moving 35 s BMNG descent with `AIR_NATIVE_BMNG_DESCENT_OBLIQUE=1`
in the launch command. The generic descent log does not report camera aim.

| Arm | Shader profile | Backend | Capture dir suffix | z3→z7 upload-submit (log) |
| --- | --- | --- | --- | --- |
| Residency | `world-dry` | Vulkan | `…8107431` | 0.547–0.609 ms |
| Residency | `world-dry` | DX12 | `…8154834` | 0.657–0.809 ms |
| Relief | `world-dry-relief` | Vulkan | `…8260938` | 0.621–0.718 ms |
| Relief | `world-dry-relief` | DX12 | `…8375592` | 0.666–0.811 ms |

Each arm logged five `Indexed BMNG atlas published` events
(`imagery-window/3/7/2` … `7/127/47`), five before/after PNG pairs, and
`reached bounded pair limit`. `pairs.jsonl` keys match log upload-ms and window keys
(sample Vulkan residency: pair_index 0–4, windows z3–z7).

**Startup scope (WorldDryRelief, uncontrolled driver cache):** first Vulkan run logged
`directPrepare` **16424 ms**, `atmosphere` **7430 ms** before base ready; sequential warm
Vulkan (`local-pyramid-relief-vulkan-warm.stderr.log`) logged `directPrepare` **8 ms**,
`atmosphere` **7 ms** (no descent capture in warm log). WorldDry residency Vulkan logged
`directPrepare` **6 ms** (driver-warm). DX12 relief first run: `directPrepare` **11720 ms**.

**Reproduce (isolated QA process; adjust binary path):**

```powershell
$env:AIR_RESOURCE_ROOT = "<checkout-with-shaders>"
$env:AIR_NATIVE_BMNG_DATA_ROOT = "D:\AirWorldData"
$env:AIR_NATIVE_INDEXED_BMNG_IMAGERY = "1"
$env:AIR_NATIVE_BMNG_DESCENT_QA = "1"
$env:AIR_NATIVE_BMNG_DESCENT_CAPTURE = "1"
$env:AIR_NATIVE_BMNG_DESCENT_CAPTURE_DIR = "D:\AirBmngSeamQA"
# Relief arms only:
# $env:AIR_PLANET_GLOBAL_RELIEF = "1"
$env:WGPU_BACKEND = "vulkan"   # or dx12 for DX12/DXC
.\GROUND.exe --scene earth
```

**Checks (this worker):** stderr/pairs.jsonl cross-read only; **no** `cargo`/`npm`, **no**
PNG image QA, **no** compositor FPS. **Open:**
visual/worldwide coverage; demo-package parity; cold controlled startup; browser parity.
Detail: [native-indexed-bmng-imagery-2026-11-30.md](native-indexed-bmng-imagery-2026-11-30.md).

## Orbital cloud radial footprint filter — public docs draft (2026-12-02)

Worktree `earth-cloud-coverage-docs-056704a8`. Additive `air_docs` notes only; implementation
lives in sibling candidate `earth-cloud-single-shell-bd0a52d7` (not merged here).

**Proposed mechanism:** at large orbital altitude and wide pixel footprint on the cloud shell,
reduce cloud quadrature via projected radial pixel coverage and one representative in-shell
march; cooperative clear-air path unchanged. Source checks (sibling): `shaders/webgpu/ray-clouds.js`,
`ray-footprint.js`, `tests/ray-clouds.test.mjs`; 11 Node tests pass, 1 skip; full shader assembly;
Windows release Naga clean.

**Recorded native A/B (not shipped):** RTX 3060 Ti, 800 km, `uTime=9`, 640×400 internal, four
sky HDR maxima — Vulkan 0.9092/0.6985/1.3864/1.5340 → 0.4724/0.4345/0.6572/0.6756; DX12
0.7112/0.5633/1.4922/1.7189 → 0.4364/0.3853/0.6719/0.7358. Observed `directPrepare` compile
8.410 s (Vulkan) / 5.316 s (DX12); no controlled cold baseline, FPS, browser, or Metal witness.

**Open:** visual acceptance, limb/interior policy, browser WebGPU parity, Metal. No build/deploy
in this worktree.

## Earth fixed-horizon LIVE limb ROI + one-shot serial pin (2026-12-02)

Worktree `earth-live-limb-serial-227b23a0`. Integrated allowed candidate from
`earth-live-limb-roi-borrow-fix-93d3b266` (limb ROI pro readback, ray-ready warmup frames).
**Fix:** fixed one-shot pins `shot_pending_serial` until map/write completes — no re-arm, ROI
stage, or swapchain copy while pending; retry only after explicit map failure. Warmup counts
`GameSceneKind::Planet` ray-ready draws only (renderer), not `ActiveScene::Planet` pattern match.
Logs first `shot armed` / `shot submitted`. Unit tests: `fixed_shot_pins_serial_across_two_frame_map_latency`,
`limb_roi_maps_png_region_with_padding_to_render`, prior capture tests unchanged for moving pairs.

**Scope:** `native/src/gfx/earth_descent_capture.rs`, `renderer.rs`, `pro_frame.rs`, `lib.rs`,
`docs/agent-status.md`.

**Checks (this worker):** **No** `cargo`/`npm` per task gate. **Open:** coordinator release build;
Vulkan fixed-horizon LIVE + limb ROI runtime; PNG QA; MetalFX/runtime GPU claims. Moving z3–z7
pair capture path unchanged.

## Earth fixed-horizon stage isolation overrides (2026-12-02)

Worktree `earth-horizon-post-controls-33ef7d5e`. **Scope:** `native/src/lib.rs`,
`docs/agent-status.md` only.

Windows **fixed oblique horizon** QA only (`AIR_NATIVE_BMNG_DESCENT_QA=1`,
`AIR_NATIVE_BMNG_DESCENT_OBLIQUE=1`, `AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON=1`).
Optional per-render `Settings` clone (not `self.settings`; no menu/shader defaults):
`AIR_NATIVE_BMNG_DESCENT_FIXED_ATMOSPHERE_OFF=1` → `enable_atmosphere=false`;
`AIR_NATIVE_BMNG_DESCENT_FIXED_POST_OPTICS_OFF=1` → `motion_blur=0`, `dof_mode=0`,
`enable_lens_ghosts=false`, `enable_lens_streak=false`, **`compute_sharpness=0`,
`glow_strength=0`** (extended post stack; same family as lens/DOF clamp).
One `info!` logs applied values once at fixed-pose arm (incl. sharpness/glow).
**Unchanged** under isolation: solver, FOV/aperture/exposure/focus, sun and
reflection/shadow/smart-reflection toggles, atmosphere density/thickness (unless
atmosphere off), `reflection_max_dist`, AA/crosshair/temporal, DOF noise resample,
shadow/ambient methods, `pixel_scale`. Moving descent and non-fixed QA unchanged;
normal render path passes `&settings` with no extra clone.

```powershell
$env:AIR_NATIVE_BMNG_DESCENT_QA = "1"
$env:AIR_NATIVE_BMNG_DESCENT_OBLIQUE = "1"
$env:AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON = "1"
# Arm C — post optics: $env:AIR_NATIVE_BMNG_DESCENT_FIXED_POST_OPTICS_OFF = "1"
```

**Checks (this worker):** **No** `cargo`/`npm` per task gate. **Open:** coordinator
build; live Vulkan fixed-shot A/B; PNG/image QA; MetalFX/runtime GPU claims.

## Earth fixed-altitude oblique horizon one-shot capture (2026-12-02)

Worktree `earth-fixed-horizon-ab-22e68ab5`. **Scope:** `native/src/gfx/earth_descent_capture.rs`,
`native/src/lib.rs`, `docs/agent-status.md` only.

Windows opt-in **fixed oblique pose** for A/B bitmap QA (BMNG indexed on/off) at the same
camera pose near observed **z3** on the existing 35 s curve: default altitude is
`40 000 km × (10 m/40 000 km)^(9/35)` (~+9 s witness). Override with
`AIR_NATIVE_BMNG_DESCENT_FIXED_ALTITUDE_M`. Requires moving-route flags plus
`AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON=1` and `AIR_NATIVE_BMNG_DESCENT_OBLIQUE=1`; same
`AIR_NATIVE_BMNG_DESCENT_QA=1`, `AIR_NATIVE_BMNG_DESCENT_CAPTURE=1`,
`AIR_NATIVE_BMNG_DESCENT_CAPTURE_DIR`, swapchain `COPY_SRC` admission, and 2-slot readback ring.
After `AIR_NATIVE_BMNG_DESCENT_FIXED_WARMUP_PRESENTS` (default **120**) presents, writes exactly
one `fixed_horizon_oblique_f<serial>.png` + `fixed_horizon.jsonl` (altitude, serial,
`AIR_NATIVE_INDEXED_BMNG_IMAGERY`, optional publication zoom) and stops capture. Default z3–z7
before/after pairs unchanged when fixed flag is unset.

```powershell
$env:AIR_NATIVE_BMNG_DESCENT_QA = "1"
$env:AIR_NATIVE_BMNG_DESCENT_OBLIQUE = "1"
$env:AIR_NATIVE_BMNG_DESCENT_FIXED_HORIZON = "1"
$env:AIR_NATIVE_BMNG_DESCENT_CAPTURE = "1"
$env:AIR_NATIVE_BMNG_DESCENT_CAPTURE_DIR = "D:\qa-captures"
$env:AIR_NATIVE_INDEXED_BMNG_IMAGERY = "1"   # A run; omit or "0" for B run
$env:AIR_NATIVE_BMNG_DATA_ROOT = "<pack asset root>"
.\GROUND.exe --scene earth
```

**Checks (this worker):** unit tests added — `gfx::earth_descent_capture::tests::{fixed_one_shot_waits_for_warmup_then_allows_single_write,nominal_z3_altitude_matches_35s_schedule_at_nine_seconds}`,
`host_lifecycle_tests::bmng_descent_fixed_altitude_defaults_to_z3_nominal_on_35s_curve`. **No**
`cargo` run per task gate. **Open:** live Vulkan oblique fixed shot vs moving z3 horizon dashes;
visual A/B acceptance; MetalFX/runtime GPU claims.

## Earth BMNG descent oblique tangent camera QA (2026-12-02)

Worktree `earth-horizon-tangent-correction-7e8ffc74`. **Scope:** `native/src/lib.rs`,
`docs/agent-status.md` only.

Windows Planet descent QA unchanged unless `AIR_NATIVE_BMNG_DESCENT_QA=1`. Optional
oblique: `AIR_NATIVE_BMNG_DESCENT_OBLIQUE=1` — same 23° radial / 40 000 km→10 m /
35 s schedule and capture envs; default nadir `look_at(center, center)`. Oblique
tangent pitch: `pitch = -acos(clamp(BODY_RADIUS / distance_from_center, 0, 1))`,
then optional `near_horizon` offset **−0.85°** (`BMNG_DESCENT_OBLIQUE_PITCH_DEG`).
Reference tangent pitches: 40 000 km **−82.103°**, 10 m **−0.102°** (before offset).

**Checks (this worker):** `cargo check --lib` and
`cargo test --lib host_lifecycle_tests::bmng_descent_oblique_aim_pitch_near_horizon_at_representative_altitudes`
PASS (8-altitude sweep; tangent-ray closest approach ≈ `BODY_RADIUS`; nadir < −89°).
**Open:** live Vulkan/DX12 descent with oblique env; visual horizon acceptance; no
MetalFX or runtime GPU claims.

Scoped smoke:

```powershell
cargo test --manifest-path native/Cargo.toml --lib host_lifecycle_tests::bmng_descent_oblique_aim_pitch_near_horizon_at_representative_altitudes -- --exact --nocapture
```

## Earth BMNG descent capture capability gate (2026-12-02)

Worktree `earth-capture-capability-gate-2f3b34a8`. Integrated five QA-only files from
read-only candidate `earth-live-transition-readback-fix-eed476e1` (descent swapchain
readback ring, BMNG publication witness, renderer wiring). **New guard:** window
`surface.configure` usage is `presentation_surface_usage(caps.usages)` — adds
`COPY_SRC` only when capture is requested **and** `caps.usages` already allows it;
`EarthDescentCapture` is constructed only when the configured usage contains
`COPY_SRC`; otherwise `warn` and ordinary presentation. OpenXR/isolated-eye paths
unchanged (`RENDER_ATTACHMENT` only). Unit test `presentation_usage_intersects_caps_before_copy_src`.

**Prior candidate runtime (before this gate):** RTX 3060 Ti published adjacent
z3–z7 frame pairs on Vulkan (cell-step and radial arms) and on DX12 (cell-step);
level publication and upload-submit logs only — **no** visual horizon acceptance,
**no** compositor FPS or image QA.

**Checks (this worker):** offline `cargo check --lib` PASS; `gfx::earth_descent_capture::tests`
6/6 PASS. **No** live descent, PNG image QA, or caps-deny runtime witness.

**Open:** coordinator compile + Vulkan/DX12 descent with
`AIR_NATIVE_BMNG_DESCENT_CAPTURE=1` on a surface that reports `COPY_SRC`; PNG pair
image QA; explicit caps-deny degradation witness.

## Windows overview cell runtime trace: radial positive-return opt-in (2026-12-02)

Native Planet QA only. Same admitted overview residency gate as
`AIR_NATIVE_OVERVIEW_CELL_TRACE=1` (`words[0]==1`, `words[9]==0`; no
fine/regional). Default and cell-step runtime arms unchanged.

| Arm | Env |
| --- | --- |
| Production trace | (no overview cell trace flags) |
| Cell-step runtime | `AIR_NATIVE_OVERVIEW_CELL_TRACE=1` |
| Radial positive-return runtime | above + Windows `AIR_NATIVE_OVERVIEW_CELL_TRACE_POSITIVE_RETURN_RADIAL=1` |

Generator emits `qa/overview-relief-cell-runtime-trace.wgsl` (cell-step) and
`qa/overview-relief-cell-runtime-trace-positive-return-radial-grazing.wgsl`
(world-dry-relief profile + measured radial gate). Renderer logs the selected
arm or an ineligibility reason; wrong platform or residency falls back to
default trace.

A/B live BMNG descent (separate Windows release binary with native Jolt,
Vulkan RTX 3060 Ti, 640x400 internal): both arms selected the logged shader
and published z3, z4, z5, z6 and z7 in order during the 35-second descent.
CPU upload-submit ranges: cell 0.605-0.807 ms, radial 0.547-0.702 ms.
Median of 120-frame present-call interval window medians: cell 8.547 ms
(36 windows), radial 8.116 ms (35 windows). One sequential pair with another
game process open; not compositor FPS, isolated performance, or image QA.
Only the two QA processes were stopped. Live visual transition remains open.

Reproduce locally:

```powershell
$env:AIR_RESOURCE_ROOT = "<checkout>"
$env:AIR_PLANET_GLOBAL_RELIEF = "1"
$env:AIR_NATIVE_OVERVIEW_CELL_TRACE = "1"
$env:AIR_NATIVE_BMNG_DESCENT_QA = "1"
$env:AIR_NATIVE_INDEXED_BMNG_IMAGERY = "1"
$env:AIR_NATIVE_BMNG_DATA_ROOT = "<directory containing assets/world>"
$env:AIR_FRAME_PROFILE = "1"
$env:RUST_LOG = "air_native=info,warn"
# Arm A (cell-step): omit radial flag
# Arm B (radial positive-return):
# $env:AIR_NATIVE_OVERVIEW_CELL_TRACE_POSITIVE_RETURN_RADIAL = "1"
cargo run --release --manifest-path native/Cargo.toml --features native-jolt --bin gl-native -- --scene earth
```

Shader assembly must precede a compile that embeds the new runtime WGSL:
`node native/tools/assemble-shaders.mjs`.

## Earth overview grazing-gate QA trace generator (2026-12-02)

Opt-in generated shader and fixed-frame test only. Production paths unchanged.

`overviewPositiveResidualRefine` patches the two tolerance early-return
call sites with 8 forward probes / 512 m cap / 12 bisection steps and exact
fallback to original `t` / `tNext` when no bracket. Default AB artifact
`qa/overview-relief-cell-trace.wgsl` gates refinement on normalized radial
incidence `abs(dot(rd/|rd|, dir)) <= 0.04` at `ro + rd*t`, aligned with
`overview-relief-cell.wgsl`. No pixel IDs, camera matrix, or 392 m distance
gate in the default arm. Reproducible unfiltered arm
`qa/overview-relief-cell-trace-positive-return-unfiltered.wgsl` keeps the
c5248a0e2 `t >= 392 m` predicate unchanged for comparison. Runtime
`overview-relief-cell-runtime-trace.wgsl` remains cell-step only (no
positive-return patch). Opt-in Windows runtime radial patch is a separate
generated module (see above). Production paths unchanged.

Coordinator-recorded unfiltered oblique view (640x400, not re-run here):
Vulkan **353/353** gained depth shifts, **0** baseline losses, paired Trace
**+0.240128 ms**; DX12 **352/352**, **+0.277984 ms**; approximately all
common depths shifted; oblique classification only.

Radial-gated 640x400 ABBA on RTX 3060 Ti (eight pairs per case), in
`high120`, `oblique120`, `near_horizon` order: Vulkan gained/ETOPO-confirmed
315/315, 353/353, 3457/3457; DX12 316/316, 352/352, 3453/3453. Both passed
with zero baseline hits lost and zero earlier crossings in the sampled CPU
check. Trace paired median deltas against the canonical baseline: Vulkan
+0.111/+0.084/+0.119 ms; DX12 +0.114/+0.086/+0.133 ms. These are isolated pass
deltas, not FPS or compositor timings. No live descent, visual acceptance,
or exact old-candidate-versus-new hit-mask comparison.

Reproduce with `AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB=1`,
`AIR_OVERVIEW_CELL_TRACE_AB=1`, `AIR_OVERVIEW_CELL_AB_CAMERA_CASE=matrix`,
`AIR_RESOURCE_ROOT` set to the checkout, and `AIR_GPU_BACKEND=vulkan` or
`dx12`. Run `cargo test --release --manifest-path native/Cargo.toml --features
native-jolt --lib gfx::pro_frame::orbit_fixed_frame_gpu_tests::native_global_positive_field_interval_full_scene_ab_gpu -- --ignored --exact --nocapture`.

## Windows OpenXR local QA package and launch witness (2026-12-02)

Revision `77470dd96`: offline Windows x64 **static CRT** release with `native-jolt`
and `openxr-vulkan`. Staged opt-in QA package: **25** manifest entries, every
listed size and SHA-256 verified, no unlisted files. Pinned Khronos OpenXR loader
**1.1.65** (`OpenXR.Loader.1.1.65.nupkg`, SHA pin in
`tools/windows-openxr-loader-package.mjs`); the nupkg held **no** standalone
Apache-2.0 license member, so `notices/third-party/khronos-openxr-loader/1.1.65/`
was **not** written—**public redistribution of the packaged loader remains
blocked** pending clearance (`publicationReady` unchanged).

`tools/launch-windows-openxr.ps1` with **package-local** `openxr_loader.dll` and
user-installed **PICO Connect 10.6.6** `PicoStreamingXR` manifest
(`XR_RUNTIME_JSON`, **non-Steam** route—distinct from SteamVR): GROUND loaded the
game module, package loader, and Vulkan loader; **vrserver** / **vrcompositor**
absent; system ActiveRuntime unchanged. Process stopped manually. Loader/runtime
wiring only—not headset imagery, stereo proof, input, or latency.

Android standalone candidate `8e9267733`: ARM64 APK, signature v2, 16 KiB ZIP
alignment; SHA-256
`87A7E1E020E0047F6FB1E8F5D2CB9D369825BAAB6FE064D522625DBB436E1AA1`. x86_64
emulator reached Activity **Resume**, then OpenXR runtime unavailable and exit;
bounded smoke **no** ANR. **No** Pico headset acceptance. Open: sustained
`VISIBLE` HMD, compositor layout, ARM64 device install, SteamVR route evidence.
Docs-only in this worktree; no build, pack, launch, commit, or deploy here.

## Android Orbit emulator and activity resume (2026-12-02)

Revision `d276d4d4f`: offline Gradle 8.13/JDK 21 debug APK for x86_64,
native Jolt, NDK 28.2.13676358. APK SHA-256
`4e4a6f517e3342ec445cfded055d5db370f24edd97a84a90182c36f21ae7838d`;
signature v2, ABI and 16 KiB ZIP alignment verified.

Android 16 AVD: auto GPU/2 GiB produced a LOW_MEMORY exit and then a
device-init failure (64 KiB requested uniform binding; adapter offered
16 KiB). Same APK with explicit host GPU/3 GiB chose Goldfish GFXStream
(RTX 3060 Ti), drew the Orbit scene and reached Glass/Specular readiness.
HOME returned to launcher; HOT resume retained PID, scene and Jolt state.
The rebuilt graph reached Specular again after about 13 s, including 10.93 s
for textures. A post-resume look-pad swipe visibly turned the camera.
Two HUD snapshots showed 11-12 FPS; not a controlled benchmark or a
physical Android/ARM64 result. Only the owned emulator was stopped.

Open: rebind the Android surface without invalidating ready GPU assets if
safe; preserve recovery for incompatible surfaces and lost devices. Actual
physical install, graphics/performance and XR/store acceptance remain open.

Follow-up `725cf955b`: Android now detaches the old surface while retaining
the ready renderer, and falls back to cold initialization on a rejected
reattach. The x86_64 APK with the device-lost callback and scoped configure
errors retained the Orbit renderer across HOME/HOT on the same host-GPU AVD:
same PID and one scene warmup, with detach/reattach logged. No actual device
loss was injected. The ARM64 debug APK built offline from the integrated
revision; ABI, v2 signature and 16 KiB ZIP alignment passed. APK SHA-256:
`6479d201899d04783840d8ca6799848dd82ed18a550c62ffdaf86619bbc0ba73`.
Physical Android installation and runtime are still unverified.

## Orbit directional shadow QA (2026-12-02)

Draft PR revision `269de9d98` adds build-only
`AIR_NATIVE_DIRECTIONAL_SHADOW_QA=1` for two WorldDryRelief SolarLighting
modules. Default export is byte-identical; 19 focused Node checks and native
offline Cargo checks with and without the flag passed. Fixed 640x400 Orbit
HDR and primary buffers matched on RTX 3060 Ti / Vulkan and DX12-DXC for
hard (0) and sampled (2). Sampled GPU medians were 18.92/18.98 ms (Vulkan)
and 16.45/16.63 ms (DX12), baseline/candidate. No windowed FPS claim.

A Vulkan release launch with the flag reached base, Glass and Specular
readiness at about 23, 44 and 59 s after adapter discovery. A warm sequential
Vulkan pair reached Specular in 1.11/1.07 s, below the 250 ms poll resolution;
both SolarLighting passes reported 8 ms in both binaries. Driver caches were
not controlled. Leave the flag off by default; do not promote it from these
numbers. A credible startup claim requires a controlled cold comparison.

## Windows offline BMNG demo package receipt (2026-12-02)

Revision `a707b2cb1`: full release `cargo build --offline` succeeded with
`native-jolt` and `openxr-vulkan`. Staged package manifest total
1,085,320,273 bytes: BMNG metadata plus JPEG 44,205 files / 975,057,361 bytes;
JPEG alone 43,688 files / 967,641,715 bytes. Pinned manifest SHA-256
`6c8df0166ea5bebd64af74e35a1b99fec591f4af9ce2b5f81563a8a8eccb07e7`.

Relocated `GROUND.exe`, `--scene earth`, with no `AIR_RESOURCE_ROOT`,
`AIR_NATIVE_BMNG_DATA_ROOT`, or other BMNG overrides; opt-in descent QA on
Vulkan RTX 3060 Ti used package-local assets and published z3–z7 with
0.548–0.963 ms CPU upload-submit only. No compositor FPS, offline
network-disconnection proof, visual acceptance, public data staging path,
clean-machine install, or store/release claim in this receipt.

`DependencyAudit`: normal imports `msvcp140.dll`, `vcruntime140.dll`,
`vcruntime140_1.dll`; `staticVcImportsAbsent=false`; dynamic DXC not inspected;
`publicationReady=false`. Next gate: static CRT or documented VC++ prerequisites
plus clean-machine Vulkan/DX12 smoke. This worktree records docs only; no
pack, build, launch, publish, or deploy.

## Chrome idle cadence coordinator run on b6af4ada5 (2026-12-02)

Desktop Chrome, loopback HTTP `127.0.0.1`, 64x64 backing and CSS, tab
active and focused. `schedule=timer&fence=1`: wall clock 8018.3 ms,
373 completed GPU submissions, 21 RAF callbacks, 0 focus/hidden
observations; submit-interval median/p95 21.0/25.3 ms; fence completion
median/p95 3.6/5.9 ms; RAF median/p95 10.0/1004.8 ms. Adapter:
Nvidia Ampere, non-fallback. Separate 16-interval arms (same host/size):
Canvas 2D RAF median/p95 10.05/1009.8 ms; WebGPU bitmap RAF 1003.0/1008.8 ms
with fence median 3.6 ms. Evidence is RAF and queue timing only, not
compositor-displayed frames. Direct WebGPU canvas is not required to
reproduce; bitmap is diagnostic, not a workaround. Next: measured
compositor/displayed presents plus idle control, isolated from user tabs;
no shipping scheduling change; do not assign Chrome root cause from this
receipt. QA tab and server closed.

## Rocket RGB aerial field A/B/A (2026-12-02)

Loopback in-app browser, same stationary launch-pad camera, regional-v1
relief, BMNG z7 4/4, core and reflections ready. Query:
`?scene=rocket&framePerf=1&gpuPassPerf=1&rocketAerialFieldQA=1`.
Each arm used 120 frames. Canonical / active RGB / canonical GPU frame
median (p95): 9.90 (10.68) / 9.44 (10.17) / 10.22 (11.14) ms.
RAF medians: 9.90 / 9.50 / 10.30 ms. Canonical atmosphere: 2.62 ms
in both arms. RGB producer and resolve medians: 0.59 and 1.38 ms;
selection and automatic admission confirmed active at 75% coverage.
The field takes time to prepare after selection; sample only after activation.
The 0.46-0.78 ms saving is specific to this view, not a fix for desktop Chrome
stalls. Separate same-frame HDR QA added `&aerialCompare=1` to that query.
With both core and reflections ready and RGB field active at 75% coverage,
canonical-first and field-first at 640x360 each produced zero differences
across 691,200 finite stored RGB components. This covers one stationary,
clear dry view only, not temporal quality, other conditions, or platform
parity. Keep opt-in. Point relief host was unavailable
in this run; do not generalize to that source. QA tab closed, port 4198 unbound.

## Rocket direct-light breakdown and cooperative atmosphere (2026-12-02)

In-app browser, local Rocket pad, 640x360, same tab, sequential baseline then
`cooperativeAtmosphere=1`, both with `framePerf=1&gpuPassPerf=1&gpuStagePerf=direct`.
Core/reflections ready, 120 samples each. Baseline/candidate GPU medians:
full frame 9.24/15.27 ms, Direct Prepare 1.90/0.07 ms, Atmosphere
2.49/10.88 ms; RAF 9.30/15.30 ms. Moving sky work out of Direct Prepare
did not reduce total cost in this view. Keep the candidate opt-in; this is
not a visual parity audit or a desktop Chrome cadence fix. QA tab and server
closed. Cooperative builder and host tests: 12 passed after test-only repair.

## Browser WebGPU presentation at 64x64 (2026-12-02)

`tests/idle-raf-cadence.html?small=1` on loopback HTTPS, same Chrome
tab and bgra8unorm, 16 continuously visible/focused samples per arm:
visible canvas clear RAF median/p95 629.15/1008.30 ms; equal offscreen
texture clear 8.30/8.40 ms. A large GPU buffer is not required for the
stall. CSS presentation size was unchanged. This does not identify a
Chromium Viz branch or provide an engine workaround; do not lower game
resolution on this evidence alone. QA tab and server stopped.

With `?small=1&smallCss=1`, both the backing buffer and visible CSS
rectangle measured 64x64. Chrome visible/focused canvas clear, 16 samples:
RAF median/p95 1008.20/1008.40 ms. A large CSS footprint is not necessary
either. This was a separate run, not a timing rank between CSS sizes.

Adding `&singleSubmit=1` submitted one visible clear, then sampled RAF
without submitting more GPU work. Same 64x64 buffer and CSS rectangle,
bgra8unorm, 16 continuously visible/focused samples: median 8.30 ms and
maximum 241.70 ms. One submission did not sustain the 1 Hz cadence.
This does not distinguish repeated drawing from repeated presentation
acknowledgments or establish a browser workaround.

With `?small=1&smallCss=1&fence=1`, every visible clear completed
`queue.onSubmittedWorkDone()` before requesting the next animation frame.
For 16 continuously visible/focused intervals in Chrome, median/p95 stayed
1008.20/1008.40 ms. A backlog of unfinished WebGPU submissions is not
necessary for this reproduction. The fence does not measure or guarantee
compositor presentation. Keep it out of the gameplay loop.

Split wall-clock timing on the same fenced 64x64 canvas: the GPU queue
completion promise took median/max 4.50/17.50 ms (17 submissions);
completion to the next RAF callback took 996.10/1005.90 ms (16 intervals).
The focused RAF median/p95 was 1000.40/1009.50 ms. This localizes the
dominant delay after queue completion, without identifying a Viz event.

With `&heartbeat=1`, the 50 ms JavaScript timer never went a full second
without firing (148 samples, median/max 47.05/91.60 ms), while the maximum
queue-completion-to-RAF delay was 1006.30 ms and RAF p95 was 1008.40 ms.
The timer neither rendered nor submitted GPU work. This excludes a
second-long main-thread freeze in that sample; the timer is diagnostic,
not an engine workaround. Its median RAF was 158.70 ms in this separate run.

With `?small=1&smallCss=1&constantColor=1` in desktop Chrome, all 17
submissions cleared to the same color. The 16 visible/focused RAF
intervals measured 1000.90 ms median and 1009.00 ms p95. Changing pixel
values is not necessary; the test does not rule out compositor damage
notifications from repeated canvas presentation.

The Codex in-app browser did not reproduce the stall: on the same local
clear-only test, visible/focused RAF median/p95 was 8.40/16.60 ms at 64x64
and 8.30/8.40 ms at 2195x1140 (16 intervals each). Its adapter and compositor
were not independently matched to desktop Chrome.

A follow-up on the same local 64x64 canvas (both backing and CSS),
bgra8unorm, 16 continuously visible/focused intervals in each host:
both `GPUAdapter.info` results reported `nvidia` / `ampere` with
`isFallbackAdapter=false`; neither exposed a device ID or description.
Desktop Chrome RAF median/p95 was 1001.90/1008.70 ms versus 9.50/10.20 ms
in-app. This rules out a software fallback in either arm, not differences
in browser version, backend, compositor, or GPU scheduling.

In-app Rocket pad, same local source, 640x360 internal, regional-v1, BMNG
z7 4/4, core and reflections ready: 120 visible/focused samples, RAF
median/p95 9.70/10.91 ms, GPU 8.78/9.37 ms. GPU pass medians: Atmosphere
2.95 ms, Direct 2.36 ms, Glass 0.72 ms, Specular 0.72 ms. Do not rank
against desktop Chrome Rocket at the different 1097x570 render size or
call the desktop stall fixed. The in-app tab and local server were closed.

## Native Earth imagery after stale-request fix (2026-12-02)

`1a2a2d8bd`: 280 native library tests passed, 37 ignored. Explicit installed
z7 lookup and real adjacent/dateline CPU fixtures passed separately. Indexed
HDR readback passed on Vulkan and DX12, including west/coarse/east publication.
Fresh Windows debug Jolt build, Vulkan RTX 3060 Ti, 640x400: the deterministic
35-second Earth descent published z3/z4/z5/z6/z7. CPU upload submission was
1.168-1.514 ms. Across 27 reflection-ready 120-interval windows, present
cadence medians ranged 11.763-12.102 ms and p95 ranged 12.271-12.894 ms.
The five `BMNG transition` present intervals were 13.602, 13.761, 14.682,
14.019 and 14.147 ms in zoom order. These are app present-call intervals,
not compositor FPS or visual acceptance. Test process closed; existing
release application untouched.

Same binary and route with `WGPU_BACKEND=dx12` (verified in the desktop log;
`AIR_GPU_BACKEND` only selects the backend in tests) also published z3-z7.
Upload submission was 1.307-1.521 ms CPU; transition present-call intervals
were 12.963, 13.357, 12.558, 12.585 and 12.926 ms. Reflections were ready,
revision 0 (Vulkan was revision 1); do not rank the backends from these runs.

## Earth overview trace-only A/B (2026-12-02)

RTX 3060 Ti, fixed 640x400 overview-v1 frame, eight paired samples.
With `AIR_OVERVIEW_CELL_TRACE_AB=1` and `AIR_OVERVIEW_CELL_AB_HIGH_VIEW=1`,
the 120 km view gained 397 primary hits and lost none on Vulkan and DX12;
the CPU ETOPO reference bracketed all 397 gained hits on each backend.
Paired Trace median increased by 0.020 ms on Vulkan and 0.018 ms on DX12.
Without high view, Vulkan primary and HDR buffers were bit-identical and
Trace cost increased by 0.217 ms. Keep this candidate out of the default
near-surface graph. Multiple view angles and a live transition are still
needed before selecting any far-view policy. This is separate from the
Direct+Atmosphere interval substitution and the Rocket browser FPS gate.

Reproduce with ignored test `native_global_positive_field_interval_full_scene_ab_gpu`,
`AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB=1`, `AIR_GPU_BACKEND`
set to `vulkan` or `dx12`, and `AIR_RESOURCE_ROOT` pointing at the checkout.

## Installed BMNG pyramid and native levels (2026-12-01)

The full pinned z1-z7 pack verified on the QA drive (43,688 JPEGs,
967,641,715 JPEG bytes). Native Vulkan and DX12 readback used the shared
external data root and confirmed z7 -> z6 -> z7 without an overview frame.
Local HTTPS returned the manifest and a JPEG from each level; the transient
QA server was stopped. Draft PR #3 updated at `c5473c298`, no deployment.
Do not rebuild the pack or repeat the fixed-frame checks unchanged. Next
gate is a real camera descent with level/coverage and frame-time evidence,
without touching the user's existing application or browser session.

A separate Windows QA build can run the normal renderer with a deterministic
camera descent: set `AIR_NATIVE_BMNG_DESCENT_QA=1`,
`AIR_NATIVE_INDEXED_BMNG_IMAGERY=1`, `AIR_NATIVE_BMNG_DATA_ROOT` to the
verified pack's asset root, and `AIR_FRAME_PROFILE=1`; launch with
`--scene earth`. The 35-second nadir path at 23 N, 0 E starts at ray
readiness. Compare the atlas publication and overview-restoration log
timestamps with frame-profile windows. This mode does not move the game
player. A windowed RTX 3060 Ti Vulkan run at 640x400 internal resolution
published z3 -> z4 -> z5 -> z6 -> z7 at +9/+10/+12/+13/+15 seconds.
Each upload submission cost 1.135-1.329 ms CPU and z7 remained published
through the end. This was an ordinary present path with another native
instance still open, not an isolated FPS or p95 measurement. Visual
coverage remains open. A subsequent sequential indexed-off/on comparison
used the same 640x400 Vulkan build and matched graph revision 1 during
seconds 18-35 (z7 resident in the indexed run). Across 13 windows of 120
intervals per run, the median window p50/p95 was 11.706/12.377 ms off and
11.734/12.350 ms on. This is completion cadence of the app's present call,
not compositor FPS. It tests steady residency, not upload-frame spikes;
another native instance remained open in both runs.

An event-level profile at the same Vulkan/640x400 settings measured all five
publication frames: z3/z4/z5/z6/z7 present intervals were
13.842/13.084/13.211/14.207/13.561 ms, with 1.141-1.251 ms CPU upload
submission. These are five observed transitions, not a worst-case bound.

Native Rocket now admits camera-driven BMNG through the same opt-in as
Earth. A separate Windows debug build with native Jolt published
`imagery-window/7/127/47` at the pad on RTX 3060 Ti Vulkan (640x400);
CPU upload submission was 1.308 ms. Eight revision-1 cadence windows
reported p50 8.224-8.444 ms and p95 11.303-11.710 ms. A sequential control
with the same binary and BMNG off gave median window p50/p95
8.189/11.510 ms off versus 8.318/11.413 ms on (eight 120-interval windows
per run; same graph revision). This is idle pad cadence, not liftoff,
compositor FPS, or visual acceptance. The Windows
build used the existing VS2022 CMake and local libclang via native-toolchain.ps1.

Native Orbit now shares the indexed opt-in without changing relief
ownership. Windows/Jolt, RTX 3060 Ti Vulkan, 640x400: the WorldDryRelief
graph published `imagery-window/5/47/15` at orbit spawn (1.415 ms CPU
submission). Five base-graph cadence windows reported p50 9.651-9.789 ms
and p95 10.298-10.578 ms. Optional graph completion and visual coverage
were not checked by this short run. A separate fixed-frame full-graph Vulkan
readback at 180 km over 23 N, 0 E changed 255,863 of 256,000 HDR pixels
with real z5 imagery and restored the overview byte-for-byte when disabled.
Run `native_orbit_fixed_frame_gpu` with `AIR_ORBIT_BMNG_READBACK_ROOT` set
to the pack root. DX12/DXC also passed (255,860 changed pixels, overview
restored exactly). The view looks directly at land, not through the ring.
For startup work, the same short windowed Vulkan log attributed 8.894 s
to `directPrepare`, 7.612 s to `atmosphere`, 3.311 s to `directLighting`,
and 1.953 s to `directSolarVisibility` before base readiness. These are
one-run compile timings, not guaranteed cold-cache measurements.

Startup candidate check: the existing WorldDryRelief interval shader A/B
compiled `directPrepare` in 2.523/2.561 s and `atmosphere` in
1.707/1.710 s (baseline/candidate, same Vulkan process, not cold-cache).
The Earth overview ABBA retained exact primary/HDR and measured paired
atmosphere GPU delta -0.231 ms, but this is not a startup improvement.
Keep the candidate opt-in; separate pipeline reuse from GPU execution cost.

Native now retains one WorldDryRelief base graph per device, keyed by the
overview-cell shader variant. Scene textures, actors and frame targets still
rebuild; optional reflections keep their existing separate cache. Vulkan
`actorless_native_warmup_gpu` with `AIR_NATIVE_WARMUP_REUSE_BASE_QA=1`
confirmed generic warmup reuse with byte-identical HDR and no new base-stage
compile timings. Windows/Jolt windowed Vulkan with BMNG enabled presented
Orbit -> Earth -> Orbit via the normal scene-selection path
(`AIR_NATIVE_ORBIT_REENTRY_QA=1`, `--scene orbit`). Returning logged
`Shared Pro base reused` and no second relief Direct/Atmosphere compilation.
Warmup to first present was about 7 s initially and 6 s on return in this
driver-warm run; textures and actors were reloaded. This does not change
first-launch compilation or show a cold-cache speedup. With the existing
pinned PNG derivatives explicitly selected, both Orbit entries hit ground
and night at 4096x2048, and warmup-to-present was about 4 s on each entry
in a separate Vulkan run. Earth still used the authored JPEG path. These
are sequential observations, not an isolated cold start benchmark.
Native character texture loading also decodes aliased material paths once
per load while retaining separate GPU slots; the canonical atlas/flip test
passed. The observed 4 s run predates that deduplication.

Dry-world warmup now shares the existing validated overview PNG loader
between Earth, Rocket and Orbit; Forest and water profiles are unchanged.
Windows/Jolt Vulkan windowed QA with the pinned directory explicitly set
logged both 4096x2048 PNG hits and a real z7 atlas publication in Earth
and Rocket, about 4 s from warmup start in each run. Missing or rejected
derivatives retain the authored JPEG path. These are not cold-cache timings.

## Native orbit staged cache reentry (2026-12-01)

RTX 3060 Ti/Vulkan, windowed Orbit -> Earth -> Orbit: the staged pipeline
group was reused (`optional reused: Reflections`), with no second relief
Glass or Specular Solar compile. The cache also accepts a Glass-only group;
this windowed run did not exercise that branch. The profile reported
`reflections=true`, so it is not evidence for the disabled UI setting.

## Native DX12 staged orbit transmission (2026-12-01)

RTX 3060 Ti/DX12/DXC, native Jolt release, 640x400 internal, frame profiling:
Glass attached about 20 s after first present; Specular attached about 11 s
later. GPU medians in 120-frame windows for Glass/Specular by graph revision:
0: 0/0 ms; 1: 12.062/0 ms; 2: 12.092/0.901 ms. This confirms Glass dispatch
before Specular on the presented path. Retain the prior combined bindings on
final attachment. `AIR_ORBIT_STAGED_GLASS_AB=1` with the ignored
`native_orbit_fixed_frame_gpu` test passed on Vulkan and DX12/DXC: Glass alone
preserved primary-buffer hashes, and the final staged graph matched the
bundled HDR byte-for-byte. With reflections, glossy and indirect turned off,
standalone Glass also matched the bundled graph's primary buffers and HDR
on both backends. This is a fixed-frame rendering check, not a windowed
settings-toggle or worker-admission test. No cold-cache or FPS improvement
is claimed.

## Native orbit base present before optional compilation (2026-12-01)

Native Jolt release on RTX 3060 Ti/Vulkan, `--scene orbit`, with
`RUST_LOG=info,air_native::gfx::renderer=debug`: the log recorded base ready,
`optional after present`, then reflection compile and ready, without errors.
The renderer schedules optional work after base-frame presentation rather
than before the first submit; this does not prove subsequent frame pacing
while a cold driver compile is in progress. Driver caches were untouched.

DX12/DXC follow-up on the same release and adapter, `AIR_FRAME_PROFILE=1`,
640x400 internal resolution: ten 120-frame CPU profile windows were logged
with the base graph still at revision 0 while the reflection worker compiled
Glass. The 35-second process budget expired during `glassLighting`; reflection
attachment and full warmup duration were not measured. This proves continued
base rendering during the sampled interval, not frame-interval tails or input
latency. Only the isolated test process was stopped.

A follow-up DX12/DXC run allowed the group to attach: ~41 s from scheduling
after first present to ready, 40 complete 120-frame base-profile windows,
then a 120-frame window at graph revision 1. `glassSolarLighting` (12.705 s)
and `specularSolarLighting` (11.037 s) together took about 58% of that interval.
This is a full windowed smoke at 640x400 internal resolution with uncontrolled
driver caches, not a cold bound, input-latency measurement, or an image A/B.
Only the isolated QA process was stopped.

## Native orbit reflection reentry (2026-12-01)

Windows release with native Jolt, Vulkan, RTX 3060 Ti: Orbit -> menu ->
Earth -> menu -> Orbit rendered all three scenes in one isolated process.
With `RUST_LOG=info,air_native::gfx::shader_progress=debug`, the first Orbit
compiled `specularSolarLighting` for `world-dry-relief`, Earth compiled its
separate `world-dry` variant, and the second Orbit logged `optional reused:
Reflections profile=world-dry-relief` without a second relief compile.
`native/src/gfx/renderer.rs` owns one device-local group; `pro_frame.rs`
detaches the reflection pipelines without retaining scene frame targets.
This verifies reentry, not first launch, other backends, or FPS improvement.

## Native indexed BMNG CPU seam follow-up (2026-12-01)

Staged the 11-file fixture (232,832 bytes) on the QA drive. Ran the existing
native release test executable directly with `AIR_INDEXED_BMNG_QA_FIXTURE`
pointing to the fixture project root and arguments
`indexed_bmng_imagery::tests --ignored --nocapture`: **1 passed, 0 failed**.
`qa_fixture_admits_west_and_east_windows_from_env` exercised production CPU
atlas admission for z7 origins `(127, 47)` and `(128, 47)` and compared their
shared tile. This is a CPU witness, not a GPU upload or platform parity result.

## Handoff (`5d6f1ba93`, 2026-12-01)

Coordinator verified offline **indexed_bmng** CPU tests on this revision:
**20 passed, 0 failed, 1 ignored** (`qa_fixture_admits_west_and_east_windows_from_env`).
Fixture pin/window expectations were corrected in `5d6f1ba93`. The existing test
binary under the current **release** build cache
(`D:/AirOrbitB639Run-20261130/release/deps/air_native-6ffd5ad0bdd62073.exe`)
could run that ignored seam case **without rebuild** once
`AIR_INDEXED_BMNG_QA_FIXTURE` pointed at a real tree; the **11-file** adjacent-z7
fixture itself was **not staged** here. Layout, pins, staging, and limits:
[native-indexed-bmng-imagery-2026-11-30.md](native-indexed-bmng-imagery-2026-11-30.md).

**Vulkan / GPU:** not exercised on this handoff. **Next actual gates:** **CPU** —
run `node tools/prepare-indexed-bmng-qa-fixture.mjs` into a fresh `tiles-lod`
leaf, set `AIR_INDEXED_BMNG_QA_FIXTURE`, then the ignored
`qa_fixture_admits_west_and_east_windows_from_env` RGBA seam witness in
`native/src/world/indexed_bmng_imagery.rs`. **GPU** — opt-in native indexed
BMNG residency with `AIR_NATIVE_INDEXED_BMNG_IMAGERY=1` (spawn atlas upload +
warmup terrain `MipmapPass` gate; Vulkan frame proof still open per that doc).

Draft PR remote still at `80fd07cb1`; local newer commits are **not pushed**.
No production changes.

## Goal And Release

Full goal ACTIVE/incomplete: [platform-parity-goal.md](platform-parity-goal.md).
Reported browser Rocket/Earth3FPS remains OPEN. Do not substitute frozenGPU
measurements or early preview for ordinary performance/platform acceptance.

Opt-in browser frame profiling shows core and reflection compilation
states beside relief and dimensions. A compilation-state change starts a
new rolling window; late GPU readbacks are rejected by submission-time
session and sample epoch. Let the new window refill before comparing.
The 35 targeted presenter, timing and progressive-core host tests passed.
This is diagnostic isolation, not a browser FPS improvement.

Local HTTPS Chrome Rocket pad at `d13fffba2`, RTX 3060 Ti host, Ray,
1097x570 internal, regional-v1 and BMNG z7 4/4: after core and reflections
both reached ready, the new window recorded 12 samples (visible/focused).
RAF median 1008.25 ms, app scene interval 1007.40 ms, CPU 2.70 ms,
GPU 82.61 ms. GPU pass medians: Direct 22.51, Atmosphere 20.19,
Specular 17.14, Glass 8.49 ms. Earlier ready-core/reflections-compiling
window held a similar RAF interval. The roughly 1 Hz delivery persists
beyond compiler readiness and is not explained by measured encode/submit
or GPU timestamps alone. This was not an isolated foreground benchmark:
an existing native application and the web suite were running. No root
cause or release FPS improvement established. QA tab and server stopped.

Same Chrome and loopback origin, idle RAF control with no renderer or GPU
device: 120 visible/focused samples, median 8.30 ms, p95 8.40 ms.
This rejects a blanket 1 Hz browser cap in that session; it does not
isolate the Rocket renderer from compositor or workload interactions.

`tests/idle-raf-cadence.html` clear-only WebGPU control reproduced the
slowdown with no scene, WASM, tiles or shader pipelines. Chrome loopback,
2195x1140 canvas, 16 continuously visible/focused samples: RAF median
1008.20 ms, p95 1008.40 ms. GPU canvas/submission is sufficient in this
environment, but the control does not yet separate GPU submit from
canvas presentation, compositor behavior or other open GPU workloads.

Matched follow-up in the same Chrome tab: 16 clear submissions to an
offscreen GPU texture yielded RAF median/p95 8.30/8.40 ms; clearing into
the visible canvas yielded 1008.25/1008.40 ms. Both used the same
2195x1140 resolution, preferred format, and continuously visible/focused
document. This isolates the trigger to the canvas presentation path in
this environment, not standalone GPU queue submission. Root cause and
a safe browser workaround are still open.

Visible canvas with alternate `rgba8unorm` (instead of preferred
`bgra8unorm`) still stalled: 16 focused samples, RAF median 633.25 ms,
p95 1008.40 ms, no validation error. Do not select this format as a fix.

OffscreenCanvas WebGPU -> ImageBitmap -> visible bitmaprenderer also
stalled at 2195x1140: 16 focused samples, RAF median 633.25 ms and
p95 1008.30 ms, no validation error. Moving WebGPU off the visible canvas
but presenting its bitmap is not an accepted workaround.

An independent visible DOM transform animation during native canvas clear
did not restore cadence either (16 focused samples, 1008.20 ms median,
1008.40 ms p95). Do not add a keep-alive animation to the game.

Visible Canvas 2D with `willReadFrequently` and no WebGPU device had normal
median 8.40 ms but a 1008.30 ms tail over 16 focused samples. This shows
the long interval is not exclusive to WebGPU, although its sustained
almost-1-Hz cadence was not reproduced in Canvas 2D. Edge was unavailable
in the browser control session, so no cross-browser conclusion is supported.

Chromium Viz source has a matching one-second BeginFrame gate:
https://chromium.googlesource.com/chromium/src/+/4fb0df92191ea31aab8920b996925e7354ef9109/components/viz/service/frame_sinks/compositor_frame_sink_support.cc#1475
It distinguishes `ThrottleUndrawnFrames` and `ThrottleUnresponsiveClient`.
The 1008 ms interval is consistent with that code, but does not identify a
branch. A Chromium Viz trace comparing visible clear with offscreen clear
is the next causal check; do not treat timer bypasses as a product fix.

Separate GPU-cost experiment: dry Rocket can opt into the existing bounded
Atmosphere source on loopback with `framePerf=1&rocketAtmosphereBudgetQA=1`.
Default and public behavior are unchanged. Compare passage timing and
images after both compilation states are ready; this does not address the
canvas delivery stall. Host/budget/progressive tests: 21 passed, two skipped.

Live loopback Rocket comparison, 2026-12-02, renderer `d7aed1c9a`:
same Chrome tab, Ray, 1097x570 internal, regional-v1, core and reflections
ready, sequential flag on then absent. On/off sample counts 27/37;
GPU frame median 58.33/58.46 ms (p95 143.52/126.43 ms), Atmosphere
19.73/20.05 ms (p95 33.85/33.80 ms). Both RAF medians were 1008.20 ms.
No useful improvement established. Active shader source was not fingerprinted
on this run; keep the flag off by default. Closed the test tab and server.
Separate the browser cadence investigation from the shader cost investigation.

The web suite's BMNG distribution test may use a complete installed pack
through `AIR_TEST_BMNG_PYRAMID_ROOT`. It runs verification only and skips
the incomplete checkout fixture; it must never fetch/cook production data.

Live public Rocket browser sample (2026-11-19, `bec1e4cca`, RTX 3060 Ti
host, Ray, scale 2, internal 788x559, stationary on pad): boot passed 33%;
Trace 9.079 s, Direct Prepare 23.050 s, Atmosphere 22.269 s. Canonical
rendering was still waiting on Direct Lighting after 121 preview frames;
the requested point-pair relief bank remained queued behind active work.
Last 120 preview samples: CPU median 3.60 ms, GPU median 11.67 ms, RAF
median 1004.90 ms. This is a browser scheduling/preview observation, not
steady GPU saturation, clean-driver-cache timing, or a 3 FPS reproduction.
Direct Lighting eventually finished in 135.363 s. Canonical rendering
published before optional reflections; Glass Prepare took 48.486 s and
Glass Expand 10.145 s. At frame 215, the rolling 120-frame GPU window
(mixed preview/canonical, reflections pending) was 20.05 ms median and
31.03 ms p95; RAF remained 1004.25 ms median and the tab lacked focus.
Glass Lighting later finished in 141.592 s; Glass Solar Lighting was next.
At frame 246 the rolling GPU window was 24.54 ms median / 33.90 ms p95,
with reflections still pending. Rocket opts into line lighting and retains
orbital geometry; do not benchmark a no-lines or no-ring substitute as the
ordinary Rocket build.

Public HTTPS serves `bd2910c0c551fedcc71b6023145b97fec2d78cbb`. The release verifier
checked both entrypoints, seven bundles and four UI assets; `/docs/` served the
active pipeline diagnostic documentation. This does not establish LAN revision
or browser FPS.
The test-only main follow-up `6ad4c48a9` restored renderer admission fixtures
without redeploying. Experimental native Forest GPU refit remains isolated at
`de9024a1a` and off by default; see that branch's
`docs/native-forest-main-port-smoke.md` for Vulkan evidence and open gates.

Earlier Rocket release `e0dab0cefe1661d4f7b7382e7f2c0a26b7cbeccc`:
Deploy42960289764 SUCCESS, build-push130324943078/deploy130326066278 success.
Independent trusted HTTPS revision/bundle checks passed;13verified files mirrored.
No duplicate deployment/Telegram/network test needed. Exact implementation,
checks/receipts/limits: [rocket-preview-release-2026-11-11.md](rocket-preview-release-2026-11-11.md).

Only ordinary Rocket's existing progressive-core route enabled; specialized
adaptive source admission, QA/optout and other scene defaults unchanged.
Pair-bank-from-start preference was REJECTED: canonical actor image exact,
but12.845vs6.619ms median fails performance gate. Selected policy addition
reverted, caller removed. Do not restore it from preview-only evidence.
Full3630total/3573pass/57skip/0fail; cleanbuild154.6sPASS.
Actual specializedRocket preview owner25680 terminal0, first7.077sfromRHIcreate,
real mesh omission6808pixels; not browser end-to-end/FPS/cold-cache acceptance.
Heavy individual pipelines and ordinary bank-upgrade preparation remain slow.

## Continue Safely

Inspect current worker and build handles before starting another job; this page
is not liveness evidence. BrowserUse was unavailable; do not bypass
the earlier ComputerUse URL-policy stop or close/reload usertabs. Keep HTTPS4173
and existing trust. Read canonical skills/feature-map, then actual current code.
Research root codex/packed-light-shadow-release has many UNSELECTED experiments;
do not merge/copy whole RHI/optics/native. QA source/evidence is linked to an
immutable research commit from the release guide. Prior chronological handoff:
[historical snapshot](agent-status-selected-history-2026-11-11.md), not current
job evidence. Preserve every broad goal gate; next work must address real heavy
compilation/steady performance, not re-enable the rejected bootstrap.
