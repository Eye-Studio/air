# Parent Geographic Coordinate Enclosures

## Frozen Protocol

Enclose the existing globalReliefDirection, globalReliefLatLon and ERP prefix
of globalReliefCoarseHeight. Use actual F32 UBO and ray values, rounded normalize,
degrees, wrap, x and rawY calculations; include every bilinear texel neighbor.

The first model admits nonpolar, positive direction.z domains with normal
fixed-sign direction.x/y; unsupported quadrants, poles or longitude wraps stay
unknown, never empty/miss. This restriction is not final planetary coverage.
asin must cover the worse of absolute6.81e-5rad error and inherited
atan2(x,sqrt(1-x*x)) behavior; not just host Math.asin or one ULP. Never clip
expanded angle bounds to mathematical angle limits to force tighter rectangles.
Source: https://www.w3.org/TR/2026/CRD-WGSL-20261106/#floating-point-accuracy .
normalize accuracy is inherited from x/length(x), and degrees from its multiply.

GPU qualification retains exact FrameUniforms, four getters, direction and
latlon functions. The coarse function's coordinate prefix is copied verbatim
except function name/result type and exposed x/rawY return; no height sampling
is executed. Only the actual64B header is bound at globalRelief binding18.
273actual rays x9spans x5times include275km/fullrange, with separate north/east,
north/west and south/east controls plus unsupported pole/negative-z controls.
All fixture bytes, shader, dependencies, outputs and diagnostics are retained.

This is a coordinate candidate only: parent/fine heights, polar interpolation,
composition, completed visibility, GPU traversal, public FPS and production
integration are NOT accepted by this probe. No application/default changes.

## Result

CPU module engine/world/parent-ray-coordinate-envelope.mjs is frozen for this
probe. It encloses the inherited asin expression and absolute-error branch as
a union, then adds conservative endpoint-span error rather than assuming endpoint
correlation. rawY remains distinct from clampedY; texels include the next bilinear
neighbor. Dimensions2..4320 by2..2160 and dense F32 camera/ray values are checked.

RTX3060Ti/Dawn D3D12 owner20452 terminated0 after634.227ms.2462contexts x5times
produced12310records:9415bounded samples enclosed,2895unknown samples NOT counted
as enclosure successes. The unknowns are577real contexts plus two unsupported
toys; some broad whole-range contexts require subdivision/fallback, not pruning.
Nine owned buffers destroyed, no GPU errors. Separate supported controls witness
north/east, north/west and south/east geographic signs and valid ERP coordinates.
Offline acceptance also explicitly requires these three controls to remain
bounded; this extra assertion followed independent review, after execution.
Unsupported toy coordinates validate rejection policy, not their own numerical
enclosure. GPU outputs expose lat/lon/x/rawY only: clampedY and texel neighbors
are checked by CPU clamping of GPU rawY, not separately read back from WGSL.

Archive docs/evidence/parent-coordinate-20261111 is526400compressed bytes,
SHA256 e6b7ce81c1f892f68cb3b861f94d372f732fad872f3e059a33dc1c4a2aa2826e.
It captures the entire probe source/driver/model dependencies, original496B UBO,
64B header and all raw inputs/outputs. The separate actual-ray archive(a1f9e060)
supplies authenticated records/full field/source; no embedded parents here.
The verifier reconstructs complete contexts/cohorts, every input/header/UBO byte
and whole expected shader. Negative tests reject changed coordinates, header,
source inputs, bounds, call path and allzero supported-control outputs.
Reproduce without another GPU execution:
`node --test tests/parent-ray-coordinate-envelope.test.mjs tests/parent-coordinate-evidence.test.mjs`.

These samples do not prove every compiler transformation or continuous-domain
geographic coverage. The positive-Z/nonpolar restriction remains explicit.
Parent/coarse/fine height interpolation and rounded final composition still need
connection before GPU hierarchy traversal and full-frame cost acceptance.
