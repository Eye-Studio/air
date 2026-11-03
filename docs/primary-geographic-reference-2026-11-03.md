# Independent Geographic Reference For Primary Depth

## Question And Result

The same-encoder comparison at efbb04015 found a9.57cm maximum difference
between accelerated and old canonical primary depths. Difference from that
baseline is not itself error against the intended surface.

Reused the TWO saved worst-depth GPU witnesses, without new GPU work:
docs/evidence/primary-point-pair-2026-11-03/{accelerated,moved-500m}.json.
Verified the actual permanent Copernicus source:
terrain/16/2880/1072,513x513,float32-le,EGM2008,1052676bytes,
SHA256 c1b04e59d94e415522aac4d77ca150934c57545964c1cb0ffbe1d1d1d8a5c3b1.
Source elevations span338.57464599609375..366.58941650390625m.

| Datum height / pixel | f64 reference distance, m | Accelerated error, m | Old canonical error, m |
| --- | ---: | ---: | ---: |
| 1500m /786,7 | 2159.1833980294296 | +.000195720570445701 | -.0955074044295543 |
| 500m /8,554 | 181.26796904902795 | +.0000058044876709573 | -.0584658751998290 |

Accelerated field residuals are approximately-.000102636m and-.000004957m.
Old canonical residuals are+.050081957m and+.049927565m.
The old implementation explicitly stops at field tolerance
max(.05,abs(t)*1e-6) in shaders/webgpu/global-relief.js.
These results are consistent with that stop rule; at an oblique angle a5cm
FIELD residual can exceed5cm in ray DISTANCE. There is no basis here to make
the more accurate sampled result imitate that old early termination.

This is accuracy against the intended spherical geographic model at TWO
witnesses, not certified error of every GPU ray or its exact packed field.

## Independent Model

tools/reference/geographic-point-root.mjs reads exact source f32 values with
explicit little-endian byte offsets, then calculates independently in f64.
It imports no engine or shader sampler/refinement/qualification helpers.
The model uses a sphere of captured radius6371000m and bilinear source heights
as radial offsets. It is not a WGS84 ellipsoid/geoid navigation solution.

F(t)=length(origin+t*direction)-radius-H(latitude,longitude).
Camera origin comes from the commanded GPS22.96/.05 and captured datum height.
Ray reconstruction uses captured f32 camera coefficients/FOV/coverage phase,
with f64 normalization and tan. This is not a GPU libm/FMA emulation.

Before bisection, the reference checks the entire [0,end] prefix:
- Strict pure point core throughout, no ERP/point blend or edge clamping.
  Longitude is monotone on the admitted unwrap; latitude extrema include the
  interior zero of the analytic linear derivative numerator.
- No horizontal singularity or ambiguous longitude travel.
- Positive start and negative endpoint.
- Strictly decreasing field from an analytic sufficient derivative bound.
  Source angular gradient includes EVERY neighboring sample and the cosine of
  the resource's maximum absolute latitude. With K=length(origin cross direction),
  bound height derivative by K/rmin^2 times that angular gradient.
  Radial derivative is monotone, so its endpoint bounds the whole prefix.

Actual upper field-derivative bounds are-.2271915961 and-.6741739328.
Whole-prefix grid ranges remain well inside the pure32-cell margin.
Thus the continuous reference's admitted prefix has a unique first crossing,
not merely a convenient local sign-changing bracket. Bisection terminated on
f64 representable stagnation in52/53iterations, residual magnitude~1e-9m.

The checks use f64 with explicit conservative numerical margins, NOT
outward-rounded interval arithmetic or a formal WGSL-f32 certificate.

## Reproduction And Tests

tools/analyze-primary-geographic-reference.mjs checks source SHA and bounded
file sizes before loading; requires complete positive seed and after-clear
UNKNOWN GPU witnesses, matching mono dimensions and explicit commanded GPS.
CLI accepts at most16captures. It reports the source-binding limitation:
GPU packet/header/sample bytes were NOT read back in the saved capture.
The ordinary scene UI identified the permanent source; that is not an
independent hash witness for the actual GPU allocation.

Run from this candidate with the existing permanent source receipt:

```text
node tools/analyze-primary-geographic-reference.mjs
  --source-receipt <permanent-point-root>/regions/16/2880/1072.json
  --capture docs/evidence/primary-point-pair-2026-11-03/accelerated.json
  --capture docs/evidence/primary-point-pair-2026-11-03/moved-500m.json
  --latitude 22.96 --longitude 0.05
```

The displayed line breaks are for readability; supply one command.
Retained output: docs/evidence/primary-geographic-reference-2026-11-03/report.json.
Source binary stays in permanent assets; no duplicate download/cook/cache copy.

Feynman implemented only the reference helper and13tests; coordinator implemented
the capture/source CLI and3tests. Independent bounded review found no actionable
findings. Tests include antimeridian, an interior latitude bulge that leaves
core despite valid endpoints, derivative uncertainty, inside starts, source
endian/offset/limits, corruption and missing GPU witnesses.
Focused16PASS; full3002total/2994PASS/8skip/0fail51.362s, explicit Naga.
AssemblyPASS/nativecheckPASS.38s/52warnings. No renderer/shader/platform code
changed, so no production bundle rebuild or new GPU run was needed.

## Decision And Remaining Scope

The previously measured difference is not evidence of a9.6cm regression by
the accelerator: at the saved worst witnesses it is substantially closer to
this independently evaluated intended surface than the old root.
Do NOT repeat those GPU captures or force bit-equality to the old tolerance.

Default/public enablement is still NOT accepted. Missing gates include actual
GPU ray/packet binding, machine-rounded/full-ray correctness, all pixels/AA
phases/grazing/blends/rebases, final HDR/optics, useful whole-frame cost, native
runtime, and the rest of the original world/game/water/LOD/framegen objective.
No main merge or public game deployment; full goal remains ACTIVE.
