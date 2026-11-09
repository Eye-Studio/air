# Frame-coherent phase-factored sky field

## Implementation

`rhi/webgpu-frame-sky-field.mjs` adds an explicitly prepared frame-local
radiance producer. It does NOT replace the asynchronous static owner or activate
a game feature. Preparation is latched after failure, so optional shader failure
does not silently restart compilation every frame. Disabled/unprepared/capacity-
limited admission returns null, requiring the caller's canonical pass.

Each ticket owns immutable512B frame,64B bake config,80B consumer config and
512B empty terrain buffer, plus one RGBA32F texture. The default64x32 texture
is32KiB; the default pool is capped at three slots. Each texture is limited to
65536texels. Resize retires only an unused slot. A changing Sun/anchor stages a
new frame without clearing or cancelling another frame's submitted resources.

`encode(encoder)` records the bake into the caller's existing encoder. Only
after successful encoding can the consumer bind group be obtained; both stereo
views may share it. No queue completion fence occurs between bake and consumer.
The host submits once, then calls `submitted()` to retain the slot until queue
completion. A rejected fence quarantines it until device loss. Unencoded work
may abort; encoded/partially encoded work requires the matching discarded
encoder. Disposal waits for tickets and destroys every owned slot. Central
frontend error scopes/compilation/submission ownership remain with the caller.

## Phase Factorization

`shaders/webgpu/phase-factored-sky-field.mjs` extracts the canonical constant
RGB coefficient `betaR*phaseR + betaM*phaseM`. This factors outside the view-ray
integral because the existing model keeps it constant along each ray. The bake
uses the SAME12-step integrator with only that coefficient replaced by one;
the lookup multiplies the interpolated phase-free integral by the coefficient
evaluated analytically at the requested direction. No copied scattering loop,
extra texture, fake ambient, visibility approximation or additional ray is used.

The sharp circumsolar lobe is therefore not interpolated across coarse texels.
The canonical fallback definition/branches remain exact for unsupported origins,
unready input, atmosphere OFF and lower-hemisphere directions. CI pins the whole
reviewed point integrator (SHA256 db1f020e6a7ae89507a497fcbc7a401f791d22269ae92f757e0787b41fd89c11)
so a later model change requires an explicit factorization/accuracy review.

## Actual Qualification

`tools/helpers/sky-field-domain-fixture.mjs` uses the actual Earth house/DEM,
three authored floor receivers, a36-point horizontal/height grid and the exact
field anchor. F64 world subtraction precedes F32 upload. Origins span a proposed
32m radius and heights0.005/2/8/16m above the near receiver's terrain; underground
origins reject.256 cosine-weighted directions and real box/sphere masks evaluate
both unoccluded and visibility-weighted RGB means without visible-count
renormalization. The masks are NOT GPU terrain/actor shadow acceptance.

`tools/frame-sky-domain-gpu.mjs` executes exact/guarded lookup after actual same-
encoder bakes on NVIDIA/Ampere D3D12. Every output starts poisoned; every readback
is finite with alpha1, and hundreds of thousands of changed components establish
that the lookup branch actually executed. All runs allocated/retired3/3 slots,
ended with zero live tickets/resources and zero GPU errors.

| Case | Sun Coverage | Mean Component Error Max | Point Component Error Max | Sampled Gate |
| --- | --- | --- | --- | --- |
| Original radiance field |60,15,1,0,-1,-6,-18deg|1.950%|34.413%|FAIL|
| Phase-factored field |same seven regimes|0.493%|26.911%|FAIL|
| Phase-factored daylight |2,5,10,15,30,45,60,75,89deg|0.154%|1.149%|PASS|
| Daylight,37deg Sun azimuth |same nine elevations|0.160%|1.263%|PASS|

The declared gates stayed1% per-origin RGB mean and5% point component error,
with absolute dark floor1e-6. Do not erase failed broad-domain results or relax
their thresholds to call twilight accepted. Wall times3.748/3.503/3.236/2.903s
include preparation, snapshots and readback, NOT render-frame timings.

Evidence: `docs/evidence/frame-sky-field-20261109/` preserves all four runs,
raw identities and96 deduplicated gzip blobs (~2.94MB). Archive tests reproduce
the complete numerical summaries from readbacks. Twelve actual retained
bake/exact/lookup modules also passed standalone Naga; that is not a Vulkan or
Metal GPU/native frontend test.

## Open Gates

This is sampled daylight accuracy evidence for the canonical spherical,
cloud-free atmosphere, not a universal32m spatial certificate. DEM sets actual
positions/heights; GPU global-relief occlusion and actors were not evaluated.
Only one density/thickness and the authored location were covered. The reference
is the current numerical atmosphere, not measured real-world ground truth.

Before game integration, implement explicit Sun/vertical/radius/model admission
and exact fallback outside it; the current generic spherical domain alone does
not encode the tested vertical slab or daylight restriction. Do not enable the
field for twilight, arbitrary radius/height/weather or an unsupported profile.
Local geometry visibility must remain real. Measure actual coupled-house images
and warmed producer+consumer cost INCLUDING each frame's bake, not a table baked
once then amortized over many fake frames. Browser/native graph integration,
ordinary images, error consoles, FPS and full platform parity remain OPEN.

Full Node suite5504pass/38skip/0fail120.351s in
`.frame-sky-field-node-20261109.log`; additional focused archive/lifetime9 and
phase-model3 tests passed after final assertion tightening. No public runtime,
ordinary native application or production render graph changed this milestone.
The full goal remains ACTIVE.
