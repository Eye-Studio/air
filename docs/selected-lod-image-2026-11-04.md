# LOD Normal Quality And Actual Canonical False Misses

## Implementation

`shaders/webgpu/fine-relief-lod-render.mjs` adds the canonical single-v1 finite
difference normal policy to the experimental tracer. Epsilon retains exact
operation order R*(pi/grid), support/fade, pole basis and positive field-gradient
sign. It validates config and four field samples. No ordinary normal changed.

`tools/stage-fine-relief-lod-image-qa.mjs` creates private direct-diffuse image
diagnostics from actual verified Alpine ETOPO data. Separate GPU programs:
canonical geometry/normals; selected geometry/normals; canonical normals on
selected GPU hits. Source passes do not fuse both tracers behind a boolean.
The first fused draft failed bind-group validation and poison checks; no image
was accepted from it. Final split programs execute without GPU errors.

Unsupported selected pixels are composed from the already rendered canonical
image in the QA harness ONLY, not a production fallback implementation.
`tests/helpers/relief-lod-image-metrics.mjs` rejects invalid/poisoned/unfinished
records and measures union-of-fine-support RGB RMSE/max and angular P95, plus
whole-image hit-mask differences and minimum90% selected ROI coverage. All-
fallback images cannot pass. This prevents global/background dilution and
canonical fallback from disguising failure. Completion and quality acceptance
are separate UI states. Twelve independent synthetic CPU metric tests pass.

## Actual Image Result

Final existing Chrome tab, trusted HTTPS4173 private fixture
fine-lod-image-bound-20261104: seven480x270 frames, three images per frame,
all outputs poisoned/read back and validated. Five moving front views at
1.9--2.1Mm plus L0/L1 limb controls at10Mm. The first two front frames useL0;
the next three hard-switch toL1. This is NOT continuous morphing, reprojection,
full game HDR/specular/exposure/AA or frame-time acceptance.

Preset gates: ROI linear RGB RMSE<=.015, P95 normal angle<=5degrees,
ROI max RGB<=.15, zero hit-mask differences, selected ROI coverage>=.90.
Source-preserved normal policy passes ALL five front views at100% selected
coverage/zero fallback. L1 RMSE .000418--.000469, P95 .0829--.0885degrees,
maxRGB .01184--.01686. Selected-geometry normal policy FAILS the threeL1 views
(maxRGB .16546--.17889). Geometry error below a pixel does not justify dropping
normal detail. Canvases were actually inspected in the browser.

Both policies FAIL limb gates: L0 differs26mask pixels andL1 differs70. L0 is
the no-decimation control, so this is not attributable only to LOD geometry.
The full policy remains unaccepted; do not raise thresholds or label the red
quality result a success. The unregistered difference-of-residuals number is a
diagnostic only and does not certify temporal smoothness.

## Concrete Canonical Root Bug

`tools/relief-lod-limb-oracle.mjs` reproduces four actual L0 mismatch pixels
using the pinned QA source/FP32 world and two independent CPU ray-rounding
models. Both find physical field roots (969--1395 conservative F64 evaluations).
This is not a universal GPU error certificate. Tracked CPU evidence is linked
below, not used to declare every silhouette pixel correct.

The final GPU fixture instruments the CURRENT canonical root without changing
its steps: four old -1 misses each have193 field queries and the loop-exhausted
flag set. The SAME GPU field is positive at the selected approximate hit and
negative199--349m at referenceRoot+5km. Work exhaustion was incorrectly exposed
as miss even though the ray crosses the surface. This is a real observed old
failure, not proof that a new LOD must imitate the old hit mask.

Header-only experiment changes ONLY canonical packet word6 from2.14110279 to
1.86079514: the owned canonical-L0 trace bound with the existing1.0002 padding.
Height bytes, original shader and192-step budget stay unchanged. All four
actual GPU rays now hit in169/169/169/170queries. Field values at the fixed
reference positions remain identical. This is a bounded proof of direction,
not a production bound implementation, general root fix or FPS measurement.

## Verification And Next Action

26 focused tests pass; final normal/metric subset15pass/0skip in81.9944ms.
No new full suite, ordinary web build, native runtime or deployment performed;
all executable production source remains unchanged by this candidate.
Two independent agents audited selection/normal policy and implemented only
the scoped metric tests. Both closed; no paid Cursor retry.

Artifacts: `docs/evidence/selected-lod-image-gpu-20261104.json` and
`docs/evidence/selected-lod-limb-cpu-20261104.json`.
Reproduce image+GPU witness with the staging tool and a NEW absolute directory
under trusted HTTPS. The pinned CPU witness hash intentionally rejects changed
source bytes. Run the limb oracle with existing QA directory and NEW JSON path.

NEXT prioritize the lean shared canonical fine-field bound implementation in
`engine/terrain/fine-relief.mjs`, using actual local parent blend range and
correct rounded radial domain, not a hardcoded scalar or increased loop budget.
Verify all heights unchanged, global/fine/seam/point/dual cases, actual witness
roots/ordinary images/total cost and platform source contracts before promoting.
Existing canonical source uses whole-parent contrast in its blend slope; the
owned L0 bound uses local support contrast. Then resume source-preserving
normal policy, full-frustum selection and accepted-submission transition work.
Do not repeat unchanged image/root/sampler/prefix trials as new progress.

Full original goal remains active. No ordinary/public runtime promotion here.
