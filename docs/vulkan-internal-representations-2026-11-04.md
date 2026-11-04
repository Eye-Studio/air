# Actual Pipeline Representation Probe

## Scope Before Execution

Use the existing optional Vulkan executable-statistics feature and unchanged
captured frame217 Expand WGSL. New explicit process-local
AIR_VK_PIPELINE_INTERNAL_REPRESENTATIONS=1 additionally requests the standard
CAPTURE_INTERNAL_REPRESENTATIONS_KHR pipeline flag. This is a separate static
compiler-evidence gate, not another cost trial of a rejected shader candidate.
No Nsight install/license acceptance or driver/counter/security changes.

The driver may return zero representations; record unavailability rather than
claiming assembly was collected. Query count, metadata/sizes and payload while
the selected pipeline remains alive. Bounds:32representations/16MiB total data,
no unbounded allocation or automatic query retry. INCOMPLETE, changed count,
oversized return, invalid UTF-8/NUL and driver errors reject without reporting
partial bytes as complete. Text is retained; opaque binary gets metadata only.
Selection is immutable per device; raw-device imports/default builds remain off.

Official contracts:
[query](https://docs.vulkan.org/refpages/latest/refpages/source/vkGetPipelineExecutableInternalRepresentationsKHR.html)
and [payload](https://docs.vulkan.org/refpages/latest/refpages/source/VkPipelineExecutableInternalRepresentationKHR.html).
The latter specifies dataSize includes trailing NUL for text. Vulkan output
does not establish Chrome/D3D12/Metal equivalence or dynamic stalls/occupancy.
Existing anomalous local-memory statistic remains uninterpreted.

Coordinator owns review/build/execution; bounded worker edits only three vendor
Vulkan files. Compile-only path dispatches0. No runtime shader/default/public
promotion follows from obtaining a report. Full performance/game goal stays open.

## Actual Driver Outcome

Feature-on offline build9.57s, compile-only selected pipeline205.9183ms,
validation passed/dispatches0/exit0. RTX3060Ti/NVIDIA617.42 returned one CS
executable but ZERO internal representations. Report status is unavailable,
not assembly success. Static values remain96registers/342912binary bytes/
5376shared bytes; anomalous local-memory68719476736 remains uninterpreted.
No assembly, opcode/stall/occupancy diagnosis, shader candidate or FPS gain.
Do not retry the same count query or flag/size variants without actual provider
change; this driver does not expose a representation in this observation.

The first attempted `cargo test -p wgpu-hal --features ...` could not select
features for a dependency outside the workspace; not a code failure. Pure
admission helpers were then extracted unchanged into one std-only vendor module,
included directly by the native replay test target. This avoids a duplicated
test implementation. Live query predates that code-motion-only extraction;
final compilation/tests are recorded separately below.

## Final Checks And Limits

Feature-on replay tests9PASS/.04s include the three exact shared helper tests;
feature-off ordinary gl-native checkPASS4.96s/54existing warnings. Final Node
3279total/3224PASS/55skip/0fail65470.7326ms, after all Cargo generation terminal.
Invalid IR process selection rejects at device-request with exit1, not fallback.
Independent worker safety review found no actionable issue. Actual zero-result
driver path did NOT exercise nonempty metadata/data retrieval; only its pure
allocation/text admission helpers are tested. No native game restart/render,
browser image/FPS measurement or shader change occurred in this probe.

Filtered actual report, invalid-selector error, capture/source and final-code
hashes: `docs/evidence/vulkan-internal-representations-20261104.json`.
Do not treat this negative capability finding as fixing performance or finishing
the world/water/platform/mobile/XR/store/game goal. Those gates remain open.
