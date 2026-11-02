# Cube Interpolation LOD / First Live Installed Cover

## Method

Old LOD treated total microquad height variation as positional error, refining
even a slope already represented by its sampled triangles. The new independent
bound is selected only when smaller; pixel, leaf, grid and memory limits stay.

`polynomial-relief-source.mjs::queryAffineResidual` partitions ALL source/fade
knots, subtracts ONE affine geographic plane from each Bernstein fragment and
bounds residual coefficients. Source numeric/snap and coordinate cancellation
reserves are included. This is not a fitted sampled-only maximum.

`cube-height-interpolation-error.mjs` covers any source-sampled triangle inside
one cube microquad, including conforming edge/centre fans. A uniform residual
epsilon contributes2epsilon to barycentric height error. With raw cube norm r
and horizontal norm rho bounded below, longitude Hessian <=1/rho^2 and latitude
<=1/r^2+1/(r*rho); affine predictor slopes multiply those chart remainders.
Normalization second derivative <=6/r^2 supplies spherical curvature. Separate
height/normal covariance <=heightRange*triangleDiameter/r is not omitted.
Longitude MUST be continuously unwrapped, not principal atan2 across the seam.
F64/libm reserves remain heuristic: arithmeticCertified:false, not GPU proof.

`geographic-sector-height-bounds.mjs::queryGridPositionError` checks ALL cells^2
microquads. Any unsupported chart/partition returns null improvement and the
complete old variation, never a partial bound. Polar-axis charts reject. The
same owned immutable field supplies bounds and actual vertices.

## Selection

Provider interpolationError defaults false; old query/range/sampleHeight and
default plan results remain unchanged. Worker cache identity includes the new
capability. Browser facade permits it only in primaryOnly mode. Final private
QA requires loopback Earth, framePerf=1, planetPrimary=1 AND planetInterpolation=1.
It does not silently change ordinary/public/native rendering or old GPU fixtures.

## Evidence

Godel reviewed the derivation and authored9 tests with235620 direct barycentric
samples: six faces/seams, both diagonals/fans/skinny triangles, steep slopes,
nonsmooth residuals, curvature/covariance and near-polar cells through level30.
Principal-longitude negative control exceeds the bound by1000x; the contract
now explicitly requires unwrapped longitude. Null input rejection was repaired.
Coordinator tests cover canonical parent/point/fade residuals and actual cube
triangles, including the date line and unsupported-chart fallback.

Authentic32168675source, .75pixel/512leaf/cells16 unchanged: orbital0/0 now plans
435leaves at maximum0.7085163785pixel (previous489). Everest STILL fails512.
Observed CPU4.654s/20.683s includes baseline work, is unpaired and does NOT prove
preparation speedup. Raw report retains exact source hashes and limits.

Actual Chrome3tab1570324723/HTTPS4173 live Earth: handheld ball views continued
superseding work, then visible Free view control stabilized view145/source1/
plans5. It INSTALLED357chunks; GPU planet-mesh-seed timestamps appeared afterward,
proving admitted draw commands, not merely CPU readiness. Dark/night image and
HDR/geometry oracle acceptance remain OPEN. Query capacity truncates per-chunk
timing: reported0.20ms is NOT total357-pass cost. Approximately1s RAF and ongoing
optional compilation also preclude a controlled FPS comparison.

The live probe preceded final isolation behind planetInterpolation=1: its older
staged facade enabled the SAME policy automatically for primary-only QA. Final
opt-in source is tested, not separately rerun. Raw AX/status crop/stage hashes
and CPU report: `docs/evidence/cube-interpolation-lod-2026-11-03/`.
Existing tab returned to QA menu; no new server/tab/assets/native app/deploy.
Full3764tests:3732PASS/32skip/0fail in45.153seconds with existing Naga enabled.

```text
node --test tests/cube-height-interpolation-error.test.mjs tests/geographic-interpolation-error.test.mjs
node tools/check-geographic-screen-plan.mjs ../single-point-cohorts-main <new-report.json> --interpolation
npm test
```

## Next

Batch bodySplit draws into ONE render pass per view: their camera/body high-low
uniform is identical because bodySplit ignores mesh anchor. Separate per-eye
uniform slots must survive until submit. This removes per-chunk overhead and
timing truncation. Then qualify bounded current-view reuse for handheld motion,
not arbitrary angular/position tolerances. Finish live geometry/mono/stereo/image/
HDR and matched whole-frame gates before promotion. Everest budget, noninteger
radius, GPU source precision, native parity and original goal remain open.
