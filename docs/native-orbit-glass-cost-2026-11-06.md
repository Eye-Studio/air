# Ordinary Orbit Glass Stage Attribution

## Run And Scope

Native source `91342d416`, windowed Vulkan RTX3060Ti, 1280x800 presentation /
640x400 internal render, ordinary Orbit menu entry, default astronaut camera.
EXE SHA256 `4a863c5416c150519ff5cac49d6bc10a1269646ed09c3022f081f54afcf21bbb`.
Process-scoped `AIR_FRAME_PROFILE=1`, `AIR_FRAME_PROFILE_GLASS=1`, normal Vulkan
backend and assets. No scene/settings/camera input after entry; world time and
simulation still advanced. This is attribution, NOT a fixed workload or A/B.

Existing FrameProfile uses inside-pass GPU timestamps around actual tiled Glass
dispatches. Required adapter features were available; no NVIDIA hardware-counter
setting or security policy was changed. Query pairs cover all20 tiles x5 stages
within the existing512-query capacity. Sky=0 means no separate Sky stage, NOT
that sky/atmosphere computations are absent from Solar/Compose.

After `Shared Pro optional ready: Reflections profile=world-dry-relief`, discard
the first complete120-frame window. The next8 windows (00:53:49..00:54:14 UTC)
give these **medians of window medians**, not pooled-frame medians:

| Stage | ms | Window Range ms |
| --- | ---: | ---: |
| Prepare | 4.216832 | 4.091392..4.582400 |
| Expand | 5.058304 | 4.559872..5.235200 |
| Local lighting | 1.095680 | 1.094656..1.098240 |
| Separate Sky | 0 | 0..0 |
| Solar lighting | 5.519104 | 5.454848..5.584384 |
| Compose | 3.133184 | 3.059200..3.399168 |

Do not add stage medians and call that whole-frame latency or FPS. Later Expand
cost changed as the simulation advanced despite unchanged camera input. Preserve
this distinction before comparing any candidate with this run.

Raw log `docs/evidence/native-orbit-relief-20261106/glass-stages.log.gz` SHA256
`cb94ebf4ccf981eeaa38c132df538e8206d55a346fc058c27860fbf95cdc02c3`.
All demanded shader rows and actual astronaut/tube/atmosphere image inspected.
Owned process25208 was closed and its exit verified. No GPU worker left running.
Vulkan optional validation-layer/present-mode warnings remain in the raw log;
no matching engine panic, shader failure, map failure or device-loss was observed.

## Startup Is A Separate Cost

This second process created the same shared profile's heavy stages much faster:
GlassSolar130ms, SpecularSolar126ms, vs prior cold16.24s/13.98s. Normal pipeline
cache argument remains None; this is consistent with warmed driver caching,
not a new application cache implementation or proof of portable persistence.
Warmup started00:53:33, reflections ready00:53:41; texture load alone6.28s.
Cold compilation remains an open issue; do not call the second launch a fix.

## Source Review And Next Gate

Shared `compactOpaqueGlassTransport` already gates inactive pixels/legs, uses
only three dry leaves and indexed stored composition. Prepare/Expand still do
actual geometry work; Compose still evaluates path atmosphere. The record is
1104B/pixel, max128x128 scratch18,087,936B. Timings do not isolate memory traffic
from intersections, private spills or atmosphere, so a memory bottleneck is only
a hypothesis. Do not replace the measured problem with unsupported tile tuning.

A bounded independent source review identified an exact-zero opportunity in
`ray-sky.js::getSkyColorInternal`: camera `opticalDepthToSun` is evaluated even
when `sunVisible==0`. No patch was installed: actual eligible call frequency and
whole-frame benefit are unproven. Sun occlusion cannot skip view-ray scattering.
Any candidate needs finite HDR equivalence, actual call eligibility, and matched
fixed-snapshot whole-GPU A/B/A; do not promote the review as a performance fix.

The next useful gate is a fixed ordinary-workload capture/replay or hardware
trace that separates these costs. User hardware-counter enablement is still only
promised, not confirmed. Keep closed sky-cache/fission/cooperative experiments
closed unless a material new method and its acceptance evidence justify work.
No rendering source/default changed, no web deployment triggered, full goal open.

## Exact-zero sun transmission candidate (2026-12-01)

`ray-sky.js` skips camera-to-sun optical depth only at zero sun visibility;
view-ray scattering is unchanged. Windows RTX 3060 Ti/Vulkan fixed Orbit
replay, 16 samples per executable: whole-graph median 16.783 ms baseline,
16.346 ms candidate. Primary, uniform and HDR hashes matched (HDR
`6f227eb64a16f067b7970fa485ab86af646909c10648a3e1a1ea86ef5ce9af12`).
Native Naga and the single fixed frame passed. This sequential pair does not
establish a performance win or cover day/night transitions.

Follow-up rejected the change. The repeated Vulkan baseline was 16.350 ms,
inside the candidate's repeated 16.332-16.496 ms range. On DX12/DXC the
baseline and candidate were 14.058 and 14.178 ms respectively, with exact
matched HDR and primary hashes on that backend. No reproducible runtime
benefit; the shared shader was restored, and WebGPU was not tested.

## Dry Glass leaf reconstruction candidate

The opt-in builder branch keeps only resolved Hit and RGB in the dry parent
alongside its path fields. Local and Solar reconstruct their inputs from
Prepare's leg and the parent instead of storing a duplicate continuation leaf.
Stride is 912 versus 1104 bytes (17.4% less scratch); default and wet exports
are unchanged. `AIR_GLASS_RECONSTRUCT_LEAF_QA=1` with the ignored
`glass_compact_tile_edges_gpu` test passed 55,944 exact channels on RTX 3060
Ti/Vulkan, with two reused frames, tile edges and omitted-stage controls.
The fixture uses deterministic geometry and atmosphere stubs. It does not
measure live Orbit, validate DX12/WebGPU, or establish a runtime speedup.

Full native Orbit follow-up: `AIR_ORBIT_RECONSTRUCTED_GLASS_AB=1` in the
ignored `native_orbit_fixed_frame_gpu` test substitutes all five dry Glass
stages plus stride, keeping Specular and scene inputs fixed. Vulkan on
RTX 3060 Ti: the primary buffers and final HDR matched exactly. Same binary,
four sequential processes in ABBA order, whole-graph medians (16 samples
each): 16.347 / 15.906 / 15.947 / 16.357 ms. This is a fixed 640x400 view,
not windowed FPS or evidence about other platforms. Default remains 1104 B.

DX12/DXC follow-up on the same adapter and test binary: both candidate runs
matched primary and HDR byte-for-byte; ABBA whole-graph medians were
14.117 / 13.832 / 13.793 / 13.505 ms. The two baseline arms bracket the
candidate and differ by 0.612 ms. This run does not establish a DX12 gain
or regression. Keep the 912 B format QA-only: the measured storage reduction
and Vulkan lead are real, but do not justify enabling it across backends.

Same-process DX12/DXC follow-up: add `AIR_ORBIT_RECONSTRUCTED_GLASS_PAIRED=1`
to the native replay command. Both graphs and storage allocations are ready
before timing; each ABBA arm emits one untimed and four timed frames, with
readback after each complete block. Block medians (baseline/candidate ms):
14.940/15.320, 14.138/13.896, 13.953/13.827, 14.184/13.816. Exact primary and
HDR comparisons passed before timing. The last three blocks favor the small
stride, but the first does not. This remains a 640x400 fixed-view GPU result,
not evidence of a windowed frame or first-load improvement.

Windowed smoke: build native release with `AIR_NATIVE_RECONSTRUCTED_GLASS_QA=1`.
Only `world-dry-relief` Glass changed to 912 B in the generated manifest;
Lab/WorldDry/Forest remained 1104 B and WorldWater remained 3024 B.
RTX 3060 Ti/Vulkan, `--scene orbit`, `AIR_FRAME_PROFILE=1`: Glass and Specular
attached, and revision 2 completed a 120-frame GPU profile window with
14.283/0.945 ms Glass/Specular medians at 640x400. With no matched windowed
baseline, this verifies the candidate path executes, not its performance gain.
The build flag defaults off and rejects the separate Glass Sky override.

Windowed control: rebuilt the same revision with the flag set to `0`,
confirmed `world-dry-relief` Glass at 1104 B, and repeated Vulkan Orbit with
the same 640x400 internal resolution and profiler options. The first complete
revision-2 window measured 14.749/0.950 ms Glass/Specular, compared to
14.283/0.945 ms above. These sequential windows are not a matched simulation
snapshot. The baseline Solar compile was already warm (8 ms), so no startup
comparison or production promotion follows. The baseline binary was restored
in the existing QA output directory and only the QA process was stopped.

Same-process Vulkan confirmation (RTX 3060 Ti, 640x400): exact primary/HDR
passed again. The first baseline arm included two long startup samples
(69.660 and 52.860 ms); retain them as startup evidence, not steady-state.
In blocks 1-3, baseline/candidate medians were approximately 16.429/15.986,
16.315/15.943 and 16.330/15.914 ms. This supports a small Vulkan fixed-view
gain, but does not change the default or establish browser/mobile parity.

Browser fixture: set `AIR_GLASS_RECONSTRUCT_LEAF_QA=1` and run
`node tools/glass-compact-fixture.mjs <new-output-path>`. Serve that JSON as
`glass-reconstructed-fixture.json` beside `tests/glass-reconstructed-gpu.html`
and its module on loopback. Chrome WebGPU on NVIDIA passed 18,648 exact
channels (two 259x9 frames, 128-wide candidate tiles and reused scratch).
Geometry and atmosphere are stubbed; this is not browser game perf or parity.

Browser Orbit host QA: open the source game on loopback HTTPS with
`?framePerf=1&gpuPassPerf=1&reconstructedGlassQA=1`, then select Orbit.
The flag is unavailable on public hosts, wet scenes, or with Glass Sky.
The Chrome run remained at `Pro Render / core passes` (phase 8/24) after
96.6 s with zero scene frames; stopped the isolated tab and server. This
did not reach Glass, so neither the runtime variant nor browser frame cost
was verified in the full scene.

Browser Orbit control without `reconstructedGlassQA`: Chrome's existing
`[WebGPU]` events reported Trace ready after 19.483 s, then DirectPrepare
started and never reported ready before the bounded 68.5 s boot observation
ended. Zero scene frames. This reproduces the startup delay without changing
Glass and identifies DirectPrepare as the outstanding stage, not a confirmed
driver hang. Next isolate first-frame admission from canonical direct work.

With `progressiveCore=1` on loopback Chrome, Orbit showed a labeled GBuffer
preview with character and rings while canonical work was still pending.
HUD recorded 24 scene frames before Atmosphere reported ready (25.248 s),
and DirectLighting was outstanding at close. Trace and DirectPrepare were
warm in this run (292/204 ms), unlike the earlier control. This verifies
preview-before-canonical ordering, not a cold-paired startup improvement,
final image quality, reflection admission, or ordinary game FPS.

Default-preview candidate: selecting Orbit with only profiling flags produced
100 labeled preview frames on loopback Chrome using the ordinary `full` relief
profile. DirectLighting took 53.016 s; DirectSolarVisibility was still in
progress at close. This validates default preview admission, not final
handoff on the ordinary full variant. Keep the candidate out of delivery
until that transition is confirmed. `progressiveCore=0` and precision QA
still use the previous blocking start.

A second ordinary-profile launch confirmed the preview with a slow Trace
(19.209 s) and DirectPrepare (64.453 s). It showed 93 preview frames and
advanced to Atmosphere; the bounded run ended before canonical publication.
Unlike repeated early closing at DirectPrepare, this records its completed
duration. It does not qualify the default candidate for delivery.

Default candidate with deferred overview: on loopback Chrome with profiling
flags only, Orbit selected `regional-v1`, published NOAA ETOPO schema 1,
finished canonical Direct/Atmosphere and dispatched Glass/Specular. HUD
reported 95 scene frames and 15 samples for each optional pass. No terrain
descent, mobile check, or cache-controlled startup comparison was performed.

Browser Orbit with the existing loopback `reliefSourceCohorts=1` and
`progressiveCore=1`: the runtime HUD reported `overview-v1`, schema 1 and
32 scene frames. DirectPrepare completed in 4.008 s, Atmosphere in 2.702 s,
and DirectCompose completed before Glass began. GlassPrepare/Expand took
9.793/2.414 s, and GlassLighting had started at close. This is not a cache-
controlled comparison and does not certify finer relief publication or the
final reflection image. No default was changed; the QA tab and server closed.

Browser Orbit with all three local flags (`reconstructedGlassQA=1`,
`reliefSourceCohorts=1`, `progressiveCore=1`) reached canonical and optional
Glass/Specular. Chrome logged `Glass QA allocation: stride=912 target=1097x570`;
GPU HUD recorded 16 Glass samples, 69.63 ms median / 168.43 ms p95, and 72
scene frames overall. This proves allocation and execution, not visual
equivalence in the full browser scene or a performance comparison. The QA
tab and server stopped; no public host can opt into this path.

Chrome control (same loopback overview/progressive flags and 1097x570 render
target, default 1104 B): Glass measured 50.00 ms median / 165.02 ms p95 over
24 samples versus 69.63 / 168.43 ms over 16 candidate samples. RAF was paced
near 1 Hz and the simulation was not frozen. The sequential samples do not
support a browser performance gain or prove a regression; keep the format
opt-in. Test tab and server were stopped.

## Windowed Vulkan transmission-miss-reuse ABA (2026-12-03)

Scope: native source `3d5ae9cdc`, ordinary release build with Jolt, windowed
Vulkan on RTX 3060 Ti, 640×400 internal render, `--scene orbit`, default
astronaut view. Process-scoped `AIR_FRAME_PROFILE=1` and
`AIR_FRAME_PROFILE_GLASS=1`; build flag
`AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE` was `0` for baseline, `1` for the candidate. ABA order
was baseline → candidate → baseline on one machine. Each reported scalar is the
median of the first four complete warmed **revision-2** profile windows (120 GPU
samples per window), not pooled frames or median-of-more-than-four windows.

| Metric (stage / presenter) | Off (ms) | On (ms) | Off again (ms) |
| --- | ---: | ---: | ---: |
| Expand | 2.627072 | 2.095104 | 2.626560 |
| Glass (aggregate encoder) | 14.438912 | 13.792512 | 14.445568 |
| Present cadence | 16.846 | 16.371 | 17.0185 |

The middle arm is lower on Expand and aggregate Glass; present cadence moves
similarly but the closing baseline window is slightly above the opening one.
Treat this as stage attribution under advancing simulation, not a frozen
workload. **Fixed-frame** primary/HDR byte identity for the same candidate is
recorded separately (staged orbit transmission gate in coordinator status); this
windowed receipt does not repeat or subsume that proof.

Isolation: another ordinary native game instance stayed open for the whole
measurement. That does not establish an isolated guaranteed FPS, a cold-compile
conclusion, a default ship path, or deployment. Browser acceptance remains open.
No rendering default changed.

## Windowed DX12 and Android transmission-miss-reuse (2026-12-03)

Same opt-in `AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE` and ordinary 1104-byte
record in both arms. The reconstructed 912-byte record was not used. Candidate
ran before control; each value is the median of the first four complete warmed
revision-2 windows (120 samples each).

| Target | Expand off/on (ms) | Glass off/on (ms) | Cadence off/on (ms) |
| --- | ---: | ---: | ---: |
| Windows DX12, RTX 3060 Ti, 640x400 | 1.863936 / 1.356288 | 11.371776 / 10.870528 | 16.588 / 16.617 |
| Android x86_64, Goldfish GFXStream, 540x1200 | 5.954048 / 5.714432 | 33.042688 / 32.796160 | 77.4595 / 89.398 |

Windows was not isolated from another running game instance. Android arms used
separate fresh emulator boots, not a physical phone. These runs show lower stage
times, not better frame cadence or controlled shader compile times. Fixed-frame
HDR/primary byte identity is a separate Vulkan/DX12 check. Keep the candidate
opt-in; no native default or deployment changed.
