# Guarded primary-view terrain preparation

Status: OFF research. Original whole-goal performance, first-root, continuous
surface, physics and platform gates remain open. No ordinary game activation.

Later attribution: [GPU surface residuals](frustum-depth-residual-2026-11-16.md)
qualifies all113,473changed pixels within the existing5cm surface band for BOTH
depths. The1.0738m depth difference remains, partly reflecting scalar stopping
tolerance on grazing rays; it alone is not a1m mesh-height error. No ordinary,
continuous/first-root, full-image or cost acceptance is implied.

## Decisions From Retained Evidence

`tools/analyze-seeded-terrain-grazing.mjs` replays the previous full-primary
archive, without another GPU job. Rejecting cosine<.1 retains96.3% but still
allows2.25m depth difference. Cosine>=.5 retains only4.19% and still reaches
.140m. Simple angle rejection is therefore NOT promoted as an accuracy fix.
`docs/evidence/raster-seed-grazing-20261115.json` retains the full table.

Exact world-coordinate source memoization also does not solve preparation:
only2 cache hits in250000 queries,249998 actual source calls, same budget
failure. No approximate cache, cap increase or validation reduction was used.

## Shared Policy

`engine/world/terrain-frustum-error.mjs` snapshots the camera/basis and uses
the engine's doubled-FOV projection. A triangle can receive the1m offscreen
target only if ALL vertices are beyond ONE common frustum plane by more than
the plane-normal length times1m. Otherwise it retains the original5cm target.
The guard includes a behind-camera plane; near/side straddling triangles stay
fine. Shared red/green subdivision still maintains conformity. A source/view
key is attached; host ownership enforcement is still a separate requirement.

This is a finite-sample policy, NOT proof that all continuous surface points
stay within the guard. All existing referenceOnly/runtimeAdmitted/continuous
flags remain conservative. Offscreen1m samples must not be relabelled uniform
5cm, reused for physics, shadows or arbitrary new camera directions.

## CPU And GPU Evidence

`tools/terrain-frustum-preparation-probe.mjs` rebuilds the same authenticated
full-RHI packet/view as the earlier failed uniform preparation. Current policy
finishes99605 total source calls including20604 independent holdouts,6868
triangles/3487vertices in7rounds.6506 final triangles retain5cm;362 offscreen
triangles use1m. All13 training probes and3 holdouts remain; all original caps
(250000calls/32768triangles/8rounds) are unchanged. Maximum offscreen holdout
.546m is NOT a visible5cm error. Normalized holdout maximum .91493, zero above
local targets. Report: `docs/evidence/terrain-frustum-preparation-20261115.json`.

Actual D3D12 child27204 exits0 in23901.7252ms total process (not frame time),
no GPU errors. The same real-primary seed owner changes113473pixels, leaves
50367all-MRT-exact, preserves130 geometric reference hits with .5493mm maximum
raster depth error (prior2mm gate), normalp95 .61513degrees/max1.33922degrees
(prior5/15degree gates). Two extra changed pixels versus the previous mesh are
not a missing-coverage claim. Scalar depth maximum is now1.0737915m, still
unaccepted; no final lighting/imagery comparison or steady-state timing exists.

GPU archive `docs/evidence/raster-seed-frustum-20261115.zip`, SHA256
`eac5d1eaa6fab7228f4ba87b1e80a0fa9b6ab9317a124b44ce111d3787d6a081`.
The archive inherits byte-identical canonical/fallback/field/source from the
pinned prior terrain archive through explicit SHA256 references; newly changed
mesh, frame, output and report bytes are retained. Packing refuses mismatches.
Independent source review found no concrete policy bug; rotated-frame and
strict guard-boundary tests were added after its noted coverage gaps.

Reproduction: `tests/terrain-frustum-error.test.mjs` and
`tests/terrain-frustum-evidence.test.mjs`, plus existing terrain-owner evidence.
Next: host source/view publication, full-RHI lit image and cost, with scalar
secondary/atmosphere retained. This is not a reason to rerun cosine/cache probes.
