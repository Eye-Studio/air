# Same-Position Point Projection Fusion

Research source-only optimization, default OFF. Not a public performance fix.
It does not reduce ray density, resolution, terrain detail or root tolerances.

## Material Delta

Canonical single-v3 TraceSample computes the same point-frame projection in
TraceDistance, Field/PointSample and LocalTrace. Share frame/coordinate only
within that invocation; retain the broad-phase early return before projection,
all projection/sample/step algebra, independent normal offsets and other callers.
No history, no per-ray cross-step cache, no new render passes/maps/ABI. This is
not the rejected header-check hoist or sky invocation-private context.
Independent source review found a drift hole in the first prototype; whole
function pins now guard the caller and all three cloned helpers before output.

`shaders/webgpu/point-sample-fusion.mjs` consumes only canonical single-v3/parent1
specialized source. Other source families reject rather than silently changing
geometry. `tools/point-sample-fusion-fixture.mjs` validates the authenticated
frame75 fixture and all three input hashes before staging a paired experiment.

## Predeclared Gates

Component: both arms complete, all 27344 words finite and bit exact; an omitted
comparison producer must fail completion. Require >=10% lower isolated median.
Whole scene: exact pre-atmosphere HDR, no console/GPU errors, same scene/settings;
full/candidate/full 240-submission bursts, >=2% lower whole-GPU median versus
BOTH controls, <=5% p95 regression. This exact-math single-sweep change has a
different cost model from the CLOSED approximate two-sweep budget. Moving HDR,
ordinary/native/public gates remain separate; do not waive failed image gates.

## Component Observation

Actual saved3418 Expand rays from frame75, decoded capture SHA
e5cad61f1004bc78052405d35316d7f8c435c53460d0775205e79b3d53c49820.
All27344 words match, invalid0. Initial paired Vulkan median baseline0.173864ms,
candidate0.136210ms; final parent-branch-preserving source0.173898/0.136264ms,
ratio0.7835858 (21.64% lower). All3418 canonical roots are positive, not a miss-only
benchmark. This is NOT whole-frame/FPS or browser/native-game acceptance.

Final omitted-producer control retains the actual static binding closure and
returns before writes using a captured buffer value. It fails ONLY completion
at arm1/record0. The initial empty-entry control also pruned group0, producing a
layout error; that invalid control is archived separately, not counted as the
valid omitted-producer proof. The same-image source kernels passed Naga before
real dispatch. Original raw source and input pins, both reports, and final source
are in `docs/evidence/point-sample-fusion-2026-11-02/`.

Reproduce from a fresh checkout: expand `component-replay.zip` into an input
directory; run `node tools/point-sample-fusion-fixture.mjs stage <input> <out>`;
run the existing native gpu-buffer-fixture with `<out>/fixture.json` and a fresh
report path, then this tool's `analyze` command. `omitted-fixture.json` must fail
completion with no validation error. The packed inputs retain their exact pinned
capture-derived bytes; they are diagnostic data, not runtime game assets.

## Actual Browser Specular-Only Trial

The first QA URL omitted explicit relief cohort flags, forcing the old full bank;
the source guard refused substitution. That refusal is not a graphics failure or
a performance measurement. The correct same-tab URL adds
`reliefSourceCohorts=1&reliefPointPair=adaptive&aerialAuto=1&pointFusion=1` to
the existing planet-shadows/manual-burst QA parameters. No extra server/tab or
native window. App1301a9c127, internal788x559, current3-stage source identities
are in `fixed-hdr.json` and every cost-source snapshot.

The active Expand source includes published parentERP/blendERP bounds, unlike
the standalone canonical root fixture. Source pins initially rejected this real
delta. The transform now retains the ORIGINAL pinned parent branch verbatim
(including its early broad-phase return) and clones the full current LocalTrace
body minus only the repeated frame/coordinate loads. No scalar bounds, blend
formula, root tolerance or source detail is discarded. All three actual generated
production stages validate through Naga in tests.

Same-frame pre-atmosphere RGBA16F comparison: all440492 pixels/1761968halfwords
exact, invalid0,1258650nonzero reference RGB channels. Completed twice after
host fixes; retained final `fixed-hdr.json` is the actual comparison, not a later
status snapshot. Periodic frame counters originally hid the result, so the QA
owner now retains it until an explicit mode change. Final preparation-progress
text improvement is source-tested only, not loaded by the saved earlier page.

| Mode | Whole GPU median ms | p95 ms | Specular median ms |
| --- | ---: | ---: | ---: |
| Original before | 41.123840 | 51.3212416 | 17.629184 |
| Fusion Specular only | 40.796160 | 51.9700480 | 17.104896 |
| Original after | 41.844736 | 52.5664256 | 18.087936 |

Each burst submitted240 frames; snapshots retain last120 GPU timestamp samples,
not240 timing samples or foreground FPS. Candidate source counters explicitly
record240candidate/0original/0fallback/0comparison frames, with unchanged source
hashes. HDR reference/readback frames are outside these timing bursts. There is
NO half-resolution/reconstruction pass or extra steady-state GPU map/allocation.

Whole-frame gain is0.80--2.51%, FAILING the predeclared >=2% requirement against
BOTH controls. Do not repeat this unchanged Specular-only cost trial or promote
it as the requested FPS fix. Moving/native/public quality was not waived or
declared accepted after this cost result. Original mode restored; no deploy.

The useful NEXT scope is the SAME repeated point projection in primary and
shadow/other transport callers, not another Specular-only cache/batch trial.
That is a material coverage change and requires its own exact frame-image and
whole-GPU gates. This method is not admitted by a default renderer anywhere yet.

Independent Einstein review and host tests found and fixed source drift, abort
after compilation-info, pipeline validation scope, in-flight retirement and
report-lifecycle risks.19focused tests pass (7source/component,12host). Full
suite/build/native checks and commit receipt are recorded in the handoff.

Final complete suite2967total/2936PASS31skip0fail46.241s. Assembly PASS; build
PASS137.5s (app3baf76afc8/character3a4ffd4548/stylesbe87a848e6), NOT the executed
app1301a9c127 or a deployed runtime. Cargo offline check PASS/52warnings; not
native game integration of this opt-in source factory. No paid Cursor retry;
one independent Codex worker completed and closed. All terminal jobs finished.
The same browser tab remains ready in ORIGINAL mode for the next material
coverage step, with device-local candidate pipelines cached; no pending compile.

Replay archive10820051bytes SHA256
edfb8fe1b0495426ea5df157ef2681de699c0b2eb0883ae00f534a9699578c05.
Expanded archive was actually restaged and reproduced fixture SHA
1279305980eeac13251c1c738b23cfb9e83c5f35a92a2a5af85f8443b881099c.

Next oracle boundary: inspect `EngineWebGPUFrameTargets.dispatchProRender`,
not duplicate public RHI.drawView (which advances view slots and rejects an
unfinished character view). An all-caller source trial must preserve exact
original bind-group layouts, restore the bank synchronously on failure, and
compare original/candidate world HDR/depth with identical per-view inputs.
Do not assume a repeated dispatch is side-effect free without lifecycle tests.
