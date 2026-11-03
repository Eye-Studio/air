# Primary hit grid: actual game numeric witnesses

Successor to66f2a1662. Numeric comparison, NOT rendering/physics admission.

## Implementation

`engine/render/primary-hit-stats.js` adds bodyDetail.sampleGrid only when the
optional albedo target is copied. Fixed row-major centres of at most16x16 cells,
at most256 witnesses. Every witness retains x/y, metric distance, raw flag,
signed f32 normal and linear f16 albedo. Misses and unknowns are included;
nonfinite components become null, never silently zero. Existing padded strides,
64MiB combined layout cap and aggregate statistics remain unchanged. No extra
GPU pass/copy: witnesses decode the existing one-shot mapped buffers.

`rhi/webgpu.js` records actual encoded primarySeed enabled/admitted/generation/
revision inside the submitted mono view metadata. Do not infer mode from the
checkbox at request time; the last submitted frame can precede its change.
Trace-selection metadata currently belongs to the opt-in primary path; gate
diagnostic-only per-frame allocations before any ordinary-default promotion.

`tools/compare-primary-hit-grids.mjs` checks target/source capability, selected
camera/body/FOV/basis and AA-phase uniform words, actual admitted/control mode,
fixed pixel identities and finite witnesses. It MEASURES distance/normal/albedo
and flag deltas; it does NOT apply a fabricated acceptance tolerance.

## Actual Browser Evidence

Existing Chrome3/tab1570324723/serverHTTPS4173/private primary-game-20261103.
Appdc1aaf7f57, character1a9d1ba752, workerb98aa7eba3; explicit primaryHitProbe1,
primaryMeshControlQA1, planetPrimary1, planetInterpolation1, framePerf1,
geoLat23/geoLon0/geoHeight4000/geoSun1 and transmissionCameraQA1. Geometry data
can be captured while canonical LIGHTING is still compiling: this proves only
GBuffer geometry/material execution, not lighting or final-image equivalence.

4km pair: ONserial79 versus OFF106, identical selected projection inputs and
AA sample0.258chunks/revision1 admitted in ON. All440492pixels are body hits,
unknown0 both.256witnesses: flags agree; max distance delta.771728515625m,
mean.150976181m; max normal-vector delta.0000931661; linear albedo delta.00048828125.
This is NONZERO root/distance disagreement. It is not source accuracy proof.
Do not compare this metric ray-depth delta directly against a.75pixel positional
LOD budget; those bounds are different quantities, especially for grazing rays.

Same scene/camera UI lowered to500m datum height (158.706m local collider
clearance).378chunks/revision2 admitted, OFFserial244/ON285, AA0.256witnesses
agree exactly in distance/normal/albedo/flags;255common body samples and one
other hit. Full-frame body counts differ437917 versus437915, unknown0 both.
Objects/physics were NOT frozen between these copies: neither all-pixel equality
nor the cause of the two-pixel class difference is established. Canonical local
terrain competition is preserved; this close view does NOT independently
qualify global-body root accuracy outside that local footprint.

Raw four captures, deterministic comparison JSON, stage hashes, near image/AX:
`docs/evidence/primary-hit-grid-2026-11-03/`. No matching appdc1 errors seen in
captured console query. Existing tab returned menu, lastUIheight500/seedON.
No new server/tab/window/native start, source acquisition, WGSL/default/deploy.

## Source Identity Limit And Next

IMPORTANT: tools/planet-mesh-seed-fixture.mjs loads authored Everest27.9881/
86.925 point tile16/4270/992 and packet32168675... . It is NOT the current game
23/0 actor source (HUD terrain16/2880/1072). Do not use that fixture to assert
the captured game's field/root residual. Capturing the actual bound source is
required for a mathematical/GPU-field accuracy reference. Source capability
`full` and a generation label alone are not the full payload identity.

Next isolate current-source field/root residual OR capture byte-comparable
same-frame scene data; qualify bounded moving-view reuse separately. The cost
gate remains closed/positive, but numeric quality is not globally accepted.
No claim that.77m is necessarily mesh error versus canonical f32/solver error.

## Checks

Independent Codex Darwin added5CPU/VM tests for padding, fixed coordinates,
small targets,256cap, absent optional color and invalid/miss witnesses. Agent
closed. Existing25primary stats/readback/UI tests PASS; offline comparison3PASS
reject wrong mode/camera/jitter/missing grids and prevent null-as-zero. Full
pre-comparison3791/3759PASS32skip0fail45.810s with existing Naga enabled.
Full3794/3762PASS32skip0fail45.513s EXIT0 after comparison tests were added;
final target-shape/invalid-flag guard followed by focused comparison3PASS.

```text
node --test tests/primary-hit-grid-samples.test.mjs tests/primary-hit-grid-comparison.test.mjs
node tools/compare-primary-hit-grids.mjs docs/evidence/primary-hit-grid-2026-11-03/on-4000.json docs/evidence/primary-hit-grid-2026-11-03/off-4000.json <new-analysis.json>
```
