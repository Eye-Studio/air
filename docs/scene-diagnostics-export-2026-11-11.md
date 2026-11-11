# Explicit Scene Diagnostics

## Implementation

`index.html` adds a button in Settings / System / Backend. The classic helper
`env/browser/scene-diagnostics.js` exposes `EngineSceneDiagnostics.bind`;
`env/browser/app.js::captureSceneDiagnostics` supplies the current scene,
compilation/readiness, settings controls and existing performance snapshot.
The helper never fetches or sends a report. Only an explicit click requests a
local JSON download, limited to 256 KiB including UTF-8 bytes. Scene abort and
rebinding remove listeners, timers, anchors and Blob URLs. Russian/English copy
follows the settings language event. No profiling session is started.

`rhi/webgpu.js::getEncodedViewUniforms` copies the last CPU view staging array
as unsigned 32-bit words. This preserves signed zero and nonfinite payloads
through JSON. It adds no per-frame copy, GPU readback or pipeline work. Before
a view or after disposal the result is null. This is NOT evidence that the GPU
completed that view, and is not a multi-view/frame history capture. UI controls
are separate because mission settings can override them. Missing profiling
remains null, not invented zero-duration work. Reports contain only same-origin
hashed app/character bundle paths, not page URLs or query strings. Review a
report before sharing; renderer/performance metadata is still diagnostic data.

## Verification

`node --test tests/encoded-view-uniforms.test.mjs
tests/scene-diagnostics-host.test.mjs tests/scene-diagnostics-export.test.mjs`
passes 13 tests. Getter tests execute the real uniform writer with a fake upload
queue and compare all uploaded words, plus disposed/NaN/signed-zero cases. Host
tests use the actual capture function. Helper/markup tests use JSDOM and mocked
downloads to check explicit action, localization, failures, size, reentry and
cleanup. These are CPU/DOM checks, not live browser acceptance or GPU timing.

## Attribution Limits

The earlier frozen Rocket benchmark used shadow method 0 and disabled exposure;
ordinary HTML defaults use method 3 and automatic exposure. Rocket also overrides
FOV. Thus the existing 512x320 benchmark is not proof of the user's workload.
The reported roughly 3 FPS is still OPEN. No rejected shader candidate is enabled
by this change, and this feature must not be described as a performance fix.
