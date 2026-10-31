# Same-Position Parent Height Reuse

## Decision

TOOLS ONLY, no main/default installation. Strict dataflow reuse is numerically
positive but the isolated measured gain is too small to justify whole-frame
integration for the current severe Earth regression. Do not repeat unchanged.

## Material Delta

SpecularExpand field evaluation and its following point-local bound both sample
the parent height at exactly the same position. Unlike the closed point-summary,
header-cache, deferred-normal and parent-ERP bound trials, this candidate passes
that scalar directly within one invocation/step. No inter-ray or temporal cache,
new resource, altered bound, solver budget, step policy or output ABI.

Research implementation:
`tools/candidates/relief-parent-height-reuse.mjs` pins the current directional
production functions. It retains scalar Field/local helper/solver/normal bodies
exactly and adds paired field/local helpers. Only TraceSample calls change.
Four source profiles dry/wet x clear/cloud pass actual Naga. Five focused tests
pass independently with AIR_WGSL_VALIDATOR pointing at the existing native
wgsl-validate.exe. Tests also cover policy drift, duplicate functions, identifier
collision, reapplication and old capture composition with published bounds.

## Actual GPU Gate

`tools/stage-parent-height-reuse.mjs` stages the existing saved Specular tile
workload at a separate trusted localhost route. Both arms first receive the
published composed ERP bounds. Both then remove the same query counter before
timing: query-count output is deliberately zero, not evidence of skipped work.
Outputs and readback are independently poisoned before execution, each row has
its production completion marker, and validation scopes are collected on failure
as well as success. Diagnostic device is destroyed in finally.

5052 actual captured reflected root queries PASS, root-bit differences0/errors[].
Matched alternating AB/BA GPU timestamps, four warmup +16 measured batches of
eight dispatches: reference1.835008ms, candidate1.814528ms per dispatch, about
1.12%/0.02048ms. This compacted query dispatch excludes normals, other objects,
full Expand scheduling, Solar lighting and the rest of the scene. It is not a
20ms Specular-group improvement or an FPS result; compiler CSE may already remove
most duplication. No broader host integration is justified by this tiny result.

Evidence in docs/evidence/planet-regression-isolation-2026-10-30:
parent-height-reuse-v1-report.json, -rows.json and .jpg. Inputs retain the saved
actual-specular-tile5-frame22.airray.gz packet, exact SHA-addressed staged sources,
captured uniforms/relief/rays/pixel IDs. This scope does not establish v4 moving
camera/artistic parity or a general floating-point error bound.

Next action is actual individual-stage Specular profiling in the current03116
game cohort, not another small dataflow variation. New existing-tab run uses
gpuStagePerf=specular; readiness and a bounded burst are still pending.
