# Rounded Geography And Parent Support

## Scope

This continues the rounded point-source layer; the preceding goal continuation
made concrete source/GPU-evidence progress. This checkpoint supplies the other
height branch: rounded geographic mapping and parent1 coarse/fine sampling.
It is tools-only, not a runtime activation, field-clearance or FPS improvement.

tools/relief-geographic-ops.mjs models normalize through rounded dot/sqrt/divide.
Its interior asin envelope includes the inherited atan2/sqrt expression plus
the absolute-error alternative in the dated
[WGSL accuracy contract](https://www.w3.org/TR/2026/CRD-WGSL-20260825/#floating-point-accuracy).
The construction uses the existing validated real-angle series, not host asin
as an exact oracle. Unsupported axes, pole endpoints and arithmetic domains
fail closed. Selected host-transcendental comparisons are regression tests only.

tools/relief-geography-envelope.mjs follows globalReliefDirection and
globalReliefLatLon: normalize camera-to-body up, form render-relative body
position, normalize again, clamp Y, asin/atan2, then degrees. The conversion
constant is enclosed before F32 multiplication. Longitude currently requires
positive Z and a normal one-sign X interval. This is an explicit admitted
domain, not a claim that the whole planet or every shader execution is covered.

tools/relief-parent-sample-envelope.mjs consumes an owned admitted parent1
snapshot. It propagates rounded coarse longitude wrapping, latitude grid
mapping, periodic posting neighborhoods, fine wrap/coordinate/edge weights,
cell conversion, bilinear interpolation and final coarse/fine mix. Quotient
floor alternatives are enumerated rather than selecting a nearest wrap cell.
Hierarchical source work is bounded; exhaustion retains global source extrema.
Polar reconstruction and negative-subnormal coarse-floor uncertainty remain
unresolved, not clamped into ordinary interior sampling. Parent2 is not admitted.
Source rectangles may represent periodic equivalent supports, not unique world
geometry. All mapping/portable/field/rejection/performance flags remain false.

The operation models cover their stated inherited trees/partial contractions,
NOT arbitrary compiler reassociation. No prior F64-clear flag is promoted.
Correlated radial altitude remains a separate required input to future field
clearance and must not be replaced by an uncorrelated broad position box.

## Actual CPU Replay

tools/probe-relief-geographic-support.mjs consumed the pinned position-envelope
report, complete field and scene uniform bytes. All rows are retained. The
capture uses version3/parent1 with a fine source and actor point source; camera
source/v4 parity is not inferred from this fixture.

| Rounded Geographic And Parent Support | Point Boxes | Whole Leaf Boxes |
| --- | ---: | ---: |
| Total | 5334 | 1136 |
| Supported operation trees | 5334 | 1128 |
| Unresolved angular domains | 0 | 8 |
| Maximum latitude width | 0.021984100341796875deg | 1.574930191040039deg |
| Maximum longitude width | 0.0017750263214111328deg | 1.3489137887954712deg |
| Maximum parent height width | 27.722625732421875m | 613.3127746582031m |

These widths include source variation and mapping uncertainty, not just a
final arithmetic epsilon. They do not label rays clear or replace the separate
point-source20unresolved-leaf count. Different layers have different admitted
domains; final composition needs their intersection, not a convenient count.
No GPU process, browser or new hardware profile was launched for this replay.

## Verification And Evidence

Tests independently exercise signed unit/Pythagorean normalization, pi/6 and
asin allowance, actual body-frame reconstruction, selected nearest-operation
mapping, coarse/fine references, longitude wraps, blend belts and bounded-work
fallback. Axis/pole/floor/malformed cases explicitly remain unresolved or reject.
Retained checks pin source bytes and source modules, account for every row and
replay selected rows including every unresolved segment. Same-helper replay is
consistency evidence, not an independent proof of shader accuracy.

docs/evidence/relief-geographic-support-20261107/report.json.gz stores all rows.
Raw18976493B; SHA-256
b7012ddba54b6737b1aa439d5539bc59dcbff6f4a97fc862f798447798432197.
Source pins use LF-normalized UTF-8; prior source/report pins are unchanged.

```text
node tools/probe-relief-geographic-support.mjs FRESH_OUTPUT.json
node --test tests/relief-geographic-ops.test.mjs tests/relief-geographic-support.test.mjs tests/relief-geographic-support-readback.test.mjs
```

Ordinary pass assembly succeeds, not a GPU compilation or runtime check. The
previously documented34old specular audit-pin failures were not silently
refreshed. A reused Codex specialist authored primitive tests and independently
reviewed/tested mapping/source support; coordinator owns composition/replay and
integration. Cursor's paid-executor breaker was not retried.
The17new focused checks and112previous related regressions all pass:129total,
0fail/0skip. tests.log.gz retains the actual run; this is not a full-suite green
claim or live GPU acceptance.

Next observe actual canonical direction/lat-lon/parent values, then complete
rounded radial error and final field composition while preserving radial
correlation. A GPU hierarchy still requires exact root/image and ALL-pass cost
acceptance. No per-ray CPU diagnostic is installed in the game. Browser/native/
Metal image, scene FPS, production deployment and the full goal remain open.
