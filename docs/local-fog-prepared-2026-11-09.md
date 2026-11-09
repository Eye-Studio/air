# Prepared Local Fog Rays

## Runtime Change

`shaders/webgpu/local-fog-ray.mjs` caches the camera ray's outer/core crossings,
clipped interval and total optical depth. `local-fog-lighting.mjs` reuses them
for eight cumulative opacity weights instead of repeating ray intersections.
The homogeneous core integral is exactly its length; four-node quadrature
remains on each graded boundary. The Sun ray uses the same exact-core shortcut.
No lower sample count, density, visibility, precision or shadow-map quality.

`createLocalFogComposeWGSL({preparedView:true})` selects this shared source.
Browser `rhi/webgpu.js` explicitly opts in; `rhi/webgpu-local-fog.mjs` retains
explicit baseline selection for controls. Root native assembly opts into the
SAME generator and watches its new dependency. All128B frame,224B optional
cascade receiver, resources, viewport and lifetime contracts are unchanged.
The selected web-release checkout lacks a native local-fog host; do not claim
that its native renderer now supports fog. Root native compiler gate is separate.

## Actual Evidence

One bounded Codex shader specialist implemented the pure cached-ray helpers and
CPU tests; coordinator integrated, reviewed and executed GPU controls. No paid
Cursor retry: prior empty-timeout breaker remains closed. Agent is closed.

Real D3D12 production fog owners execute twelve cases: inside/outside/boundary/
miss/core0/partial/night/below-horizon/clear/source/cascade-shadow/shadow-disabled.
All24 output images agree BITEXACT, including every alpha write witness. An
independent CPU radiance/extinction oracle checks probes. The actual shadow
control changes scattering; first overly dense shadow witness was rejected,
not accepted as proof. Root and selected actual runs pass, errors0.

Complete1280x720 forest ground/trees/grass/cascade/fog fixture: all87 binary
controls (excluding15 raw timestamp files) are bitexact before/after. Warm
near-cascade local-fog median0.851968 ->0.589824ms (~31% lower); maps, geometry,
primary rays and post are NOT included in that pass. NVIDIA read-only telemetry
records1665MHz/P0 over each dispatch burst. Small zero timings remain quantized.
No clock/power/driver/security changes. This is NOT whole-game FPS or Mac cost.

The initial crossing-only candidate had a mixed isolated result; it was NOT
enabled unchanged. Adding the exact homogeneous-core integral gives the result
above. Observed isolated pipeline setup~50/64ms baseline vs83/107ms prepared;
these small pipelines remain subsecond, not a full cold-engine startup claim.

`docs/evidence/local-fog-prepared-20261109/gpu.zip` SHA256
d8f0875b006045e7c03de6bc002593dd78b0e28637374c95c2dd34bce7f30984 retains
complete isolated inputs/outputs/shaders plus compact forest source/timestamp/
telemetry data and one near HDR pair. It does NOT retain all87 forest images;
full raw before/after folders remain local. Archive tests authenticate every
retained byte, recheck controls and recompute raw timing values. Later generator
boundary guards leave executed WGSL unchanged; tests compare exact shader bytes.

Commands: `node tools/local-fog-prepared-gpu.mjs <dawn-index> <new-output>`;
`node tools/forest-cascade-gpu.mjs <dawn-index> <new-output> profile` and
`profile-prepared`. Never overwrite previous evidence directories.

## Remaining Work

Checks: root final6185tests/6147PASS/38skip/0fail; selected full3415PASS/
41skip/0fail plus final focused14PASS/1explicit native-fog-host skip. Assembly
PASS. Root offline Cargo check18.08s/59existing warnings validates the active
generated prepared shader through Naga; this is NOT native GPU execution.
Historical source helpers reverse only exact reviewed opt-ins and retain all
old hashes, with drift/mutation rejection. Old GPU receipts are never repinned.

Ordinary browser image/console/FPS unavailable in this session; no workaround
for missing Browser Use. Whole forest/planet performance and compilation still
need work. This does not solve primary-transport/late-raster overlap, real
occluded sky/fog surface irradiance, native cascade/grass parity or any other
original platform/water/geography/optics/XR goal. Full goal remains ACTIVE.
