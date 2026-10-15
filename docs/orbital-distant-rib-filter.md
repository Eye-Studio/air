# Distant orbital ribs

## Diagnosis And Method

`orbitalTubeHoopGlow` formerly expanded a Gaussian stripe to sigma14m without
reducing peak radiance. Increasing pixel footprint increased integrated energy
and still left a hard width cap. At oblique views its distance-only footprint
missed the tangent-plane stretch. Native atan2 absolute error near zero was
also amplified by the planetary major radius when reconstructing local arc.

The shared intersection chunk now contains:
- `orbitalLocalArc`: small-angle atan polynomial in the local camera frame;
  native atan2 outside its bounded domain.
- `orbitalRibArcFootprint`: projected arc gradient after ray-cone/tangent-plane
  intersection, including grazing incidence; uses internal render resolution.
- `orbitalRibCoverage`: analytical box integral of fixed100m periodic stripes,
  width0.30m matching actual annular-beam axial thickness. Far subpixel stripes
  converge to their0.003 duty-cycle mean, not zero or a growing bright blob.

No distance cutoff, added ray samples, render passes, resources or uniform ABI.
Geometry, the existing near/far transition and reflected transport stay enabled.
This follows prefiltering over the pixel footprint, not post-only blur:
https://pbr-book.org/4ed/Textures_and_Materials/Texture_Sampling_and_Antialiasing

`cameraInsideOrbitalTube` additionally uses the CPU-double-rebased camera cross
section from `u.orbitalFrame.zw`. Old inside detection excluded the outer8percent
of the interior (10m at125m radius), classifying a standing camera as outside.
All three glass transmission/reflection policy callsites now use the real side
of the wall, without a planetary-scale subtraction or arbitrary92percent margin.

## Evidence And Limits

Independent Codex Chandrasekhar added `tests/orbital-rib-filter.test.mjs`:6PASS,
no skips. Executes actual scalar WGSL body with a limited JS conversion; oracle
enumerates stripe intersections, checks positivity/bounds/periodicity, integrated
brightness, complete-period average and broad-footprint limit. Not GPU evidence.

`native/tools/orbital-rib-filter-fixture.mjs` extracts production helper bodies.
96cases/384golden words PASS DX12 and Vulkan on RTX3060Ti/driver617.42. Includes
independent stripe-overlap oracle, stable local arc, ordinary/grazing footprint
and camera124.9m inside versus125.1m outside. Existing strict golden runner uses
0.5mm/0.0005 lane1 tolerance, exact Boolean lanes. `--peak-negative` changes the
normalization and FAILS; no tolerance widening. Artifacts selected
`.air-agents/rib-filter-{first,medium,final,negative}`. Generic probe labels mention
water, but no water code is used in this fixture.

Historical reflection projections retain their old hashes: only these explicit
helpers/old immutable glow body/medium classification are normalized. Old glow
body is `tests/fixtures/orbital-hoop-glow-before-filter.wgsl`, including comments.
18targeted tests, shader assembly, web build and monolithic Naga Cargo check pass.
No full-scene image/FPS/M4/native runtime acceptance: Browser3 is unavailable.
Ray cones are a footprint approximation, not propagated reflected/refracted ray
differentials; transport aliasing may remain. Actual nearby beam silhouette AA
and large-angle arc precision remain separate. Do not call every screenshot
artifact fixed solely from these helper tests, or publish as visually accepted.
