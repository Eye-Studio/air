# Real Terrain Primary Integration

Executed the current full Rocket RHI with AIR_TERRAIN_PRIMARY_RHI=1, current
root sources, trusted localhost4173 point-data origin and Dawn D3D12 on RTX3060Ti.
The runner uses existing fixture.scene.terrainPatch, geographic ERP UVs, selected
BMNG August16384 atlas and the RHI-owned primary upload/per-view API.
66049vertices/131072triangles; same resident patch/query source, not a floating
authored plane. Original scalar terrain is deliberately still present.

Owner25696 exited0, deadlineExpired=false, elapsed225226ms. Full-frame measured
cohort28samples: GPU median8.257536ms/p958.781824ms; CPU encode median1.5013ms.
This is one offscreen authored512x320 profile, NOT ordinary browser3FPS acceptance
or an A/B speed gain. Most process time is preparation/compilation, not frame cost.

## Rejected Visual Acceptance

Inspected rigid-on.png: overlapping terrain presentations produce mottled surface
interference. GPU execution success does NOT qualify the image. The run also lacks
a dedicated terrain-on/off visibility control; its rigid omission compares Rocket
visibility, not terrain participation. qualification.json explicitly records
visualAccepted=false and performanceAccepted=false. Do not deploy as a terrain fix.

Next boundary: single surface authority with local/distant coverage preserved,
plus consistent Sun/reflection queries. Do not merely hide the old globe, erase
fallback outside the patch or relabel double-rendering as acceleration.

Archive docs/evidence/rocket-terrain-primary-20261113/gpu.zip retains owner,
logs, actual sources, input terrain data, final images and raw timing receipts.
Post-run runner-only safeguards reject mixed experiments/unsupported source roots
and guarantee snapshot discard/frame abort even if diagnostic writing fails.
No shader change or repeated unchanged GPU run was used for these safeguards.
