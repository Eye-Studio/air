# DX12 Output Isolation

This is diagnostic progress, NOT a DX12 rendering fix. The full objective stays
active. It refines native-atmosphere-units-2026-10-25.md's orbital failure.

## Executed Evidence

The actual atmosphere GPU fixture now reads Direct and pre-Output Atmosphere
through test-only `ProFrameTargets::diagnostic_images`. Both intermediate images
are finite and nonzero on DX12-DXC while the final scene becomes zero. Representative
orbital means: Direct[.098449,.092135,.077950], Atmosphere[.304145,.505384,.803219].
Primary remains22hits/center miss, as on Vulkan. The loss is downstream of actual
scattering, not proof of a missing atmosphere shader or an incorrect physical model.

Bounded omission experiments replaced finishOptics, proOutputRadiance, lensFlare,
emissiveMinPixelGlow, and the complete Output entry with a texture copy. Each still
produced zero final output in the failing reused context. Temporary shader-source
override APIs and mutations were removed: no altered optical model is shipped.

A new graph AND new device renders orbit correctly first:
[.402365,.648980,1.006711], agreeing closely with Vulkan. This does NOT isolate
graph ownership from device state because both changed together. Replaying surface
variants then orbit while retaining the same targets again produces zero. Explicit
post-destruction device.poll(Wait) also did not fix it and was removed. Do not add
per-frame blocking waits or recreate devices as a supposed production solution.

One later run appeared to PASS the original on/off-difference gates: the on image
was correct while off and legacy controls were black. Therefore an image difference
alone was insufficient evidence. The maintained fixture now requires Output to
preserve its Atmosphere input in EVERY case: no optics, emissive geometry, late
raster, AA or exposure scaling are active in this fixture. Per-channel identity
tolerance.001 catches the false pass, including control cases. This changes the
test, not production rendering. Vulkan passes this stronger gate.

Final DX12-DXC run exits101 with identity failures5.7109375(on),.609375(off),
10.0546875(legacy). Raw local log:.air-agents/dx12-output-identity.log. These are HDR
errors, not GPU times. Standard ignored-test status is not successful GPU acceptance.

## Reproduce And Continue

Run the native_planet_atmosphere_gpu command in native-atmosphere-units-2026-10-25.md.
`AIR_GPU_DIAGNOSTICS=1` additionally executes no-lens, fresh-device/graph and retained
target controls on failure; it does not bypass the original assertions. Environment
variables must be restored after the run. Only one heavy GPU job at a time.

Next discriminate a new graph on the SAME device from a new device, then isolate
Output bind groups/UAV descriptors versus readback. Constant-copy failure means
changing atmosphere/optics formulas is unjustified. No confirmed wgpu/driver defect
or lifetime bug has yet been proven. Existing production Vulkan window remains in
menu; no new browser tabs, app restarts or production shader changes this turn.

Codex Ptolemy performed bounded read-only ownership/ABI review, found no confirmed
defect, and was closed. Coordinator performed actual GPU readbacks/controls. No
Cursor executor was started this turn; do not claim otherwise.

## Same-Device Control

`GpuCtx::from_device` now permits a separately owned fresh graph/resources on the
SAME cloned wgpu Device/Queue. Actual DX12-DXC run: new graph/same device still
zero; new graph/new device gives[.402365,.648980,1.006711]. The old context's
Direct/Atmosphere values remain nonzero. Log:.air-agents/dx12-same-device.log,
exit101. The strict identity gate is unchanged. This localizes a device-context
dependency but does NOT identify a wgpu/driver defect. Next useful discrimination
is descriptor/UAV versus readback state, not another atmosphere formula change.
Do not repeat the already negative graph/retained-texture/wait/optics experiments.
DX12 remains an open gate; prioritize missing ordinary Vulkan game scenes and
settings rather than spending unbounded turns on an unproven backend workaround.

## Copy Controls (2026-10-26)

RESOLVED FOLLOW-UP: docs/dx12-storage-uav-barrier-2026-10-26.md records the
wgpu-hal UAV barrier fix and actual before/after chain/full HDR checks.
The historical hypotheses and failed experiments below are not current blockers
for that reproduced defect. Ordinary native visual/all-feature parity is separate.

`AIR_GPU_OUTPUT_COPY_DIAGNOSTICS=1` enables test-only controls AFTER capturing
the original failing Output pixels. Raw GPU texture copy, a minimal storage
compute copy, and two copies using the actual Output group0/group1 layouts all
match the pre-Output image exactly (936/936 bytes) on DX12 RTX3060Ti/SDK DXC.
The latter copies separately exercise raw gid and actual `proPixelCoord` with
the captured production scene bind group. Destinations are poisoned first;
copy equality is asserted. Original identity assertions remain unchanged.

Log `.air-agents/dx12-output-single-entry.log`: original Output still fails
with HDR errors5.7109375/.609375/10.0546875, no validation error;7.43s.
This excludes a general copy/readback failure and the tested layout/coordinate
copy paths, not all resource-lifetime or compiler/complex-entry interactions.
Next isolate the actual Output entry's color/focus stores and helper call graph;
do not change atmospheric formulas based on this result.

Initial diagnostic errors were harness defects, not evidence about production:
reserved WGSL identifier `target` was corrected and covered by a Naga test;
appending multiple entries produced DXC duplicate `NagaRWDimensions2D` helpers.
Each layout control now has its own module with one entry, retaining production
helpers/layouts. The failing multi-entry run's zero bytes are invalid evidence.

After adding strict copy assertions, Vulkan original atmosphere/Output fixture
passes1/1 in10.53s (`.air-agents/vulkan-output-copy-controls.log`). Its failure-
only controls do not execute on this passing path; do not claim Vulkan copy-
control coverage from that run. No production shader, quality setting, web
bundle or native application lifecycle changed. No deploy warranted here.

Cursor read-only job `dx12-output-bindings-20261026-v1-372a8ed8` completed106.575s
on2e733925 with no edits or confirmed binding/layout mismatch. Its source review
is not GPU execution; coordinator executed the controls. No paid retry.

## Submission Discrimination (2026-10-26)

Follow-up controls in the same failure-only harness preserve the original
failing image. Minimal copy plus actual `proStoreFocus`, unchanged full Output,
Output without focus, and Output with reordered color/focus stores all produce
exact936/936 bytes when dispatched separately AFTER readback. Therefore focus
or optical formulas alone are not isolated as the cause. Full original pipeline
AND original bindings also reproduce correct HDR with a separate submission
after readback, without recreating either object.

Evidence: `.air-agents/dx12-output-store-order.log` (original gateFAIL9.06s),
`.air-agents/dx12-output-existing-submission.log` (original gateFAIL9.10s,
existing Output repeat HDR error0 for all three orbital controls).
`ProFrameGraph::diagnostic_output_only` is test-only and reuses actual resources.

Test-only `AIR_GPU_OUTPUT_REPEAT_MODE=next-encoder` appends another Output command
buffer to the SAME queue submission, with no readback/wait between them: strict
gate stillFAIL6.95s (`dx12-output-next-encoder.log`). `next-submit` sends the two
buffers through separate queue submissions with NO CPU wait: gatePASS7.10s and
PASS6.93s on repeat (`dx12-output-next-submit.log`, `...-repeat.log`).
However the on-image mean changes between those passes, from the earlier
[.402365,.648980,1.006711] to [.304145,.505384,.803219], despite passing Output
identity. This is NOT full image/oracle acceptance or a production solution.
Do not ship a redundant Output dispatch or blocking wait. Next inspect resource
state/ordering across upstream stages and validate complete HDR against Vulkan
before introducing an explicit production submission boundary.

No paid worker/new browser/server/native window in this follow-up. All new
runtime modes are inside the ignored GPU test, not game settings. Full goal and
DX12/native visual parity remain open. Previous goal turn was progress via
committed GPU evidence, not a production fix.
