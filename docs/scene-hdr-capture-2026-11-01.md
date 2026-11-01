# Submitted Scene HDR Capture

## Implementation

- `rhi/webgpu-primary-readback.js`: opt-in `requestHdr()` copies the already
  submitted mono scene target as padded rgba16float bytes. It owns only the
  temporary readback buffer, drains mapping/error scopes, and rejects poison,
  stale generations and closed owners. Concurrent HDR requests share one job.
- `rhi/webgpu-frame-targets.js`: scene texture borrowing requires the existing
  diagnostic resource gate. No texture usage or ordinary rendering policy changes.
- `rhi/webgpu.js`: the submitted diagnostic frame retains owned uniform values
  and its actual relief source bank. `getSceneHdrSnapshot()` rejects unfinished
  encoders and disabled diagnostics.
- `tools/qa/relief-cohorts-observer.js`: hashes owned packet bytes before forwarding
  preparation without awaiting crypto. Commit/rollback attribution is retained.
  A manual button downloads raw bytes and metadata, associated with the last real
  submitted frame's publication, not the newest pending packet. URLs retire on
  replacement or owner disposal. At most two packet digests run concurrently;
  packets above 64 MiB or unavailable crypto explicitly reject hash evidence.
- `tools/stage-solar-sky-comparison.mjs`: optional `--relief-observer` inserts a
  content-hashed observer before app scripts on the private QA route. Ordinary
  game documents/build-info/assets remain untouched.

## Invariants And Limits

Only exact loopback + `framePerf=1&primaryHitProbe=1` enables RHI readback.
Captures require a full-target submitted mono frame. They are not simultaneous
reference/candidate pairs or work-admission certificates. This target includes
`finishOptics` (flare, emitter glow and exposure), before temporal/display transfer;
it is not transport-only radiance. Padded rows must be decoded with bytesPerRow.
Compare matching packet SHA, uniforms, camera, light, dimensions and AA phase;
do not waive mismatches by discarding changed metadata. Raw alpha is history
eligibility, not opacity. Hashing occurs on QA publication, never each game frame.
There is no new timeout/device-loss recovery policy and no native readback API.
The packet SHA identifies committed preparation input, not a GPU buffer readback.
Independent review found that direct uploads and point-frame rebasing invalidate
a broader claim. The observer now invalidates direct-upload attribution and
rejects HDR attribution for non-version-1 packets (including rebased v3/v4).
The intended parent-fine comparison uses immutable version-1 ERP input only.

## Evidence

2026-11-01: full Node suite 3005 tests, 2978 pass, 27 skipped, zero failures
(59.724 s). Focused readback/observer/staging suite 20 pass. Independent Codex
worker implemented the 11 HDR lifecycle tests; coordinator reviewed and reran.
`node native/tools/validate-pro-passes.mjs` passes assembly only.
This checkpoint is host/lifecycle evidence, not GPU capture, image equivalence,
frame cost, default activation or public release acceptance. The next gate is an
actual matched full-source/parent-fine scene capture, not another compile-pair run.
Post-review observer/stager checks: 10 pass (includes point/direct-upload controls).
