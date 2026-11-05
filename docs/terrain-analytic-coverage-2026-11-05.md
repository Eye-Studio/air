# Analytic Coverage Geometry Gate

## Result And Scope

Actual RTX3060Ti/Vulkan617.42: real8x8-cell crop,32x24 pixels, four controls,
geometric nearest-set gate PASS. Zero holes/failures, maximum distance error
4.802162e-6m and normal-vector error1.146919e-7,96exact shared-edge ties across
3072pixels, exact restored words. Existing1e-4m/2e-4normal allowances unchanged.
This is NOT canonical F32 DDA ownership, global visibility, material/G-buffer
integration, stereo, native game parity or a performance fix. No game default
or deployed renderer changed and no timing trial was performed.

## Distinct Method

`shaders/webgpu/terrain-analytic-coverage.mjs` expands each source triangle into
a one-pixel-padded screen bounding quad. Vertex-stage read-only storage contains
three original vec4 positions per triangle; six vertices/one instance generate
the quad. Fragment code reconstructs the projection's pixel ray, checks actual
triangle membership and writes geometric fragment depth plus winding normal/t.
It uses the EXACT canonical scalar terrainIntersectTriangle supplied from the
assembled ray source, not a copied formula or newly tuned barycentric epsilon.
The fixture extracts that pure function; future actual host assembly must supply
the same factory-produced source. It does not query or omit global roots.

The test-only `indexed-terrain-probe` adds explicit analytic_coverage=false by
default. Old indexed ABI/draw/depth remain unchanged. New mode uses one vertex
storage buffer, per-mesh hardware viewport, and stable-first Less depth comparison.
Near/far/camera-plane crossings and singular/rank-deficient matrices reject
BEFORE GPU creation; no clipping solution is claimed. Position/matrix inputs
are camera-relative. Positive finite validity predicates reject undefined rays,
normals, distances and depth. No optional GPU features are required.

## Oracle Correction, Not Threshold Relaxation

Earlier single-winner F64 oracle rejected a normal at pixel15,12. Independent
review established that triangles70/71 meet the ideal ray at EXACTLY the same
20.089439344040866m distance. It arbitrarily picked70 by iteration order; GPU
normal matches71 within7.25e-8. Earlier inference that this proved snapped
coverage was unjustified. That original strict rejection is STILL tested.

`tools/terrain-triangle-oracle.mjs` now uses exact dyadic BigInt signs and ratio
comparisons for the supplied IEEE754 coordinates/ray. It returns ALL exactly
nearest closed-triangle hits, without epsilon-expanded membership. A one-
subnormal move off an edge selects only the appropriate triangle. Approximate
normal/distance outputs are evaluated only after exact selection. Inputs are
bounded/copied, with no mutable identity cache. It is a diagnostic oracle,
not a runtime physics/graphics algorithm or canonical GPU F32 arithmetic model.

An initial analytic implementation using strict vector membership left FIVE
real holes. Changing equal-depth comparison from LessEqual to Less did not cure
them or the original single-winner rejection. Replacing that duplicated test
with the existing scalar canonical function removed holes. Both failed reports
remain retained; no unchanged cost retime or post-hoc tolerance expansion.

## Evidence And Controls

`tools/terrain-analytic-fixture.mjs` uses the same real cropped source and
original independent ray setup. Analyzer is fixture-specific (fixed camera/FOV,
one mesh), NOT a general plan validator. Four variants are reference, reversed
winding, raised1m and exact restored reference. Tests rehash poisoned normal,
distance, missing-hit and NaN words while ALSO poisoning restored output, so
restore mismatch cannot mask missing validation. Inert raised and omitted/source-
mismatched controls fail separately. Independent review found/fixed that masking
bug. Geometric PASS explicitly retains canonicalF32OwnershipAccepted=false.

Raw inputs/readbacks live as terrain-analytic-*.json.gz in docs/evidence:
original strict plan/report; first-depth policy report; canonical plan/report.
Current canonical plan SHA256:
495d2f5c9245d107466fbf7e5e0ca73fffa3eac412558df6b77666d704454a54.
Report SHA256:
78bc8bf03d9a4f825de648e0e89bb7ae731cff1729ff5b4b85a11135bb30dece.
`terrain-analytic-analysis-20261105.json` binds current source/probe/plan/report
hashes and observed results. Earlier pre-Less executable was not retained/hashed;
its report alone must not be presented as a source-bound binary benchmark.

Actual old indexed-mode rerun with the updated executable produced the ENTIRE
original aligned report byte-exact, SHA256
6e84aae4a0cbd7727d6bae9d8672a04b1db2399865aa84a2c3f2ea69ffb2a9ea;
0holes/256negative-control holes/8.50172e-8 depth error. This preserves prior
orthographic scope, not general backward-compatible game rendering.

Native14unit tests and offline probe build PASS. Focused31Node tests including
actual Naga PASS; full Node3619PASS24skip0fail (216.0645s). Final post-review
control/oracle tests20PASS after control hardening; the full run preceded that
test-only hardening. No new ordinary app build is claimed.

One bounded Codex worker implemented the probe/independent dyadic oracle and
reviewed the coordinator's shader/analyzer. Coordinator reviewed, fixed and ran
all GPU/control/build gates. No paid Cursor retry; worker closed when finished.
Next requires canonical F32 tie/normal policy, mesh integration, bodyDistance/
global/object competition, moving/near/stereo views and total frame cost.
