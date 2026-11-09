# Bounded Indirect Continuation Executor

## Implementation

Previous goal turn was PROGRESS: d269af5a9 qualified sampled canonical hits and
composed output. This checkpoint adds actual image tiling, resource ownership
and an explicit ordinary-browser RHI route. The full project goal remains active.

`engine/render/indirect-continuation-plan.mjs` plans immutable view-local64x64
tiles, clipped edges, aligned uniform planes and unique nonzero tile tags.
It validates caps before allocating metadata. Four planes hold32B tile records
and16B view/Sun/hit admissions at device-aligned offsets. Layout cloning adds
dynamic offsets only to uniforms actually used by each shader, binding-sorted.
No WGSL or physics changes are made by tiling.

`rhi/webgpu-indirect-continuation.mjs:createWebGPUIndirectContinuation` explicitly
prepares the previously validated ten-stage graph (eight unique pipelines).
It uses a permanently unsupported sky domain, hence exact fallback only: no
field producer, interpolation admission or geometry/radiance caching. Current
borrowed terrain/relief buffers must match the scene snapshot; other scene
buffers/textures and target views remain borrowed until GPU completion.

The browser's actual uniform packet is496B/124F32, not512B. The executor accepts
124 or128finite F32 values, independently snapshots them into its own512B buffer,
and retains the F64 render origin. Each encoded view has a separate busy slot.
Thus two eyes or comparison views in one encoder cannot overwrite each other's
camera/Sun/uniform planes before submission. Target dimensions/view offsets are
validated; view-local tile origins do not include the eye offset twice.

Each slot has11,600,384 fixed buffer bytes plus four aligned uniform planes.
Default cap is3slots (configurable1..8) and4096tiles/view. Scratch size is bounded
by4096pixels rather than whole-screen ray count; capacity exhaustion returns
false before encoding/allocating. Larger plans or exhausted u32 generation space
reject before encoding; drain/recreate the owner on generation exhaustion.
These are explicit limits, not arbitrary-resolution/lifetime acceptance.

Classify invalidates each pixel before loading it and fully rewrites every
active lane. The executor relies on that source invariant instead of clearing
the full1.77MB state per tile. Used query readiness is cleared and roots are
NaN-poisoned on every tile. Ten ordered dispatches share one compute pass/tile;
dynamic offsets select immutable per-tile data. Root stages reuse one pipeline.

Submit registers its queue fence synchronously. Pending/in-flight slots cannot
be reused or destroyed. Failed fences quarantine until device loss; disposal
waits for retirement. Partial encoding poisons the whole encoder: discard it,
never retry/fall back on it. Normal discard also forbids encoder reuse. Null
discard is safe for idle RHI disposal. Mocked failure/loss checks do not claim
that an actual driver fault was induced or recovered on hardware.

## Browser Wiring

`env/browser/modules.mjs` registers `EngineIndirectContinuation`. RHI exposes
`prepareIndirectContinuation({bodyRadius,maxFrames,maxTiles})` and status.
Preparation is explicit and limited to clear/dry/nonorbital surface-world source
banks. It uses central compiler admission, progress reporting and cache with
actual dynamic binding descriptors; prepared source-bank identity is pinned.
Changing banks makes status unready and prevents using an incompatible variant.

Pro owns scene entries and current geometry snapshots; callers cannot replace
them with forged request fields. Scene bind-group construction and the new
executor share one entry factory. RHI copies uniforms only after the final
aerial-selection upload, preserving the actual F64 view origin. Targets own the
encoder, views and dimensions and select one indirect route, not overlapping
canonical and staged writes. Existing submit/abort/dispose hooks include the
new owner synchronously alongside both older optional sky owners.

If slots are unavailable and no canonical fallback exists, targets reject the
whole frame before submission instead of dispatching an undefined pipeline.
The normal frame-abort path discards pending tickets. If canonical is present,
the original fallback remains available. This is correctness/backpressure, not
a measured smooth-frame policy. No scene requests preparation by default.

The older opt-in sky-cache interfaces still require128F32 and are not activated
or repaired by this executor. Do not describe their ordinary124F32 input seam as
an accepted runtime cache. The new exact owner uses its own padding contract.

## Verification

Pure planner tests cover odd2D coverage, stereo-local origins, bounds/tags/padding,
layout cloning and actual ten-stage dynamic descriptors. Actual-source owner
tests cover preparation/dedup, independent snapshots, capacity, immediate fence
registration, disposal/loss/quarantine, partial failures, null discard and input
validation. Host VM tests cover central cache/banks, owned resources, latest
uniform capture, dispatch selection and missing-fallback/partial-work rejection.

Owned D3D12 child18928/session12488 exited0/53.9814996s, errors0. A65x3 finite
G-buffer view within133x3 compares static single-tile reference vs two owner
tiles. NoGI, activeGI and two views with different Sun in the SAME encoder all
match bit-for-bit in every used rgba16float channel; uncovered gaps remain NaN.
Caller124F32 inputs are overwritten after encode, proving the GPU uses owned
snapshots. Two stereo slots stay busy before the fence, then retire to zero;
disposal frees both. Raw shaders/layouts/inputs/outputs/receipt are indexed in
`docs/evidence/indirect-continuation-owner-20261109`. Later null-discard and
missing-canonical guards are source/mock checks, not retroactive GPU execution.

This is controlled G-buffer coverage on actual surface/props, NOT a primary-
traced camera image, ordinary browser visual test or full-frame performance
measurement. Expanded child11580/session83180 exited0/38.9316098s/errors0:
additional3x65 vertical view within133x65 target. All four cases (noGI,65x3 GI,
3x65 GI and same-encoder two views) are bit-exact against the static reference,
including vertical tile seam and all out-of-view rows. Both successful raw
archives are retained; second is `docs/evidence/indirect-continuation-owner-vertical-20261109`.
These are changed conformance workloads, not matched cold/performance A/B runs.
The historical RHI-source helper reverses only the two reviewed additions and
authenticates prior bytes; it does not repin old GPU evidence as a new run.

Initial full suite5694pass/1fail caught the old point-fusion construction-site
count. The fourth site has the identical clear/dry/single-point guard; explicit
counts updated to cover all four. Final5697pass/38skip/0fail119.500s. Standard
assembly passes separately. No Cargo generation overlaps source-snapshot tests.

Local web build passed140.6s, app.3b798710d0.js/character.a66bdb78b4.js,
dirtyd269af5a9 snapshot. This is local dist only, not verified LAN/public delivery
or ordinary frontend invocation. The later vertical-only QA edit is not part of
the browser bundle. Final archive reconstruction is checked separately after
the full suite (20focusedPASS including it); no runtime/source code changed for
that guard. Independent final source/evidence audit found no remaining blocker.

## Open Gates

Whole-frame GPU/CPU cost, actual primary-traced imagery, browser errors/FPS and
native integration remain unaccepted. The old monolithic fallback has not been
removed, and preparation is not automatically selected for game scenes. Numeric
and owner checks do not imply100FPS, cold startup, water/cloud/orbit admission,
native parity or completed shader architecture. Public stays38d29799d; no
production deployment is claimed. All original water/geography/optics/mobile/XR
and other goal requirements remain required.
