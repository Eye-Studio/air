---
name: air-render-validation
description: "Verify Air graphics changes with shader/pipeline checks, existing-browser visual regression tests, console/GPU errors, and reproducible CPU/GPU performance measurements. Use before declaring a rendering bug fixed."
---

Native atmosphere/detail isolation at `216489640`, RTX 3060 Ti Vulkan,
`22.499,179.999`, stationary Ray 640x400, reflections ready. Build release
with native-jolt, `AIR_QA_PRIMARY_SKY_BUDGET=1` and
`AIR_QA_FINE_DIRECTIONAL_RATE=1`. Run all four combinations of
`AIR_QA_ETOPO60_ROOT` (unset or installed tiles-60s) and
`AIR_QA_ETOPO_NO_ATMOSPHERE` (unset or 1), with Direct timing below.
The following historical run was intended to use both flags, but its
generated Direct Prepare lacked the budget helper. Treat it as an
unqualified shader-variant control, not a budget-enabled result.
Two 120-frame medians per run (ms):

| Detail / atmosphere | Direct Prepare | Atmosphere | Trace |
| --- | ---: | ---: | ---: |
| Overview / on | 15.50, 15.83 | 3.77, 4.08 | 0.44, 0.67 |
| Overview / off | 0.19, 0.19 | 0.03, 0.03 | 0.44, 0.44 |
| Fine / on | 28.80, 28.91 | 14.01, 14.07 | 0.71, 0.72 |
| Fine / off | 0.19, 0.19 | 0.03, 0.03 | 0.72, 0.72 |

This isolates the cost to atmosphere-dependent GPU paths, not tile IO or
the main geometry trace. The overview/fine comparison also changes shader
profile and spawn elevation; it does not isolate a single visibility function.
Before output isolation, a debug check could overwrite a release variant
in `native/shaders/generated` while Cargo considered its build script fresh.
Inspect the matching Cargo `OUT_DIR/air-shaders` now. Verify the selected
profile's `direct-prepare.wgsl` contains
`fn integrateAtmosphereSegmentBounded` for budget-enabled timings.
Forced a fresh build with both flags and explicit `AIR_GLASS_SKY_STAGE=0`;
verified the bounded call in both generated Direct Prepare files. Repeated the
stationary fine/on case: Direct Prepare 4.11/4.15 ms, full Direct 5.26/5.32 ms,
and separate Atmosphere 13.81/13.81 ms. Trace was 0.71/0.72 ms. This correctly
identifies the remaining hotspot; it is not a clean one-flag A/B or a visual
comparison.
Native finite-atmosphere experiment: build the same profile with
`AIR_QA_FINITE_ATMOSPHERE_ALL_ELEVATIONS=1`. Only the finite segment admission
gate changes; the same error ledger and retained terrain rays apply. On the
stationary fine/on case above: Atmosphere 0.207/0.207 ms vs 13.806/13.807 ms,
full Direct 5.19/5.17 ms, Trace 0.713/0.714 ms. Cargo/Naga and a Vulkan
launch passed.
Fixed-frame Vulkan HDR A/B: hold primary sky budget and directional rate
at 1; toggle only the all-elevations flag. Use `native_earth_fixed_frame_gpu`
with `AIR_QA_ETOPO_HDR_CAPTURE` and either `AIR_QA_ETOPO60_ROOT` (ordinary
spawn) or `AIR_QA_ETOPO_HDR_HORIZON=1` with `AIR_QA_FINE_WINDOW`.
At sun elevations -10/-2/0/15/45 degrees the counts of changed RGB pixels
were 0/0/0/2/1 at spawn and 0/0/0/20/15 at the buried grazing horizon.
No component changed more than one FP16 step or 3.052e-5 absolute.
All five horizon primary hit buffers were byte-identical.
Use `node tools/compare-etopo-hdr.mjs BASE CANDIDATE --gate` to enforce
the single-step and absolute RGB thresholds independently.
DX12/DXC A/B passed at -2/+15/+45 degrees: 0/4/13 changed RGB pixels
at spawn and 0/16/14 at the grazing horizon. At most one FP16 step
and 6.104e-5 absolute; all three horizon primary buffers byte-identical.
For future matrix runs, `AIR_QA_ETOPO_HDR_DAY_SWEEP=1` adds +15/+45
degree HDR captures from the same resident graph, without relaunching the
test for each angle. Both batched DX12/DXC horizon captures matched
their isolated captures byte-for-byte.
Keep opt-in pending broader exposure and moving-scene verification.
Exposure/turn stress test: set `AIR_QA_ETOPO_HDR_EXPOSURE_TURN=1` on
the horizon fixture at +15-degree Sun. It captures yaw -8/+8 degrees
at exposure 0.25/4, using the resident graph. Vulkan A/B: at 0.25 both
pass; at 4 both fail the absolute bound despite one FP16 step. Over-limit
pixels: 2/5; absolute maxima 2.4414e-4/1.2207e-4 for the original candidate.
The guarded QA variant now extends admission only at exposure 0..1 and
preserves the original grazing predicate at higher exposure. Vulkan rerun:
both exposure-4 captures match the baseline byte-for-byte, both 0.25
captures match the earlier passing candidate, and the unit-exposure frame
passes (20 changed pixels, max 3.052e-5). Keep opt-in: the exposure
guard creates a demonstrated frame-cost cliff. Use `-Exposure` in
`tools/start-native-etopo-qa.ps1` or `AIR_QA_ETOPO_EXPOSURE` to reproduce.
Same guarded release binary, Vulkan, fine stationary 640x400 Ray, reflections
ready: Atmosphere 0.209-0.210 ms at 1.000, 13.238-13.444 ms at 1.001,
and 13.219-13.245 ms at 4.000; full Direct stays about 5 ms in all arms.
Prefer accelerating retained occlusion queries rather than moving the cliff.
Discarded smooth exposure-budget candidate: divide the finite ledger by
`max(exposure, 1)^2` and only extend admission when the reserve leaves a
positive budget. Vulkan horizon A/B at +15-degree Sun with edge bounds:
0.25 exposure frames were byte-identical; at exposure 4 the -8/+8 yaw
frames exceeded the absolute gate on 7/9 pixels (max 2.4414e-4, one FP16
step). Tightening a pre-quantization radiance budget does not guarantee
an absolute post-quantization bound. Source removed; high-exposure guard
and exact visibility work remain necessary.
Rejected Native cooperative atmosphere experiment: routed shared dry
deferred-sky/cooperative WGSL to fine ETOPO with 16x4 lanes and
`ceil(width/4) x height` groups. Vulkan 640x400, exposure 4,
reflection-ready: Direct 0.834/0.838 ms, Atmosphere 33.420/33.427 ms.
Previous scalar edge-block release: Direct 5.167/5.073 ms and Atmosphere
11.752/11.826 ms. Combined stage cost roughly doubled despite cheaper
Direct. Native experiment removed; no HDR parity claim. The shared
cooperative implementation is unchanged and the local release executable
from this experiment is not the tracked scalar version.
Rejected fallback experiment: compute unoccluded optical depth first, then
skip the terrain ray only when its original candidate FP32 addition leaves
all accumulated scatter channels unchanged. Same exposure-4 Vulkan launch:
Atmosphere 12.873/12.733 ms vs 13.219/13.245 ms; Direct ~5.00 ms in both.
This is a small unqualified difference, not relief of the frame-cost cliff.
Candidate source removed; the local release executable used for this
measurement is experimental. Do not treat it as the clean checkout.
Visibility split, same fine stationary case and diagnostic binary: instrument
only the atmospheric distance wrapper. Exposure 4 keeps both queries;
5 bypasses global height-field intersection; 6 bypasses local patch DDA.
All remain above the admission guard. Atmosphere 13.12-13.18 ms with both,
0.566-0.568 ms without global, 12.45-12.59 ms without local. Direct remains
about 5 ms. Bypass changes visibility and is attribution only; code removed,
local binary is diagnostic. Prioritize a conservative regional height-field
traversal accelerator, with original masking/fallback and grazing checks.
Discarded outward monotonic miss check: positive field with an 8 m safety
margin, radial rate lower bound minus tangential slope greater than 0.01.
Same diagnostic Vulkan binary, exposure 4 control/5 candidate:
Atmosphere 13.215/12.977 versus 13.188/13.162 ms. This near-terminator
view has the default sun about 5.86 degrees below local horizontal;
the outward-only shortcut did not relieve it. Source removed. Try a
conservative inward occlusion certificate, including local patch ownership,
and verify against the canonical solver before changing default behavior.
Discarded inward core occlusion trial: require an inward crossing of
`radius + minHeight - 8m`, an exterior start, and separation from the
local patch XZ over the entire outer-to-inner bracket. Atlas falls back.
Same diagnostic Vulkan binary and timings as above: Atmosphere
13.282/13.165 ms control (exposure 4), 13.390/13.247 ms candidate (5).
No speed gain; early-hit code removed. Before another certificate,
measure atmospheric terrain trace iterations and rejection distribution
in the costly image region. Current release executable remains diagnostic.
Iteration telemetry: build and invoke the ignored `native_earth_fixed_frame_gpu`
test with `AIR_QA_ATMOSPHERE_TRACE_COUNTS=1`, primary sky budget/directional
rate on, `AIR_QA_ETOPO_HDR_CAPTURE` set, and `AIR_QA_ETOPO60_ROOT` set.
Leave `AIR_QA_SUN_ELEVATION` unset for the authored sun. The atmospheric
output carries counters instead of color and the late character raster is
bypassed. Test only; not an HDR, FPS, or production build.
Vulkan RTX 3060 Ti, 640x400 spawn: 167,237 active pixels, 2,006,844 rays,
190,519,600 march iterations (94.94/ray), zero cap exits. The bottom five
50-row bands each cost 36.2-36.7M steps; top two cost zero, third costs
8.23M. This is broadly distributed convergent work, not a few capped rays.
Prioritize tightening the conservative regional step rate or narrowing its
height bracket, not raising/lowering the iteration cap.
Signed telemetry: all 190.52M baseline steps had nonnegative field.
Use nearby coarse bilinear support for the native fine blend bound, with
wrapped longitude and one-cell precision margin (global fallback >4096
nodes). Same launch: 164.24M steps (-13.8%), same 2,006,844 rays, no caps.
The horizon HDR comparison is intentionally not accepted as identical:
12,084 additional primary hits, zero lost, common depths differ up to
0.153 m. The existing independent CPU oracle validated 102 recovered
samples (max surface residual 0.055 m, root delta 1.35 m). The coarse
support CPU test covers 9,409 samples across the dateline. Expanded
oracle on actual captured buffers checked every recovered hit's radial
residual: Vulkan 12,084, max 0.0577 m; DX12/DXC 12,112, max 0.0624 m;
neither lost a previously resolved pixel. Independent first-root search
over 102 samples per backend: max root deltas 1.3500 and 1.4339 m.
Checking residuals is not a first-root proof for every pixel. The new
Vulkan/DX12 masks still differ on 445 pixels (262 Vulkan-only, 183
DX12-only); shared hit distances can differ by up to 0.5513 m. Do not
claim cross-backend visual parity or FPS from these captures.
Release Vulkan follow-up with local support, at the same stationary fine
spawn as the guarded exposure baseline: Atmosphere 11.484/11.509 ms at
exposure 4 versus 13.219/13.245 ms previously (~13% lower), from two
120-frame reflection-ready windows. Exposure 1 remained at 0.209 ms.
This compares pass timings across builds, not a simultaneous A/B or
foreground FPS measurement. The high-exposure cost cliff remains.
Fine blend edge blocks: a 0.5-degree partition charges the fade-gradient
term only on its 76 perimeter blocks, with both interpolation stencils
bounded locally. Atmosphere telemetry: 160,890,683 iterations vs
164,244,893 (-2.0%), same rays and no caps. Vulkan horizon adds 1,288
hits relative to whole-window support, loses none, max common-depth delta
0.137 m. Against the older broad bound, all 13,372 recovered pixels have
CPU radial residual <=0.058 m; 102 independent first roots agree within
1.449 m. Export fixture verifies the sampled blend belt and that external
Lipschitz words remain untrusted. DX12/DXC adds 1,363 hits relative to
whole-window support, loses none, and differs by up to 0.134 m on common
hit depths. Against the older broad bound, all 13,475 recovered hits have
CPU radial residual <=0.063 m, and 102 independent first roots agree within
1.446 m. New Vulkan/DX12 masks disagree on 408 pixels and common depths
differ by up to 0.584 m; cross-backend visual parity is still open.
Release Vulkan edge-block follow-up, same 640x400 spawn and exposure 4:
Atmosphere 11.752/11.826 ms versus whole-window 11.484/11.509 ms
(separate launches/builds, no alternating measurement). The smaller
iteration count did not translate into a speedup in this run. Keep the
geometry result separate from the performance result; don't claim FPS.
Same release, Vulkan actor walk at exposure 1: the renderer published
window `71/12`; Jolt accepted both contact updates with +0.1/-1.0 mm
support gaps. Both opt-in accelerations were enabled. This covers the
live residency handoff but not high-exposure motion, temporal history,
or visual proof of seamless terrain blending.
Discrete replays do not verify temporal history or live camera motion.
Cross-backend control (opt-in on both): compare Vulkan and DX12/DXC at
the buried horizon, +15 degrees. Of 256,000 pixels, 177 differ in primary
hit coverage (142 Vulkan-only, 35 DX12-only); all exceed 1e-4 RGB.
Another 148 pixels exceed 1e-4 with primary misses on both backends; none
of the both-hit pixels do. Peak RGB delta 1.21436 at (103,122), both primary
distances -1. Investigate terrain traversal convergence and primary-miss
sky separately. This cross-backend discrepancy is not an atmosphere
optimization A/B comparison; finish each backend's own control first.
Next compare exact body visibility queries inside atmosphere integration,
for both primary misses and finite surface segments. Preserve sunset,
negative relief altitudes and grazing terrain occlusion; no production FPS claim.

Native Direct attribution: set `AIR_FRAME_PROFILE=1` and
`AIR_FRAME_PROFILE_DIRECT=1` on a backend supporting in-pass timestamps.
This selects Direct instead of Glass detail and reports per-stage sums over
tiles (median of 120 frames), not total FPS. On RTX 3060 Ti Vulkan, native
ETOPO QA at `23,179.999`, Ray, 640x400 with reflections ready: Direct Prepare
14.90-15.20 ms; each other Direct stage below 0.17 ms. Compare with profiling
disabled before claiming frame-time gains; the markers add overhead.
The overview-only outward-ray candidate from `1dcb573f9` did not improve
this ordinary antimeridian launch: matched reflection-ready Direct Prepare
samples were 15.208 and 15.200 ms versus 14.896 and 15.197 ms baseline.
Candidate source removed; the local release executable used for that run
contains the experiment, not the clean checkout. Measure primary miss sky
work separately from surface atmosphere before further relief changes.
Same-binary atmosphere on/off/on at this site (two 120-frame windows per
run, reflections ready): Direct Prepare 15.10/15.19 -> 0.186/0.186 ->
15.13/15.31 ms; finite surface atmosphere stage 0.20 -> 0.028 -> 0.20 ms.
Use `AIR_QA_ETOPO_NO_ATMOSPHERE=1` for the middle run, not as a performance
fix. This isolates the primary-miss atmospheric sky branch, not the
individual scattering and solar occlusion operations within it.
Follow-up attribution: temporarily omit only the body-occlusion branch in
`opticalDepthToSun` in emitted native `world-dry-relief/direct-prepare.wgsl`.
Same site, atmosphere on and reflections ready: Prepare 0.545/0.544 ms,
Direct 1.228/1.233 ms, finite surface atmosphere still about 0.20 ms. This
is a different shader and visibility result, not a pure per-call timing
or a valid replacement. Source reverted; do not distribute the temporary
release executable. A correctness-preserving batched/bounded visibility
method needs explicit sunrise, terrain-horizon and orbit image gates.
Local terrain any-hit before the global query was also rejected for this
site: two matched reflection-ready Prepare windows were 14.924/14.939 ms,
versus 15.10-15.31 ms baseline. It skips global only on a confirmed local
hit and repeats the local query on fallback. No matched image or repeat
ABBA for this small timing difference. Candidate source removed; the
last local release executable is an experimental artifact.
Opt-in follow-up: build native with `AIR_QA_PRIMARY_SKY_BUDGET=1`. The
shared bounded visibility builder changes only primary-miss scattering
in the dry-relief Direct Prepare module. Same reflection-ready Vulkan
scene: Prepare 1.65-1.86 ms, full Direct 2.53-2.62 ms. Default is unchanged.
Native Cargo/Naga and runtime timing passed. DX12/DXC candidate also
reached reflections-ready at the same site, with two 120-frame windows:
Prepare 1.208 ms, full Direct 1.648 ms. Prepare pipeline reported 7.348 s
in that launch, not a clean-cache test. Matched default DX12/DXC launch
without the budget: Prepare 12.678/13.046 ms, all Direct 13.176/13.537 ms.
This is one stationary comparison at 640x400, not a whole-game FPS claim.
Fixed HDR check: run ignored `native_earth_fixed_frame_gpu` with native-jolt,
`AIR_QA_ETOPO_HDR_CAPTURE` (absolute output path) and
`AIR_QA_SUN_ELEVATION` (degrees). Build twice with budget 0/1. This writes
640x400 little-endian RGBA16F after repeated stable full-graph frames with
resident ETOPO and reflections. Vulkan at -2/0/15 degrees: 96,280 primary
misses per view, 15/8/5 RGB pixels differ out of 256,000, at most one FP16
step. Maximum absolute post-rounding deltas 6.10e-5/6.10e-5/4.88e-4;
not bit-identical and not a pre-quantization error measurement.
DX12/DXC same fixed capture: 15/10/6 RGB pixels differ, at most one FP16 step
each. Absolute maxima 1.22e-4/6.10e-5/1.95e-3; 1/0/6 pixels exceed 1e-4
after quantization. Compare with `node tools/compare-etopo-hdr.mjs BASE CANDIDATE`.
Motion, multiple viewpoints, WebGPU and cold startup remain unqualified.
Set `AIR_QA_ETOPO_HDR_TURN=1` for six additional captures at yaw offsets
-12/-8/-4/+4/+8/+12 degrees, keeping the camera position and sun fixed.
At 0-degree sun elevation on Vulkan, 5-14 RGB pixels differed per view,
at most one FP16 step (max absolute 4.88e-4). Each view refreshes ray and
character projection. This covers a scripted turn, not continuous play,
temporal history, translation or moving-terrain publication.
For interactive QA, build with native-jolt and optionally
`AIR_QA_PRIMARY_SKY_BUDGET=1`, then use `tools/start-native-etopo-qa.ps1`
with `-Executable`, `-Resources`, optional `-ImageryRoot` and
`-Backend vulkan|dx12`. `-Profile` enables Direct GPU timestamps.
This consumes existing resources, creates no package copy and does not
set the compile-time budget on a prebuilt executable.
The common Direct graph now owns this opt-in. The browser Earth URL accepts
`primarySkyBudgetQA=1`; only scalar, dry, global-relief, cloud-transport-off
banks can change. Web source routing tests and native Cargo/Naga pass; no
browser HDR/FPS claim until an actual WebGPU comparison runs.
Dawn node-webgpu 0.6.2 D3D12 on RTX 3060 Ti created both Direct Prepare
pipelines with validation scopes and auto layout: overview 3.76/4.54 s,
single-point-v3 with point sample fusion and support step 13.72/15.82 s
(base/candidate, one launch each, not cache-controlled). Keep the Dawn
instance alive through pipeline completion. These are isolated pipeline
compilation checks, not dispatch, browser startup, image or FPS gates.
Live Chrome HTTPS QA, dry Earth overview (`fineRelief=0`): both variants
reached canonical core with no console exceptions. Direct over 120 GPU
samples was 8.28/3.27 ms median and 12.06/6.54 ms p95 (base/candidate).
Whole GPU medians 18.17/18.91 ms do not show improvement: the windows mix
different reflection readiness histories. Headless/blurred RAF was about
4.9 FPS, not useful for gameplay FPS. The normal QA URL without
`fineRelief=0` failed before rendering on a missing local tiles-60s
manifest. This is not a full-detail/browser-HDR/foreground acceptance.
The missing local ETOPO pack was then mounted read-only in practice via a
QA asset junction to an existing D: pack (2,592 tiles, pinned manifest hash)
and verified over HTTPS. With `pointRelief=0`, both Chrome runs reported
the 60-arcsecond window, Jolt geographic terrain mesh, canonical core and
reflections ready. Over 120 samples each, Direct median/p95 was
9.05/11.88 -> 4.30/6.48 ms; whole GPU median 35.69 -> 24.47 ms in this
single pair. Unchanged passes varied too; no foreground FPS, Copernicus,
image parity or causal attribution of the whole-frame delta.
Pre-FP16 primary sky numeric gate: set `AIR_QA_SKY_FIXTURE=1` and run
`node tools/atmosphere-query-budget-gpu.mjs DAWN_INDEX ABSOLUTE_NEW_OUTPUT_DIR`.
Dawn D3D12 ran the generated primary-miss sky against its reference with
controlled geometry: 144 cases, 230 queries saved, 70 cases retained
scattering visibility queries, max absolute RGB delta 2.33e-5. The
unbounded visibility negative control failed the comparator. This is
not browser full-frame or real terrain pre-FP16 verification.

Forest cost isolation: ../../docs/forest-view-demand-2026-11-09.md. Enqueue
measured passes before CPU readback validation; log clocks. Quantized zeros
are not free work and all-zero totals reject. Compact720p receipts retain
timings/source, not full images or ordinary browser/FPS qualification.

Workgroup geometry evidence: docs/specular-horizontal-groups-2026-11-06.md.
SameEXE retained21732x1 passes Vulkan~6% but regressesDXC~6%; no global/default
activation or crossbackend inference. Replay loader derives static common2D
sizes through Naga and validates exactceil dispatch; never hardcode8 in QA.

Actual hardware counters: docs/nsight-earth-hardware-2026-11-06.md. Two exported
Nsight Vulkan traces, second has51parent+5*612stage records; ~92%child marker time
is Expand/Solar. Low active lanes/warps and DRAM throughput motivate latency/
tail investigation, NOT proven stalls/registers/FPS. Merged samples/concurrent
activity/parent-child double counting/collection interval limits are explicit.
Installed CLI: OMIT --platform (Qt consumes it); clocksunaltered/outputdir exists.

Real point/fine domain cost REJECTED: docs/point-fine-real-cost-2026-11-06.md.
SameEXE/restore-after-warmup A/B/A19.068/27.032/19.240ms; native image identity
does not waive40..42%slowdown or original browser mismatch. No activation.

Point/fine GPU gate: docs/point-fine-domain-gpu-2026-11-06.md. Actual full/fused
Vulkan+DX12 controlled roots/caps/negative metadata pass; trace must consume the
observed certificate, not merely expose a live unused helper. Separate omitted-
write controls detect both programs. Synthetic Earth/origin0, NOT real FPS.

Captured replay supports bounded repeat/reheat and full unpadded outputSHA;
restore canonical inputs AFTER warmup too, then poison each checked output.
Same native hashes do not clear browser mismatch. Rejected Specular candidate
and early/final protocol distinction: docs/specular-indexed-base-2026-11-06.md.

Retained browser Earth replay: docs/browser-specular-replay-2026-11-06.md.
Opt-in native bin reuses captured WGSL/layouts/resources/tiles and production
compiler selection, hashing original loaded bytes. Actual frame217 remains
NON-EXACT: DX12/DXC323halfwords/max0.0009765625, Vulkan460/max0.087890625;
both exit1, no tolerance. Compose omission detects all1761968NaNs. These are
not FPS/optimization/parity acceptance. Dry Specular384B != dry Glass1104B.
Do not repeat unchanged failure; diagnose divergence or regain approved browser
verification. Compiler note, not legacyFallback:false alone, proves DXC.

Current native counter-free profile: docs/native-earth-profile-2026-11-06.md.
Actual Vulkan Earth/Lab fully-ready default astronaut views; GPU timestamps do
not need Nsight hardware-counter access. Require base AND demanded optional
ready logs, then stable final revision and discard transition batches. Labels
omit camera/most settings. Receipt stores raw120-sample-window medians and log;
median-of-medians is NOT whole-frame cost/FPS. Native Earth does not reproduce
browser's expensive Specular workload; planetary capability parity is missing.
CPU character ~6ms remains a lead, NOT acceptance of rejected GPU-skin trials.
Atmosphere interval includes rigid/plume; CPU acquire includes rigid prepare.

Main Android runtime smoke: docs/android-main-emulator-2026-11-06.md. Actual
b3cf0fe70 x86_64 APK/ownedAVD Lab rendered,16shader rows ready, Jolt4135->14053
after HOME/HOTresume in samePID; Free/menu buttons and private16asset hash match.
Five inspected screenshots/receipt retained. HUD16/26/27 is NOT controlled
benchmark/phoneFPS; native UI/parity/touch/other scenes remain open. Guest MESA/
Bluetooth failures are retained separately, not mislabeled game crashes or
an error-free whole log. Emulator/ADB owned cleanup verified; no physical device.

Adaptive atmosphere UI/status: docs/adaptive-atmosphere-status-2026-11-05.md.
Published bank != current-view dispatch: require automatic.active AND
selection.active. Scalar startup followed by field passes is not failed reuse.
Primary MISS sky belongs to Direct or deferred Atmosphere, not both; ambient
and reflected-sky evaluations are separate work. No FPS claim from status UI.

Research caller capture f23347a8b: docs/ordinary-earth-cost-2026-11-03.md links
full branch receipt. Per-tile observation before scratch reuse, separate tiny
read-only counter pass, submit-before-map, cancel/drain creation and maps before
device retirement. Actual fixture/close/ground-only views pass; not an accepted
overview, performance fix or public runtime. Never treat navigation burst costs
as an A/B benchmark.
Useful-view successor4e86d16dc: grouped35.52/Specular25.03ms; separate
Expand11.57/Solar9.50 vs primary.983ms. No speedup/FPS claim. New acceleration
must serve generic secondary body rays, not only primary raster/mesh geometry.

Completed Earth refit default gate and Specular attribution:
docs/earth-character-refit-cost-2026-11-01.md. CPU savings do not waive the
predeclared GPU encoder median guard; do not add CPU/GPU medians or call
bounded submissions foreground FPS. Existing stage instrumentation splits
passes, so retained stage costs are attribution, not unmodified speedup.
All QA owners retired; do not repeat these gates unchanged.

Same-frame aerial HDR candidate: docs/aerial-same-frame-hdr-2026-10-31.md.
Private canonical/field outputs share real view inputs, with independent NaN
poison and paired padded F16 readbacks. Manual exact-loopback/profile opt-in;
presentation/defaults untouched. Predeclared per-component error gate is not
continuous/temporal quality or performance acceptance; diagnostic frames do extra
work. Drain maps before borrowed resource retirement. Actual05ea five mono HDR
captures PASS/maxrelative0.0009765625/errors0 with authentic v3 relief, including
changed camera/Sun and fully ready reflected input. Not continuous/stereo/FPS
or default acceptance; next useful-view cost gate, no unchanged repeats.

Path UI/runtime: docs/native-path-settings-2026-10-26.md. Solver belongs in
profile labels so120frame medians do not mix modes. Actual DX12 Ray0/Path~6.4ms/
Ray0 indirect and one-compile reuse checked; noisy output is NOT quality accepted.

Actor sun visibility: docs/native-character-sun-visibility-2026-10-26.md.
Actual192 browser CPU oracle cases and DX12/Vulkan production slot35 checks
prove host visibility, not GPU image or GI. Keep ordinary captures separate.

Native follow review/captures: docs/native-follow-obstruction-2026-10-26.md.
129nativePASS +128actual browser-source OBB cases do not prove whole camera or
visual parity. Both hosts have dark initial house; prior missing-native-only
diagnosis was too strong. Public91e64074 delivery verified, not public GPU/FPS.

Rocket controls/DEM91e64074: docs/rocket-controls-dem-2026-10-26.md. Ordinary
local web/native E/refill and native Rocket terrain images checked; native Planet
all-ready but in-house initial camera image FAILED acceptance. Preserve this
finding separately from passing data/Jolt tests and pending public CI40332793931.

Rocket shared effects/public release: docs/rocket-shared-plume-2026-10-26.md.
Actual local browser/native images/cutoff and DX12/Vulkan HDR/occlusion/alpha
gates pass. f37fe7af public CI+HTTPS and exact RocketJS/WASM Git bytes verified;
public GPU startup blocked by Browsec alert, NOT accepted from artifact checks.
Do not repeat a deployment or weaken VPN/security settings for that notice.

Native compiler selection: docs/native-dxc-policy-2026-10-26.md. Require HAL
`Using DXC` and actual loaded compiler/validator paths, not file-existence or a
preference log alone. Same production policy now feeds explicit background
warmup/finite HDR gates; ordinary Rocket image/all-ready checked separately.
Observed stage readiness2..5s is not GPU frame time or controlled cold-start FPS.

CPU refit validation: docs/character-cpu-refit-fused-2026-10-10.md. Preserve raw
packet bits for input/output UV aliasing, including reads of preceding triangle
writes; guard-free155ac6e failed an executed counterexample and was not published.
Actual post-guard paired browser4.5->4.0ms is CPU-only, not whole-frame FPS.

GPU profiling: docs/gpu-pass-profiling-2026-10-10.md. Use
framePerf=1&gpuPassPerf=1 for actual pass-group async timestamps. Keep image,
console, warmup, adapter and resolution evidence. Transport groups contain
multiple dispatches; do not call group timings individual-stage timings.
Normal startup is uninstrumented. Host tests/build are not measured speedups.
Valid stage profiling now uses240 query pairs/slot, default96; overflow still
invalidates complete-stage-cost claims. See direct-solar-visibility-2026-10-25.md.
Direct stage diagnostics: docs/direct-prepare-owned-stores-2026-10-10.md.
Release50c supports gpuStagePerf=direct only with both framePerf=1 and
gpuPassPerf=1. Confirm actual stage labels/no query truncation; splitter changes
pass overhead. Default retains grouped passes and identical tile-major order.
Lake QA seed formerly reached ONLY Lab: older fixed-camera Lake pairs differ
in random spheres. Release50c forwards an optional per-call u32 seed through
shared scene/Lake factory; include identical seeded scene code in BOTH builds.
Early core-only game FPS is not full-pass acceptance: reflection pipelines
compile in background. Wait for glass/specular/glossy/indirect/atmosphere and
fresh rolling samples after readiness; avoid view-change mixed windows.
Release/public scope: docs/performance-release-delivery-2026-10-10.md.
HTTPS bytes and local scene captures do not replace actual public GPU startup.

Base-store runtime evidence: docs/glass-base-store-2026-10-10.md. Compare
rolling GPU results after warmup, not QA's cumulative300-frame summary.
Poisoned scratch GPU fixtures must use the selected tree's Hit/water helpers;
main-WIP imports can mismatch release ABI. Native build now validates the21
catalogued stages as well as monolithic ray.wgsl. Actual Vulkan pipelines and
browser numeric checks: docs/glossy-expansion-split-2026-10-25.md. Cargo is
still not GPU execution.

# Air Render Validation

Normal Windows Orbit PNG demo packaging (2026-11-30):
../../docs/orbit-windows-demo-png-package-2026-11-29.md.
Default `tools/native-demo-package.mjs` stages verified pins from
`native/release-assets/orbit-world-texture-derivatives/` into package
`assets/orbit-world-texture-derivatives/` (`png-only`). Keep `--orbit-jpeg-only`
and `--orbit-derivatives-dir`; runtime missing/invalid PNG still falls back to
authored JPEG. Pin tree is native-only, not a web runtime input. Not ABBA/FPS.

Opt-in packaged Orbit PNG vs JPEG fixed-frame GPU compare (source `d3384bf17`):
`native_orbit_png_jpeg_fixed_frame_gpu` sibling of
`native_orbit_fixed_frame_gpu`. Uses production
`resolve_derivative_dir` / `try_load_slot_from_derivative` via
`DecodedSceneTextures::load_for_scene_orbit_derivative_require_hits` (Miss
rejects JPEG fallback; proof must be package PNG for ground+night), production
`upload`, then one poisoned deterministic Orbit HDR+primary compare against
authored JPEG `load_for_scene`. Ordinary ignored fixed-frame defaults and
runtime PreferJpegFallback warmup unchanged. Pins: packaged
`assets/orbit-world-texture-derivatives` or, when absent, explicit pinned
`native/release-assets/orbit-world-texture-derivatives` (test-only; not added
to ordinary resolve). Not FPS/window/browser.

```powershell
$env:AIR_GPU_BACKEND = 'vulkan'   # or dx12
$env:AIR_NATIVE_ORBIT_PNG_JPEG_GPU = '1'
# optional override; else packaged assets/… or pinned native/release-assets/…
# $env:AIR_NATIVE_ORBIT_TEXTURE_DERIVATIVE = '<absolute-png-only-export-dir>'
cargo test --offline --manifest-path native/Cargo.toml --features native-jolt --lib gfx::pro_frame::orbit_fixed_frame_gpu_tests::native_orbit_png_jpeg_fixed_frame_gpu -- --ignored --exact --nocapture
```

Explicit local report: ../../docs/scene-diagnostics-export-2026-11-11.md.
Settings/System/Backend download is click-only, no network/profiling startup.
Unsigned CPU view words preserve exact staging bits, NOT GPU completion or
multi-view history. UI controls may differ from effective uniforms; missing
profiling is unknown, not zero cost. Frozen shadow0/exposure-off Rocket probes
do not represent UI shadow3/auto-exposure defaults. Browser3FPS remains OPEN.


Photo worker release: ../../docs/planet-photo-worker-release-2026-11-11.md.
Verify worker MIME/content-addressed bytes as well as entry bundles; legacy
manifest remains valid. Node-thread fullatlas parity/heartbeat is not browser
Worker/CSP/GPU/FPS acceptance. Runtime9d1f8d7a0 delivered; no duplicate deploy.

Fixed authored Earth fixture added alongside Orbit in the SAME owner:
docs/native-earth-fixed-frame-2026-11-06.md. ActualVk/Dx20checked draws with real
localDEM/31spheres/13boxes/player/character; coverage32122sphere+49659boxpixels,
no rings; all primary/HDR byte-stable. NOT browserpoint-v3/v4 workload/FPS fix.
BrowserCUA URL-confidence stop persists; no bypass/retry. Next authenticbrowser
resource/parity gate, not unchanged native-only reruns.

Dry Glass exact storage candidate full A/B/A completed on Vulkan+DX12;
docs/glass-indexed-storage-2026-11-06.md. Reused SAME old embedded test EXE for
both controls, candidate separate; each timed dispatch has primary+HDR poison/
finite/identity gates. Real fixed graph gain8%Vk/3.5%Dx, controls drift<1%.
No whole-game/browser/mobile/cold-compile claim; do not rerun unchanged gates.

Fixed authored full Orbit replay is now available:
docs/native-orbit-fixed-frame-2026-11-06.md. Actual world/player/followcamera,
textures/relief/pose/BVH/Reflections/character, same production settings packer.
Every timed dispatch poisons+checks all4primary+HDR buffers, byte-stable20draws.
CPU readbacks disturb clocks:16continuous reheat draws BEFORE poison+timed draw.
Vulkan median18.5313ms (18.4719..19.2072), NOT FPS/improvement. DX12 qualityPASS,
cost contaminated by CPU-suite overlap; not clean benchmark. Compare candidates
to retained backend HDR/input hashes, not only candidate self-repeat identity.

Ordinary native Orbit per-stage attribution completed:
docs/native-orbit-glass-cost-2026-11-06.md. Eight120-frame windows after all
Reflections ready: Prepare4.217/Expand5.058/Local1.096/Solar5.519/Compose3.133ms,
medians-of-medians, not totals/FPS or frozen A/B. Simulation time advances.
Warm driver startup~8s vs prior~75s is NOT cold-compile fix or application cache.
No shader patch; next fixed workload/actual eligibility or hardware trace gate.

Verified next-gate limits: docs/gpu-performance-next-gates-2026-11-05.md.
Installed RTX3060Ti/617.42 vulkaninfo lists287extensions but NO KHR/INTEL
performance_query. Do not implement/retry that hardware-counter route unchanged.
Static executable properties remain available, not dynamic stall/occupancy proof.
Existing Nsight license/install approval is pending; no repeated question/bypass.
V5 analytic LOD normals are NOT active v3 point normals: packet/projection/blend
and one-sided-vs-filtered stencil differ. Do not transplant or replay old gates.

Body-query5fff3cfc8 real-world A/B/A44.826624/45.481984/44.924928ms COSTFAIL;
8fields exact/0fallback does not waive wholeGPU regression. Third report was
recovered, not rerun; full receipt linked from renderer decision ledger.
Private point-prep e5fd9f9e tests cross real frame boundaries, actual writer's
zero-header uploads and sourceA->B recovery; mock-device != fresh GPU/image/FPS.

Ordinary Earth attribution: `docs/ordinary-earth-cost-2026-11-03.md`.
Diagnostic code/reports on researchfc1de2c46, not main/public. Existing loopback
manual240GPU loop retains live simulation and adaptive source/aerial. Actual
Expand7.274496/Solar6.291456ms dominate reflection stages; whole31.162368ms is
instrumented attribution, NOT a speedup over first33.914880 or foregroundFPS.
Canonical code-only QA bundling avoids global recook; no second renderer.

Public02c4910c exact-zero solar guard: docs/solar-zero-visibility-2026-10-29.md.
ActualGPU360cases/1890HDR components exact; clean2377Node/native-Naga/build,
localEarth/Lab+publicLab/image/errors/menu pass. PublicDeploy40937480879
SUCCESS/exactHTTPS app.87d554f350. NoFPS/firstcold/nativegameplay acceptance.
Primary coverage must recognize raster post-transport bit16(character18,
rigid80); corrected actualV2 has0unknown. Unknown/stale isnotzero demand.

Primary-hit demand diagnostic: docs/primary-hit-coverage-2026-10-29.md.
Loopback +framePerf=1+primaryHitProbe=1, manual two-texture readback, no default
GPU copies/new WGSL. Record actual frame/terrain/pipeline status and image;
negative Ring coverage is NOT a future work-admission certificate. Node tests
do not establish GPU/FPS acceptance. Scene abort drains mappings before targets.

Demo Earth composition: docs/earth-demo-start-2026-10-29.md. Shared scene used
the actor constants as house centre; actor now starts1.5m beyond the doorway,
house unchanged. Actual scene/player/follow-rig OBB checks at three latitudes
and native export pass. Do not confuse camera radial altitude with patch-anchor
datum or claim terrain penetration from that pair. Arbitrary yaw blockers and
ordinary GPU/native gameplay acceptance remain separate gates.

Geographic startup checks: `docs/planet-progressive-source-2026-10-28.md`.
`qa=planet-space` forces reflection warmup BEFORE first frame; its boot time is
not ordinary startup/source latency. Use ordinary scene selection without qa
for that gate. Preserve a live compiler rather than reloading to repair a test URL.

Cloud bank lifecycle: docs/cloud-bank-startup-2026-10-27.md. Test private-ready
versus published state, late DOF/reflection demand, OFF/ON/stop drain, falsey
failure latch, identical layout handles and stride mutation. Presenter captures
skipSceneRender separately: only real scene frames may publish/reset history.
Initial full cooperative cloud readiness is distinct from clear->full upgrade.
Mock queue/Node/Naga are not real GPU/image/FPS or native/public acceptance.

When saving browser AX evidence, request a full snapshot with disableDiffing:true.
An unchanged-tree diff is not a capture of the previously observed result. Label
any necessary transcript from tool output as such; do not rerun a long accepted/
rejected compiler job merely to manufacture a replacement artifact.

Relief timestamp protocol: docs/relief-query-profile-2026-10-27.md. Optional
bench=1 measures real4225rays with rotating3kernels/3warmups/9rounds, GPU ns,
poison/final root+normal readback. Scalar/projected medians equal in observed
noisy P8 run: NO API speedup or frame-FPS claim. Keep raw samples/cache limits.

Atmosphere readiness gate: docs/world-base-atmosphere-2026-10-26.md. Capture
actual atmosphere=ready while reflections still compiling, then full-ready;
otherwise an exposure A/B compares different transport. Bind9 must read direct
litColor for base, fxTemp for reflected, never stale temp after resolve. Browser
captures/shared Vulkan ON/OFF controls pass, not haze calibration or FPS proof.

Line-light gates: docs/line-shadow-controls-and-cost-2026-10-26.md. Explicit
character_line_integral_gpu uses real posed mesh/4096points/1024ray reference,
reverse integral replay, GPU timestamps and13control cases/two negative mutants.
Controlled-query RGB/call counts are NOT a full scene geometry oracle. Actual
native global-toggle image inspected separately; continuous silhouette unresolved.

Actual Lake captures: docs/native-lake-images-and-texture-demand-2026-10-26.md.
Use the shared6vertex fullscreen quad and correct named WORLD texture demand.
Check positive HDR pixels reach presentation and real day/night assets are loaded.
Fixed-time161x121 images do not establish temporal quality/full-resolution FPS.

Lake optics semantic gate: docs/native-lake-transmission-gate-2026-10-26.md.
Actual WorldWater graph and G-buffer water flags plus dry/Beer/emitter omission
controls pass DX12/Vulkan. Separate controlled emission from ordinary game image;
matching10center values is not all-pixel parity, and compile time is not frame time.

Native HLSL gate: docs/native-hlsl-profile-gate-2026-10-26.md. Regular Windows
test emits108exported profile modules and checks per-entry reflection, not just
Writer success. No synthetic binding/codegen result proves actual GPU bindings.
Native checklist: docs/native-checklist-growth-2026-10-26.md. egui Area cached
height can hide new rows despite correct shared progress; reproduce via real
multi-frame UI test and inspect actual optional-ready window after fix.

DX12 live acceptance: docs/dx12-hlsl-struct-array-2026-10-26.md. Verify actual
backend title/log and optional-ready marker, not base-only HUD. HLSL array-of-
struct generation needs separate regression; WGSL validity misses this failure.
Native Orbit reflection startup now checked after local Naga+HAL fixes; cold
9s stages and whole-game/native scene/menu parity remain open.

Resolved reproduced DX12 ordering defect: docs/dx12-storage-uav-barrier-2026-10-26.md.
Tiny producer/copy/copy witness failed upstream; local HAL UAV barrier patch
passes with omitted-producer controls. Full atmosphere identity and seven-case
per-pixel Vulkan/DX12 HDR pass. No ordinary-window/FPS/all-scene acceptance yet.
Historical Output speculation below is superseded for this specific defect.

DX12 Output controls: docs/dx12-output-isolation-2026-10-25.md, Copy Controls.
Poison/read exact bytes, retain original failed image/assertions. Raw/minimal/
production-layout gid+view copies pass while complex Output fails. One entry
per diagnostic module: multiple entries triggered duplicate DXC Naga helpers;
invalid-pipeline zero output is not rendering evidence. No production fix yet.
Submission follow-up in that reference: full unchanged Output/focus and existing
pipeline work after readback; no-wait separate submissions pass identity twice
but HDR mean varies upstream. Identity alone is not complete image acceptance;
do not promote a duplicate dispatch or blocking wait as a production fix.

In-place upload admission A/B: docs/character-upload-admission-2026-10-26.md.
QA checkbox resets statistics only, no GPU/camera/physics recreation. Drain a
fresh rolling window plus prior eight-slot GPU timing backlog before comparing.
Observed1Hz RAF also with admission OFF/uploadBusy0; not proof the scene costs
one second or that admission fixes it. Isolate host/competing GPU owners first.

Mapped staging experiment: docs/character-mapped-upload-2026-10-26.md.
Include zero samples for unused staged/direct paths; otherwise fallback-only
medians are misleading. A0/B2 upload34.65->2.55ms but present41.65->39.30ms,
p95 worsened; not accepted as a whole-game optimization. Minimized native menu
changed clocks/RAF, so do not compare across that intervention. Candidate OFF.

Optional native timing readiness: docs/glass-hit-dedup-2026-10-26.md, aggregate
section. warming=false/reflections=true can precede actual optional readiness;
filter AFTER the explicit optional-ready marker. Otherwise near-zero Glass
records contaminate baseline comparisons. Rolling windows are correlated.

Rib-filter validation: docs/orbital-rib-filter-2026-10-26.md. Extract actual WGSL
helpers and constants; independent converged reference/finite differences,
f32-narrow inputs, poisoned output and error-scope-before-acceptance. Dense GPU
period integration catches energy invention. Old world/reflection hashes stay
pinned via exact hashed delta inversion, not blind replacement of expected pins.

GPU contention checkpoint: docs/background-frame-demand-2026-10-26.md. Chrome
GPU remained100% after QAMENU; second preserved Rocket had changing~70FPS HUD
while missioninactive. Focus=true does NOT prove exclusive GPU ownership.
Approval pending before resetting user's flight. Host background5/1FPS policy
has executable tests/foreground image, not measured isolated-device acceptance.

Character CPU subsets: docs/character-present-attribution-2026-10-26.md. Real
browser queue-write latency dominates, but batch candidate merely migrated
delay and was reverted. Nested subset medians are not additive. Investigate
asynchronous frame admission/ownership; don't replace it with a blocking GPU
wait, frozen physics/history, removed actor or another unmeasured upload rewrite.

Tile acceptance: docs/transport-tile-policy-2026-10-26.md. Executed Vulkan259x9
full/compact128/256 fixture55944exact channels/omission controls plus real browser
A/B/A show compact Direct/Specular gains; all-large Glass regresses. CPU timings
vary, no claimed CPU speedup. Fixture stubs and per-tile submission differ from
production dynamic offsets, whose ownership/coverage have separate host tests.
Same experiment Free switch reduced CPUviews~30ms to0.20ms with similar GPU:
isolate actor composition/uploads/view-motion next. It is a boundary observation,
not yet proof of an individual call or justification for dropping the astronaut.

Browser CPU boundaries: docs/browser-orbit-attribution-2026-10-26.md.
Opt-in presenter partitions begin/upload/views/finish-submit without GPU waits.
Actual full Orbit views31.45ms vs upload2.20/finish0.10 identifies the next CPU
boundary; Glass43.84ms remains GPU dominant. Do not infer command count alone
or publish a speedup from diagnostic instrumentation. Preserve optical fidelity.

Compact Glass GPU gate: docs/glass-dry-compact-2026-10-25.md. Explicit fixture
layout avoids unused-global/auto-layout mismatch. Pop validation errors BEFORE
accepting output; invalid commands can yield matching zeros. Poison scratch
before omission controls, but preserve reused scratch across positive frames.
168exact channels and six rejected omissions are stubbed-input stage evidence,
not all physical optics or cross-backend performance.

Detailed native Glass attribution: docs/glass-storage-composition-2026-10-25.md.
AIR_FRAME_PROFILE_GLASS=1 adds inside-pass pairs without reordering tiles.512
query bound rejects a whole oversized detailed sample; never report partial
tile sums as frame cost. Composition A/B/A and stubbed numeric helper fixture
have distinct scopes; neither proves all-backend physical image equivalence.

Native owner-group profiling: docs/native-frame-profile-2026-10-25.md.
AIR_FRAME_PROFILE=1 uses12 timestamps/three async readback slots, no blocking wait.
Keep scene/camera/settings fixed, separate graph revisions; group medians are not
per-shader or total-frame times. Actual Orbit Glass35..44ms vs Direct0.28ms;
optimize that owner next, not physics/post by guess. No FPS improvement yet.

DX12 Output isolation: docs/dx12-output-isolation-2026-10-25.md. Finite nonzero
intermediates can still become black downstream. An on/off difference falsely
passed when controls were corrupted; require inactive-Output identity per case.
Vulkan passes, DX12 fails; fresh-device success does not prove a production fix.

Shared native/browser mips: docs/shared-material-mipmaps-2026-10-25.md. Vulkan/
defaultDX12 numeric per-level fixture656channels + actual host upload525276channels,
odd/1D tails, poisoned destinations and eight invalid descriptors. Mip0 unchanged.
Do not use 2x2 box reference for odd extents. Native window11levels/material;
browser errors[] checked. Not a matched visual/FPS or full-native parity result.

Native ordinary progressive frame: docs/native-progressive-frame-2026-10-25.md.
Actual Lab/world window and retained-time scroll checklist checked. Vulkan/DXC
117-pixel reflection witness and poisoned-target admission; HDR post780pixels.
World textures53.77s, several pipelines3-7s: fast-start gate still FAILS. HUD
130-160FPS is not independently measured GPU cost or full scene parity.

Native profiles/packing: docs/native-scene-profiles-2026-10-25.md. Compare against
SEPARATE generic trace plus unsplit Direct, not a common possibly broken G-buffer.
Require actual planet/water-hit witnesses; opaque-only equality missed a zero
orbital uniform block. Foreign-target identity is checked before tile cache reuse.
No relinking a running Windows GPU-test executable (LNK1104 is not a shader error).
Live window startup additionally exposed missing post bindings6/7 and192/208B
uniform mismatch. Run actual post/tile factory dispatch, resized known pixels
and rejected old bindings; CPU assembly/build did not detect the host omission.

Native tiled Direct: docs/native-pro-direct-2026-10-25.md. Real trace/five-stage
owner vs canonical unsplit oracle on Vulkan and explicit SDK DXC:1404pixels,
zero HDR half error, above/below flat-water witnesses and five omissions.
Default FXC fails X3511; Naga validation alone cannot catch backend lowering.
Generic compile180s/~7.8GB is a failed fast-start gate, not successful optimization.

Native trace dispatch: docs/native-pro-trace-2026-10-25.md. Actual shared WGSL
and production packet/bindings, independent f64 sphere oracle, all four buffers/
coverage offsets/poisoned outside-view storage. Vulkan+DX12 each3510pixels958hits.
116 mixed oracle/readback/omission controls, not116 mutated GPU shaders. No
shaded-image/FPS or ordinary frontend acceptance from this offscreen check.

Native ABI runtime evidence: docs/native-scene-abi-2026-10-25.md. Real GPU typed
scene reads through production native packers/uploads on Vulkan and DX12;1500
exact words and two undersized-binding negative controls. This is stronger than
pipeline creation, but still not a rendered image or native staged execution.

Release cancellation witness: docs/release-52af-readiness-2026-10-25.md.
Menu may repaint while a started compiler drains; explicit navigation wait is
not cancellation of GPU compilation. Verify actual eventual new document and
errors; a transient DOM observation timeout alone is not a proven app crash.
Keep QA scene override distinct from ordinary scene acceptance.

Public4b53 acceptance: docs/public-release-4b53-20261015.md. Exact HTTPS delivery
and ordinary full-ready image/console/Menu pass, not FPS acceptance.1Hz RAF can
coexist with visible/focused DOM and P5 GPU clocks; collect scheduling/clock
evidence before calling timestamps a matched foreground regression or win.

CPU refit A/B: docs/character-cpu-refit-fused-2026-10-10.md. Use frozen independent
packet bits, alternating warmed original/candidate timings and ordinary full-pass
image/console checks. CPU-only speedups and different camera views are not FPS
claims; retain the seven main-suite failures separately from green release tests.


Use seeded lab QA for controlled image/performance A/B: sceneSeed0x414952,
shader time12.5/dt0, same camera/resolution/pixelScale and rolling120 GPU samples.
Old Math.random lab timings were not fully matched despite fixed camera/clock.
See docs/specular-color-store-2026-10-10.md. Source tests/assembly are not GPU
pipeline execution or image acceptance; do not deploy diagnostic baselines.

Direct color-store probe: docs/direct-color-store-2026-10-10.md. Execute the
selected production entry body, not only its old full-record helper. Poison
all leaf colors; preserve independent CPU/original WGSL oracles and tiled reuse.
Successful numeric equivalence does not establish scene image or speedup.

**Native WorldCover layer-0 publication (QA `ebdce0361`, opt-in, not production):**
Source modules `native/src/world/worldcover_imagery.rs`,
`native/src/gfx/worldcover_imagery_residency.rs`,
`native/src/gfx/indexed_bmng_imagery_residency_host.rs`. No shader diff; reuse
binding 5 layer 0 upload (`Rgba8Unorm`, single mip). CPU gate: 19 passing tests
(`cargo test -p gl-native worldcover_imagery worldcover_imagery_residency::tests`
— default filter). GPU gate (ignored, `native-jolt`, existing offline annual-v3
pack + BMNG + ETOPO roots): `native_publication_worldcover_etopo_z12_primary_witness`
in `earth_spawn_imagery_gpu_tests.rs`; env documented in that module header.
Witness site 46.5°N 9.5°E, DEM clearance 500 m AGL, primary center 1280×800.
RTX 3060 Ti sequential Vulkan then DX12 on QA binary: primary hit0 L1 0 (exact);
gbuf albedo L1 0.730 / 0.798; HDR L1 1.245 / 1.363; disable local terrain mesh
depth delta 0.133 m / 0.361 m — proves imagery swap without moving relief hit.
Pro graph wall (same run, driver cache uncontrolled): graph creation 24.227 s /
184.432 s; DX12 checklist directPrepare 65.237 s, atmosphere 65.737 s; host
phases worldcover asset admission ~186 ms, publication ~95 ms — phase timers, not
frame FPS. Parent fallback/reuse: fine z13/z14 demand resolves to installed
`imagery/12/4312/989` when finer tiles absent (see residency unit tests). Rejected
experiments on same milestone: deferred-only Vulkan 33.25 s total without usable
graph; DX12 deferred run stopped after 259 s without graph; budget opt-in DX12
188.09 s — not accepted as startup improvement. Live DX12 progressive A/B
(preview 8.449 s / canonical 34.490 s / off-first-canonical 19.477 s) was
sequential with uncontrolled cache; does not change progressive policy. Open:
browser parity, global install, Metal/Android, controlled cold-cache graph
matrix, whole-scene FPS, production packaging. Do not treat decode logs alone as
visual proof — witness requires GPU publication poll and readback.

Use for graphics work in Eye-Studio/air. Paths and commands below are relative
to the repository root. This is evidence collection, not permission to change
the user's graphics preferences or replace their scene.
Use `skills/feature-map.md` for evidence routing and `skills/air-physics/SKILL.md`
for real solver execution gates. Record main-tree versus candidate revision.

## Establish A Baseline

Record revision and dirty changes; scene/spawn/camera/time; adapter/backend;
viewport/render scale; monolithic/pro; solver; shadows; DOF; temporal and frame
generation settings. Reuse an already open application tab. If several tabs
exist, identify the intended URL before interacting; do not create duplicates.

Use available approved browser tooling and its documented APIs. If no usable
browser connection exists, say which runtime checks are blocked. Do not turn
source inspection into a claim about the displayed image.

## Validation Levels

1. Run `node native/tools/validate-pro-passes.mjs` for shader assembly and
   unresolved function-name checks. It is regex-based, not a WGSL compiler.
2. Run `npm run build` when JavaScript/assets/build inputs change. A bundle is
   not a validated graphics pipeline.
3. For native/shared shader changes, run
   `cargo check --offline --manifest-path native/Cargo.toml --bin gl-native`.
   Its build step validates all active generated WGSL through Naga, including
   pro shaders. This still does not create/execute their GPU pipelines.
4. Compile/create affected pipelines on the actual backend and inspect shader
   diagnostics, validation scopes, uncaptured errors, and device loss. Ensure
   the updated asset revision was loaded.
5. Reproduce the reported visual defect at the original view, then test the
   smallest relevant regression matrix. Compare before/after images or motion
   sequences. A black screen or silent disabled effect is not a fix.
6. Measure with the same settings after warm-up. Separate CPU update/submit,
   actual scene renders, GPU pass times, and presented frames. Report median
   and tail frame times with sample duration, not just the HUD's best FPS.

## Relevant Regression Matrix

Choose cases affected by the patch rather than testing every option blindly:
lab/orbit/Earth; monolithic/pro; free/third-person; still/moving camera;
animated character; one/two lights; near/far glass; resize and scene transition.
For performance comparisons disable frame generation and automatic resolution
changes first, then measure their enabled behavior separately.

Inspect resource allocations and uploads in addition to timing. Frame targets
allocate 116 bytes per render pixel after the full-precision hit-buffer,
float16 post/history and character depth-attachment changes;
extra full-screen
textures can cost more than the shader arithmetic being optimized.

## Completion Record

Report the reproduced cause, code change, tested scenes/modes, console status,
image evidence, and before/after timing with limitations. Mark each result as
source-verified, build-verified, or runtime-verified. Do not claim Metal/macOS
validation from a Windows Cargo check, nor FPS improvements without measurements.

For coordinate/depth changes, also run `npm test` and the production-WGSL GPU
regressions at `/tests/planet-precision.html`; see `docs/world-precision.md`.
