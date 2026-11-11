# Rocket Near-Ground Attribution

The reported ordinary browser Rocket/Earth ~3 FPS remains OPEN. This capture
does not reproduce that frame time and is not a performance-fix release.

## Executed Workload

Selected production renderer52cc1c2e5, RTX3060Ti/DawnD3D12, render512x320,
display1024x640. Camera is1.7m above the actual resident terrain at the authored
pad camera east/north, not1.7m above sea level. Its datum height is343.089056m;
the previous camera was65m above the same terrain. `withRocketNearGroundCamera`
moves only camera inputs before real camera residency. The actor field remains
terrain/16/2880/1072 and the camera field is2880/1071; actual schema4/64frame
words and point-pair-v3-v4 source, ordinary shadows3/Smart/auto-exposure request.
No query-graph candidate, approximate geometry, iteration cap or disabled
terrain/photo control was used. Actual Rocket rigid mesh and Earth textures
loaded; no astronaut, smoke, interactive world streaming or browser host/RAF.
Auto-exposure feedback is not run by this frozen host.

Owner5976 completed0/no deadline in299.726s, no GPU/texture diagnostics. Three
40frame views retain12warm +28measured samples each. GPU medians:

| View | Complete Frame | Primary Trace | Direct Transport | Atmosphere |
| --- | --- | --- | --- | --- |
| Down45deg | 6.225920ms | .655360ms | 1.441792ms | 3.080192ms |
| Horizon | 11.010048ms | 5.177344ms | 3.211264ms | 1.638400ms |
| Up45deg | 14.548992ms | .851968ms | 12.386304ms | .065536ms |

CPU submission median.9462/1.0650/1.0500ms excludes ordinary game/world work.
These are sequential frozen views, not an A/B speedup, user FPS or cold-cache
claim. All measured frames have zero new buffers/textures/image uploads.
Lossless horizon/sky images were inspected; the sky-only image still incurs
Direct transport. `ray-direct-transport-builder.js::directStagePrepare` calls
`getPrimarySkyColorFromProMiss`; `ray-sky.js` still evaluates camera-constant
Sun visibility/depth per sky pixel. Hoisting these constants is a plausible
next optimization, NOT established attribution of that12.4ms without A/B.
Do not change/cap terrain roots based on this observation.

## Evidence And Limits

`tools/rocket-near-ground-evidence.mjs` independently validates physical
clearance, camera/residency markers, raw view/timing/image hashes and ordinary
no-allocation checks through the existing view verifier. The older residency
acceptance rejects this new workload marker rather than relabeling the camera.
Eighteen focused input/evidence tests pass, including pinned raw-capture checks and mutated-marker/position/
residency rejection. This is not the full renderer regression suite.

`docs/evidence/rocket-near-ground-20261111/capture.json.gz` is12599528bytes,
SHA256f23aea5f8de6aa246419d0d14b7d24de27ca87a6ebd5cf36ba1ee0d9edfa842c;
its manifest pins two existing parent archives. It retains raw fields, images,
timings, owner and executed-renderer source identities. The small new camera
helper itself was not separately snapshotted in-run; its tracked implementation
and metadata are not independent execution provenance. Future captures now
include that source too; no unchanged GPU rerun was made to backfill provenance.

First owner26348 failed before GPU creation because Node was not using Windows
trusted CAs, and the required point-detail fetch fell back. No timings exist for
that failure. After an explicit trusted200 response, the successful owner used
`NODE_USE_SYSTEM_CA=1`; TLS verification stayed enabled. No certificate or user
tab was changed. Its command additionally set AIR_ROCKET_NEAR_GROUND,
AIR_ROCKET_UI_LIGHTING, AIR_ROCKET_CAMERA_RESIDENCY and AIR_ROCKET_VIEW_SWEEP=1
and ran `tools/rocket-rhi-frame-gpu.mjs` against the selected checkout/localHTTPS.

Separate resource-only release52cc1c2e5 is deployed by42992128351, trusted exact
public/LAN bytes verified and13files mirrored. Receipts live in
`docs/evidence/character-fallback-release-20261111/`. It fixes fallback texture
ownership only, not the3FPS report. User tabs were untouched. No owned GPU job
remains. Next attribution must capture actual browser dimensions/settings/source
cohort/CPU publication and GPU passes, or test a genuinely new bounded candidate;
do not keep repeating this frozen fixture as evidence of ordinary FPS.
