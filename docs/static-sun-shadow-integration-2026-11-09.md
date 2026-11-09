# Real Forest Sun Shadows

## Implementation

`rhi/static-sun-shadow-pass.mjs` owns a2048x2048 depth32float texture and64B
matrix. It borrows the SAME packed32B vertices and uint32 indices uploaded to
`rhi/rigid-pro-pass.mjs`; all ground and forest triangles are drawn, without
collision-box/proxy substitutes. One map serves every camera view in a frame.
`engine/render/static-sun-shadow-frame.mjs` fits the union of receiver and caster
bounds in forest-local metres, with world Sun projected into authored axes.

`engine/render/static-sun-shadow-receiver.mjs` supplies a144B explicit receiver:
local-to-shadow matrix, input-to-local matrix, enabled flag and metre bias.
It subtracts F64 anchors BEFORE local offsets/F32 packing. Camera-relative rigid
positions and normalized ellipsoid fog positions use the same WGSL lookup.
`shaders/webgpu/static-sun-shadow.mjs` uses bounded manual2x2 bilinear PCF.
Out-of-coverage receivers remain lit; a disabled snapshot never reads old depth.
PCF is filtering, NOT a physical finite-Sun penumbra estimator.

The first actual GPU draw exposed ground-only self-shadowing: roughly36% of
receivers had fractional occlusion with no trees. A small raster depth bias
plus slope scale1 covers neighbouring PCF texel depth slopes; the metre receiver
bias stays.02. The revised control is lit to F32 rounding precision everywhere.
Do not replace this with large global metre offsets or whole-image darkening.

`createRigidProSurfaceWGSL({staticSunShadows:true})` masks direct solar radiance
only. `createLocalFogLightingWGSL({staticSunShadows:true})` masks the incident
solar source at each of eight existing scattering midpoints; its approximate
sky boundary source is unchanged. Default WGSL output remains unchanged.
Ground and vegetation render through the same rigid path and terrain triangle
field. `env/browser/forest-world.mjs` prepares this capability; browser RHI
enables it only for the forest. Other scenes do not compile this variant/map.

Owner begin/encode/submit/discard/dispose enforce encoder ownership. A failed
encode may reserve the uniform before returning a snapshot: abort/dispose must
therefore discard the owner unconditionally, not rely on snapshot existence.
No-pending discard is harmless; a different pending encoder still rejects.
Pass.end executes through finally. Scene shutdown drains preparation and queue
work before destroying borrowed mesh buffers. Submission does not CPU-wait
before allowing the next frame's ordered queue writes.

## Reproducible Evidence

Run `node tools/static-sun-shadow-gpu.mjs <absolute-Dawn-module> <new-output-dir>`.
Immutable receipt: `docs/evidence/static-sun-shadow-20261109/` contains executed
source snapshots, compressed real mesh geometry, points, CPU triangle witnesses,
all GPU outputs/images and raw timestamps. Offline tests authenticate every
artifact, recompute triangle intersections and image controls.

Actual D3D12/NVIDIA results at128x128 receiver-grid/image extent:

-16384ground-only receivers lit;2936blocked and10477fully lit with trees.
-66independent CPU triangle-ray witnesses:39clear,15dark, zero hard mismatches.
-Real rigid consumer11011RGB values change by>.001 with solar shadowing.
-Separate fog-only control keeps input surface HDR byte-identical and changes
  3004RGB values after fog. Maximum difference.0001220703125: dense forest fog
  already extinguishes most direct Sun. Do not call this strong visible shafts.
-Sun-off outputs are byte-identical with shadowing toggled, before and after
  fog: ambient/sky are not multiplied by the shadow map.
-GPU validation/uncaptured errors empty after cleanup.
-Eight raw map-only GPU timings retained; warm six-value upper median.720896ms
  (range.589824–1.376256ms). Earlier slope qualification measured.589824ms.
  These measure the depth-map pass, NOT total renderer FPS or a stable benchmark.
-Rigid/fog/depth pipeline creation together93.76ms in this run, not cold browser
  startup or whole-scene shader compilation.

## Open Gates

Integration checks: full bounded4-workerNode6034tests/5996pass/38skip/0fail,
281.4s. Webbuild177.9s; current localHTTPS4173 app.c08a05a9b3.js and
character.1cccbf29c6.js verified referenced by HTML; groundSVG200. Native offline
Cargo check passed16.1s (59existing warnings); it validates default WGSL through
Naga, not native activation of the new variants. Source assembly also passed.

Normal browser image, console and total-frame timing unavailable. The isolated
consumer image uses a white test material and black initial sky, not a visual
acceptance image for the game. Native uses the unchanged default fog/rigid
variants; native shadow host integration is NOT complete. Arbitrary raster
forest geometry is not yet inserted into ray/path secondary traversal, nor
does the raster astronaut receive this tree map. Full analytical surface sky
irradiance, finite-Sun softness, multiple scattering and fog-attenuated lens
ghosts remain separate requirements. No production deployment from this receipt.
