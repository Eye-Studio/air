# Primary Ray-Plane Depth Candidate

Status: QA-only, OFF in ordinary runtime. This is not a game FPS fix.

The shared factory now accepts explicit `rayPlaneDepth:true` together with
`planetMaterial:true` and metre units. Implementation lives in
`shaders/webgpu/primary-ray-plane-depth.mjs`; the tools helper retains strict
canonical-source admission. Default/static/scaled shader bytes remain unchanged.
`rhi/rigid-pro-pass.mjs` validates camera-relative projection and packs viewport
metadata on its private frame copy. Static, scaled and late-lit use reject the
capability before GPU allocation. No browser RHI default enables it yet.

Actual owned route, no shader proxy: archive
`docs/evidence/terrain-primary-owned-ray-plane-20261113/gpu.zip`. All six views
pass, raw hit buffers byte-identical to qualified proxy. Reproduce with
`owned-ray-plane offset grazing` after the absolute Dawn/output arguments.

## Method

`tools/helpers/primary-ray-plane-depth-candidate.mjs` strictly transforms only
the canonical metre planetary primary shader. It reconstructs the pixel-centre
ray from projection rows, then intersects the raster triangle's derivative
plane instead of taking the length of its interpolated position. Derivatives
are evaluated before discard. Unsupported projection, nonfinite values,
zero denominator or nonpositive distance retain the original depth. No epsilon
or tolerance relaxation is used. Material and discard expressions are retained.

Viewport dimensions use frame words96/97, x offset99, y offset100. The helper
admits camera-relative perspective only. Static and scaled sources reject.

## Actual Evidence

RTX3060Ti/Dawn D3D12 runs are archived with exact sources, generated WGSL,
prepared F32 mesh, CPU triangle oracle and raw MRT buffers:

- `docs/evidence/terrain-primary-ray-plane-20261113/gpu.zip`: zero-origin65x65.
- `docs/evidence/terrain-primary-ray-plane-offset-20261113/gpu.zip`:
  viewport7,3,65,65 inside75x73 target.

Both completed with execution/coverage/depth accepted and no GPU/cleanup errors.
Top, edge, outside and underside retain exact binary coverage. Maximum observed
depth error is below0.125mm versus previous interpolated3.949mm, with the same
2mm gate. Offset maximum is0.123mm. Every outside-viewport pixel retains -1.

`node --test --test-concurrency=1 tests/primary-ray-plane-depth-candidate.test.mjs tests/primary-ray-plane-evidence.test.mjs`
passes6tests, including actual Naga compilation and independent raw-depth replay.
The replay verifies all archived file hashes and recomputes the depth maximum.

Reproduce with the absolute Dawn entry/output arguments to
`tools/terrain-primary-coverage-gpu.mjs`, followed by `ray-plane offset` (or
`ray-plane zero`). Output must not exist beforehand.

## Limits And Next Gate

Full owned Rocket RHI follow-up completed: owner4856 exit0,156619.9ms,
28steady frames median8.126464ms,p958.781824ms. Final rigid-on image inspected;
no obvious new patch boundary. Archive
`docs/evidence/rocket-owned-ray-plane-20261113/gpu.zip` retains executed source,
inputs, images and timings. Independent Codex read-only review found no concrete
ABI/viewport defect; rounded derivative planes are still not certified bounds.
RHI exposes `primaryPlanetRayPlaneDepth:false` by default; explicit runner flag
`AIR_TERRAIN_RAY_PLANE=1` requires `AIR_TERRAIN_PRIMARY_RHI=1`. Authority remains
separately guarded. Node used system CA store; TLS verification stayed enabled.
This is authored offscreen integration, NOT ordinary browser3FPS acceptance or
a paired speed gain. Current-source evidence test verifies images and owners.

Follow-up grazing run: `docs/evidence/terrain-primary-ray-plane-grazing-20261113/gpu.zip`.
The explicit fifth CLI argument `grazing` adds75/85degree tilted cameras at16m
above the anchor. Actual hits2795/1885, no coverage mismatch, maximum errors
0.135/0.162mm respectively. All six views pass. Initial256m tilted cameras
missed the finite patch entirely: that run is not depth evidence. The tool now
rejects tilted controls without real CPU hits; replay requires over1000hits.
Seven focused tests pass. This extends sampled evidence, not a universal bound.

These are four sampled base-DEM mesh views, not a continuous precision proof,
composed-v4 equivalence, horizon/grazing/near-plane certificate or full-RHI
performance result. Ordinary shaders, root dist and HTTPS4173 were not changed.
Before promotion, exercise grazing/near views and the actual planetary owner
contract; preserve default/static bytes and compare full-scene image and cost.
