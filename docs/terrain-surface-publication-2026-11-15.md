# Paired terrain GPU publication

Status: opt-in RHI infrastructure, not registered with ordinary scenes.

`rhi/terrain-surface-publication.mjs` accepts fresh CPU generations produced by
the bounded adaptive builder. It snapshots the tile before yielding and creates
the existing `createRebasedStaticSurface` with planetary ray-plane depth enabled.
Raster/BVH are uploaded together. Only one preparation runs; pending work is
coalesced to the latest generation. Superseded and late-after-disposal owners
are retired, never published. A failed replacement retains the previous owner.

`publish()` swaps only outside an open frame. `beginFrame()` captures one owner
for all raster/query encoding through matching submission or discard. Source
invalidation clears the current owner for canonical fallback and rejects while
a frame is open. An empty frame may be discarded without forwarding an encoder
the underlying paired owner never acquired. Resource disposal delegates to the
paired owner's GPU fence. Retirement errors remain visible through `whenIdle()`;
failed owners are retained for explicit `retryRetirements()`, not forgotten or
silently retried. Caller must finish/discard a frame before disposal.

This does not remove host-side rebasing/BVH construction costs: the current
paired factory still performs those synchronous CPU steps before compilation.
It does not copy or own borrowed texture/sampler resources, publish physics,
certify a local tile as planetary visibility authority or cancel a driver
pipeline operation. Higher-level host still must keep canonical fallback and
verify tile coverage, source identity and full-frame cost before activation.

## Evidence

Actual owned child6860 completed exit0 in2546.35ms, no deadline/kill error.
The `published` adaptive ray-plane QA route executes stage -> publish -> actual
GPU query/raster -> submit -> fenced retirement.4225pixels cover the same tile;
depthmax0.00011538201670191484m passes the unchanged2mm gate, shifted1m control
passes. Raw depth texels and query bytes are identical to the earlier paired
ray-plane archive. Normal rounding differs by less than1e-6 because this path
prepares original local-F64 geometry rather than re-preparing orientedF32 input;
no claim of full raw MRT bit equality is made. Row padding is unspecified and
not compared. Source/input arrays and shared shader are pinned by archive replay.

Archive `docs/evidence/terrain-surface-publication-20261115.zip`, SHA256
`ae22063dba55fd266f214173d43fd32e9a30c75adf707f7b92a45bdb422632ba`.
The existing ray-plane evidence test independently replays the reference depths;
the new evidence test authenticates both archives and compares actual payloads.
29focused publication/paired/worker/ray-plane/public-doc tests pass.

Independent Codex review found empty-frame cancellation could wedge the wrapper;
fixed by tracking whether encoding was attempted, with a regression test. No
other concrete review findings; reviewer closed. The fix was tested locally,
not re-reviewed independently. Live GPU run used encoded frames and predates
that empty-frame fix; its exercised path was unchanged.

```text
node tools/adaptive-relief-raster-gpu.mjs <dawn-index.js> <new-output> parent ray-plane published
node --test tests/terrain-surface-publication.test.mjs tests/terrain-surface-publication-evidence.test.mjs
```

Multi-generation swaps/failures are mocked lifecycle tests, not actual-GPU swap
stress. No worker-to-GPU browser integration, ordinary image/FPS, native window,
physics or production deployment is accepted by this one offscreen generation.
