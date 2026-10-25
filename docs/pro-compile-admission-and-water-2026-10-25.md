# Pro Compiler Admission And Water Capability

## Implementation

`rhi/webgpu-pro-pipelines.js` now queues leaf shader validation and pipeline
creation serially within a Pro factory. Transport families do not hold a slot
while awaiting children. Core fan-out still records every request, but only
one leaf reaches the driver at once. Signal/stop guards apply at queue entry,
inside delayed stage callbacks and after pipeline completion before publication.
Stop drains accepted work; it does not pretend to cancel a WebGPU driver call.
Failed optional attempts evict their promises without poisoning the queue,
preserving explicit retry and already-successful stages. Other RHI pipeline
factories are not covered by this local queue; no global compiler limit claimed.

`primaryWater` is independent of `primaryTransmission` (orbital glass). Browser
scene data supplies waterBodies.length>0, or the existing loopback full-chain
QA override. RHI rejects later water topology before frame mutation/encoding if
constructed without the capability. Defaults remain true for old/native hosts.
Pro forwards the flag through the shared manifest into the direct builder.
The water-free direct prepare omits only the water branch; ring and ordinary
paths, leaf ownership, shading, attenuation and816-byte record ABI are unchanged.
Default/explicit true stages remain byte-identical. Water scenes retain the
original path. Changing topology requires recreating the renderer.

After normal helper reachability selection, direct-prepare source is100922 vs
51287 characters for32 spheres, water enabled/absent. Lighting80597 and
compose21449 characters do not change. This removes primary-water geometry
from preparation, not every secondary-water dependency in all transport passes.

## Evidence

`tests/scene-primary-transmission.test.mjs` executes serial core admission,
abort while shader info is pending, stop while a pipeline is pending, no late
publication, queued omission, delayed reporter cancellation and retry.
`tests/ground-menu-gpu-admission.test.mjs` explicitly waits for validation entry
before stop; merely stopping before the queue microtask would weaken that test.
`tests/direct-water-capability.test.mjs` checks exact default stages, unchanged
nonwater helper bodies/ABI, ring independence, pre-frame topology rejection,
invalid flag types and Naga for all three stages with/without world geometry.

Sequential full suite with the existing explicit AIR_WGSL_VALIDATOR:
1207 tests/1206 PASS/0 FAIL/1 SKIP,41.34s. Following review, the validation-entry
test was strengthened; affected17tests PASS. Build app.449dded338.js and11-pass
assembly passed. Native host was not executed in this step; default shader
bytes are preserved, which is narrower than native runtime acceptance.

Same ordinary Chrome tab, HTTPS4202 Rocket, app.449dded338: actual textured
rocket/terrain image and controls rendered, errors[]. DirectPrepare10.727s,
DirectLighting89ms, DirectCompose3ms. Earlier non-specialized prepare23.496s
and later warmed2.712s demonstrate cache/timing variability: NOT a controlled
compile speedup. Default/cold startup and total foreground FPS remain unmet.
GlassPrepare10.437s/Expand12.620s, then GlassLighting still pending at observation.
Later GlassLighting completed93.109s; SpecularPrepare74ms/Expand15.281s, then
SpecularLighting pending. Menu exit responded with errors[]. The following
navigation back to the stable4173 menu timed out on observation; no restart or
device-destruction shortcut was used. These heavy lighting stages, not water-free
prepare alone, are the next evidenced compiler decomposition target.
HUD remained around1Hz; no100FPS claim. The serial-only early-exit run recovered
and entered the requested Lab after a long pending DirectLighting; no subsequent
DirectCompose for the cancelled scene was logged. Narrow unit cancellation
proof is stronger than this incomplete driver timing observation.

## Delegation And Limits

Cursor read-only job core-compile-retirement-review-20261025-v1-a76fa8a9 finished
126.815s/exit0/no changes. Its MCP bridge was rooted at primary dev/gl/fa4e4fa,
NOT this clean tree. Rechecked only matching core fan-out/menu-lifetime findings;
do not call this independent review of the clean implementation. Codex Peirce
reviewed the explicit clean diff, found the weakened test described above,
no production correctness finding; closed after the test fix. No paid retry.

Further work: heavy glass/specular lighting dependency decomposition, retained
device/session ownership across scene switches, actual cold/warm matched GPU
measurements and full mission/native/platform acceptance. This is source and
runtime progress, not a stable public-release or full-goal completion claim.
