# Submitted Scene HDR Capture

## Implementation

- `rhi/webgpu-primary-readback.js`: opt-in `requestHdr()` copies the already
  submitted mono scene target as padded rgba16float bytes. It owns only the
  temporary readback buffer, drains mapping/error scopes, and rejects poison,
  stale generations and closed owners. Concurrent HDR requests share one job.
- `rhi/webgpu-frame-targets.js`: scene texture borrowing requires the existing
  diagnostic resource gate. No texture usage or ordinary rendering policy changes.
- `rhi/webgpu.js`: the submitted diagnostic frame retains owned uniform values
  and its actual relief source bank. `getSceneHdrSnapshot()` rejects unfinished
  encoders and disabled diagnostics.
- `tools/qa/relief-cohorts-observer.js`: hashes owned packet bytes before forwarding
  preparation without awaiting crypto. Commit/rollback attribution is retained.
  A manual button downloads raw bytes and metadata, associated with the last real
  submitted frame's publication, not the newest pending packet. URLs retire on
  replacement or owner disposal. At most two packet digests run concurrently;
  packets above 64 MiB or unavailable crypto explicitly reject hash evidence.
- `tools/stage-solar-sky-comparison.mjs`: optional `--relief-observer` inserts a
  content-hashed observer before app scripts on the private QA route. Ordinary
  game documents/build-info/assets remain untouched.

## Invariants And Limits

Only exact loopback + `framePerf=1&primaryHitProbe=1` enables RHI readback.
Captures require a full-target submitted mono frame. They are not simultaneous
reference/candidate pairs or work-admission certificates. This target includes
`finishOptics` (flare, emitter glow and exposure), before temporal/display transfer;
it is not transport-only radiance. Padded rows must be decoded with bytesPerRow.
Compare matching packet SHA, uniforms, camera, light, dimensions and AA phase;
do not waive mismatches by discarding changed metadata. Raw alpha is history
eligibility, not opacity. Hashing occurs on QA publication, never each game frame.
There is no new timeout/device-loss recovery policy and no native readback API.
The packet SHA identifies committed preparation input, not a GPU buffer readback.
Independent review found that direct uploads and point-frame rebasing invalidate
a broader claim. The observer now invalidates direct-upload attribution and
rejects HDR attribution for non-version-1 packets (including rebased v3/v4).
The intended parent-fine comparison uses immutable version-1 ERP input only.

## Evidence

2026-11-01: full Node suite 3005 tests, 2978 pass, 27 skipped, zero failures
(59.724 s). Focused readback/observer/staging suite 20 pass. Independent Codex
worker implemented the 11 HDR lifecycle tests; coordinator reviewed and reran.
`node native/tools/validate-pro-passes.mjs` passes assembly only.
This checkpoint is host/lifecycle evidence, not GPU capture, image equivalence,
frame cost, default activation or public release acceptance. The next gate is an
actual matched full-source/parent-fine scene capture, not another compile-pair run.
Post-review observer/stager checks: 10 pass (includes point/direct-upload controls).

## Actual Browser Capture

Clean runtime `2eec00a90b1c7268d71e7b3574e37247a6709b96`, build 116.2 s,
app `834e0a8bca`, character `7a568b26bd`, styles `be87a848e6`.
Post-review observer `1452668b11` is separately hashed by the private stager;
private HTML SHA `4e272e7d34568c431f9a8418388953900e47031af2c4fd3801fde19a3d5fc54b`.
Same Chrome 3/tab 1570325110, orbit-inside + framePerf/gpuPassPerf/solarSkyCost/
primaryHitProbe. Actual publication timeline: overview commit 55.608 s,
parent-fine prepare 56.562 s, prepared 111.598 s, commit 111.972 s.
These include all-bank preparation/host delays, NOT isolated shader compile times.

Manual GPU readback succeeded for submitted serial 57, source parent-fine-v1,
788x559, padded bytesPerRow 6400, total 3,577,600 bytes. All RGBA values finite;
1,631,385 nonzero components, alpha uniformly 1. Uniform snapshot contains 124
values. Raw plane SHA-256:
`9203ae3b1b6b65b7acbeb482610e48cd895cf9a790352d881c714fa8869c2875`.
Committed preparation input SHA:
`2225f050cfb15456caffb5ea1a0e9c16a2d71fb724c89ba047aea2d3f9db8ba5`.

Metadata/observer/stager records are in `docs/evidence/scene-hdr-capture-2026-11-01/`.
Raw frame and screenshot retained in coordinator ROOT `outputs/solar-witness-2026-11-01/`
as `parent-fine-scene-hdr.bin` and `parent-fine-hdr-runtime.png`. No console errors;
FBX SpecularFactor/additional skin weights warnings remain. Blob downloadMedia
is unsupported and download-event observation timed out, but normal link clicks
saved both files in Downloads; actual files/length/raw values verified before reuse.
Do not repeat the downloads solely because the observation API timed out.

Candidate scene retired through Menu; observer confirmed dispose/disposed and
current=null/errors=[] before navigation. FULL-source arm used the same parameters
except reliefSourceCohorts=0/reliefParentFine=0. It reached core ready at118.150s,
reflections at493.864s and fine commit494.916s. Full glassSolarLighting took
102607ms and specularSolarLighting95757ms in the retained compiler log. This is
actual whole-scene preparation, not an unchanged isolated compile-pair rerun.

Initial full serial48 versus fine serial57 pairing was rejected because uniform
115 (prevMotion.valid) differed1/0; no metadata field was waived. Recaptured a
steady parent-fine frame serial96 after publication settled. ALL124 uniforms,
shape and committed-input SHA match full serial48. Existing analyzeHdrPair passed
all1,321,476 RGB components with ZERO error; actual raw RGBA+padding SHA is also
identical for both3,577,600B planes. See steady-pair-result.json. Raw full and
steady planes retained in ROOT outputs alongside the initial capture.

Separate240-submission observations (last120 samples) show full33.030144ms/
p9533.964032 versus parent-fine28.180480ms/p9529.039002 (~14.68% lower median).
Glass28.835840->25.100288ms remains dominant. Both source selections and tracked
terrain/relief generation3 remain stable; uploadBusy0 and character culled240/240.
WorkloadCertified remains FALSE: textures/lights/rigid/refits not fully tracked,
and this was sequential rather than alternating/crossover sampling. Therefore
this is scoped observed GPU cost, NOT foreground FPS, a whole-Earth regression
fix, a100FPS claim or universal moving-camera quality certificate. Aerial field
automatic request stayed inactive in both arms; do not generalize to an active
full-bank aerial-field workload or silently remove that existing optimization.

The matched static scene gate is now POSITIVE; do not repeat these unchanged
captures or the old isolated compile pair. Growing-data fallback, moving views,
native/default/public admission remain open. Full and steady browser runs each
had no console errors. Both owners retired through Menu; final observer confirms
dispose/disposed/current=null/errors=[] (tracked parent-fine-steady-retired.json).

## Next Earth Contract

Independent read-only Codex audit plus coordinator source check found that the
exact point-pair specialization already handles complete v3/v4 actor/camera and
fine602 data, but `rhi/webgpu-pro-pipelines.js` aerial prepare/enable/runtime gates
and `rhi/webgpu.js::adaptiveAerialOwner.observeEligibleView` remain full-only.
Thus old point-pair-only cost trials forfeited the currently deployed aerial
optimization. Do not rerun them unchanged or default-enable a reduced workload.
Next material action: keep the unchanged canonical aerial producer/resolve in
their full-clear owner, but allow strictly admitted point-pair transport banks to
use them against the same published resources. Preserve view eligibility/cloud
fallback/layout/history/atomic packet transitions, and test v3-to-v4 publication
before measuring combined point-pair+aerial versus current full+aerial on Earth.
This ownership change is not implemented or accepted by this receipt.
