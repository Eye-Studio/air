# Exact Full-View Optical Primary

## Implementation

`rhi/webgpu-aperture-transport.mjs` exposes `encodePrimary` using the existing
sampled-primary pipeline. An opaque owner-local ticket permits subsequent
tiled Direct/Specular/Glossy shading to consume those full-view Gbuffers without
repeating primary visibility. No optical rays, material equations, sample counts
or WGSL changed. `rhi/webgpu-optical-camera-graph.mjs` defaults the optional graph
to `fullViewPrimary:true`; false retains the original comparison path.

Admission is at most 16384 per axis and four million pixels. Four distinct
primary planes, matching demand dimensions, immutable sequence and full-view
tile packets, the same command encoder and exclusive target ownership are
required. The caller supplies the actual `[0,0,width,height]` tile contents.
Ticket identity cannot detect external writes to borrowed resources. Replacement,
unticketed primary, Off and disposal invalidate the ticket. Central guides
overwrite sampled visibility only after all sampled shading has completed.
No new textures, buffers, record capacity or shader variants are introduced.

## Actual Evidence

`docs/evidence/optical-primary-hoist-20261108` authenticates fresh 960x544,
135-tile, 94800-triangle character, twelve frames per A/B/A phase. All seven
final planes are byte-exact in candidate and repeat (fourteen comparisons).
Full-view primary replaces 135 primary dispatches with one. Staged shading,
reflections, optical parameters and binding-cache On stay identical.

Whole GPU medians: 22.478848 / 17.825792 / 21.757952 ms. Control drift 3.2593%,
candidate gain 19.4074%. Unwrapped CPU encode medians:
20.7723 / 20.1179 / 20.5346 ms, control drift 1.1509%, gain 2.5930%.
The scheduling gate passes; this is not a 100 FPS or ordinary-scene claim.
Raw timestamps and independent median reconstruction are checked by
`tests/optical-primary-hoist-evidence.test.mjs`. Identical existing wide-support
readbacks are referenced by authenticated content hash rather than duplicated.

The timed captures precede default promotion and the standalone four-million
pixel guard; their executed workload is unaffected. Current-source qualification
is `docs/evidence/optical-primary-hoist-motion-20261108`: actual D3D12, 74 fresh
frames, real pose/camera/sphere/focus changes. All 105 readbacks and 74 sample
hashes match the original graph. Independent readback verification gives maximum
F64 mean error 4.041763e-6; no GPU errors and zero retained bytes after disposal.
It captures the final graph/transport source, including the guard and default.
The retained candidate preview was visually inspected: the controlled scene
has filled defocus rather than discrete duplicated spheres, but remains visibly
grainy after eleven samples. This does not satisfy ordinary image quality.

One earlier mislaunched check ran `tools/optical-primary-motion-gpu.mjs` instead
of the integrated graph and failed its motion-policy assertion. It is not
accepted evidence for this change. The corrected integrated job completed with
exit zero; the failed unrelated run is not silently relabeled as passing.

## Open Work

Ordinary screenshot bokeh is still broken: `ray-finish-entry.js` uses a sharp
center plus 3/1/16 displaced HDR taps, producing repeated silhouettes and
shadows. Optional graphs are not ordinary activation. No native GPU, planetary,
water, glass, indirect-lighting, final image-quality or production acceptance.
No deployment is warranted by this component-only result.

Verification: full Node suite 4944 pass / 38 skipped / zero failures; subsequent
strengthened receipt tests 2/2 and graph tests 15/15 pass (including the added
tiled fallback control). Web production build completed in 154.4s. Offline
native Cargo check and shared pass assembly pass. Existing Cargo warnings remain.
Independent review found no ticket/lifecycle blocker and prompted explicit
12-frame/warmup/positive-duration assertions in the retained timing test.
These checks do not replace ordinary browser/native GPU image acceptance.

Next reduce shaded work or use properly qualified filled-aperture reconstruction
in ordinary scenes. Reused pinhole HDR is not a fresh physical aperture sample:
never increment physical history counts for fallback/reconstructed pixels.
Demand must cover hidden visibility and complete aperture influence, not merely
pinhole edges or reactive pixels. Procedural sky and view-dependent reflections
cannot be assumed constant. Keep distinct provenance for reconstructed fallback.
