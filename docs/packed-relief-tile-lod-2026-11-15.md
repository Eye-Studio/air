# Bounded Sample-Error Tile LOD

`engine/world/packed-relief-tile-lod.mjs` provides OFF CPU preparation with
dyadic whole-tile refinement. Defaults:8initial/128maximum segments per axis,
5cm sampled-field target and250000total source calls. Counts include failed
partial attempts. Work exhaustion returns `budget-exhausted`, null tile and
measured levels; it never publishes a coarse mesh as though the target passed.
Sampler errors/nonconvergence remain explicit errors, not budget results.

Every level samples triangle centroids and three edge midpoints. A synthetic
angular profile is zero at vertices/centroids but one metre at edge midpoints;
the regression shows centroid-only sampling falsely looks sufficient while
the LOD helper refuses that level. Four samples still do NOT certify every
interior point, roots, normal error, shadows, contacts or screen-space error.
`sampled-target-met` is deliberately not called runtime acceptance.

The source/frame/domain are snapshotted across levels. Shared stencil constants
avoid per-triangle stencil allocation. No callback can change the owned frame.
All outer results retain referenceOnly=true and runtimeAdmitted/gpuCertified/
interiorErrorCertified=false. No browser/native renderer is registered.

## Actual Retained v4 CPU Result

Same approximately1km Rocket tile and immutable packet as the preceding tile
stage, without changing target, domains, data or caps during the run:

| Segments | Triangles | Max sampled residual m | Calls |
| --- | ---: | ---: | ---: |
| 8 | 128 | .678151489 | 676 |
| 16 | 512 | .628204435 | 2628 |
| 32 | 2048 | .460607591 | 10372 |
| 64 | 8192 | .266502493 | 41220 |
| 128 | 32768 | .136595599 | 164356 |

219252total calls, status budget-exhausted/segments, tile=null.5cm was NOT
achieved. One initial CPU wall observation619.595ms includes surface snapshot
construction and all levels; it is not a per-frame/GPU/FPS measurement, and
this work must not be placed in a frame loop. No GPU job or app activation ran.
This rejects uniform refinement as the sole solution for this detailed near
tile under the declared limits. Do not raise caps or waive the target to rescue
it. Next needs local error-driven refinement with conforming shared edges and
separate continuous-error/coverage qualification; adjacent LOD seam ownership
is not implemented here.

Thirty-five focused tile/surface/packet/adapter/public-doc tests pass, including
explicit sample exhaustion, segment exhaustion, source failure and edge-alias
controls. Reproduce: `node --test tests/packed-relief-tile-lod.test.mjs`.
The real test reuses existing hashed composed-control/atmosphere-query archives.
