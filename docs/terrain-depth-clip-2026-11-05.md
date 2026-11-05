# Depth Clipping And Reverse-Z Gate

## Why This Was Required

Previous analytic-producer admission rejected an ENTIRE mesh if any vertex
crossed the camera/near/far plane. A camera standing inside a terrain patch is
a normal input, not an error. The optional clipped path now handles those
triangles. This is a prerequisite for ordinary integration, NOT its completion.

`terrain-clip-polygon.mjs` emits a bounded Sutherland-Hodgman vertex stage. It
clips homogeneous polygons against z>=0 and w-z>=0, then computes a padded screen
bbox. Flat original triangle positions remain unchanged; the existing fragment
still evaluates canonical scalar triangle membership and metric distance. No
interpolated substitute geometry or optional WebGPU feature. Default factory
emits exact previous WGSL; clipping is explicit clipDepth=true.

`rhi/pro-ray-projection.mjs` adds depthMode=reverse, including far=Infinity.
Near maps to1, far to0; positive float depth retains relative precision rather
than subtracting values near1. Camera rays/viewport conventions are unchanged.
The test-only native probe adds clip_depth/reverse_depth flags, appropriate
Greater/zero-clear depth state, and admits clipped input only with a matching
physical perspective matrix. Old defaults/strict admission remain unchanged.
Infinite far is a projection convention, NOT infinite vertex/metric precision.

## Independent Actual GPU Gate

RTX3060Ti/Vulkan617.42, five source/input-bound plans with opposite controls:

| Gate | Result |
| --- | ---: |
| Positive view pixels checked | 6912 |
| Expected visible hits | 4704 |
| Positive mismatches / outside-eye writes | 0 / 0 |
| Restore pairs | 3, word-exact |
| Local maximum distance error | 5.161163e-6m |
| Maximum normal-vector error | 1.108964e-7 |
| No-clipping negative-control errors | 768/768 |
| Forward-depth large-distance control errors | 752/768 |

Cases include a triangle with one vertex behind the camera but a visible front
portion; actual8x8-cell terrain under a roughly1.7m high/pitched camera; finite
far cut; right-eye subrectangle plus phase2 jitter; wholly behind-camera geometry;
near-clipped empty geometry; and opposite-winding layers at1000000/1001000m,
far layer deliberately drawn first. Reversed infinite depth selects the nearer
layer in every pixel. The conventional forward-depth result is an actual
negative control for THIS input, not a diagnosis of the current ray renderer.

Exact dyadic ray-triangle oracle now filters [minT,maxT) BEFORE selecting its
nearest set. A closer near-clipped layer cannot hide a farther visible layer.
Local allowances stay1e-4m/2e-4normal. Before GPU work, the1000km metric allowance
was separately declared as8Float32 ULPs (0.5m here); actual maximum0.189232m.
Normals and1000m layer separation independently reject the wrong surface. This
does not promise submillimetre metric words at1000km.

## Evidence And Verification

`tools/terrain-depth-clip-fixture.mjs`, `tests/terrain-depth-clip.test.mjs`, raw
plans/reports terrain-depth-clip-{plan,report}-{0..4}-20261105.json.gz and tracked
SHA pins. Tests reconstruct complete submitted plans, demand native inputSha256,
validate exact raw word hashes, poison hits AND restores together, poison expected
empty regions, and make each negative control inert independently. Ordinary
scene acceptance explicitly remains FALSE. New binary also reproduced all four
previous default primary-camera outputs and their input digest exactly.

Native18unit tests/offline build PASS; focused39Node inclNaga PASS; full Node
3648PASS24skip0fail205.579s. One Codex worker implemented clipping and reviewed
the coordinator's native/projection/fixture integration; no actionable final
findings. Worker closed, all build/test/GPU jobs terminal. No paid Cursor retry.

## Remaining Scope

Ordinary render-graph ownership, resident-mesh publication/caching, render-origin
versus camera-origin packing, competing world/object hits, raw bodyDistance,
materials, exact clip-boundary rounding, further grazing/degenerate views,
canonical F32 DDA ties, browser/Metal/VR and whole-frame performance remain OPEN.
No shader-count/startup/FPS or production-image improvement is claimed. No game,
server, browser, security, counter policy or driver change, and no deployment.
The full original goal remains ACTIVE. Nsight one-time admin consent is pending.
