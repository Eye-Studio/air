# Ordinary Earth Point-seed Cost

## Superseding Submitted-view Protocol

`rhi/webgpu.js::getSubmittedPrimaryView` clones its EXISTING last successfully
submitted primary-frame metadata, rejecting retired target generations and
disposed owners. No GPU readback, new producer or second diagnostic renderer.
The optional metadata now includes the exact submitted32word point source frame.

`engine/render/submitted-point-view-key.mjs::createSubmittedPointViewKey` uses
Uint32 bit representations of the shared `POINT_VIEW_RAY_WORDS` and source
frame, plus actual target generation/size/source capability. No epsilon or
world-coordinate rounding; signed zero and one-bit changes remain distinct.
CPU f64 world pose is separately retained as a witness. Time/exposure and the
five already-enclosed AA phases are not geometry identity. This is NOT a full
workload certificate or permission to ignore scene/resource changes.

The local point-burst route now holds its real scene state BETWEEN manual
batches. First arm captures the clock/support once; subsequent arms reuse them.
The explicit `Resume scene` button releases the hold only while no batch runs.
Default rendering and legacy precision QA remain unchanged. Scene abort removes
the controls. Source toggles remain usable between arms, never during a batch.

Independent Codex Locke tests exact bits, invalid packets, RHI ownership/copy,
CPU-witness separation, held clock/physics/rearm/resume and abort behavior.
Focused36PASS after a legacy readback fixture was supplied the new optional
pointBurstQA=false dependency (including true/false gate cases, no removed tests).
Production buildPASS138.8s/app768aa304f7/character43490cd5eb; final full suite
and actual ordinary held ON/OFF/ON are recorded below when complete.

## Held Ordinary Result: No Consistent Whole-frame Win

Actual app768aa304f7/character43490cd5eb, same existing Chrome tab,788x559
ordinary Earth follow camera. ON/OFF/ON epochs1/2/3 each submit240frames and
retain120whole-encoder timestamp samples. All three selectionStable=true,
GPU camera/source-frame keys BIT-IDENTICAL across arms, shaderTime282.877,
same single-point-v3 publication, active prepared aerial, ready base reflections,
no pass truncation and errors[]. Scene remained held across both toggles.

| Arm | GPU Median ms | GPU p95 ms | Frozen-frame CPU Median ms |
| --- | ---: | ---: | ---: |
| ON1 |43.253760|46.661632|9.600|
| OFF |44.957696|46.664909|9.650|
| ON2 |45.187072|46.864794|9.600|

ON1 is3.79% cheaper but ON2 is.51%more expensive than OFF: NOT a reproducible
ordinary whole-frame gain. Keep default activation rejected/unproven; do not
cherry-pick the first arm, average away the repeat, or use the overhead result.
This ordinary fixed-scene cost experiment is CLOSED; no unchanged repeat.
Moving-view/quality/native acceptance and the full goal remain open.

Existing OFF labels attribute22.872ms to Specular transport (~51%of44.958ms),
7.635ms Trace,6.029ms Direct and3.867/2.884ms Aerial produce/resolve. This is
existing unmodified pass attribution, NOT a new leaf profile or optimization.
Next meaningful work targets the dominant shared Specular path; consult prior
candidate decisions before changing formulas or adding another profiler.

`held-ordinary-{on-epoch1,off-epoch2,on-epoch3}.json` contains raw reports.
Full2939/2931PASS8skip0fail86.213s; focused36PASS. Resume scene was clicked
after the final arm, status returned to idle/scene resumed and Resume disabled;
errors[] retained. No additional public deploy or Telegram network test.
These timestamps exclude transfer work outside their encoder and are NOT
foreground FPS, whole-simulation CPU cost, complete buffer identity or HDR proof.

This is the ordinary authored Earth spawn, not the closed23N/4000m overhead
view. Candidate remains private/off by default. Public camera fix2a092654 is
independent and delivered through41588488359; main docs0524dd03 records that.

## Controlled Measurement Changes

The local manual GPU-burst route now supports ordinary ball/follow and free
camera modes. Snapshots use the ACTUAL committed `postPrevCamera` pose/FOV,
not unrelated free-camera variables. Missing/nonfinite poses and clock values
reject before timing. Shader time is captured at arm time; characterDt and
simulationDt are zero only while the private batch is active. Existing ordinary
and precision/lab-turn clock behavior remains covered by executable tests.

Actual app939d578692/charactercac365bc51 first240-frame ordinary batch completed
but selectionStable=false: committed camera moved about20micrometres. The raw
`ordinary-batch-on-epoch1.json` is retained and NOT accepted as comparative cost.
The zero-dt Jolt path still syncs positions and corrects planet penetration.
Thus dt=0 alone is not a frozen scene. No global physics semantics were changed.

The private batch now reuses the last real physics result/support with EMPTY
contacts, instead of invoking stepPlayer again, and omits motion constraints.
Normal frames still call the actual physics engine and refresh the saved result;
completion resumes normal time/physics. Readiness requires a real prior result.
This is fixed-render diagnostics, not gameplay simulation performance or FPS.

Independent Codex Erdos tests actual committed ball/free poses, clock modes,
camera/source instability and completion/rearm. Coordinator added strict missing
pose/finite-time checks and frozen-physics call-count regression. Focused21PASS.
Full2932/2924PASS8skip0fail87.187s preceded the final frozen-physics addition;
that final combined build/runtime gate is recorded separately when available.

No accepted ordinary ON/OFF/ON result yet. Keep `workloadCertified:false`:
source/camera snapshots do not certify every GPU buffer or streamed imagery.
Do not loosen exact stability checks or repurpose the overhead12-13% win.

Final frozen-physics source checks:2933tests/2925pass/8skip/0fail101.796s;
production buildPASS160.4s, appa9ada450f2/charactercac365bc51. All local jobs
terminal. This final source is staged on the existing private HTTPS test path;
actual ordinary frozen-camera runtime acceptance remains pending.

Between separate manual batches normal gameplay still resumes. Even if each
individual batch is stable, compare its start camera/source with the other arms;
do not call differing follow-camera poses a matched A/B test. A deterministic
multi-arm scene hold, or an already identical committed pose, is required before
using such runs for default admission. No approximate tolerance was introduced.

## Final Runtime Observation

Actual final appa9ada450f2 completed240ordinary follow-camera submissions,
errors[]. Point preparationCount105/last2.6ms/index1/110320qualified pixels
remained EXACTLY unchanged from arm to completion: the former zero-step physics
roundtrip no longer creates new point plans during the batch. Nevertheless
selectionStable=false: raw CPU world camera.x changed from5.714045243030589
to5.714045243043187 (about1.26e-11m); y/z unchanged. Report retained as
`ordinary-frozen-on-epoch1.json`, not accepted as a matched cost/FPS gate.

Do not change an epsilon until the marker turns green. NEXT inspect existing
RHI submitted-view metadata/primary readback and compare the ACTUAL rebased GPU
uniform words/source frame for the benchmark, retaining raw f64 pose as a witness.
The point plan's matching input signature remained unchanged, but that alone
does not certify every GPU input or other scene resource. Avoid another unchanged
timing run or another independent numeric profiler. Cross-arm scene hold remains
needed if ordinary physics resumes between runs.
