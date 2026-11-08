# Optical Presentation Bridge

## Implementation

`shaders/webgpu/optical-presentation.mjs` scopes the canonical resolved output
shader to exclusive ray-primary material decoding. It consumes already integrated
HDR, preserves canonical linear exposure/lens effects, and writes ordinary scene
and focus targets. No displaced HDR taps, second DOF gather, or second temporal
accumulation: focus radius and scene history eligibility are zero. Motion comes
from the separate optical motion texture, never material Hit2.xy. Invalid,
non-finite or reactive vectors become zero; depth retains canonical logarithmic
encoding. This is not tone mapping: final display transfer remains downstream.

`rhi/webgpu-optical-presentation.mjs` owns no frame textures or buffers. Explicit
Off compiles nothing. Encoding rejects aliasing, incompatible texture formats,
extents/usages, non-mono views, late raster and duplicate post DOF/temporal flags
before creating bindings or dispatches. Teardown does not destroy borrowed data.

The graph ticket's `present` method borrows its exact encoder, scene group,
central primary, motion and resolved radiance. It works once, only while the
ticket is pending and unsubmitted. Internal graph/child textures cannot be used
as output targets: otherwise a caller could overwrite normal/temporal history.
Submission/discard and graph fences retain their existing ownership semantics.
The caller must discard the entire encoder after a failed encoding operation.

`rhi/webgpu-optical-view.mjs` combines scoped full-BVH/quantized-lens factories,
the optical graph and presentation. It snapshots capability/feature options,
prepares lazily and does not mutate ordinary ray factories. The browser registry
registers the factory without constructing it. The production Pro pipeline bank
exposes `createOpticalViewResources`, sharing its actual scene layout and bounded
compiler admission. The resource caller owns disposal before releasing the RHI.
Only explicit dry Lab banks qualify; world/water/glass/cloud/sky-miss banks reject.

## Verification

`tools/optical-presentation-gpu.mjs` executed the shared output owner on D3D12
using authenticated captured full-character primary data and line-lit HDR.
At 32x16 and exposure 2, every RGB component equals canonical resolved output
exactly. All 512 focus pixels match expected logarithmic depth and independently
injected optical motion, including invalid/reactive cases and poisoned material
RG. Maximum logarithmic-depth error is 0.009695012018493543 within F16 precision;
this is not an error measured in metres. Seven invalid ownership/alias controls
reject before dispatch. Borrowed textures remain readable after disposal.
One module/pipeline is prepared; no GPU validation/uncaptured errors. The exact
executed WGSL also passes standalone Naga. Evidence and source pins:
`docs/evidence/optical-presentation-ray-primary-20261108`.

Current guarded graph ran 74 managed-character frames: all 105 readbacks and
74 sample hashes remain byte-exact against the original baseline. This verifies
the existing graph after the ticket/alias change, not presentation in that run.
Evidence: `docs/evidence/optical-presentation-guarded-default-20261108`.
Unit tests exercise the combined registry adapter through output encoding and
ticket lifecycle; these are mocked GPU tests, not a combined real-GPU frame.
Full Node suite: 5,012 pass, 38 skip, zero failures. The final production-bank
adapter guards additionally pass five focused tests. Shared pass assembly,
production web build and offline native Cargo check pass (existing warnings).
Independent review found the history-target alias; the fixed guard now rejects
normal/sample/mean/display targets before invoking the presentation consumer.

## Open Gates

This is a production output seam, not ordinary game activation. The app still
needs explicit optical pose demand before character update, full-BVH demand
even with shadows Off, suppression of the legacy subset and late raster only
after admission, actual scene/output routing, complete physical demand, resize
and epoch policy. Ordinary screenshot bokeh remains OPEN. World/atmosphere,
water/glass/indirect, native/XR dispatch, all three mode images and game FPS are
not accepted. Browser Use is unavailable; no ordinary image capture or deploy
occurred. Preserve every gate in `docs/platform-parity-goal.md`.
