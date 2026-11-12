# Shared Pending Overflow Pipelines

The device-local cache in `rhi/webgpu-pipeline-cache.js` previously lost exact
request sharing when its retained LRU was full of pending entries. An overflow
request was not discoverable by a second identical caller, allowing duplicate
module validation and expensive pipeline creation.

An independent inFlight registry now shares every pending exact contract.
Overflow results are removed on settlement and never promoted to retained LRU
storage. Existing capacity, source/layout/constant identity, consumer lifetime
guards and device ownership are preserved. Layout pruning includes in-flight
overflow users; retirement/loss clear both registries. Submitted GPU work is
still not cancellable. This is not cross-launch binary caching.

Selected release validation: 22 tests pass across pipeline-overflow-sharing,
webgpu-pipeline-cache, pro-session-pipeline-cache and webgpu-device-session.
The three overflow regressions cover duplicate requests with live replacement
consumers, all-closed failure/retry and retirement of both pending categories.
ESM browser bundles for webgpu.js and webgpu-pipeline-cache.js compile without
warnings (write:false). Pro pass assembly succeeds; it is not GPU compilation.

No WGSL, scene, quality, optics or native/mobile code changed. Existing user tabs
and root dist were untouched. Ordinary NVIDIA startup gain and Rocket FPS remain
unverified; do not label this the proven cause of the reported 33% stall/3 FPS.
