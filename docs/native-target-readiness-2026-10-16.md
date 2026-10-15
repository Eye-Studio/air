# Native targets independent of pipeline readiness

## Contract

`native/src/gfx/pro.rs::TransportTargets::create` no longer indexes compiled
first/compose pipelines for bind-group2 layouts. It calls the exact same
`ProPipelines::transport_layout` descriptor factory used during compilation,
with the plan record stride and explicit read/write versus read-only access.
Dynamic tile-uniform offsets, storage min sizes, scratch lifetimes and the
direct-capture COPY_SRC usage remain unchanged.

The main Pro target groups similarly use `bind_group_layout_for(device,source)`
instead of extracting group1 layouts from the compiled-pass map.
`ProTargets::allocate(device,frame)` owns resource creation without any pipeline
instance. Existing `new(device,pipelines,frame)` is a compatibility wrapper;
its pipeline argument no longer controls allocation or readiness.

This removes a concrete prerequisite for progressive publication. It does NOT
yet publish partially compiled graphs or make native startup faster: warmup
still waits for all22 passes and dispatch still expects complete families.
Do not skip missing passes without preserving the lighting attachment flow,
or treat layout allocation as successful shader compilation.

Primary source blobs: pro96ada01954f27c4b38ddd456caac6c3cd2149d05,
probe1c4052a3d926de8ccf1c372ae0c95692e2bab644. Only the layout-readiness edit
was applied to the existing native Pro WIP; surrounding transport logic was
preserved (reviewed against the worker's pre-edit source snapshot).

## Current Evidence

The actual default-Jolt native build passed existing Pro tests after the change:
16passed,4ignored,155filtered, log
`.air-agents/native-target-layout-tests-20261016.log`. This includes tile/access
contracts and canonical source checks, not new runtime binding proof. A bounded
Cursor worker owns only `native/src/gfx/pro_target_readiness_tests.rs`; its
real-GPU RW/RO test was integrated and extended with omitted-offset negatives.
Actual Vulkan and DX12 positive runs validate distinct marker words for two
tiles using independently created explicit layouts, RW/RO groups and dynamic
uniform offsets. On EACH backend an omitted-offset control really fails tile1:
zero versus2703024136, checked by an expected-panic assertion specific to that
readback failure (not an arbitrary GPU panic). Three tests pass,175filtered;
log `.air-agents/native-target-readiness-gpu-20261016.log`. Small probe kernels
do not prove production transport images or frame time. GPU cases are Windows
gated because this specific acceptance requires both DX12 and Vulkan.

Cursor job4ebb7e2a timed out181.708s with one allowed test file, zero scope
violations, no final report; no paid retry. Coordinator reviewed its partial
file, integrated it, added the negative controls and actually executed the
tests. Do not report that executor as completed independent acceptance.

Final full default-Jolt gl-native suite after layout and timing changes:
173passed,5ignored,0failed,zero filtered,24.28s. Reproduction:
`run-jolt-probe.ps1 -NativeTestFilter '::'`; log
`.air-agents/native-target-readiness-full-20261016.log`. Ignored tests remain
unaccepted, and this full suite is not a completed native scene startup.

At the start of this continuation the earlier native window657382 and process
were absent, verified through Computer Use and process inspection. No matching
recent Windows crash event was found. Cause is unknown; user was asked whether
they closed it. Do not infer successful compile or crash from the missing
window, and do not recreate the costly queue merely because its handle is gone.

No rendered-image/FPS, progressive-boot or public/native release acceptance.
Primary native files remain separately scoped WIP, not a browser branch import.
The default-Jolt debug executable was rebuilt successfully in16.97s, SHA256
CEEC1A9B6C7E7769FD037D30518353B60DB8A823AA6450DD7A39AFFB6F37F6CA,
including this refactor and retained checklist timing. Not relaunched here.
