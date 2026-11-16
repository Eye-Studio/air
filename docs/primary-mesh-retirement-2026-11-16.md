# Primary Mesh Retirement

## Implementation

`engine/render/terrain-primary-layer.mjs` validates finite world frames before
upload. If setup is aborted after upload, it awaits `rhi.releasePrimaryMesh`
before rejecting. Cleanup errors preserve both causes through AggregateError.

`rhi/rigid-mesh-retirement.mjs` detaches a primary handle synchronously while
the RHI is idle, then waits for queue.onSubmittedWorkDone before destroying its
vertex/index buffers and owned atlas. Concurrent release calls share one job.
A failed fence retains resources and permits explicit retry; disposal retains
final ownership. `rhi/rigid-pro-pass.mjs::retire` itself is NOT a fence.

Non-primary meshes cannot use this release path: shadows and grass may borrow
their buffers or atlas across frames. Successful layer disposal remains under
the existing RHI scene lifetime. No shader, upload, draw or pipeline body changes.

## Verification And Limits

27 focused Node tests cover aborts, fence failure/retry, resource ownership,
cross-realm Sets, public-handle invalidation and immediate pre-change source
equivalence. Run:

```text
node --test tests/rigid-mesh-retirement.test.mjs tests/rigid-pro-retirement.test.mjs tests/rigid-upload-retirement.test.mjs tests/terrain-primary-layer.test.mjs tests/rigid-retirement-render-source.test.mjs
```

The fixture pins sources from ceef50282fa8230cdb1151a66e6d00ea9f4e69df;
it is a source-regression fixture, NOT GPU evidence. Historical planetary GPU
source-pin tests remain unchanged and fail against later source drift. They
must not be repinned or treated as current image/performance qualification.

No new GPU execution, browser visual acceptance, native parity, ordinary-scene
FPS improvement or production delivery is claimed. The raster terrain path
remains experimental. This fixes cancellation ownership, not expensive terrain
ray marching or NVIDIA compilation.
