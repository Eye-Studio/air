# Post Session Pipeline Reuse

PostMain, tileMaxMain and tileNeighborMaxMain now use the document-owned compute
cache. Original WGSL/entry/layout/constants are unchanged. Each scene verifies
its own lifetime after shared builds and ready hits, preventing cancelled owners
from publishing a result kept alive by another scene. Blit/upscale/samplers and
scene resources remain scene-local.

The cache shares validated modules by exact code/device separately from pipeline
identity. This preserves one cold validation for the shared tile shader. Modules
are pinned only by retained/in-flight contracts, pruned after final eviction or
settlement, cleared on device loss/retirement, and removed after diagnostics
failure. Diagnostics counters record actual module and pipeline requests.
This is not cross-launch persistent binary caching.

46 selected tests pass across post/cache/session/upscale/construction. Three ESM
browser modules build without warnings using write:false; pass assembly succeeds
(assembly is not GPU compilation). Research-only source policies were excluded.

One selected-source actual RTX3060Ti/D3D12 probe passed: first creation2modules/
3compute pipelines, second0new/3readyhits with identical pipeline objects and
0WebGPU errors. Receipt: docs/evidence/post-session-cache-selected-20261112/.
Coordinator used research tool tools/post-session-cache-gpu.mjs with this checkout
as explicit source root. API waits are one-run observations, not controlled cold
compiler benchmarks. No dispatch, image, full startup or FPS acceptance is implied.
Reported ordinary NVIDIA33% stall and Rocket3FPS remain open. Rootdist/user tabs
were not changed. Delivery status must be verified independently after push.
