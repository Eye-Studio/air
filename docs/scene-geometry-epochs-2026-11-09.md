# Scene Geometry Epochs And Actual Relief Clearance

Follow-up: `current-earth-surface-2026-11-09.md` proves that binding18 residual
alone is NOT clearance against resident binding16 triangles. Shared current
surface construction and778actual composed-body GPU rays now pass for ETOPO
fallback. The historical negative fields below remain diagnostic data, not an
active production bug or a reason to lift receivers. Point/cloud/sky-radiance
qualification remains open.

## Implementation

`rhi/webgpu-scene-buffers.js` owns immutable opaque terrain/relief epochs at
the actual GPU write boundary. `getGeometrySnapshot()` returns cached frozen
records containing the live buffer and its epoch. Unchanged frames allocate no
snapshot; Sun-only updates do not invalidate geometry.

Every active terrain upload (single/atlas, including partial failures), relief
upload and point-frame rebase changes the corresponding epoch BEFORE attempting
the write. Invalid inputs rejected before writing do not. Prepared inactive
relief uploads leave live epochs unchanged; commit publishes buffer/frame/epoch
together and rollback restores the exact previous generation. Disposal rejects
future snapshot requests. Direct writes to exposed GPU buffers outside this
owner are not tracked and remain forbidden for cache consumers.

The snapshot can feed the existing exact point-sky key/producer without manually
invented residency tokens. No game caller or native equivalent is activated in
this checkpoint. Tests cover callback writes and real transaction ownership,
not GPU execution of every terrain packing mode.

## Actual NVIDIA Diagnostic

`tools/relief-sky-clearance-gpu.mjs` assembles only canonical
`globalReliefField` and `globalReliefRadialAltitude`, with the retained captured
uniform and original 20.6MB relief input authenticated by the common loader.
Resident terrain is explicitly absent; this is NOT the live scene's complete
terrain/body intersection. No atmosphere integration or ray root tracing runs.

`tools/helpers/relief-sky-clearance-fixture.mjs` retains all 40 actual house/grid
origins plus exact floor/below-floor controls. F64 subtraction precedes F32.
The captured camera height remains 370m; reconstructed rounded world coordinates
imply 369.798062m. Those facts are separate, not silently reconciled.

Evidence: `docs/evidence/relief-sky-clearance-20261109`. Owned D3D12 child16084
exited0 in1.0932841s under6GiB/120s caps, no GPU errors; generated WGSL also
passes Naga. The actual3 receivers are CPU-DEM+0.005m but canonical captured
GPU fields are -0.047454833984375, -0.03521728515625 and -0.05194091796875m.
11/42 points have negative fields; the corrected house anchor is +7.952545m.
This is a diagnostic disagreement, NOT successful spatial sky qualification.
No receiver was moved to make it pass; do not admit this house lookup yet.

The corrected house anchor is `[5.5,-3881519.3967710095,5864859.287531534]`.
The previous retained table anchor was about45m from the house and cannot prove
a proposed32m lookup domain at these receivers. The 40 new points span at most
24m from the corrected anchor, not every point of a32m ball.

## Verification And Next Gate

Full Node suite:5577pass/38skip/0fail,121.643s. Focused upload/fixture tests:
15pass/0fail. Three archive tests authenticate raw bytes, regenerate exact
receiver inputs and preserve the mismatch. Independent epoch review found no
findings. Web build passes126.6s, app.0046573a37.js/character.4d4f883938.js
(dirty6e52864d8 snapshot); build process26209 exited0.
These are not ordinary browser imagery, whole-scene FPS, native parity, or a
production deployment. No browser/foreground GPU performance was measured.

Next: align an ACTUAL scene receiver/terrain packet/frame, including resident
terrain and precision policy, rather than mixing a house DEM fixture with a
historical relief capture. Then qualify angular/spatial interpolation and the
frontend compiler/lifetime before enabling cached sky in gameplay. Do not patch
this diagnostic with arbitrary height bias or clear underground visibility.
