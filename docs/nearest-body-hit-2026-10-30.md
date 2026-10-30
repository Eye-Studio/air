# Nearest Body Hit Candidate

Status: NOT ACCEPTED for promotion. The first actual case established no useful
frame-time improvement; do not repeat it as a new optimization merely because
the test harness has since been corrected. Production defaults remain unchanged.

## Measured Target

Local b4413a60 runtime, identical renderer to public bc7877c9, fixed
qa=planet-shadows, gpuStagePerf=specular, 240 submitted frames/120 samples:
whole GPU66.322432ms; Trace7.340032, Direct6.750208, Glass4.194304,
Specular Prepare0.851968, Expand18.677760, Lighting0.393216,
SolarLighting11.468800, Compose0.393216; Atmosphere13.565952ms.
No timestamp truncation. This is one instrumented host/view, NOT browser FPS,
locked-clock measurement, speedup or a cross-device performance claim.
Visible settings were saved: reflections/shadows/optimization ON, blur OFF,
reflection range140m. Evidence in coordinator
docs/evidence/planet-regression-isolation-2026-10-30/specular-stage-v1-*.

## Candidate And Invariants

Pure tools-only `tools/candidates/nearest-body-hit.mjs` derives a Hit-only
nearest-body query from canonical functions with strict drift guards. Only
`specular-expand.wgsl` changes; graph manifest/ABI/other stage bytes remain
identical. Full Result/bodyDistance APIs needed by glass stay untouched.

Do NOT clip the original solver's maxT/tExit to the nearer primitive: clipping
changes the sample/bracket/root result. The candidate preserves the canonical
sequence and all tolerance/bracket returns, then rejects a losing body only
after an accepted exclusion interval has passed the already known nearer hit.
Losing global roots also skip normal reconstruction. Explicit terrain patches,
water selection, root masking and equality winner remain unchanged.

Deterministic scalar witness: field(20-t)/2, known hit2; original root
19.9219140625, candidate rejects after accepted t10.005, with a sample sequence
that is a prefix of the original. A deliberately premature-pruning mutation
loses the bracket root0.5 and is detected. These witnesses use doubles, not
full f32/DSM/GPU proof.

## Checks And Reproduction

Seven focused candidate tests pass INCLUDING actual Naga validation of dry and
wet transformed Expand modules, using AIR_WGSL_VALIDATOR pointing to the
existing native/target/debug/wgsl-validate.exe. Four harness tests pass: no arm
change during an active scene, reference graph identity, next-scene switching,
invalid domain rejection and loopback/manual-only admission.
Full same-source suite:2450total,2449PASS/0FAIL/1skip,59.558s, with Naga enabled.

Stage a diagnostic overlay with
`node tools/stage-nearest-body-hit-qa.mjs C:/path/to/served/dist`.
It checks a clean base manifest and copies only bounded test sources into
dist/ground; ordinary app/build-info are not replaced. Open on the existing
trusted local HTTPS server:
`/ground/nearest-body-hit-runtime.html?qa=planet-shadows&framePerf=1&gpuPassPerf=1&gpuStagePerf=specular&gpuBurst=1&gpuBurstStart=manual&arm=bounded`.

Wait for all required pipelines, then use Run240GPUframes. Return to menu,
select Next scene:reference and reenter Earth. The document-owned device and
pipeline cache can reuse unchanged stages; each scene still owns its buffers.
Never interrupt a live compiler merely to change an arm. Save the frozen
#gpuBurstReport, settings, console and image for every arm.

## Acceptance

Actual candidate required pipelines finished, errors[]. Frozen240frames/120
samples: GPU66.093056ms, Expand18.743296ms, Solar11.501568ms, Trace7.372800ms,
Atmosphere13.336576ms. No truncation. Five in-burst clock observations were
P0/1905MHz graphics/7001MHz memory,53..87% GPU load,111..114W; not locked clocks.
Against the earlier baseline66.322432ms/Expand18.677760ms, this establishes no
useful win. Do not interpret the 0.35% total difference as a speedup.

Both JPEG captures are1577x1119. Unobstructed ROI(0,180,840,800) has2,016,000
RGB components; all are exactly equal. This is one static displayed region,
not full HDR/f32 root equivalence or worldwide/native correctness.
Raw nearest-body-v1-bounded-{report.json,settings.txt,errors.json,clocks.csv}
and image are in the same coordinator evidence directory.

The attempted reverse comparison was INVALID: the original harness was staged
under /tests, so ordinary menu selection reloaded the document, reset the arm
to bounded, and recreated device1/lease1. No reference result was taken from
that run. It subsequently reached ready and returned normally to menu.
Do not claim a matched same-device A/B/reverse gate passed.

The harness is now restricted to /ground and restores fixed QA before the
real scene host starts (ordinary menu policy intentionally removes qa). Two
new regression tests cover routing and view preservation; six harness tests
pass. Actual same-device cache reuse of this corrected harness is NOT verified.
Future diagnostic use must confirm the selected arm, unchanged view and
device identity with incrementing lease ids. No further unchanged candidate
run is justified by these harness repairs alone.

Overall root/GPU/image/native promotion gates were not completed. Compilation,
CPU double witnesses and smaller query count are not a speedup. No ordinary
source/default/native host changed.

## Compilation Scope

The local harness reuses the existing document-owned WebGPU device/cache across
menu transitions; it does not serialize GPU binaries or alter browser settings.
Chromium's [Dawn caching interface](https://chromium.googlesource.com/chromium/src/+/40506a80d892b8a0359fc816d554cbae48a0b31a/gpu/command_buffer/service/dawn_caching_interface.h)
has internal memory/disk-callback facilities. The
[WebGPU persistent-cache proposal](https://github.com/gpuweb/gpuweb/issues/11052)
distinguishes browser-controlled caches from application storage of WGSL and
descriptors. Neither is proof of cache hits for this host. No explicit
cache-related Chrome command-line flag was found in a read-only process query;
that is not evidence that disk caching is enabled, populated or effective.
