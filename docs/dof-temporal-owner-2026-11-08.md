# Submitted Optical History Owner

## Layer And API

`rhi/webgpu-optical-temporal-owner.mjs` owns the optional WebGPU resolve/display
bank and its textures/uniforms. Shared frame policy lives separately in
`engine/render/optical-temporal-frame.mjs`; WGSL remains unchanged and shared
with native exports. This is not a Rust/native lifecycle implementation.

One owner per view/eye. `prepare({enabled:true})` compiles only the two small
kernels through the caller's admission hook; status retains completion times.
No textures/buffers are allocated before explicit configuration. `configure`
checks exact device dimensions and requested nominal payload budget, without
silently reducing resolution. It waits submitted work/validation before resize.

`encode` borrows five distinct view-local sampled textures: physical HDR sample,
F32 CENTRAL guide, F16 normal with ZERO alpha, F16 explicit motion and RGBA8
complete reactive support. Exclusive ray primary/no late raster is mandatory.
The caller must actually produce that support: `supportReady:true` is admission
metadata, NOT a proof that moving shadow/reflection footprints are covered.

Each encoded frame gets one immutable32B upload. Ticket output must be consumed
in the SAME command buffer, before the next encode overwrites the shared display.
After successful `queue.submit`, call `ticket.afterSubmit(validationPromise)`
with the associated GPU validation result. Only this call advances the history
set and logical submitted generation. It cannot attest that an external submit
really happened. The frame graph owns submission/validation/cancellation order.
The returned completion joins the actual queue fence and validation; uniform
slots cannot recycle until BOTH finish. Failed validation/fence latches failure.
Queue ordering, not CPU fence waits between frames, protects the history pair.

Discarded encoders MUST NEVER be submitted. `discard()` clears history but does
not consume a generation. Lifetime generation monotonicity is retained even
after discard/Off/resize, so a stale frame cannot re-enter as a fresh frame.
Frames are actual rendered physical samples, not synthetic frame-generation
images or simulation ticks. Tuple is exactly generation/viewId plus scene,
optics, transport and origin epochs. Only consecutive matching tuples reuse
history; camera motion itself is handled by correspondence, not an epoch cut.

Off waits a fence and releases resources while retaining compiled pipelines.
Dispose never waits an unused compiler; late publication is rejected. Failed
resource destruction preserves references and conservative nominal bytes,
instead of reporting nonexistent free memory. Partial allocation attempts every
cleanup; failed cleanup cannot be overwritten by a replacement pool. Failed
fences do not authorize destruction; actual device loss permits quarantined
cleanup. There is no automatic retry of a failed owner.

## Budget

Two history sets44B/pixel each plus F16 display8B =96B/pixel, plus up to three
32B uniform slots by default. Default cap64MiB is PER OWNER, not a whole-engine
VRAM budget or driver-allocation measurement. Borrowed inputs/guide production,
other views, transport records and driver overhead are additional. Ordinary
full-resolution activation is not justified by this component budget. Caller
must provide aggregate per-view/frame admission and backpressure; the owner
throws at the in-flight limit rather than growing an unbounded queue.

## Evidence

`docs/evidence/optical-temporal-owner-checked-20261108/index.json`:20 GPU artifacts,
three native receipts and six source snapshots. The unchanged two WGSL modules
reuse prior exact Naga exports; no redundant native compilation was needed.

Actual hidden D3D12 replays64 retained complete physical HDR samples with
captured real central guides, in batches of THREE submitted frames without
per-frame completion waits. The actual owner dispatches both kernels, creates
three independent uniform slots, preserves display alpha and produces mean
maximum error4.036e-5 vs independentF64; count remains within one F32 step of64.
Six actual cuts (optics/scene/transport/origin/view/gap) contain only the fresh
sample and count1. A discarded ticket cannot allow a stale generation. Off and
dispose release all589,920 requested payload bytes in the96x64 fixture.

Local preparation times were31.0ms/6.5ms for resolve/display, including driver
work and possible caches. These are NOT dispatch timings, universal cold-compile
guarantees or game FPS. No GPU timestamp benchmark was run.

```text
node --test tests/optical-temporal-frame.test.mjs tests/webgpu-optical-temporal-owner.test.mjs tests/optical-temporal-owner-evidence.test.mjs
```

28 focused tests pass: six pure-policy,18 deferred-fence/mock-lifecycle and four
retained actual GPU tests. Review found and fixed discarded-history generation
loss and destruction accounting before the final owner snapshot; extra tests
cover partial allocation, failed texture/arena cleanup, dispatch failure and
non-callable then properties. Independent review found no additional defect.
The final receipt review added semantic display-RGB checks (one adjacent F16
step, not assumed nearest-even) and per-pixel finite upper count bounds. Final
GPU run passes both; maximum count64, display error .999878 F16 steps. Full
Node suite:4,830 pass,38 skip,zero failures,terminal exit0 (98.4s); the28 focused
tests passed again after receipt tightening. All owned handles are terminal.
The prior untracked `optical-temporal-owner-20261108` pack is superseded, not
staged or accepted as final evidence.

## Open Acceptance

No ordinary game integration, live transport/guide scheduling, full optical
footprint reactivity, moving-image quality, shader/whole-frame performance,
native host lifecycle, mobile/XR or final bokeh acceptance. Captured central
guides plus frozen HDR do not prove live scene/radiance correspondence.
Next integrate actual per-frame producers and reactive-support policy, then
camera/actor/shadow/reflection motion images and cost before ordinary activation.
Reuse the existing separable dilation in `shaders/webgpu/ray-dof-reactive.js`
where appropriate, but NOT its unadapted seed: it reads focus motion `.zw`,
whereas the new explicit motion plane is `.xy` with validity/reactivity in zw.
`engine/render/dof-reactive-plan.mjs` bounds the old image-domain mip/gather
support, not complete optical transport. Neither file accounts for moving
shadow/reflection footprints by itself; do not mark supportReady from labels.
User's duplicate-contour screenshot remains OPEN; public runtime89c527150 is
unchanged. Preserve the full platform-parity goal and its non-optical gates.
